package com.dsh.mobile

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.OpenableColumns
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableType
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

private class NativeTask(val id: String) {
    val cancelled = AtomicBoolean(false)
}

@ReactModule(name = DshSystemModule.NAME)
class DshSystemModule(private val appContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(appContext), ActivityEventListener, PermissionListener {

    companion object {
        const val NAME = "DshSystem"

        const val EVENT_NOTIFICATION_OPENED = "DshNotificationOpened"
        const val EVENT_SHARE_RECEIVED = "DshShareReceived"
        const val EVENT_DOWNLOAD_PROGRESS = "DshDownloadProgress"
        const val EVENT_OTA_PROGRESS = "DshOtaProgress"

        private const val REQUEST_NOTIFICATION = 4101
        private const val REQUEST_STORAGE = 4102

        private const val PREFS = "dsh_native_prefs"
        private const val KEY_NOTIFICATION_REQUESTED = "notification_requested"
        private const val KEY_STORAGE_REQUESTED = "storage_requested"
    }

    private val prefs by lazy { appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }
    private val nextNotificationId = AtomicInteger(1000)
    private val nextRequestCode = AtomicInteger(5000)
    private val activeDownloads = ConcurrentHashMap<String, NativeTask>()
    private val activeOtaTasks = ConcurrentHashMap<String, NativeTask>()
    private val pendingSettings = ConcurrentHashMap<Int, Pair<String, Promise>>()
    private val pendingPermissionPromiseLock = Any()
    private var pendingPermissionPromise: Promise? = null

    override fun getName(): String = NAME

    override fun initialize() {
        super.initialize()
        appContext.addActivityEventListener(this)
        DshBridge.attach(appContext)
        DshNotifications.ensureDefaultChannels(appContext)
    }

    override fun invalidate() {
        appContext.removeActivityEventListener(this)
        DshBridge.detach(appContext)
        synchronized(pendingPermissionPromiseLock) {
            pendingPermissionPromise?.reject("E_CANCELLED", "React context 已销毁")
            pendingPermissionPromise = null
        }
        super.invalidate()
    }

    // ---------------------------------------------------------------------
    // 事件订阅占位（NativeEventEmitter 要求）
    // ---------------------------------------------------------------------

    @ReactMethod
    fun addListener(eventName: String) {
        // NativeEventEmitter 订阅时调用，无需处理。
    }

    @ReactMethod
    fun removeListeners(count: Double) {
        // NativeEventEmitter 取消订阅时调用，无需处理。
    }

    // ---------------------------------------------------------------------
    // 权限（通知 / 存储 / 安装未知来源 / 电池优化）
    // ---------------------------------------------------------------------

    private fun normalizePermissionType(type: String): String = when (type.trim().lowercase(Locale.US)) {
        "notification", "notifications", "post_notifications" -> "notifications"
        "storage", "write_external_storage" -> "storage"
        "installpackages", "install_packages", "install", "unknown_sources" -> "installPackages"
        "batteryoptimization", "battery_optimization", "battery" -> "batteryOptimization"
        else -> type.trim()
    }

    private fun notificationState(): String {
        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            NotificationManagerCompat.from(appContext).areNotificationsEnabled()
        }
        if (granted) return "granted"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return if (prefs.getBoolean(KEY_NOTIFICATION_REQUESTED, false)) "denied" else "prompt"
        }
        return "denied"
    }

    private fun storageState(): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) return "granted"
        val granted = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.WRITE_EXTERNAL_STORAGE,
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) return "granted"
        return if (prefs.getBoolean(KEY_STORAGE_REQUESTED, false)) "denied" else "prompt"
    }

    private fun installPackagesState(): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return "granted"
        return if (appContext.packageManager.canRequestPackageInstalls()) "granted" else "denied"
    }

    private fun batteryOptimizationState(): String {
        val powerManager = appContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        return if (powerManager.isIgnoringBatteryOptimizations(appContext.packageName)) "granted" else "denied"
    }

    private fun resolvePermissionState(type: String): String = when (normalizePermissionType(type)) {
        "notifications" -> notificationState()
        "storage" -> storageState()
        "installPackages" -> installPackagesState()
        "batteryOptimization" -> batteryOptimizationState()
        else -> "unavailable"
    }

    @ReactMethod
    fun getPermissionState(type: String, promise: Promise) {
        promise.resolve(resolvePermissionState(type))
    }

    @ReactMethod
    fun requestPermission(type: String, promise: Promise) {
        when (normalizePermissionType(type)) {
            "notifications" -> requestNotificationPermissionInternal(promise)
            "storage" -> requestStoragePermissionInternal(promise)
            "installPackages" -> {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                    promise.resolve("granted")
                } else {
                    val intent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${appContext.packageName}"),
                    )
                    launchSettingsForResult(intent, "installPackages", promise)
                }
            }
            "batteryOptimization" -> {
                if (batteryOptimizationState() == "granted") {
                    promise.resolve("granted")
                } else {
                    val intent = Intent(
                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:${appContext.packageName}"),
                    )
                    launchSettingsForResult(intent, "batteryOptimization", promise)
                }
            }
            else -> promise.resolve("unavailable")
        }
    }

    private fun requestNotificationPermissionInternal(promise: Promise) {
        if (notificationState() == "granted") {
            promise.resolve("granted")
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val activity = appContext.currentActivity
            if (activity !is PermissionAwareActivity) {
                promise.resolve(notificationState())
                return
            }
            synchronized(pendingPermissionPromiseLock) {
                if (pendingPermissionPromise != null) {
                    promise.reject("E_BUSY", "已有权限请求正在进行")
                    return
                }
                pendingPermissionPromise = promise
            }
            prefs.edit().putBoolean(KEY_NOTIFICATION_REQUESTED, true).apply()
            UiThreadUtil.runOnUiThread {
                try {
                    activity.requestPermissions(
                        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                        REQUEST_NOTIFICATION,
                        this,
                    )
                } catch (t: Throwable) {
                    synchronized(pendingPermissionPromiseLock) {
                        pendingPermissionPromise = null
                    }
                    promise.reject("E_PERMISSION", t.message ?: "请求通知权限失败", t)
                }
            }
            return
        }
        // API < 33：只能引导到系统通知设置页。
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, appContext.packageName)
        }
        launchSettingsForResult(intent, "notifications", promise)
    }

    private fun requestStoragePermissionInternal(promise: Promise) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            promise.resolve("granted")
            return
        }
        if (storageState() == "granted") {
            promise.resolve("granted")
            return
        }
        val activity = appContext.currentActivity
        if (activity !is PermissionAwareActivity) {
            promise.resolve(storageState())
            return
        }
        synchronized(pendingPermissionPromiseLock) {
            if (pendingPermissionPromise != null) {
                promise.reject("E_BUSY", "已有权限请求正在进行")
                return
            }
            pendingPermissionPromise = promise
        }
        prefs.edit().putBoolean(KEY_STORAGE_REQUESTED, true).apply()
        UiThreadUtil.runOnUiThread {
            try {
                activity.requestPermissions(
                    arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE),
                    REQUEST_STORAGE,
                    this,
                )
            } catch (t: Throwable) {
                synchronized(pendingPermissionPromiseLock) {
                    pendingPermissionPromise = null
                }
                promise.reject("E_PERMISSION", t.message ?: "请求存储权限失败", t)
            }
        }
    }

    private fun launchSettingsForResult(intent: Intent, type: String, promise: Promise) {
        val activity = appContext.currentActivity
        if (activity == null) {
            val launchIntent = Intent(intent).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                appContext.startActivity(launchIntent)
            } catch (t: Throwable) {
                promise.reject("E_SETTINGS", t.message ?: "无法打开系统设置页", t)
                return
            }
            promise.resolve(resolvePermissionState(type))
            return
        }
        val requestCode = nextRequestCode.incrementAndGet()
        pendingSettings[requestCode] = Pair(type, promise)
        UiThreadUtil.runOnUiThread {
            try {
                activity.startActivityForResult(intent, requestCode)
            } catch (t: Throwable) {
                pendingSettings.remove(requestCode)
                promise.reject("E_SETTINGS", t.message ?: "无法打开系统设置页", t)
            }
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<String>,
        grantResults: IntArray,
    ): Boolean {
        if (requestCode != REQUEST_NOTIFICATION && requestCode != REQUEST_STORAGE) return false
        val promise = synchronized(pendingPermissionPromiseLock) {
            val current = pendingPermissionPromise
            pendingPermissionPromise = null
            current
        } ?: return true
        val granted = grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }
        if (requestCode == REQUEST_NOTIFICATION) {
            prefs.edit().putBoolean(KEY_NOTIFICATION_REQUESTED, true).apply()
            promise.resolve(if (granted) "granted" else "denied")
        } else {
            prefs.edit().putBoolean(KEY_STORAGE_REQUESTED, true).apply()
            promise.resolve(if (granted) "granted" else "denied")
        }
        return true
    }

    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        val pending = pendingSettings.remove(requestCode) ?: return
        val (type, promise) = pending
        promise.resolve(resolvePermissionState(type))
    }

    override fun onNewIntent(intent: Intent) {
        // MainActivity 已处理分享/通知点击 intent。
    }

    // ---------------------------------------------------------------------
    // 通知
    // ---------------------------------------------------------------------

    @ReactMethod
    fun createChannel(options: ReadableMap, promise: Promise) {
        val id = if (options.hasKey("id")) options.getString("id") else null
        val name = if (options.hasKey("name")) options.getString("name") else null
        if (id.isNullOrBlank() || name.isNullOrBlank()) {
            promise.reject("E_INVALID", "通知渠道 id 与 name 不能为空")
            return
        }
        val desc = if (options.hasKey("description") && !options.isNull("description")) {
            options.getString("description")
        } else {
            null
        }
        val importance = when (
            if (options.hasKey("importance") && !options.isNull("importance")) {
                options.getString("importance")?.lowercase(Locale.US)
            } else {
                null
            }
        ) {
            "low", "min" -> NotificationManager.IMPORTANCE_LOW
            "high", "max" -> NotificationManager.IMPORTANCE_HIGH
            else -> NotificationManager.IMPORTANCE_DEFAULT
        }
        val vibrate = if (options.hasKey("vibrate") && !options.isNull("vibrate")) options.getBoolean("vibrate") else true
        val sound = if (options.hasKey("sound") && !options.isNull("sound")) options.getBoolean("sound") else true
        try {
            DshNotifications.ensureChannel(appContext, id, name, desc, importance, vibrate, sound)
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("E_CHANNEL", t.message ?: "创建通知渠道失败", t)
        }
    }

    @ReactMethod
    fun getNotificationPermissionStatus(promise: Promise) {
        promise.resolve(notificationState())
    }

    @ReactMethod
    fun requestNotificationPermission(promise: Promise) {
        requestNotificationPermissionInternal(promise)
    }

    @ReactMethod
    fun showNotification(options: ReadableMap, promise: Promise) {
        val title = if (options.hasKey("title") && !options.isNull("title")) options.getString("title") else null
        if (title.isNullOrBlank()) {
            promise.reject("E_INVALID", "通知标题不能为空")
            return
        }
        val body = if (options.hasKey("body") && !options.isNull("body")) options.getString("body") else null
        val channelId = if (options.hasKey("channelId") && !options.isNull("channelId")) {
            options.getString("channelId")
        } else {
            DshNotifications.CHANNEL_DEFAULT
        } ?: DshNotifications.CHANNEL_DEFAULT
        val id = if (options.hasKey("id") && !options.isNull("id")) {
            options.getDouble("id").toInt()
        } else {
            nextNotificationId.incrementAndGet()
        }
        val ongoing = options.hasKey("ongoing") && !options.isNull("ongoing") && options.getBoolean("ongoing")
        val autoCancel = if (options.hasKey("autoCancel") && !options.isNull("autoCancel")) {
            options.getBoolean("autoCancel")
        } else {
            true
        }
        val silent = options.hasKey("silent") && !options.isNull("silent") && options.getBoolean("silent")
        val dataMap = if (options.hasKey("data") && !options.isNull("data")) options.getMap("data") else null
        val dataJson = readableMapToJson(dataMap)?.toString()
        try {
            DshNotifications.ensureChannel(appContext, channelId, channelId, null)
            val shown = DshNotifications.show(
                appContext,
                id,
                channelId,
                title,
                body,
                ongoing = ongoing,
                autoCancel = autoCancel,
                dataJson = dataJson,
                silent = silent,
            )
            if (!shown) {
                promise.reject("E_NOTIFICATION", "通知未发送（可能缺少通知权限）")
            } else {
                promise.resolve(id)
            }
        } catch (t: Throwable) {
            promise.reject("E_NOTIFICATION", t.message ?: "发送通知失败", t)
        }
    }

    @ReactMethod
    fun cancelNotification(id: Double, promise: Promise) {
        DshNotifications.cancel(appContext, id.toInt())
        promise.resolve(null)
    }

    @ReactMethod
    fun cancelAllNotifications(promise: Promise) {
        DshNotifications.cancelAll(appContext)
        promise.resolve(null)
    }

    @ReactMethod
    fun getPendingNotificationClick(promise: Promise) {
        val click = NotificationClickStore.peek()
        if (click == null) {
            promise.resolve(null)
        } else {
            promise.resolve(notificationClickToMap(click))
        }
    }

    @ReactMethod
    fun clearPendingNotificationClick(promise: Promise) {
        NotificationClickStore.clear()
        promise.resolve(null)
    }

    private fun notificationClickToMap(click: NotificationClick): WritableMap {
        val map = Arguments.createMap()
        map.putInt("id", click.id)
        if (click.dataJson != null) map.putString("dataJson", click.dataJson) else map.putNull("dataJson")
        return map
    }

    // ---------------------------------------------------------------------
    // 文件分享（FileProvider）
    // ---------------------------------------------------------------------

    private fun resolveShareUri(uriString: String?, path: String?): Uri {
        if (!uriString.isNullOrBlank()) {
            val parsed = Uri.parse(uriString)
            return when (parsed.scheme?.lowercase(Locale.US)) {
                "content" -> parsed
                "file" -> {
                    val filePath = parsed.path ?: throw IllegalArgumentException("无效的文件 URI")
                    val file = File(filePath)
                    if (!file.exists()) throw IllegalArgumentException("文件不存在：$filePath")
                    DshFiles.fileProviderUri(appContext, file)
                }
                null -> {
                    val file = File(uriString)
                    if (!file.exists()) throw IllegalArgumentException("文件不存在：$uriString")
                    DshFiles.fileProviderUri(appContext, file)
                }
                else -> parsed
            }
        }
        if (!path.isNullOrBlank()) {
            val file = File(path)
            if (!file.exists()) throw IllegalArgumentException("文件不存在：$path")
            return DshFiles.fileProviderUri(appContext, file)
        }
        throw IllegalArgumentException("缺少文件 uri 或 path")
    }

    private fun startShareChooser(intent: Intent, title: String) {
        val chooser = Intent.createChooser(intent, title)
        val activity = appContext.currentActivity
        if (activity != null) {
            activity.startActivity(chooser)
        } else {
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            appContext.startActivity(chooser)
        }
    }

    @ReactMethod
    fun shareFile(options: ReadableMap, promise: Promise) {
        try {
            val uriString = if (options.hasKey("uri") && !options.isNull("uri")) options.getString("uri") else null
            val path = if (options.hasKey("path") && !options.isNull("path")) options.getString("path") else null
            val mimeType = if (options.hasKey("mimeType") && !options.isNull("mimeType")) {
                options.getString("mimeType")
            } else {
                "*/*"
            } ?: "*/*"
            val title = if (options.hasKey("title") && !options.isNull("title")) options.getString("title") else null
            val uri = resolveShareUri(uriString, path)
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, uri)
                clipData = ClipData.newRawUri("file", uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startShareChooser(intent, title?.takeIf { it.isNotBlank() } ?: "分享文件")
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("E_SHARE", t.message ?: "打开分享面板失败", t)
        }
    }

    @ReactMethod
    fun shareFiles(options: ReadableMap, promise: Promise) {
        try {
            val array = if (options.hasKey("uris") && !options.isNull("uris")) options.getArray("uris") else null
            if (array == null || array.size() == 0) {
                promise.reject("E_INVALID", "uris 不能为空")
                return
            }
            val mimeType = if (options.hasKey("mimeType") && !options.isNull("mimeType")) {
                options.getString("mimeType")
            } else {
                "*/*"
            } ?: "*/*"
            val title = if (options.hasKey("title") && !options.isNull("title")) options.getString("title") else null
            val uris = ArrayList<Uri>()
            for (i in 0 until array.size()) {
                val raw = array.getString(i) ?: continue
                uris.add(resolveShareUri(raw, null))
            }
            if (uris.isEmpty()) {
                promise.reject("E_INVALID", "没有可分享的文件")
                return
            }
            val intent = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                type = mimeType
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                val clip = ClipData.newRawUri("files", uris[0])
                for (i in 1 until uris.size) clip.addItem(ClipData.Item(uris[i]))
                clipData = clip
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startShareChooser(intent, title?.takeIf { it.isNotBlank() } ?: "分享文件")
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("E_SHARE", t.message ?: "打开分享面板失败", t)
        }
    }

    @ReactMethod
    fun shareText(options: ReadableMap, promise: Promise) {
        try {
            val text = if (options.hasKey("text") && !options.isNull("text")) options.getString("text") else null
            if (text.isNullOrEmpty()) {
                promise.reject("E_INVALID", "分享文本不能为空")
                return
            }
            val title = if (options.hasKey("title") && !options.isNull("title")) options.getString("title") else null
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text)
                if (!title.isNullOrBlank()) putExtra(Intent.EXTRA_SUBJECT, title)
            }
            startShareChooser(intent, title?.takeIf { it.isNotBlank() } ?: "分享")
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("E_SHARE", t.message ?: "打开分享面板失败", t)
        }
    }

    @ReactMethod
    fun getShareableUri(path: String, promise: Promise) {
        try {
            val file = File(path)
            if (!file.exists()) {
                promise.reject("E_NOT_FOUND", "文件不存在：$path")
                return
            }
            promise.resolve(DshFiles.fileProviderUri(appContext, file).toString())
        } catch (t: Throwable) {
            promise.reject("E_SHARE_URI", t.message ?: "无法生成分享 URI", t)
        }
    }

    // ---------------------------------------------------------------------
    // 接收分享（SEND / SEND_MULTIPLE）
    // ---------------------------------------------------------------------

    private fun payloadsToArray(payloads: List<SharedPayload>, copyFiles: Boolean): WritableArray {
        val array = Arguments.createArray()
        for (payload in payloads) {
            val map = Arguments.createMap()
            map.putString("id", payload.id)
            map.putString("kind", payload.kind)
            if (payload.text != null) map.putString("text", payload.text) else map.putNull("text")
            if (payload.subject != null) map.putString("subject", payload.subject) else map.putNull("subject")
            if (payload.mimeType != null) map.putString("mimeType", payload.mimeType) else map.putNull("mimeType")
            map.putDouble("receivedAt", payload.receivedAt.toDouble())
            map.putString("source", payload.source)
            val filesArray = Arguments.createArray()
            for (file in payload.files) {
                if (copyFiles) {
                    val existing = file.localPath
                    if (existing == null || !File(existing).exists()) {
                        file.localPath = SharedIntentStore.copyToCache(appContext, payload.id, file)
                    }
                }
                val fileMap = Arguments.createMap()
                fileMap.putString("uri", file.uri)
                fileMap.putString("name", file.name)
                fileMap.putString("mimeType", file.mimeType)
                if (file.size != null) fileMap.putDouble("size", file.size.toDouble()) else fileMap.putNull("size")
                if (file.localPath != null) fileMap.putString("localPath", file.localPath) else fileMap.putNull("localPath")
                filesArray.pushMap(fileMap)
            }
            map.putArray("files", filesArray)
            array.pushMap(map)
        }
        return array
    }

    @ReactMethod
    fun getSharedContent(promise: Promise) {
        try {
            val payloads = SharedIntentStore.drain()
            promise.resolve(payloadsToArray(payloads, copyFiles = true))
        } catch (t: Throwable) {
            promise.reject("E_SHARED", t.message ?: "读取接收分享内容失败", t)
        }
    }

    @ReactMethod
    fun peekSharedContent(promise: Promise) {
        try {
            val payloads = SharedIntentStore.peek()
            promise.resolve(payloadsToArray(payloads, copyFiles = true))
        } catch (t: Throwable) {
            promise.reject("E_SHARED", t.message ?: "读取接收分享内容失败", t)
        }
    }

    @ReactMethod
    fun clearSharedContent(promise: Promise) {
        SharedIntentStore.clear()
        promise.resolve(null)
    }

    // ---------------------------------------------------------------------
    // 下载器（保存到 Downloads、进度、取消、完成通知）
    // ---------------------------------------------------------------------

    private fun emitDownloadEvent(
        id: String,
        phase: String,
        bytes: Long?,
        total: Long?,
        fileName: String?,
        uri: String? = null,
        path: String? = null,
        message: String? = null,
    ) {
        val map = Arguments.createMap()
        map.putString("id", id)
        map.putString("phase", phase)
        if (bytes != null) map.putDouble("bytes", bytes.toDouble())
        if (total != null) map.putDouble("total", total.toDouble())
        if (fileName != null) map.putString("fileName", fileName)
        if (uri != null) map.putString("uri", uri)
        if (path != null) map.putString("path", path)
        if (message != null) map.putString("message", message)
        DshBridge.emit(EVENT_DOWNLOAD_PROGRESS, map)
    }

    private fun queryDisplayName(uri: Uri): String? {
        return try {
            appContext.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) cursor.getString(idx) else null
                    } else {
                        null
                    }
                }
        } catch (_: Throwable) {
            null
        }
    }

    private fun querySize(uri: Uri): Long? {
        return try {
            appContext.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val idx = cursor.getColumnIndex(OpenableColumns.SIZE)
                        if (idx >= 0 && !cursor.isNull(idx)) cursor.getLong(idx) else null
                    } else {
                        null
                    }
                }
        } catch (_: Throwable) {
            null
        }
    }

    private fun openLocalInput(uriString: String): InputStream? {
        val parsed = Uri.parse(uriString)
        return when (parsed.scheme?.lowercase(Locale.US)) {
            "content" -> appContext.contentResolver.openInputStream(parsed)
            "file" -> File(parsed.path ?: throw IllegalArgumentException("无效文件 URI")).inputStream()
            null -> File(uriString).inputStream()
            else -> appContext.contentResolver.openInputStream(parsed)
        }
    }

    private fun showDownloadCompleteNotification(taskId: String, fileName: String, saved: SavedDownload) {
        try {
            DshNotifications.ensureChannel(
                appContext,
                DshNotifications.CHANNEL_DOWNLOADS,
                "下载",
                "文件下载完成与进度提示",
                importance = NotificationManager.IMPORTANCE_LOW,
                vibrate = false,
            )
            val dataJson = JSONObject()
                .put("type", "download")
                .put("id", taskId)
                .put("fileName", fileName)
                .put("uri", saved.uri)
                .toString()
            val notificationId = 20000 + (taskId.hashCode() and 0x0FFF)
            DshNotifications.show(
                appContext,
                notificationId,
                DshNotifications.CHANNEL_DOWNLOADS,
                "下载完成",
                fileName,
                autoCancel = true,
                dataJson = dataJson,
                silent = true,
            )
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun saveUriToDownloads(options: ReadableMap, promise: Promise) {
        val uriString = if (options.hasKey("uri") && !options.isNull("uri")) options.getString("uri") else null
        if (uriString.isNullOrBlank()) {
            promise.reject("E_INVALID", "缺少 uri")
            return
        }
        if (storageState() != "granted") {
            promise.reject("E_STORAGE_PERMISSION", "需要存储写入权限才能保存到下载目录")
            return
        }
        val parsed = Uri.parse(uriString)
        val providedName = if (options.hasKey("fileName") && !options.isNull("fileName")) {
            options.getString("fileName")
        } else {
            null
        }
        val fileName = DshFiles.sanitizeFileName(
            providedName?.takeIf { it.isNotBlank() }
                ?: queryDisplayName(parsed)
                ?: parsed.lastPathSegment?.substringAfterLast('/')
                ?: "download.bin",
        )
        val providedMime = if (options.hasKey("mimeType") && !options.isNull("mimeType")) {
            options.getString("mimeType")
        } else {
            null
        }
        val mimeType = providedMime?.takeIf { it.isNotBlank() }
            ?: appContext.contentResolver.getType(parsed)
            ?: "application/octet-stream"

        val task = NativeTask(UUID.randomUUID().toString())
        activeDownloads[task.id] = task
        Thread {
            try {
                emitDownloadEvent(task.id, "start", 0L, null, fileName)
                val total = querySize(parsed) ?: try {
                    val parsedFile = File(parsed.path ?: "")
                    if (parsed.scheme == null) parsedFile.length().takeIf { it > 0 } else null
                } catch (_: Throwable) {
                    null
                }
                val saved = DshFiles.saveStreamToDownloads(
                    context = appContext,
                    desiredName = fileName,
                    mimeType = mimeType,
                    totalBytes = total ?: -1L,
                    onProgress = { bytes ->
                        emitDownloadEvent(task.id, "progress", bytes, total, fileName)
                    },
                    isCancelled = { task.cancelled.get() },
                    open = { openLocalInput(uriString) },
                )
                emitDownloadEvent(task.id, "completed", saved.bytes, total, saved.fileName, saved.uri, saved.path)
                showDownloadCompleteNotification(task.id, saved.fileName, saved)
                val result = Arguments.createMap().apply {
                    putString("id", task.id)
                    putString("uri", saved.uri)
                    if (saved.path != null) putString("path", saved.path) else putNull("path")
                    putString("fileName", saved.fileName)
                    putString("mimeType", saved.mimeType)
                    putDouble("bytes", saved.bytes.toDouble())
                }
                promise.resolve(result)
            } catch (e: DshCancelledException) {
                emitDownloadEvent(task.id, "cancelled", null, null, fileName)
                promise.reject("E_CANCELLED", "下载已取消")
            } catch (e: SecurityException) {
                emitDownloadEvent(task.id, "error", null, null, fileName, message = e.message)
                promise.reject("E_STORAGE_PERMISSION", e.message ?: "没有存储权限", e)
            } catch (t: Throwable) {
                emitDownloadEvent(task.id, "error", null, null, fileName, message = t.message)
                promise.reject("E_SAVE", t.message ?: "保存到下载目录失败", t)
            } finally {
                activeDownloads.remove(task.id)
            }
        }.start()
    }

    private fun openHttpConnection(
        urlString: String,
        headers: ReadableMap?,
    ): HttpURLConnection {
        var currentUrl = URL(urlString)
        var redirects = 0
        while (true) {
            val connection = currentUrl.openConnection() as HttpURLConnection
            connection.requestMethod = "GET"
            connection.connectTimeout = 15000
            connection.readTimeout = 30000
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("User-Agent", "DshMobile/1.0")
            if (headers != null) {
                val iterator = headers.keySetIterator()
                while (iterator.hasNextKey()) {
                    val key = iterator.nextKey()
                    if (headers.getType(key) == ReadableType.String) {
                        headers.getString(key)?.let { connection.setRequestProperty(key, it) }
                    }
                }
            }
            connection.connect()
            val code = connection.responseCode
            if (code in 300..399 && redirects < 5) {
                val location = connection.getHeaderField("Location")
                connection.disconnect()
                if (location.isNullOrBlank()) throw IllegalStateException("HTTP $code 重定向缺少 Location")
                currentUrl = URL(currentUrl, location)
                redirects++
                continue
            }
            if (code !in 200..299) {
                val message = connection.errorStream?.bufferedReader()?.use { it.readText() }?.take(300)
                connection.disconnect()
                throw HttpStatusException(code, message)
            }
            return connection
        }
    }

    private class HttpStatusException(val code: Int, message: String?) :
        Exception("HTTP $code" + if (message.isNullOrBlank()) "" else "：$message")

    private fun fileNameFromUrl(urlString: String): String {
        return try {
            val path = URL(urlString).path
            val name = path?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
            DshFiles.sanitizeFileName(name ?: "download.bin")
        } catch (_: Throwable) {
            "download.bin"
        }
    }

    @ReactMethod
    fun downloadUrl(options: ReadableMap, promise: Promise) {
        val urlString = if (options.hasKey("url") && !options.isNull("url")) options.getString("url") else null
        if (urlString.isNullOrBlank()) {
            promise.reject("E_INVALID", "缺少 url")
            return
        }
        if (storageState() != "granted") {
            promise.reject("E_STORAGE_PERMISSION", "需要存储写入权限才能保存到下载目录")
            return
        }
        val scheme = try {
            URL(urlString).protocol.lowercase(Locale.US)
        } catch (_: Throwable) {
            ""
        }
        if (scheme != "http" && scheme != "https") {
            promise.reject("E_INVALID", "只支持 http/https 下载地址")
            return
        }
        val providedName = if (options.hasKey("fileName") && !options.isNull("fileName")) {
            options.getString("fileName")
        } else {
            null
        }
        val headers = if (options.hasKey("headers") && !options.isNull("headers")) options.getMap("headers") else null
        val providedMime = if (options.hasKey("mimeType") && !options.isNull("mimeType")) {
            options.getString("mimeType")
        } else {
            null
        }
        val task = NativeTask(UUID.randomUUID().toString())
        activeDownloads[task.id] = task
        Thread {
            var connection: HttpURLConnection? = null
            try {
                var fileName = providedName?.takeIf { it.isNotBlank() } ?: fileNameFromUrl(urlString)
                emitDownloadEvent(task.id, "start", 0L, null, fileName)
                val conn = openHttpConnection(urlString, headers)
                connection = conn
                val contentType = conn.contentType?.substringBefore(';')?.trim()?.takeIf { it.isNotBlank() }
                val total = conn.contentLengthLong.takeIf { it > 0 }
                val mime = providedMime?.takeIf { it.isNotBlank() } ?: contentType ?: "application/octet-stream"
                val saved = DshFiles.saveStreamToDownloads(
                    context = appContext,
                    desiredName = fileName,
                    mimeType = mime,
                    totalBytes = total ?: -1L,
                    onProgress = { bytes ->
                        emitDownloadEvent(task.id, "progress", bytes, total, fileName)
                    },
                    isCancelled = { task.cancelled.get() },
                    open = { conn.inputStream },
                )
                emitDownloadEvent(task.id, "completed", saved.bytes, total, saved.fileName, saved.uri, saved.path)
                showDownloadCompleteNotification(task.id, saved.fileName, saved)
                val result = Arguments.createMap().apply {
                    putString("id", task.id)
                    putString("uri", saved.uri)
                    if (saved.path != null) putString("path", saved.path) else putNull("path")
                    putString("fileName", saved.fileName)
                    putString("mimeType", saved.mimeType)
                    putDouble("bytes", saved.bytes.toDouble())
                }
                promise.resolve(result)
            } catch (e: DshCancelledException) {
                emitDownloadEvent(task.id, "cancelled", null, null, null)
                promise.reject("E_CANCELLED", "下载已取消")
            } catch (e: HttpStatusException) {
                emitDownloadEvent(task.id, "error", null, null, null, message = e.message)
                promise.reject("E_HTTP", e.message ?: "HTTP 请求失败", e)
            } catch (e: SecurityException) {
                emitDownloadEvent(task.id, "error", null, null, null, message = e.message)
                promise.reject("E_STORAGE_PERMISSION", e.message ?: "没有存储权限", e)
            } catch (t: Throwable) {
                emitDownloadEvent(task.id, "error", null, null, null, message = t.message)
                promise.reject("E_DOWNLOAD", t.message ?: "下载失败", t)
            } finally {
                try {
                    connection?.disconnect()
                } catch (_: Throwable) {
                }
                activeDownloads.remove(task.id)
            }
        }.start()
    }

    @ReactMethod
    fun cancelDownload(id: String, promise: Promise) {
        val task = activeDownloads[id] ?: activeOtaTasks[id]
        if (task != null) {
            task.cancelled.set(true)
            promise.resolve(true)
        } else {
            promise.resolve(false)
        }
    }

    // ---------------------------------------------------------------------
    // 保活前台服务
    // ---------------------------------------------------------------------

    @ReactMethod
    fun startKeepAlive(options: ReadableMap?, promise: Promise) {
        try {
            val title = if (options != null && options.hasKey("title") && !options.isNull("title")) {
                options.getString("title")
            } else {
                null
            }
            val body = if (options != null && options.hasKey("body") && !options.isNull("body")) {
                options.getString("body")
            } else {
                null
            }
            com.dsh.mobile.keepalive.KeepAliveService.start(appContext, title, body)
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("E_KEEPALIVE", t.message ?: "启动后台保活失败", t)
        }
    }

    @ReactMethod
    fun stopKeepAlive(promise: Promise) {
        try {
            com.dsh.mobile.keepalive.KeepAliveService.stop(appContext)
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("E_KEEPALIVE", t.message ?: "停止后台保活失败", t)
        }
    }

    @ReactMethod
    fun isKeepAliveRunning(promise: Promise) {
        promise.resolve(com.dsh.mobile.keepalive.KeepAliveService.running)
    }

    // ---------------------------------------------------------------------
    // 桌面小组件
    // ---------------------------------------------------------------------

    @ReactMethod
    fun updateWidget(data: ReadableMap, promise: Promise) {
        try {
            val json = JSONObject()
            if (data.hasKey("host") && !data.isNull("host")) json.put("host", data.getString("host"))
            if (data.hasKey("session") && !data.isNull("session")) json.put("session", data.getString("session"))
            if (data.hasKey("status") && !data.isNull("status")) json.put("status", data.getString("status"))
            if (data.hasKey("offline") && !data.isNull("offline")) json.put("offline", data.getBoolean("offline"))
            if (data.hasKey("updatedAt") && !data.isNull("updatedAt")) {
                json.put("updatedAt", data.getDouble("updatedAt").toLong())
            }
            com.dsh.mobile.widget.WidgetStore.save(appContext, json)
            com.dsh.mobile.widget.DshWidgetRenderer.updateAll(appContext)
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("E_WIDGET", t.message ?: "更新桌面小组件失败", t)
        }
    }

    @ReactMethod
    fun getWidgetData(promise: Promise) {
        val json = com.dsh.mobile.widget.WidgetStore.load(appContext)
        if (json == null) {
            promise.resolve(null)
            return
        }
        val map = Arguments.createMap()
        if (json.has("host")) map.putString("host", json.optString("host", "")) else map.putString("host", "")
        if (json.has("session")) map.putString("session", json.optString("session", "")) else map.putString("session", "")
        if (json.has("status")) map.putString("status", json.optString("status", "")) else map.putString("status", "")
        map.putBoolean("offline", json.optBoolean("offline", false))
        map.putDouble("updatedAt", json.optLong("updatedAt", 0L).toDouble())
        promise.resolve(map)
    }

    @ReactMethod
    fun refreshWidget(promise: Promise) {
        try {
            com.dsh.mobile.widget.DshWidgetRenderer.updateAll(appContext)
            promise.resolve(null)
        } catch (t: Throwable) {
            promise.reject("E_WIDGET", t.message ?: "刷新桌面小组件失败", t)
        }
    }

    // ---------------------------------------------------------------------
    // OTA：APK 下载 / SHA-256 / 证书指纹 / 安装
    // ---------------------------------------------------------------------

    @Suppress("DEPRECATION")
    @ReactMethod
    fun getInstallerStatus(promise: Promise) {
        try {
            val packageInfo = appContext.packageManager.getPackageInfo(appContext.packageName, 0)
            val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                packageInfo.longVersionCode
            } else {
                packageInfo.versionCode.toLong()
            }
            val unknownSourcesAllowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                appContext.packageManager.canRequestPackageInstalls()
            } else {
                true
            }
            val map = Arguments.createMap().apply {
                putBoolean("canInstall", unknownSourcesAllowed)
                putBoolean("unknownSourcesAllowed", unknownSourcesAllowed)
                putString("packageName", appContext.packageName)
                putDouble("versionCode", versionCode.toDouble())
                putString("versionName", packageInfo.versionName ?: "")
            }
            promise.resolve(map)
        } catch (t: Throwable) {
            promise.reject("E_INSTALLER_STATUS", t.message ?: "读取安装器状态失败", t)
        }
    }

    @ReactMethod
    fun openUnknownSourcesSettings(promise: Promise) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            promise.resolve(null)
            return
        }
        val intent = Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${appContext.packageName}"),
        )
        val activity = appContext.currentActivity
        if (activity == null) {
            try {
                appContext.startActivity(Intent(intent).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                promise.resolve(null)
            } catch (t: Throwable) {
                promise.reject("E_SETTINGS", t.message ?: "无法打开未知来源安装设置", t)
            }
            return
        }
        val requestCode = nextRequestCode.incrementAndGet()
        pendingSettings[requestCode] = Pair("installPackages", promise)
        UiThreadUtil.runOnUiThread {
            try {
                activity.startActivityForResult(intent, requestCode)
            } catch (t: Throwable) {
                pendingSettings.remove(requestCode)
                promise.reject("E_SETTINGS", t.message ?: "无法打开未知来源安装设置", t)
            }
        }
    }

    private fun emitOtaProgress(
        taskId: String,
        phase: String,
        bytes: Long?,
        total: Long?,
        message: String? = null,
    ) {
        val map = Arguments.createMap()
        map.putString("taskId", taskId)
        map.putString("phase", phase)
        if (bytes != null) map.putDouble("bytes", bytes.toDouble())
        if (total != null) map.putDouble("total", total.toDouble())
        if (message != null) map.putString("message", message)
        DshBridge.emit(EVENT_OTA_PROGRESS, map)
    }

    @ReactMethod
    fun downloadApk(options: ReadableMap, promise: Promise) {
        val urlString = if (options.hasKey("url") && !options.isNull("url")) options.getString("url") else null
        if (urlString.isNullOrBlank()) {
            promise.reject("E_INVALID", "缺少 apk 下载地址")
            return
        }
        val scheme = try {
            URL(urlString).protocol.lowercase(Locale.US)
        } catch (_: Throwable) {
            ""
        }
        if (scheme != "http" && scheme != "https") {
            promise.reject("E_INVALID", "只支持 http/https 下载地址")
            return
        }
        val providedName = if (options.hasKey("fileName") && !options.isNull("fileName")) {
            options.getString("fileName")
        } else {
            null
        }
        val expectedShaRaw = if (options.hasKey("expectedSha256") && !options.isNull("expectedSha256")) {
            options.getString("expectedSha256")
        } else {
            null
        }
        val expectedSha = if (!expectedShaRaw.isNullOrBlank()) {
            DshFiles.normalizeSha256(expectedShaRaw)
        } else {
            null
        }
        if (!expectedShaRaw.isNullOrBlank() && expectedSha == null) {
            promise.reject("E_INVALID_HASH", "expectedSha256 不是合法的 SHA-256 十六进制值")
            return
        }
        val otaDir = appContext.getExternalFilesDir("ota") ?: File(appContext.cacheDir, "ota")
        if (!otaDir.exists() && !otaDir.mkdirs()) {
            promise.reject("E_STORAGE", "无法创建 OTA 缓存目录")
            return
        }
        val task = NativeTask(UUID.randomUUID().toString())
        activeOtaTasks[task.id] = task
        Thread {
            var connection: HttpURLConnection? = null
            var tmpFile: File? = null
            try {
                val fileName = DshFiles.sanitizeFileName(
                    providedName?.takeIf { it.isNotBlank() } ?: fileNameFromUrl(urlString),
                    "update.apk",
                )
                var targetFile = File(otaDir, fileName)
                if (targetFile.exists()) {
                    val dot = fileName.lastIndexOf('.')
                    val base = if (dot > 0) fileName.substring(0, dot) else fileName
                    val ext = if (dot > 0) fileName.substring(dot) else ""
                    targetFile = File(otaDir, "$base-${System.currentTimeMillis()}$ext")
                }
                val partFile = File(otaDir, "${targetFile.name}.part")
                tmpFile = partFile
                if (partFile.exists()) partFile.delete()
                emitOtaProgress(task.id, "start", 0L, null)
                val digest = MessageDigest.getInstance("SHA-256")
                var total = 0L
                val conn = openHttpConnection(urlString, null)
                connection = conn
                val contentLength = conn.contentLengthLong.takeIf { it > 0 }
                conn.inputStream.use { input ->
                    partFile.outputStream().use { output ->
                        val buffer = ByteArray(64 * 1024)
                        var lastEmit = 0L
                        while (true) {
                            if (task.cancelled.get()) throw DshCancelledException()
                            val read = input.read(buffer)
                            if (read < 0) break
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            total += read
                            val now = System.currentTimeMillis()
                            if (now - lastEmit >= 150L) {
                                lastEmit = now
                                emitOtaProgress(task.id, "progress", total, contentLength)
                            }
                        }
                        output.flush()
                        emitOtaProgress(task.id, "progress", total, contentLength)
                    }
                }
                val actualSha = DshFiles.hex(digest.digest())
                if (expectedSha != null && actualSha != expectedSha) {
                    partFile.delete()
                    emitOtaProgress(task.id, "error", total, null, "SHA-256 校验失败")
                    promise.reject(
                        "E_HASH_MISMATCH",
                        "APK SHA-256 校验失败：期望 $expectedSha，实际 $actualSha",
                    )
                    return@Thread
                }
                if (!partFile.renameTo(targetFile)) {
                    partFile.copyTo(targetFile, overwrite = true)
                    partFile.delete()
                }
                val size = targetFile.length()
                emitOtaProgress(task.id, "completed", size, size)
                val result = Arguments.createMap().apply {
                    putString("taskId", task.id)
                    putString("path", targetFile.absolutePath)
                    putString("fileName", targetFile.name)
                    putDouble("size", size.toDouble())
                    putString("sha256", actualSha)
                    putBoolean("verified", expectedSha != null)
                }
                promise.resolve(result)
            } catch (e: DshCancelledException) {
                try {
                    tmpFile?.delete()
                } catch (_: Throwable) {
                }
                emitOtaProgress(task.id, "error", null, null, "已取消")
                promise.reject("E_CANCELLED", "APK 下载已取消")
            } catch (e: HttpStatusException) {
                try {
                    tmpFile?.delete()
                } catch (_: Throwable) {
                }
                emitOtaProgress(task.id, "error", null, null, e.message)
                promise.reject("E_HTTP", e.message ?: "HTTP 请求失败", e)
            } catch (t: Throwable) {
                try {
                    tmpFile?.delete()
                } catch (_: Throwable) {
                }
                emitOtaProgress(task.id, "error", null, null, t.message)
                promise.reject("E_DOWNLOAD", t.message ?: "APK 下载失败", t)
            } finally {
                try {
                    connection?.disconnect()
                } catch (_: Throwable) {
                }
                activeOtaTasks.remove(task.id)
            }
        }.start()
    }

    @ReactMethod
    fun cancelApkDownload(taskId: String, promise: Promise) {
        val task = activeOtaTasks[taskId]
        if (task != null) {
            task.cancelled.set(true)
            promise.resolve(true)
        } else {
            promise.resolve(false)
        }
    }

    private data class ApkVerification(
        val file: File,
        val sha256: String,
        val size: Long,
        val archive: ApkArchiveInfo,
        val hashMatches: Boolean?,
        val certificateMatches: Boolean?,
    )

    private fun verifyApkFile(
        path: String,
        normalizedSha: String?,
        normalizedCert: String?,
    ): ApkVerification {
        val file = File(path)
        if (!file.exists() || !file.isFile) {
            throw IllegalArgumentException("APK 文件不存在：$path")
        }
        val sha256 = DshFiles.sha256File(file)
        val archive = DshApk.readArchiveInfo(appContext, file)
        val hashMatches = normalizedSha?.let { it == sha256 }
        val certificateMatches = normalizedCert?.let { expected ->
            archive.signerSha256.any { it.equals(expected, ignoreCase = true) }
        }
        return ApkVerification(
            file = file,
            sha256 = sha256,
            size = file.length(),
            archive = archive,
            hashMatches = hashMatches,
            certificateMatches = certificateMatches,
        )
    }

    private fun verificationToMap(verification: ApkVerification): WritableMap {
        val map = Arguments.createMap()
        map.putString("path", verification.file.absolutePath)
        map.putString("sha256", verification.sha256)
        map.putDouble("size", verification.size.toDouble())
        if (verification.archive.packageName != null) {
            map.putString("packageName", verification.archive.packageName)
        } else {
            map.putNull("packageName")
        }
        if (verification.archive.versionCode != null) {
            map.putDouble("versionCode", verification.archive.versionCode.toDouble())
        } else {
            map.putNull("versionCode")
        }
        if (verification.archive.versionName != null) {
            map.putString("versionName", verification.archive.versionName)
        } else {
            map.putNull("versionName")
        }
        val signers = Arguments.createArray()
        for (signer in verification.archive.signerSha256) signers.pushString(signer)
        map.putArray("signerSha256", signers)
        if (verification.hashMatches != null) {
            map.putBoolean("hashMatches", verification.hashMatches)
        } else {
            map.putNull("hashMatches")
        }
        if (verification.certificateMatches != null) {
            map.putBoolean("certificateMatches", verification.certificateMatches)
        } else {
            map.putNull("certificateMatches")
        }
        return map
    }

    @ReactMethod
    fun verifyApk(options: ReadableMap, promise: Promise) {
        val path = if (options.hasKey("path") && !options.isNull("path")) options.getString("path") else null
        if (path.isNullOrBlank()) {
            promise.reject("E_INVALID", "缺少 apk 路径")
            return
        }
        val expectedShaRaw = if (options.hasKey("expectedSha256") && !options.isNull("expectedSha256")) {
            options.getString("expectedSha256")
        } else {
            null
        }
        val expectedCertRaw = if (options.hasKey("expectedCertSha256") && !options.isNull("expectedCertSha256")) {
            options.getString("expectedCertSha256")
        } else {
            null
        }
        val normalizedSha = if (!expectedShaRaw.isNullOrBlank()) DshFiles.normalizeSha256(expectedShaRaw) else null
        val normalizedCert = if (!expectedCertRaw.isNullOrBlank()) DshFiles.normalizeCertSha256(expectedCertRaw) else null
        if (!expectedShaRaw.isNullOrBlank() && normalizedSha == null) {
            promise.reject("E_INVALID_HASH", "expectedSha256 不是合法的 SHA-256 十六进制值")
            return
        }
        if (!expectedCertRaw.isNullOrBlank() && normalizedCert == null) {
            promise.reject("E_INVALID_CERT", "expectedCertSha256 不是合法的 SHA-256 十六进制值")
            return
        }
        Thread {
            try {
                val verification = verifyApkFile(path, normalizedSha, normalizedCert)
                promise.resolve(verificationToMap(verification))
            } catch (t: Throwable) {
                promise.reject("E_VERIFY", t.message ?: "校验 APK 失败", t)
            }
        }.start()
    }

    @ReactMethod
    fun installApk(options: ReadableMap, promise: Promise) {
        val path = if (options.hasKey("path") && !options.isNull("path")) options.getString("path") else null
        if (path.isNullOrBlank()) {
            promise.reject("E_INVALID", "缺少 apk 路径")
            return
        }
        val expectedShaRaw = if (options.hasKey("expectedSha256") && !options.isNull("expectedSha256")) {
            options.getString("expectedSha256")
        } else {
            null
        }
        val expectedCertRaw = if (options.hasKey("expectedCertSha256") && !options.isNull("expectedCertSha256")) {
            options.getString("expectedCertSha256")
        } else {
            null
        }
        val normalizedSha = if (!expectedShaRaw.isNullOrBlank()) DshFiles.normalizeSha256(expectedShaRaw) else null
        val normalizedCert = if (!expectedCertRaw.isNullOrBlank()) DshFiles.normalizeCertSha256(expectedCertRaw) else null
        if (!expectedShaRaw.isNullOrBlank() && normalizedSha == null) {
            promise.reject("E_INVALID_HASH", "expectedSha256 不是合法的 SHA-256 十六进制值")
            return
        }
        if (!expectedCertRaw.isNullOrBlank() && normalizedCert == null) {
            promise.reject("E_INVALID_CERT", "expectedCertSha256 不是合法的 SHA-256 十六进制值")
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !appContext.packageManager.canRequestPackageInstalls()
        ) {
            promise.reject("E_UNKNOWN_SOURCES", "未允许安装未知来源应用，请先到系统设置中开启")
            return
        }
        Thread {
            try {
                val verification = verifyApkFile(path, normalizedSha, normalizedCert)
                if (normalizedSha != null && verification.hashMatches != true) {
                    promise.reject(
                        "E_HASH_MISMATCH",
                        "APK SHA-256 校验失败：期望 $normalizedSha，实际 ${verification.sha256}",
                    )
                    return@Thread
                }
                if (normalizedCert != null && verification.certificateMatches != true) {
                    promise.reject(
                        "E_CERT_MISMATCH",
                        "APK 签名证书指纹不匹配：期望 $normalizedCert，实际 ${verification.archive.signerSha256.joinToString(",")}",
                    )
                    return@Thread
                }
                val archivePackage = verification.archive.packageName
                if (archivePackage != null && archivePackage != appContext.packageName) {
                    promise.reject(
                        "E_PACKAGE_MISMATCH",
                        "APK 包名不匹配：期望 ${appContext.packageName}，实际 $archivePackage",
                    )
                    return@Thread
                }
                val uri = DshFiles.fileProviderUri(appContext, verification.file)
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    clipData = ClipData.newRawUri("apk", uri)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                UiThreadUtil.runOnUiThread {
                    try {
                        appContext.startActivity(intent)
                        val result = Arguments.createMap().apply {
                            putBoolean("started", true)
                            putString("packageName", archivePackage ?: appContext.packageName)
                        }
                        promise.resolve(result)
                    } catch (t: Throwable) {
                        promise.reject("E_INSTALL", t.message ?: "无法启动系统安装器", t)
                    }
                }
            } catch (t: Throwable) {
                promise.reject("E_INSTALL", t.message ?: "安装 APK 失败", t)
            }
        }.start()
    }

    // ---------------------------------------------------------------------
    // 工具
    // ---------------------------------------------------------------------

    private fun readableMapToJson(map: ReadableMap?): JSONObject? {
        if (map == null) return null
        val obj = JSONObject()
        val iterator = map.keySetIterator()
        while (iterator.hasNextKey()) {
            val key = iterator.nextKey()
            when (map.getType(key)) {
                ReadableType.String -> obj.put(key, map.getString(key))
                ReadableType.Number -> obj.put(key, map.getDouble(key))
                ReadableType.Boolean -> obj.put(key, map.getBoolean(key))
                ReadableType.Null -> obj.put(key, JSONObject.NULL)
                else -> {
                }
            }
        }
        return obj
    }
}
