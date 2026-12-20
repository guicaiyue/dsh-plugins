package com.dsh.mobile

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.util.Locale

class DshCancelledException : Exception("cancelled")

data class SavedDownload(
    val uri: String,
    val path: String?,
    val fileName: String,
    val mimeType: String,
    val bytes: Long,
)

object DshFiles {
    fun sanitizeFileName(name: String?, fallback: String = "download.bin"): String {
        val cleaned = (name ?: "").replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_")
            .trim()
            .trim('.')
        return cleaned.ifBlank { fallback }.take(180)
    }

    fun hex(bytes: ByteArray): String =
        bytes.joinToString("") { String.format(Locale.US, "%02x", it) }

    fun sha256File(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                digest.update(buffer, 0, read)
            }
        }
        return hex(digest.digest())
    }

    fun normalizeSha256(value: String?): String? {
        if (value == null) return null
        val cleaned = value.trim().lowercase(Locale.US)
            .removePrefix("sha256:")
            .removePrefix("0x")
            .replace(":", "")
            .replace(" ", "")
        return if (cleaned.matches(Regex("^[0-9a-f]{64}$"))) cleaned else null
    }

    fun normalizeCertSha256(value: String?): String? = normalizeSha256(value)

    fun fileProviderUri(context: Context, file: File): Uri =
        FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)

    fun copyStream(
        input: InputStream,
        output: OutputStream,
        totalBytes: Long = -1L,
        onProgress: ((Long) -> Unit)? = null,
        isCancelled: (() -> Boolean)? = null,
    ): Long {
        val buffer = ByteArray(64 * 1024)
        var total = 0L
        var lastEmit = 0L
        while (true) {
            if (isCancelled?.invoke() == true) throw DshCancelledException()
            val read = input.read(buffer)
            if (read < 0) break
            output.write(buffer, 0, read)
            total += read
            val now = System.currentTimeMillis()
            if (onProgress != null && (now - lastEmit >= 150L || (totalBytes > 0 && total >= totalBytes))) {
                lastEmit = now
                onProgress(total)
            }
        }
        output.flush()
        onProgress?.invoke(total)
        return total
    }

    private fun uniqueFile(dir: File, name: String): File {
        var candidate = File(dir, name)
        if (!candidate.exists()) return candidate
        val dot = name.lastIndexOf('.')
        val base = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var index = 1
        while (candidate.exists() && index < 1000) {
            candidate = File(dir, "$base ($index)$ext")
            index++
        }
        return candidate
    }

    private fun mediaStoreNameExists(context: Context, displayName: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        return try {
            val relativePath = Environment.DIRECTORY_DOWNLOADS + "/"
            val selection = "${MediaStore.Downloads.DISPLAY_NAME} = ? AND ${MediaStore.Downloads.RELATIVE_PATH} = ?"
            context.contentResolver.query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                arrayOf(MediaStore.Downloads._ID),
                selection,
                arrayOf(displayName, relativePath),
                null,
            )?.use { cursor -> cursor.count > 0 } ?: false
        } catch (_: Throwable) {
            false
        }
    }

    private fun uniqueMediaStoreName(context: Context, desired: String): String {
        var candidate = desired
        if (!mediaStoreNameExists(context, candidate)) return candidate
        val dot = desired.lastIndexOf('.')
        val base = if (dot > 0) desired.substring(0, dot) else desired
        val ext = if (dot > 0) desired.substring(dot) else ""
        var index = 1
        while (index < 1000 && mediaStoreNameExists(context, candidate)) {
            candidate = "$base ($index)$ext"
            index++
        }
        return candidate
    }

    /**
     * 把 open() 提供的输入流保存到系统「下载」目录：
     * - API 29+ 走 MediaStore（无需存储权限）
     * - API <= 28 写公共 Downloads 目录（调用方需先拿到 WRITE_EXTERNAL_STORAGE）
     */
    fun saveStreamToDownloads(
        context: Context,
        desiredName: String,
        mimeType: String,
        totalBytes: Long,
        onProgress: ((Long) -> Unit)?,
        isCancelled: (() -> Boolean)?,
        open: () -> InputStream?,
    ): SavedDownload {
        val safeName = sanitizeFileName(desiredName, "download.bin")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = context.contentResolver
            val fileName = uniqueMediaStoreName(context, safeName)
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                put(MediaStore.Downloads.MIME_TYPE, mimeType)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("无法在下载目录创建文件")
            try {
                val bytes = open().use { input ->
                    if (input == null) throw IllegalStateException("无法读取来源文件")
                    resolver.openOutputStream(uri, "w")?.use { output ->
                        copyStream(input, output, totalBytes, onProgress, isCancelled)
                    } ?: throw IllegalStateException("无法写入下载目录")
                }
                val done = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
                resolver.update(uri, done, null, null)
                return SavedDownload(uri.toString(), null, fileName, mimeType, bytes)
            } catch (t: Throwable) {
                try {
                    resolver.delete(uri, null, null)
                } catch (_: Throwable) {
                }
                throw t
            }
        }

        @Suppress("DEPRECATION")
        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        if (!dir.exists() && !dir.mkdirs()) {
            throw IllegalStateException("无法创建下载目录")
        }
        val target = uniqueFile(dir, safeName)
        try {
            val bytes = open().use { input ->
                if (input == null) throw IllegalStateException("无法读取来源文件")
                target.outputStream().use { output ->
                    copyStream(input, output, totalBytes, onProgress, isCancelled)
                }
            }
            try {
                MediaScannerConnection.scanFile(
                    context,
                    arrayOf(target.absolutePath),
                    arrayOf(mimeType),
                    null,
                )
            } catch (_: Throwable) {
            }
            return SavedDownload(
                uri = Uri.fromFile(target).toString(),
                path = target.absolutePath,
                fileName = target.name,
                mimeType = mimeType,
                bytes = bytes,
            )
        } catch (t: Throwable) {
            target.delete()
            throw t
        }
    }
}
