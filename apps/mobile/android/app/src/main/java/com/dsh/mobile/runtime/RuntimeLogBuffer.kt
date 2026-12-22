package com.dsh.mobile.runtime

/**
 * 进程内最近日志环形缓冲（token 已脱敏）。
 *
 * `logs()` 返回的字符串保证可以安全渲染/上报：写入时就脱敏，读取时不再处理。
 */
class RuntimeLogBuffer(private val capacity: Int = 500) {

    private val lock = Any()
    private val lines = ArrayDeque<String>(capacity)

    init {
        require(capacity > 0) { "capacity must be positive" }
    }

    fun add(line: String) {
        val safe = RuntimeUrls.redact(line)
        synchronized(lock) {
            if (lines.size >= capacity) lines.removeFirst()
            lines.addLast(safe)
        }
    }

    fun snapshot(): List<String> = synchronized(lock) { lines.toList() }

    fun clear() {
        synchronized(lock) { lines.clear() }
    }
}
