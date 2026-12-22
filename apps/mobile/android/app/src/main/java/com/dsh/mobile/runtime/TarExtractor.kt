package com.dsh.mobile.runtime

import android.system.Os
import android.system.OsConstants
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream

/**
 * 最小、无外部依赖的 tar 解包器（USTAR + GNU long name + PAX 头）。
 *
 * 为什么要自己写：Android 设备上默认没有 `tar`/`zstd` 可执行文件，rootfs 是
 * x86_64/arm64 的 Linux 用户态，不能借助宿主工具解包；`java.nio.file` 也需要
 * API 26（minSdk 24），所以这里只用 `java.io` + `android.system.Os`。
 *
 * 安全约束（防止 tar 路径穿越逃出安装目录）：
 *  - 归档内路径必须是相对路径，`..` 段直接拒绝；
 *  - 路径解析在 rootfs 内部完成：绝对符号链接重新锚定到 rootfs 根，
 *    相对符号链接按其所在目录解析，展开层数有上限；
 *  - 每个最终路径都做 canonical 校验，逃出 [root] 立即失败。
 *
 * 由于 PRoot 在设备上直接 exec 宿主机上的 rootfs 文件，这里会还原 tar 头里的 mode
 * （尤其是可执行位），否则 `/usr/local/bin/dsh`、`/usr/bin/node` 会不可执行。
 */
