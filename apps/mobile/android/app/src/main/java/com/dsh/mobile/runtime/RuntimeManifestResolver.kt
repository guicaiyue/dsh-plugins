package com.dsh.mobile.runtime

import android.content.res.AssetManager
import android.os.Build
import org.json.JSONObject

/**
 * APK 内 runtime 资产清单（`assets/runtime/<target-id>/runtime.json`）。
 *
 * 目标（target）选择顺序：
 *  1. `assets/runtime/index.json`（可选，构建脚本生成）里的 abi → target-id 映射；
 *  2. 目录名/清单里的 abi 与设备主 ABI 匹配（`x86_64`→`android-x86_64-dev`，`arm64-v8a`→`android-arm64`）；
 *  3. 只有一个候选目录时直接用它；
 *  4. 否则报 `E_RUNTIME_NOT_PACKAGED`，并把找到的目录列进错误信息。
 *
 * 没有 runtime.json 但目录里有 `rootfs.tar(.zst)` 时按“开发态资产”接受，
 * 哈希缺失只记警告（不跳过显式给出的哈希校验）。
 */
data class RuntimeManifest(
    val targetId: String,
    val assetDir: String,
    val rootfsAsset: String,
    val rootfsSha256: String?,
    val rootfsSize: Long?,
    val compression: String,
    val engineVersion: String,
    val nodeVersion: String?,
    val pnpmVersion: String?,
    val prootVersion: String?,
    val abi: String?,
    val warnings: List<String>,
) {
    val requiresZstd: Boolean get() = compression == "zstd"
    val manifestAsset: String get() = "$assetDir/runtime.json"
}

object RuntimeManifestResolver {

    private const val ASSET_ROOT = "runtime"
    private const val INDEX_ASSET = "$ASSET_ROOT/index.json"

    private data class Candidate(
        val dir: String,
        val manifest: JSONObject?,
        val rootfsAsset: String,
        val compression: String,
        val abi: String?,
    )

