package com.dsh.mobile.runtime

import android.system.Os
import android.system.OsConstants
import java.io.File

/**
 * 进程清理：保证 PRoot + 内部 Node 不残留。
 *
 * `Process.destroy()` 只杀直接子进程；PRoot 会 fork 出 rootfs 内的 node，
 * 这些孙进程会继续占着回环端口。这里用两条互补的依据收集要杀的 pid：
 *  1. `/proc/<pid>/stat` 的 ppid 关系（本次启动的进程树）；
 *  2. `/proc/<pid>/environ` 里注入的唯一标记（`DSH_RUNTIME_OWNER=<uuid>`），
 *     能抓到被重新挂到 init 下的孤儿进程。
 * 先 SIGTERM，再 SIGKILL 两轮收尾。
 */
object ProcessReaper {

    private const val ENV_MARKER_KEY = "DSH_RUNTIME_OWNER"

    fun markerEnv(marker: String): String = "$ENV_MARKER_KEY=$marker"

    private fun isAlive(process: Process): Boolean = try {
        process.isAlive
    } catch (_: Throwable) {
        try {
            process.exitValue()
            false
        } catch (_: Throwable) {
            true
        }
    }

    fun terminate(process: Process, marker: String, graceMs: Long) {
        val rootPid = pidOf(process)
        val initial = collect(rootPid, marker)
        signalAll(initial, OsConstants.SIGTERM)

        val deadline = System.currentTimeMillis() + graceMs
        while (System.currentTimeMillis() < deadline) {
            if (!isAlive(process) && collect(rootPid, marker).isEmpty()) break
            try {
                Thread.sleep(100)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                break
            }
        }

        // 两轮 SIGKILL：第一轮后可能还有 fork 出来的新进程。
        repeat(2) { round ->
            val leftovers = collect(rootPid, marker)
            signalAll(leftovers, OsConstants.SIGKILL)
            try {
                process.destroyForcibly()
            } catch (_: Throwable) {
            }
            if (leftovers.isEmpty()) return
            if (round == 0) {
                try {
                    Thread.sleep(150)
                } catch (_: InterruptedException) {
                    Thread.currentThread().interrupt()
                }
            }
        }
    }

    /**
     * 取进程 pid。Android 的 `java.lang.Process` 在编译期没有稳定的 `pid()`（API 26+ 才有，
     * 且不同 JDK 层行为不一致），这里统一走反射读私有 `pid` 字段。
     */
    fun pidOf(process: Process): Int {
        return try {
            val field = process.javaClass.declaredFields.firstOrNull { it.name == "pid" } ?: return 0
            field.isAccessible = true
            (field.get(process) as? Number)?.toInt() ?: 0
        } catch (_: Throwable) {
            0
        }
    }

    private fun collect(rootPid: Int, marker: String): List<Int> {
        val parents = readParentMap()
        val result = LinkedHashSet<Int>()
        if (rootPid > 0) {
            val queue = ArrayDeque<Int>()
            queue.addLast(rootPid)
            while (queue.isNotEmpty()) {
                val current = queue.removeFirst()
                if (!result.add(current)) continue
                for ((child, parent) in parents) {
                    if (parent == current && !result.contains(child)) queue.addLast(child)
                }
            }
        }
        if (marker.isNotEmpty()) {
            for (pid in parents.keys) {
                if (result.contains(pid)) continue
                if (envHasMarker(pid, marker)) result.add(pid)
            }
        }
        result.remove(android.os.Process.myPid())
        return result.toList()
    }

    private fun readParentMap(): Map<Int, Int> {
        val map = LinkedHashMap<Int, Int>()
        val procDir = File("/proc")
        val entries = procDir.list() ?: return map
        for (entry in entries) {
            val pid = entry.toIntOrNull() ?: continue
            val stat = try {
                File(procDir, "$entry/stat").readText()
            } catch (_: Throwable) {
                continue
            }
            val closing = stat.lastIndexOf(')')
            if (closing <= 0 || closing + 2 >= stat.length) continue
            val rest = stat.substring(closing + 2).trim().split(' ')
            if (rest.size < 2) continue
            val ppid = rest[1].toIntOrNull() ?: continue
            map[pid] = ppid
        }
        return map
    }

    private fun envHasMarker(pid: Int, marker: String): Boolean {
        val bytes = try {
            File("/proc/$pid/environ").readBytes()
        } catch (_: Throwable) {
            return false
        }
        if (bytes.isEmpty()) return false
        val needle = "$ENV_MARKER_KEY=$marker"
        val haystack = String(bytes, Charsets.UTF_8)
        return haystack.split('\u0000').any { it == needle }
    }

    private fun signalAll(pids: Iterable<Int>, signal: Int) {
        for (pid in pids) {
            if (pid <= 0) continue
            try {
                Os.kill(pid, signal)
            } catch (_: Throwable) {
                // 进程可能已经退出或没有权限：忽略。
            }
        }
    }
}
