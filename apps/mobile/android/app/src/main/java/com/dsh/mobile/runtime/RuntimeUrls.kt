package com.dsh.mobile.runtime

/**
 * 日志/状态里的 token 脱敏与 `dsh web` 地址解析。
 *
 * 约定：token 只存在于内存（`DshRuntimeManager` 的字段）与 `start()` 的一次返回值里，
 * 事件、`logs()`、`status().url`、logcat 全部走这里脱敏。
 */
object RuntimeUrls {

    private val URL_RE = Regex("""https?://[^\s"'<>`)]+""")

    /** `?token=xxx` / `&token=xxx` / `token: "xxx"` / `Authorization: Bearer xxx`。 */
    private val TOKEN_PARAM_RE = Regex("""(?i)([?&;]token=)[^&\s#"'<>]+""")
    private val TOKEN_ASSIGN_RE = Regex(
        """(?i)("?token"?\s*[:=]\s*"?)[A-Za-z0-9._~+/=%:-]{4,}""",
    )
    private val BEARER_RE = Regex("""(?i)(authorization\s*:\s*bearer\s+)\S+""")

    fun redact(text: String): String {
        if (text.isEmpty()) return text
        var out = TOKEN_PARAM_RE.replace(text, "$1***")
        out = TOKEN_ASSIGN_RE.replace(out, "$1***")
        out = BEARER_RE.replace(out, "$1***")
        return out
    }

    /** 从一行 stdout/stderr 里挑出本机回环地址；不是回环地址返回 null。 */
    fun firstLoopbackUrl(text: String): String? {
        val matches = URL_RE.findAll(text)
        for (match in matches) {
            val candidate = match.value.trimEnd('.', ',', ';')
            val host = hostOf(candidate) ?: continue
            if (isLoopback(host)) return candidate
        }
        return null
    }

    fun hostOf(url: String): String? = try {
        java.net.URI(url).host ?: parseFallbackHost(url)
    } catch (_: Throwable) {
        parseFallbackHost(url)
    }

    private fun parseFallbackHost(url: String): String? {
        val withoutScheme = url.substringAfter("://", "")
        if (withoutScheme.isEmpty()) return null
        val authority = withoutScheme.substringBefore('/')
        val hostPort = authority.substringAfterLast('@')
        return when {
            hostPort.startsWith("[") -> hostPort.substringAfter('[').substringBefore(']')
            else -> hostPort.substringBefore(':').ifBlank { null }
        }
    }

    private fun isLoopback(host: String): Boolean {
        val normalized = host.lowercase().trim('[', ']')
        return normalized == "127.0.0.1" ||
            normalized == "localhost" ||
            normalized == "::1" ||
            normalized == "0.0.0.0" ||
            normalized.startsWith("127.")
    }

    fun extractToken(url: String): String? {
        val withoutFragment = url.substringBefore('#')
        val query = withoutFragment.substringAfter('?', "")
        if (query.isEmpty()) {
            val fragment = url.substringAfter('#', "")
            return tokenFromPairs(fragment)
        }
        return tokenFromPairs(query)
    }

    private fun tokenFromPairs(raw: String): String? {
        if (raw.isEmpty()) return null
        for (pair in raw.split('&')) {
            val key = pair.substringBefore('=', "").trim()
            if (key.equals("token", ignoreCase = true) || key.equals("access_token", ignoreCase = true)) {
                val value = pair.substringAfter('=', "").trim()
                if (value.isNotEmpty()) return value
            }
        }
        return null
    }

    fun portOf(url: String): Int {
        val explicit = try {
            java.net.URI(url).port
        } catch (_: Throwable) {
            -1
        }
        if (explicit > 0) return explicit
        val scheme = try {
            java.net.URI(url).scheme?.lowercase()
        } catch (_: Throwable) {
            null
        }
        return if (scheme == "https") 443 else 80
    }
}