class TarExtractor(
    private val root: File,
    private val onProgress: ((entries: Int, bytes: Long) -> Unit)? = null,
) {

    data class Stats(
        val files: Int,
        val directories: Int,
        val symlinks: Int,
        val hardLinks: Int,
        val skipped: Int,
        val bytes: Long,
    )

    private companion object {
        const val BLOCK = 512
        const val MAX_SYMLINK_EXPANSIONS = 128
        const val MAX_RESOLVE_STEPS = 8192
        const val DEFAULT_FILE_MODE = 0b110_100_100 // 0644
        const val DEFAULT_DIR_MODE = 0b111_101_101 // 0755

        fun ustarString(bytes: ByteArray, offset: Int, length: Int): String {
            var end = offset
            val limit = offset + length
            while (end < limit && bytes[end] != 0.toByte()) end++
            return String(bytes, offset, end - offset, Charsets.UTF_8)
        }

        fun ustarOctal(bytes: ByteArray, offset: Int, length: Int): Long {
            var i = offset
            val limit = offset + length
            while (i < limit && (bytes[i] == ' '.code.toByte() || bytes[i] == 0.toByte())) i++
            // GNU base-256 扩展大小（高位标记）。
            if (i < limit && (bytes[i].toInt() and 0x80) != 0) {
                var value = 0L
                var j = i + 1
                while (j < limit) {
                    value = (value shl 8) or (bytes[j].toLong() and 0xFF)
                    j++
                }
                return value
            }
            var value = 0L
            while (i < limit) {
                val b = bytes[i].toInt()
                if (b < 0x30 || b > 0x37) break
                value = value * 8 + (b - 0x30)
                i++
            }
            return value
        }
    }

    private var entries = 0
    private var bytesWritten = 0L
    private var files = 0
    private var directories = 0
    private var symlinks = 0
    private var hardLinks = 0
    private var skipped = 0

    private val rootCanonical: String = root.canonicalPath

    /**
     * 目录权限延后到解包结束再设置：rootfs 里有 0555 之类的只读目录，
     * 若先 chmod 再往里写文件，非 root 的应用进程会写入失败。
     */
    private val deferredDirModes = ArrayList<Pair<File, Long>>()

    fun extract(input: InputStream): Stats {
        if (!root.isDirectory && !root.mkdirs()) {
            throw RuntimeFailure(
                RuntimeErrorCodes.EXTRACT,
                "无法创建 rootfs 目录：${root.absolutePath}",
            )
        }
        var pendingLongName: String? = null
        var pendingLongLink: String? = null
        var pendingPaxPath: String? = null
        var pendingPaxLink: String? = null

        val header = ByteArray(BLOCK)
        while (true) {
            val read = readFully(input, header, BLOCK)
            if (read == 0) break
            if (read < BLOCK) {
                throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "rootfs 归档被截断（tar 头不足 512 字节）")
            }
            if (isZeroBlock(header)) {
                // 归档结尾通常是两个全零块；容忍尾部缺失，直接结束。
                break
            }
            val typeflag = header[156].toInt().toChar()
            val size = ustarOctal(header, 124, 12)
            val mode = ustarOctal(header, 100, 8)
            val rawName = ustarString(header, 0, 100)
            val prefix = ustarString(header, 345, 155)
            var name = if (prefix.isNotEmpty()) "$prefix/$rawName" else rawName
            var linkName = ustarString(header, 157, 100)

            when (typeflag) {
                'L' -> {
                    pendingLongName = readMetaText(input, size)
                    skipPadding(input, size)
                    continue
                }
                'K' -> {
                    pendingLongLink = readMetaText(input, size)
                    skipPadding(input, size)
                    continue
                }
                'x', 'g' -> {
                    val body = readMetaText(input, size)
                    skipPadding(input, size)
                    // 'x' 的 path/linkpath 只作用于紧随其后的条目；'g' 是全局头，这里忽略扩展字段。
                    if (typeflag == 'x') {
                        val parsed = parsePax(body)
                        parsed["path"]?.let { pendingPaxPath = it }
                        parsed["linkpath"]?.let { pendingPaxLink = it }
                    }
                    continue
                }
                else -> {
                    pendingLongName?.let { name = it }
                    pendingLongLink?.let { linkName = it }
                    pendingPaxPath?.let { name = it }
                    pendingPaxLink?.let { linkName = it }
                    pendingLongName = null
                    pendingLongLink = null
                    pendingPaxPath = null
                    pendingPaxLink = null
                }
            }

            val parts = safeParts(name)
            entries++
            if (parts.isEmpty()) {
                // tar 里常见的根目录自身条目（"./"，debootstrap/docker export 都会产生）：
                // 不重要，跳过数据块保持流位置即可。
                skipEntry(input, size)
                skipPadding(input, size)
                onProgress?.invoke(entries, bytesWritten)
                continue
            }
            try {
                when (typeflag) {
                    '0', '\u0000', '7' -> writeFile(input, parts, size, mode)
                    '5' -> makeDirectory(parts, mode)
                    '2' -> makeSymlink(parts, linkName)
                    '1' -> makeHardLink(parts, linkName, mode)
                    else -> skipEntry(input, size)
                }
            } catch (failure: RuntimeFailure) {
                throw failure
            } catch (error: Throwable) {
                throw RuntimeFailure(
                    RuntimeErrorCodes.EXTRACT,
                    "解包失败（$name）：${error.message ?: error.javaClass.simpleName}",
                    error,
                )
            }
            if (typeflag != '0' && typeflag != '\u0000' && typeflag != '7') {
                // 非普通文件条目没有数据块，但仍需跳过（通常是 0）。
                skipPadding(input, size)
            }
            onProgress?.invoke(entries, bytesWritten)
        }
        applyDeferredDirectoryModes()
        onProgress?.invoke(entries, bytesWritten)
        return Stats(files, directories, symlinks, hardLinks, skipped, bytesWritten)
    }

    // ------------------------------------------------------------------
    // 条目写盘
    // ------------------------------------------------------------------

    private fun writeFile(input: InputStream, parts: List<String>, size: Long, mode: Long) {
        val parent = resolveDirectory(parts.dropLast(1))
        if (!parent.isDirectory && !parent.mkdirs()) {
            throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "无法创建目录：${parent.absolutePath}")
        }
        val target = File(parent, parts.last())
        if (existsNoFollow(target)) removeNoFollow(target)
        val buffer = ByteArray(64 * 1024)
        var remaining = size
        FileOutputStream(target).use { fileOut ->
            BufferedOutputStream(fileOut, 64 * 1024).use { out ->
                while (remaining > 0) {
                    val chunk = minOf(remaining, buffer.size.toLong()).toInt()
                    val read = input.read(buffer, 0, chunk)
                    if (read < 0) {
                        throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "rootfs 归档在文件数据中间被截断")
                    }
                    out.write(buffer, 0, read)
                    remaining -= read
                    bytesWritten += read
                }
            }
        }
        skipPadding(input, size)
        applyMode(target, if (mode == 0L) DEFAULT_FILE_MODE.toLong() else mode, isDirectory = false)
        files++
    }

    private fun makeDirectory(parts: List<String>, mode: Long) {
        val target = resolvePath(parts)
        if (existsNoFollow(target) && !target.isDirectory) removeNoFollow(target)
        if (!target.isDirectory && !target.mkdirs()) {
            throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "无法创建目录：${target.absolutePath}")
        }
        if (mode != 0L) deferredDirModes.add(target to mode)
        applyMode(target, DEFAULT_DIR_MODE.toLong(), isDirectory = true)
        directories++
    }

    private fun makeSymlink(parts: List<String>, linkTarget: String) {
        if (linkTarget.isEmpty()) {
            skipped++
            return
        }
        val parent = resolveDirectory(parts.dropLast(1))
        if (!parent.isDirectory && !parent.mkdirs()) {
            throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "无法创建目录：${parent.absolutePath}")
        }
        val target = File(parent, parts.last())
        if (existsNoFollow(target)) removeNoFollow(target)
        try {
            Os.symlink(linkTarget, target.absolutePath)
        } catch (error: Throwable) {
            throw RuntimeFailure(
                RuntimeErrorCodes.EXTRACT,
                "创建符号链接失败（${target.absolutePath} → $linkTarget）：${error.message}",
                error,
            )
        }
        symlinks++
    }

    private fun makeHardLink(parts: List<String>, linkTarget: String, mode: Long) {
        if (linkTarget.isEmpty()) {
            skipped++
            return
        }
        val sourceParts = safeParts(linkTarget)
        if (sourceParts.isEmpty()) {
            skipped++
            return
        }
        val source = resolvePath(sourceParts)
        if (!existsNoFollow(source) || source.isDirectory) {
            skipped++
            return
        }
        val parent = resolveDirectory(parts.dropLast(1))
        if (!parent.isDirectory && !parent.mkdirs()) {
            throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "无法创建目录：${parent.absolutePath}")
        }
        val target = File(parent, parts.last())
        if (existsNoFollow(target)) removeNoFollow(target)
        try {
            Os.link(source.absolutePath, target.absolutePath)
            applyMode(target, mode, isDirectory = false)
            hardLinks++
        } catch (_: Throwable) {
            // 部分文件系统（sdcardfs 等）不支持硬链接：退化成复制文件。
            try {
                source.copyTo(target, overwrite = true)
                // Android app data cannot create hard links (SELinux denies `link`),
                // and File.copyTo does not carry the mode. Restore the tar header
                // mode so binaries such as pnpm stay executable.
                applyMode(target, mode, isDirectory = false)
                hardLinks++
            } catch (_: Throwable) {
                skipped++
            }
        }
    }

    /** 跳过条目数据块；padding 由 [extract] 统一处理，避免重复跳过。 */
    private fun skipEntry(input: InputStream, size: Long) {
        var remaining = size
        val buffer = ByteArray(64 * 1024)
        while (remaining > 0) {
            val read = input.read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
            if (read < 0) return
            remaining -= read
        }
        skipped++
    }

    // ------------------------------------------------------------------
    // 路径解析（在 rootfs 内部跟随符号链接，防止越界）
    // ------------------------------------------------------------------

    private fun safeParts(path: String): List<String> {
        val normalized = path.replace('\\', '/')
        if (normalized.startsWith("/")) {
            throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "rootfs 归档含绝对路径：$path")
        }
        val parts = ArrayList<String>(8)
        for (segment in normalized.split('/')) {
            when {
                segment.isEmpty() || segment == "." -> Unit
                segment == ".." -> throw RuntimeFailure(
                    RuntimeErrorCodes.EXTRACT,
                    "rootfs 归档含越界路径：$path",
                )
                else -> parts.add(segment)
            }
        }
        return parts
    }

    private fun resolveDirectory(parts: List<String>): File =
        if (parts.isEmpty()) root else resolvePath(parts)

    private fun resolvePath(parts: List<String>): File {
        var base = root
        val queue = ArrayDeque<String>()
        for (part in parts) queue.addLast(part)
        var steps = 0
        var expansions = 0
        while (queue.isNotEmpty()) {
            steps++
            if (steps > MAX_RESOLVE_STEPS) {
                throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "rootfs 路径解析层数过多：${parts.joinToString("/")}")
            }
            val part = queue.removeFirst()
            when {
                part.isEmpty() || part == "." -> Unit
                // chroot 语义：rootfs 根上的 ".." 仍是根（PRoot 也是这样），不能爬到
                // 应用私有目录之外；其它层的 ".." 正常回退，最终仍由 canonical 校验兜底。
                part == ".." -> {
                    if (!isRootDir(base)) base.parentFile?.let { base = it }
                }
                else -> {
                    val next = File(base, part)
                    val linkTarget = if (isSymlink(next)) readLink(next) else null
                    if (linkTarget == null) {
                        base = next
                    } else {
                        expansions++
                        if (expansions > MAX_SYMLINK_EXPANSIONS) {
                            throw RuntimeFailure(
                                RuntimeErrorCodes.EXTRACT,
                                "rootfs 符号链接展开次数过多：${parts.joinToString("/")}",
                            )
                        }
                        if (linkTarget.startsWith("/")) base = root
                        val linkParts = ArrayList<String>(8)
                        for (segment in linkTarget.replace('\\', '/').split('/')) {
                            if (segment.isEmpty() || segment == ".") continue
                            linkParts.add(segment)
                        }
                        for (index in linkParts.indices.reversed()) {
                            queue.addFirst(linkParts[index])
                        }
                    }
                }
            }
        }
        val canonical = try {
            base.canonicalPath
        } catch (_: Throwable) {
            base.absolutePath
        }
        if (canonical != rootCanonical && !canonical.startsWith(rootCanonical + File.separator)) {
            throw RuntimeFailure(
                RuntimeErrorCodes.EXTRACT,
                "rootfs 归档尝试写出安装目录（${parts.joinToString("/")}）",
            )
        }
        return base
    }

    // ------------------------------------------------------------------
    // 文件系统工具（不走 java.nio：minSdk 24 没有 java.nio.file）
    // ------------------------------------------------------------------

    private fun isRootDir(file: File): Boolean = try {
        file.canonicalPath == rootCanonical
    } catch (_: Throwable) {
        file.absolutePath == root.absolutePath
    }

    private fun isSymlink(file: File): Boolean = try {
        val stat = Os.lstat(file.absolutePath)
        (stat.st_mode and OsConstants.S_IFMT) == OsConstants.S_IFLNK
    } catch (_: Throwable) {
        false
    }

    private fun existsNoFollow(file: File): Boolean = try {
        Os.lstat(file.absolutePath)
        true
    } catch (_: Throwable) {
        false
    }

    private fun readLink(file: File): String? = try {
        Os.readlink(file.absolutePath)
    } catch (_: Throwable) {
        null
    }

    private fun removeNoFollow(file: File) {
        try {
            if (isSymlink(file)) {
                Os.remove(file.absolutePath)
            } else if (file.isDirectory) {
                file.deleteRecursively()
            } else {
                file.delete()
            }
        } catch (_: Throwable) {
            // 删除失败不致命：后续创建会覆盖或报出更具体错误。
        }
    }

    /** 逆序应用目录权限（深层目录先设置，避免父目录先变只读）。 */
    private fun applyDeferredDirectoryModes() {
        for (index in deferredDirModes.indices.reversed()) {
            val (file, mode) = deferredDirModes[index]
            if (file.isDirectory) applyMode(file, mode, isDirectory = true)
        }
        deferredDirModes.clear()
    }

    private fun applyMode(file: File, mode: Long, isDirectory: Boolean) {
        val masked = (mode and 0xFFF).toInt()
        val effective = if (masked == 0) {
            if (isDirectory) DEFAULT_DIR_MODE else DEFAULT_FILE_MODE
        } else {
            masked
        }
        try {
            Os.chmod(file.absolutePath, effective)
        } catch (_: Throwable) {
            // 部分文件系统不接受 chmod（例如 sdcardfs）：忽略，PRoot 仍可执行大部分文件。
        }
    }

    // ------------------------------------------------------------------
    // 低级读取
    // ------------------------------------------------------------------

    private fun readFully(input: InputStream, buffer: ByteArray, length: Int): Int {
        var total = 0
        while (total < length) {
            val read = input.read(buffer, total, length - total)
            if (read < 0) break
            total += read
        }
        return total
    }

    private fun isZeroBlock(header: ByteArray): Boolean {
        for (byte in header) {
            if (byte != 0.toByte()) return false
        }
        return true
    }

    private fun readMetaText(input: InputStream, size: Long): String {
        if (size <= 0) return ""
        if (size > 4L * 1024 * 1024) {
            // 超大元数据头（异常归档）：跳过内容，保持流位置正确。
            skipBytes(input, size)
            return ""
        }
        val buffer = ByteArray(size.toInt())
        val read = readFully(input, buffer, buffer.size)
        return String(buffer, 0, read, Charsets.UTF_8).trimEnd('\u0000')
    }

    private fun skipBytes(input: InputStream, size: Long) {
        var remaining = size
        val buffer = ByteArray(64 * 1024)
        while (remaining > 0) {
            val read = input.read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
            if (read < 0) return
            remaining -= read
        }
    }

    private fun skipPadding(input: InputStream, size: Long) {
        val padding = ((BLOCK - (size % BLOCK)) % BLOCK)
        if (padding <= 0) return
        val buffer = ByteArray(padding.toInt())
        readFully(input, buffer, buffer.size)
    }

    private fun parsePax(body: String): Map<String, String> {
        val result = HashMap<String, String>()
        var index = 0
        while (index < body.length) {
            val space = body.indexOf(' ', index)
            if (space < 0) break
            val length = body.substring(index, space).toIntOrNull() ?: break
            if (length <= 0 || index + length > body.length) break
            val record = body.substring(index, index + length)
            val payload = record.substringAfter(' ', "")
            val key = payload.substringBefore('=', "")
            val value = payload.substringAfter('=', "").trimEnd('\n')
            if (key.isNotEmpty()) result[key] = value
            index += length
        }
        return result
    }
}