    fun resolve(assets: AssetManager): RuntimeManifest {
        val warnings = ArrayList<String>()
        val dirs = listAssetDirs(assets)
        if (dirs.isEmpty()) {
            throw RuntimeFailure(
                RuntimeErrorCodes.NOT_PACKAGED,
                "APK 内没有本机运行时资产（assets/$ASSET_ROOT/<target-id>/rootfs.tar.zst）。" +
                    "当前 APK 仍是远程模式；先运行 apps/mobile/runtime/build/build-runtime.sh 生成资产再打包。",
            )
        }
        val indexMapping = readIndex(assets, warnings)
        val candidates = dirs.mapNotNull { dir -> readCandidate(assets, dir) }
        if (candidates.isEmpty()) {
            throw RuntimeFailure(
                RuntimeErrorCodes.NOT_PACKAGED,
                "assets/$ASSET_ROOT 下有目录（${dirs.joinToString(", ")}），但都没有可用的 rootfs 归档。",
            )
        }

        val deviceAbi = primaryAbi()
        val preferred = indexMapping[deviceAbi] ?: indexMapping["default"]
        var chosen: Candidate? = null
        if (preferred != null) {
            chosen = candidates.firstOrNull { it.dir == preferred }
            if (chosen == null) {
                warnings.add("index.json 指向不存在的 target：$preferred")
            }
        }
        if (chosen == null) {
            chosen = candidates.firstOrNull { abiMatches(it, deviceAbi) }
        }
        if (chosen == null && candidates.size == 1) {
            chosen = candidates.first()
            warnings.add("唯一的 runtime target 与设备 ABI（$deviceAbi）不匹配，按唯一候选启动")
        }
        if (chosen == null) {
            val found = candidates.joinToString(", ") { "${it.dir}(abi=${it.abi ?: "?"})" }
            throw RuntimeFailure(
                RuntimeErrorCodes.NOT_PACKAGED,
                "没有与设备 ABI（$deviceAbi）匹配的 runtime target；已打包：$found",
            )
        }

        val manifest = chosen.manifest
        val rootfsObject = manifest?.optJSONObject("rootfs")
        val engineObject = manifest?.optJSONObject("engine")
        val nodeObject = manifest?.optJSONObject("node")
        val pnpmObject = manifest?.optJSONObject("pnpm")
        val prootObject = manifest?.optJSONObject("proot")
        val targetObject = manifest?.optJSONObject("target")

        val version = engineObject.stringOrNull("version")
            ?: manifest.stringOrNull("version")
            ?: manifest.stringOrNull("engineVersion")
            ?: chosen.dir
        if (engineObject == null && manifest != null) {
            warnings.add("runtime.json 缺少 engine.version，回退到 ${chosen.dir}")
        }
        if (manifest == null) {
            warnings.add("runtime.json 缺失，按开发态资产处理（不做版本校验）")
        }

        val sha256 = normalizeSha(
            rootfsObject.stringOrNull("sha256")
                ?: manifest.stringOrNull("rootfsSha256")
                ?: manifest.stringOrNull("sha256"),
        )
        val size = rootfsObject.longOrNull("size") ?: manifest.longOrNull("size") ?: manifest.longOrNull("rootfsSize")
        if (sha256 == null) warnings.add("runtime.json 未声明 rootfs sha256，跳过完整性校验")

        return RuntimeManifest(
            targetId = chosen.dir,
            assetDir = "$ASSET_ROOT/${chosen.dir}",
            rootfsAsset = "$ASSET_ROOT/${chosen.dir}/${chosen.rootfsAsset}",
            rootfsSha256 = sha256,
            rootfsSize = size,
            compression = chosen.compression,
            engineVersion = version,
            nodeVersion = nodeObject.stringOrNull("version") ?: manifest.stringOrNull("nodeVersion"),
            pnpmVersion = pnpmObject.stringOrNull("version") ?: manifest.stringOrNull("pnpmVersion"),
            prootVersion = prootObject.stringOrNull("version") ?: manifest.stringOrNull("prootVersion"),
            abi = chosen.abi ?: targetObject.stringOrNull("abi"),
            warnings = warnings,
        )
    }

    // ------------------------------------------------------------------
    // 资产发现
    // ------------------------------------------------------------------

    private fun listAssetDirs(assets: AssetManager): List<String> = try {
        (assets.list(ASSET_ROOT) ?: emptyArray())
            .filter { name -> !name.endsWith(".json") }
            .filter { name -> (assets.list("$ASSET_ROOT/$name")?.isNotEmpty() == true) }
            .sorted()
    } catch (_: Throwable) {
        emptyList()
    }

    private fun readCandidate(assets: AssetManager, dir: String): Candidate? {
        val manifest = readJson(assets, "$ASSET_ROOT/$dir/runtime.json")
        val declared = manifest?.optJSONObject("rootfs").stringOrNull("file")
            ?: manifest?.stringOrNull("rootfsFile")
        val files = try {
            assets.list("$ASSET_ROOT/$dir")?.toList() ?: emptyList()
        } catch (_: Throwable) {
            emptyList()
        }
        val rootfsAsset = pickRootfsAsset(files, declared) ?: return null
        val compression = resolveCompression(manifest, rootfsAsset)
        val abi = manifest?.optJSONObject("target").stringOrNull("abi")
            ?: manifest?.stringOrNull("abi")
            ?: abiFromId(dir)
        return Candidate(dir, manifest, rootfsAsset, compression, abi)
    }

    private fun pickRootfsAsset(files: List<String>, declared: String?): String? {
        if (declared != null && files.contains(declared)) return declared
        if (files.contains("rootfs.tar.zst")) return "rootfs.tar.zst"
        if (files.contains("rootfs.tar")) return "rootfs.tar"
        return files
            .filter { it.startsWith("rootfs") && it.contains(".tar") }
            .sortedBy { if (it.endsWith(".zst")) 0 else 1 }
            .firstOrNull()
    }

