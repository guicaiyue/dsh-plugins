package com.dsh.mobile.runtime

import android.content.Context
import android.content.res.AssetManager
import com.dsh.mobile.DshFiles
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.Locale
import kotlin.math.exp

/**
 * rootfs 安装器：校验 → 解包 → 落 `.complete` 标记。
 *
 * 目录约定：
 *  - `files/runtime/<target-id>/rootfs`（解包结果，PRoot 的 `-r`）
 *  - `files/runtime/<target-id>/.complete`（版本 + sha256 + 安装时间）
 *  - `files/dsh-home`（用户数据，**安装和 wipe 都不动它**）
 *  - `cache/runtime/…`（压缩包里复制出来的临时归档，装完即删）
 *
 * 支持两种资产：`rootfs.tar.zst`（需要 jniLibs 里的 zstd）与 `rootfs.tar`（纯 Kotlin 解包）。
 */
class RuntimeInstaller(
    private val context: Context,
    private val onProgress: (phase: String, overall: Double, message: String?) -> Unit,
) {

    private companion object {
        const val MARKER = ".complete"
        const val INSTALL_ROOT = "runtime"
        const val STAGING_DIR = "runtime"
        const val SHARED_HOME = "dsh-home"

        fun sanitize(targetId: String): String =
            targetId.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "target" }

        fun deleteRecursively(file: File) {
            try {
                if (file.exists()) file.deleteRecursively()
            } catch (_: Throwable) {
                // 清理失败不阻断主流程。
            }
        }
    }

    private val assets: AssetManager get() = context.assets

    fun installRoot(): File = File(context.filesDir, INSTALL_ROOT)

    fun installDir(targetId: String): File = File(installRoot(), sanitize(targetId))

    fun rootfsDir(targetId: String): File = File(installDir(targetId), "rootfs")

    /** 用户数据目录，安装/升级/wipe 都保留。 */
    fun dshHomeDir(): File = File(context.filesDir, SHARED_HOME)

    fun ensureDshHome(): File = dshHomeDir().apply { if (!isDirectory) mkdirs() }

    fun isInstalled(manifest: RuntimeManifest): Boolean {
        val dir = installDir(manifest.targetId)
        val rootfs = File(dir, "rootfs")
        if (!rootfs.isDirectory || (rootfs.list()?.isEmpty() != false)) return false
        val marker = File(dir, MARKER)
        if (!marker.isFile) return false
        val json = try {
            JSONObject(marker.readText())
        } catch (_: Throwable) {
            return false
        }
        val version = json.optString("version", "")
        if (version != manifest.engineVersion) return false
        val expectedSha = manifest.rootfsSha256
        if (expectedSha != null) {
            val installedSha = json.optString("rootfsSha256", "")
            if (installedSha != expectedSha) return false
        }
        return true
    }

    fun ensureInstalled(manifest: RuntimeManifest) {
        ensureDshHome()
        if (isInstalled(manifest)) {
            onProgress("complete", 1.0, "运行时已就绪（${manifest.engineVersion}）")
            return
        }
        val dir = installDir(manifest.targetId)
        if (!dir.isDirectory && !dir.mkdirs()) {
            throw RuntimeFailure(RuntimeErrorCodes.INSTALL, "无法创建运行时目录：${dir.absolutePath}")
        }
        // A reinstall has to fit the new rootfs next to the old one otherwise:
        // on a small device data partition the extraction runs out of space
        // before commit. The previous rootfs is disposable (dsh-home is kept).
        deleteRecursively(File(dir, "rootfs"))
        deleteRecursively(File(dir, MARKER))
        val staging = File(dir, "rootfs.tmp")
        deleteRecursively(staging)
        if (!staging.mkdirs()) {
            throw RuntimeFailure(RuntimeErrorCodes.INSTALL, "无法创建解包临时目录：${staging.absolutePath}")
        }
        try {
            when (manifest.compression) {
                "zstd" -> installFromZstd(manifest, staging)
                else -> installFromPlainTar(manifest, staging)
            }
            commit(manifest, staging)
        } catch (failure: RuntimeFailure) {
            deleteRecursively(staging)
            throw failure
        } catch (error: Throwable) {
            deleteRecursively(staging)
            throw RuntimeFailure(
                RuntimeErrorCodes.INSTALL,
                "安装运行时失败：${error.message ?: error.javaClass.simpleName}",
                error,
            )
        }
    }

    // ------------------------------------------------------------------
    // 两条安装路径
    // ------------------------------------------------------------------

    private fun installFromZstd(manifest: RuntimeManifest, staging: File) {
        val staged = stagedArchive(manifest)
        staged.parentFile?.mkdirs()
        onProgress("copy", 0.04, "复制 rootfs 归档")
        val actualSha = copyAssetWithHash(manifest, staged)
        verifySha(manifest, actualSha)
        onProgress("extract", 0.40, "解压 rootfs（zstd）")
        val extractor = TarExtractor(staging) { entries, _ -> onProgress("extract", extractProgress(entries), null) }
        try {
            ZstdBinary.decompress(context, staged) { stream -> extractor.extract(stream) }
        } finally {
            deleteRecursively(staged)
        }
    }

    private fun installFromPlainTar(manifest: RuntimeManifest, staging: File) {
        val expected = manifest.rootfsSha256
        if (expected != null) {
            onProgress("verify", 0.02, "校验 rootfs 完整性")
            val actual = hashAsset(manifest.rootfsAsset)
            if (actual != expected) {
                throw RuntimeFailure(
                    RuntimeErrorCodes.INSTALL,
                    "rootfs SHA-256 校验失败：期望 $expected，实际 $actual",
                )
            }
            onProgress("verify", 0.38, null)
        }
        onProgress("extract", 0.40, "解包 rootfs（tar）")
        val extractor = TarExtractor(staging) { entries, _ -> onProgress("extract", extractProgress(entries), null) }
        assets.open(manifest.rootfsAsset).use { stream -> extractor.extract(stream) }
    }

    private fun commit(manifest: RuntimeManifest, staging: File) {
        val dir = installDir(manifest.targetId)
        val rootfs = File(dir, "rootfs")
        deleteRecursively(rootfs)
        if (!staging.renameTo(rootfs)) {
            // 极少数情况下 rename 会失败（跨挂载点）：复制一次再删。
            try {
                staging.copyRecursively(rootfs, overwrite = true)
                deleteRecursively(staging)
            } catch (error: Throwable) {
                deleteRecursively(rootfs)
                throw RuntimeFailure(
                    RuntimeErrorCodes.INSTALL,
                    "无法把解包结果落到 ${rootfs.absolutePath}：${error.message}",
                    error,
                )
            }
        }
        val marker = JSONObject().apply {
            put("targetId", manifest.targetId)
            put("version", manifest.engineVersion)
            if (manifest.rootfsSha256 != null) {
                put("rootfsSha256", manifest.rootfsSha256)
            } else {
                put("rootfsSha256", JSONObject.NULL)
            }
            if (manifest.rootfsSize != null) put("size", manifest.rootfsSize) else put("size", JSONObject.NULL)
            put("installedAt", System.currentTimeMillis())
        }
        File(dir, MARKER).writeText(marker.toString())
        onProgress("complete", 1.0, "运行时安装完成（${manifest.engineVersion}）")
    }

    // ------------------------------------------------------------------
    // 校验 / 复制
    // ------------------------------------------------------------------

    private fun stagedArchive(manifest: RuntimeManifest): File {
        val suffix = manifest.rootfsSha256?.take(12) ?: "local"
        return File(File(context.cacheDir, STAGING_DIR), "${sanitize(manifest.targetId)}-$suffix.tar.zst")
    }

    private fun copyAssetWithHash(manifest: RuntimeManifest, target: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val expectedTotal = manifest.rootfsSize ?: assetSize(manifest.rootfsAsset)
        var copied = 0L
        assets.open(manifest.rootfsAsset).use { input ->
            FileOutputStream(target).use { output ->
                val buffer = ByteArray(256 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    output.write(buffer, 0, read)
                    digest.update(buffer, 0, read)
                    copied += read
                    if (expectedTotal != null && expectedTotal > 0) {
                        onProgress("copy", 0.04 + 0.34 * (copied.toDouble() / expectedTotal).coerceIn(0.0, 1.0), null)
                    }
                }
                output.flush()
            }
        }
        if (expectedTotal != null && expectedTotal > 0 && copied != expectedTotal) {
            throw RuntimeFailure(
                RuntimeErrorCodes.INSTALL,
                "rootfs 归档大小不符：清单声明 $expectedTotal 字节，实际复制 $copied 字节",
            )
        }
        return DshFiles.hex(digest.digest())
    }

    private fun hashAsset(asset: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val expected = assetSize(asset)
        var total = 0L
        assets.open(asset).use { input ->
            val buffer = ByteArray(256 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                digest.update(buffer, 0, read)
                total += read
                if (expected != null && expected > 0) {
                    onProgress("verify", 0.02 + 0.34 * (total.toDouble() / expected).coerceIn(0.0, 1.0), null)
                }
            }
        }
        return DshFiles.hex(digest.digest())
    }

    private fun verifySha(manifest: RuntimeManifest, actual: String) {
        val expected = manifest.rootfsSha256
        onProgress("verify", 0.38, null)
        if (expected != null && expected != actual) {
            throw RuntimeFailure(
                RuntimeErrorCodes.INSTALL,
                "rootfs SHA-256 校验失败：期望 $expected，实际 $actual",
            )
        }
    }

    /** 未压缩资产能拿到长度；APK 内被二次压缩或不存在时返回 null。 */
    private fun assetSize(asset: String): Long? {
        if (asset.isEmpty()) return null
        return try {
            assets.openFd(asset).use { descriptor -> descriptor.length }
        } catch (_: Throwable) {
            null
        }
    }

    // ------------------------------------------------------------------
    // 进度 / 清理
    // ------------------------------------------------------------------

    private fun extractProgress(entries: Int): Double {
        // 归档条目数未知长度时用渐近曲线：0.40 → 0.97，单调且不会“卡在 99%”。
        val fraction = 1.0 - exp(-entries.toDouble() / 2500.0)
        return (0.40 + 0.57 * fraction).coerceAtMost(0.97)
    }

    fun clearStagedAssets() {
        deleteRecursively(File(context.cacheDir, STAGING_DIR))
    }

    /** 删除已安装的 rootfs 与临时归档；保留 `files/dsh-home`（用户数据）。 */
    fun wipe(): Boolean {
        clearStagedAssets()
        val root = installRoot()
        deleteRecursively(root)
        val leftovers = root.exists()
        if (leftovers) {
            throw RuntimeFailure(
                RuntimeErrorCodes.WIPE,
                "无法删除运行时目录：${root.absolutePath}",
            )
        }
        return true
    }

    /** 供诊断使用：已安装的 target-id 列表。 */
    fun installedTargets(): List<String> =
        installRoot().listFiles()?.filter { it.isDirectory }?.map { it.name.lowercase(Locale.US) } ?: emptyList()
}
