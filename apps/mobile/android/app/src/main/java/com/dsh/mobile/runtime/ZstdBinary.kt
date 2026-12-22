package com.dsh.mobile.runtime

import android.content.Context
import java.io.File
import java.io.InputStream
import java.util.concurrent.TimeUnit

/**
 * zstd 解压：用打包在 `jniLibs/<abi>/` 里的静态 `libzstd.so` 可执行文件。
 *
 * 为什么不在 Kotlin 里解 zstd：设备上没有 zstd/tar 命令，rootfs 是目标架构的
 * Linux 用户态，不能借宿主的工具；纯 Kotlin 实现 zstd 解码器体积和风险都不划算。
 * Android 只允许从 `nativeLibraryDir`（而不是应用数据目录）执行原生文件，所以
 * 构建脚本必须把静态 zstd 以 `libzstd.so` 的名字放进 jniLibs（`useLegacyPackaging`
 * 保证它被解压成可执行文件），与 `libproot.so` 同样处理。
 *
 * 也支持不压缩的 `rootfs.tar`：那条路径不需要 zstd，只走 [TarExtractor]。
 */
object ZstdBinary {

    private val CANDIDATE_NAMES = listOf("libzstd.so", "zstd", "libzstd-cli.so")

    /** 返回可执行的 zstd 路径；没有就返回 null（调用方给出明确错误）。 */
    fun locate(context: Context): File? {
        val nativeLibDir = try {
            File(context.applicationInfo.nativeLibraryDir)
        } catch (_: Throwable) {
            return null
        }
        for (name in CANDIDATE_NAMES) {
            val candidate = File(nativeLibDir, name)
            if (candidate.isFile && candidate.canExecute()) return candidate
        }
        return null
    }

    /**
     * 把 [archive] 解压成 tar 流交给 [consume]，返回 [consume] 的结果。
     *
     * 失败时抛 [RuntimeErrorCodes.EXTRACT]；stderr 的前若干行会带在错误信息里
     * （已经过 token 脱敏，zstd 本身也不会打印 token）。
     */
    fun <T> decompress(context: Context, archive: File, consume: (InputStream) -> T): T {
        val executable = locate(context) ?: throw RuntimeFailure(
            RuntimeErrorCodes.EXTRACT,
            "缺少 zstd 解压器：请把静态 zstd 作为 jniLibs/<abi>/libzstd.so 一起打包" +
                "（或在构建脚本里输出未压缩的 rootfs.tar）。",
        )
        if (!archive.isFile) {
            throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "rootfs 归档不存在：${archive.absolutePath}")
        }
        val process = try {
            ProcessBuilder(executable.absolutePath, "-d", "-c", "-q", "--", archive.absolutePath)
                .redirectErrorStream(false)
                .start()
        } catch (error: Throwable) {
            throw RuntimeFailure(
                RuntimeErrorCodes.EXTRACT,
                "无法启动 zstd 解压器（${executable.absolutePath}）：${error.message}",
                error,
            )
        }
        val stderr = StringBuilder()
        val stderrThread = Thread {
            try {
                process.errorStream.bufferedReader().forEachLine { line ->
                    if (stderr.length < 8192) stderr.appendLine(line)
                }
            } catch (_: Throwable) {
                // 进程被杀时读 stderr 会抛异常，交由退出码处理。
            }
        }.apply {
            name = "dsh-runtime-zstd-stderr"
            isDaemon = true
            start()
        }
        try {
            val result = process.inputStream.use { stream -> consume(stream) }
            val finished = process.waitFor(30, TimeUnit.SECONDS)
            if (!finished) {
                process.destroyForcibly()
                throw RuntimeFailure(RuntimeErrorCodes.EXTRACT, "zstd 解压超时（归档过大或解压器卡住）")
            }
            if (process.exitValue() != 0) {
                throw RuntimeFailure(
                    RuntimeErrorCodes.EXTRACT,
                    "zstd 解压失败（exit=${process.exitValue()}）：${RuntimeUrls.redact(stderr.toString().trim())}",
                )
            }
            return result
        } catch (error: RuntimeFailure) {
            process.destroyForcibly()
            throw error
        } catch (error: Throwable) {
            process.destroyForcibly()
            throw RuntimeFailure(
                RuntimeErrorCodes.EXTRACT,
                "zstd 解压过程失败：${error.message ?: error.javaClass.simpleName}",
                error,
            )
        } finally {
            try {
                stderrThread.join(500)
            } catch (_: Throwable) {
            }
        }
    }
}