    private fun resolveCompression(manifest: JSONObject?, rootfsAsset: String): String {
        val declared = manifest?.optJSONObject("rootfs").stringOrNull("compression")
            ?: manifest?.stringOrNull("compression")
        if (declared != null) return declared.lowercase()
        return if (rootfsAsset.endsWith(".zst")) "zstd" else "none"
    }

    private fun readJson(assets: AssetManager, path: String): JSONObject? = try {
        assets.open(path).use { stream ->
            JSONObject(stream.readBytes().toString(Charsets.UTF_8))
        }
    } catch (_: Throwable) {
        null
    }

    private fun readIndex(assets: AssetManager, warnings: MutableList<String>): Map<String, String> {
        val json = readJson(assets, INDEX_ASSET) ?: return emptyMap()
        val mapping = LinkedHashMap<String, String>()
        val nested = json.optJSONObject("abi") ?: json.optJSONObject("targets") ?: json.optJSONObject("byAbi")
        val source = nested ?: json
        val keys = source.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            val value = source.optString(key, "")
            if (key.isBlank() || value.isBlank()) continue
            mapping[key.trim().lowercase()] = value.trim()
        }
        json.optString("default", "").takeIf { it.isNotBlank() }?.let {
            mapping["default"] = it.trim()
        }
        if (mapping.isEmpty()) warnings.add("assets/$INDEX_ASSET 存在但没有可用的 abi → target 映射")
        return mapping
    }

    // ------------------------------------------------------------------
    // ABI 匹配
    // ------------------------------------------------------------------

    private fun primaryAbi(): String {
        val abis = Build.SUPPORTED_ABIS
        return if (abis.isNotEmpty()) abis[0] else "unknown"
    }

    private fun abiFromId(targetId: String): String? {
        val id = targetId.lowercase()
        return when {
            id.contains("x86_64") || id.contains("x86-64") || id.contains("amd64") -> "x86_64"
            id.contains("arm64") || id.contains("aarch64") -> "arm64-v8a"
            id.contains("armv7") || id.contains("armhf") -> "armeabi-v7a"
            id.contains("x86") -> "x86"
            else -> null
        }
    }

    private fun abiMatches(candidate: Candidate, deviceAbi: String): Boolean {
        val normalizedDevice = normalizeAbi(deviceAbi)
        val candidateAbi = candidate.abi?.let(::normalizeAbi) ?: abiFromId(candidate.dir)?.let(::normalizeAbi)
        if (candidateAbi == null) return false
        return candidateAbi == normalizedDevice
    }

    private fun normalizeAbi(abi: String): String {
        val value = abi.trim().lowercase()
        return when {
            value.contains("x86_64") || value.contains("amd64") || value == "x64" -> "x86_64"
            value.contains("arm64") || value.contains("aarch64") -> "arm64"
            value.contains("armeabi-v7a") || value.contains("armv7") || value.contains("armhf") -> "armv7"
            value == "x86" -> "x86"
            else -> value
        }
    }

    private fun normalizeSha(value: String?): String? {
        if (value == null) return null
        val cleaned = value.trim().lowercase().removePrefix("sha256:").removePrefix("0x").replace(":", "")
        return if (cleaned.matches(Regex("^[0-9a-f]{64}$"))) cleaned else null
    }
}

// ----------------------------------------------------------------------
// org.json 宽容读取（缺失/类型不符返回 null，不抛异常）
// ----------------------------------------------------------------------

private fun JSONObject?.stringOrNull(key: String): String? {
    val obj = this ?: return null
    if (!obj.has(key) || obj.isNull(key)) return null
    return obj.optString(key, "").takeIf { it.isNotBlank() }
}

private fun JSONObject?.longOrNull(key: String): Long? {
    val obj = this ?: return null
    if (!obj.has(key) || obj.isNull(key)) return null
    val value = obj.optLong(key, -1L)
    return if (value > 0) value else null
}
