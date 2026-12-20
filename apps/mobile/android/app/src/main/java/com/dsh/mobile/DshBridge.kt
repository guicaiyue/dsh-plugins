package com.dsh.mobile

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.os.Build
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList

/**
 * 原生事件桥：MainActivity 在 JS 尚未加载时也能把事件排入队列，模块注册后通过事件流通知 JS。
 */
object DshBridge {
    @Volatile
    private var reactContext: ReactApplicationContext? = null

    fun attach(context: ReactApplicationContext) {
        reactContext = context
    }

    fun detach(context: ReactApplicationContext) {
        if (reactContext === context) {
            reactContext = null
        }
    }

    fun emit(eventName: String, payload: Any?) {
        val ctx = reactContext ?: return
        try {
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(eventName, payload)
        } catch (_: Throwable) {
            // JS 运行时尚未就绪或已销毁：数据已保存在队列/存储中，由 JS 主动拉取。
        }
    }

    fun notificationClickMap(click: NotificationClick): WritableMap {
        val map = Arguments.createMap()
        map.putInt("id", click.id)
        if (click.dataJson != null) {
            map.putString("dataJson", click.dataJson)
        } else {
            map.putNull("dataJson")
        }
        return map
    }
}

data class SharedFile(
    val uri: String,
    val name: String,
    val mimeType: String,
    val size: Long?,
    var localPath: String? = null,
)

data class SharedPayload(
    val id: String,
    val kind: String,
    val text: String?,
    val subject: String?,
    val mimeType: String?,
    val files: List<SharedFile>,
    val receivedAt: Long,
    val source: String = "intent",
)

/**
 * 接收系统 SEND / SEND_MULTIPLE 分享的队列（进程内，最多 50 条）。
 * MainActivity 只做轻量解析入队；文件内容在 JS 拉取时再复制到应用缓存，避免主线程阻塞。
 */
object SharedIntentStore {
    private const val MAX_QUEUE = 50
    private val queue = CopyOnWriteArrayList<SharedPayload>()

    @Suppress("DEPRECATION", "UNCHECKED_CAST")
    private fun readStreamUris(intent: Intent): List<Uri> {
        val uris = mutableListOf<Uri>()
        if (intent.action == Intent.ACTION_SEND) {
            val uri: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                intent.getParcelableExtra(Intent.EXTRA_STREAM) as? Uri
            }
            if (uri != null) uris.add(uri)
        } else if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
            val list: ArrayList<Uri>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
            }
            if (list != null) uris.addAll(list)
        }
        return uris
    }

    private fun resolveName(context: Context, uri: Uri, fallback: String): String {
        try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) {
                            val name = cursor.getString(idx)
                            if (!name.isNullOrBlank()) return name
                        }
                    }
                }
        } catch (_: Throwable) {
        }
        return uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() } ?: fallback
    }

    private fun resolveSize(context: Context, uri: Uri): Long? {
        try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val idx = cursor.getColumnIndex(OpenableColumns.SIZE)
                        if (idx >= 0 && !cursor.isNull(idx)) return cursor.getLong(idx)
                    }
                }
        } catch (_: Throwable) {
        }
        return null
    }

    fun enqueueFromIntent(context: Context, intent: Intent): SharedPayload? {
        val action = intent.action
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return null
        if (intent.getBooleanExtra(EXTRA_ALREADY_QUEUED, false)) return null

        val type = intent.type
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
        val uris = readStreamUris(intent)
        if (text.isNullOrBlank() && subject.isNullOrBlank() && uris.isEmpty()) return null

        val id = UUID.randomUUID().toString()
        val files = uris.mapIndexed { index, uri ->
            val fallback = "shared-${index + 1}"
            val name = resolveName(context, uri, fallback)
            val mime = context.contentResolver.getType(uri) ?: type ?: "application/octet-stream"
            SharedFile(
                uri = uri.toString(),
                name = name,
                mimeType = mime,
                size = resolveSize(context, uri),
            )
        }
        val kind = when {
            files.isEmpty() -> "text"
            files.size == 1 && text.isNullOrBlank() -> "file"
            files.size > 1 -> "files"
            else -> "mixed"
        }
        val payload = SharedPayload(
            id = id,
            kind = kind,
            text = text,
            subject = subject,
            mimeType = type,
            files = files,
            receivedAt = System.currentTimeMillis(),
        )
        queue.add(payload)
        while (queue.size > MAX_QUEUE) {
            queue.removeAt(0)
        }
        intent.putExtra(EXTRA_ALREADY_QUEUED, true)
        return payload
    }

    fun peek(): List<SharedPayload> = queue.toList()

    fun drain(): List<SharedPayload> {
        val items = queue.toList()
        queue.clear()
        return items
    }

    fun clear() {
        queue.clear()
    }

    /** 把 content:// 分享文件复制到应用缓存，返回真实路径；失败返回 null（调用方仍可用原 uri）。 */
    fun copyToCache(context: Context, payloadId: String, file: SharedFile): String? {
        val safeName = sanitizeFileName(file.name, "shared.bin")
        val dir = File(context.cacheDir, "shared_inbox/$payloadId")
        if (!dir.exists() && !dir.mkdirs()) return null
        val target = uniqueFile(dir, safeName)
        return try {
            context.contentResolver.openInputStream(Uri.parse(file.uri))?.use { input ->
                target.outputStream().use { output ->
                    input.copyTo(output, 64 * 1024)
                }
                target.absolutePath
            } ?: run {
                target.delete()
                null
            }
        } catch (_: Throwable) {
            target.delete()
            null
        }
    }

    private fun sanitizeFileName(name: String, fallback: String): String {
        val cleaned = name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_")
            .trim()
            .trim('.')
        return cleaned.ifBlank { fallback }.take(180)
    }

    private fun uniqueFile(dir: File, name: String): File {
        var candidate = File(dir, name)
        if (!candidate.exists()) return candidate
        val dot = name.lastIndexOf('.')
        val base = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var index = 1
        while (candidate.exists()) {
            candidate = File(dir, "$base ($index)$ext")
            index++
        }
        return candidate
    }

    const val EXTRA_ALREADY_QUEUED = "dsh_shared_already_queued"
}

data class NotificationClick(val id: Int, val dataJson: String?)

object NotificationClickStore {
    private var pending: NotificationClick? = null

    @Synchronized
    fun record(intent: Intent): NotificationClick? {
        if (intent.action != DshNotifications.ACTION_NOTIFICATION_CLICK) return null
        val id = intent.getIntExtra(DshNotifications.EXTRA_NOTIFICATION_ID, -1)
        if (id < 0) return null
        val data = intent.getStringExtra(DshNotifications.EXTRA_NOTIFICATION_DATA)
        val click = NotificationClick(id, data)
        pending = click
        return click
    }

    @Synchronized
    fun take(): NotificationClick? {
        val click = pending
        pending = null
        return click
    }

    @Synchronized
    fun peek(): NotificationClick? = pending

    @Synchronized
    fun clear() {
        pending = null
    }
}
