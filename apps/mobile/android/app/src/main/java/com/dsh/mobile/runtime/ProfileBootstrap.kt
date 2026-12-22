package com.dsh.mobile.runtime

import android.content.Context
import com.dsh.mobile.DshFiles
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.InputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.UUID

/**
 * Phase 5 —— 本机 DSH 的「首次启动插件引导」。
 *
 * 做什么
 * ------
 * 在 `dsh web` 起来之前，按 APK 内的 `assets/runtime/plugins.json`（唯一真源是
 * `apps/mobile/runtime/plugins.json`，Gradle 构建时复制；**Kotlin 不重复这份列表**）
 * 把每个包名换算成 GitHub Release 稳定别名 tar 包地址
 * `https://github.com/<repo>/releases/download/<pkg>-latest/<pkg>.tgz`，
 * 然后在与 [DshRuntimeManager.launch] 完全相同的 PRoot 环境里，逐个执行
 * `dsh plugin --profile web add <url>`，装进 `files/dsh-home/profiles/web`。
 *
 * 硬约束：**引导永远不能阻断 `dsh web` 启动**
 * ------------------------------------------
 * 清单缺失、Release 不存在（404）、断网、pnpm 非零退出、超时、被用户取消，
 * 全部只落到状态与日志里，由 [DshRuntimeManager.launch] 继续起引擎。这里的
 * 任何异常都被 [run] 或调用方吞掉，不会抛到 `start()` 上。
 *
 * 标记文件与重试语义
 * -----------------
 * 标记：`files/dsh-home/.dsh-mobile/plugins-bootstrap.json`（guest 侧可见为
 * `/dsh-home/.dsh-mobile/plugins-bootstrap.json`）：
 *
 * ```json
 * {
 *   "schemaVersion": 1,
 *   "profile": "web",
 *   "source": "guicaiyue/dsh-plugins",
 *   "listHash": "<sha256>",
 *   "updatedAt": 1766300000000,
 *   "runs": 2,
 *   "lastRun": { "attempted": 0, "installed": 5, "skipped": 3, "failed": 0, "pending": 0, "durationMs": 412 },
 *   "plugins": [ { "name": "dsh-leftpanel", "url": "…", "status": "installed", "version": "0.1.5", … } ]
 * }
 * ```
 *
 * - `listHash` = profile + repo + install 列表的 SHA-256（[PluginBootstrapSpec.listHash]）。
 *   清单没变时，`installed` 条目**不再重装**；清单变了（APK 升级改列表）就按新清单重跑一次，
 *   让增删后的状态与新列表对齐。
 * - `installed` 是唯一终态：带 `version` 的已装包，后续启动既不联网探测也不调 pnpm。
 * - `skipped`（Release 还没发，HTTP 404）/ `failed`（网络、pnpm 退出码、超时）**不是终态**：
 *   条目带 `attempts` 与 `nextRetryAt`，冷却窗口内不重试（避免每次启动都撞同一批 404），
 *   到期后按 [RETRY_BASE_MS] 起指数退避（封顶 [RETRY_MAX_MS]）自动重试 —— 失败不会永久锁死。
 * - `pending`：本次没轮到（取消 / 总预算用尽 / 断网熔断 / 清单顺序靠后），下次启动立即可试，
 *   不写 `nextRetryAt`。
 * - `lastRun.attempted` 是「本次真的起了几个安装进程」，是「第二次启动不重装」的直接证据；
 *   `lastRun.installed/skipped/failed/pending` 是本轮结束时的条目计数（`installed` 含此前已装）。
 *
 * 其它约定
 * -------
 * - 每个包的输出只留在内存尾部（[OUTPUT_TAIL_LINES] 行），失败时打印最后几行；
 *   写入任何日志前都过 [RuntimeUrls.redact]，token 不会落盘/上屏。
 * - 安装进程带独立的 `DSH_RUNTIME_MARKER`/`DSH_RUNTIME_OWNER`，与引擎进程的实例标记不同，
 *   所以 [ProcessReaper] 在停止引擎时不会误杀引导进程，反之亦然。
 * - `reason` 是稳定的机器可读值：`release-missing` / `network` / `offline` /
 *   `install-exit-N` / `install-timeout` / `spawn` / `cancelled` / `budget` / `version-unknown`。
 */

/** 插件清单（`assets/runtime/plugins.json`）的解析结果。 */
data class PluginPlan(
    val profile: String,
    val repo: String,
    val packages: List<String>,
    val warnings: List<String>,
)

/** 单个包在标记文件里的状态。 */
data class PluginEntry(
    val name: String,
    val url: String,
    val status: String,
    val version: String?,
    val attempts: Int,
    val at: Long,
    val nextRetryAt: Long,
    val reason: String?,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("name", name)
        put("url", url)
        put("status", status)
        if (version != null) put("version", version) else put("version", JSONObject.NULL)
        put("attempts", attempts)
        put("at", at)
        put("nextRetryAt", nextRetryAt)
        if (reason != null) put("reason", reason) else put("reason", JSONObject.NULL)
    }

    companion object {
        const val MAX_REASON_LENGTH = 80

        fun fromJson(json: JSONObject): PluginEntry? {
            val name = json.optString("name", "")
            if (name.isBlank()) return null
            val rawStatus = json.optString("status", PluginBootstrapSpec.STATUS_PENDING)
            val status = rawStatus.takeIf { it in PluginBootstrapSpec.STATUSES }
                ?: PluginBootstrapSpec.STATUS_PENDING
            // org.json 的 optString 会把 JSON null 读成字面量 "null"：回读时必须归一化，
            // 否则第二轮会把 `"version": null` 落成 `"version": "null"`（类型漂移）。
            val version = json.optString("version", "").takeIf { it.isNotBlank() && it != "null" }
            return PluginEntry(
                name = name,
                url = json.optString("url", ""),
                status = status,
                version = version,
                attempts = json.optInt("attempts", 0).coerceAtLeast(0),
                at = json.optLong("at", 0L),
                nextRetryAt = json.optLong("nextRetryAt", 0L),
                reason = json.optString("reason", "").takeIf { it.isNotBlank() && it != "null" },
            )
        }
    }
}

/** 一次引导的结果（`attempted` 是真正起了安装进程的次数，不是「装成功」次数）。 */
data class BootstrapResult(
    val listHash: String,
    val attempted: Int,
    val installed: Int,
    val skipped: Int,
    val failed: Int,
    val pending: Int,
    val cancelled: Boolean,
    val entries: List<PluginEntry>,
    val error: String?,
    val durationMs: Long,
)

/**
 * 纯逻辑：清单解析、URL 推导、清单哈希、状态/重试判定。
 *
 * 单独抽成 object 是为了「不碰 Android Context 也能核对」：
 * URL 与哈希都是可复算的确定性函数（见类注释里的标记文件示例）。
 */
object PluginBootstrapSpec {

    const val ASSET = "runtime/plugins.json"
    const val MARKER_DIR = ".dsh-mobile"
    const val MARKER_FILE = "plugins-bootstrap.json"
    const val SCHEMA_VERSION = 1

    const val STATUS_PENDING = "pending"
    const val STATUS_INSTALLED = "installed"
    const val STATUS_SKIPPED = "skipped"
    const val STATUS_FAILED = "failed"

    val STATUSES: List<String> = listOf(STATUS_PENDING, STATUS_INSTALLED, STATUS_SKIPPED, STATUS_FAILED)

    private val REPO_RE = Regex("""^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$""")

    /** `@xirizhi/dsh-leftpanel` → `dsh-leftpanel`；`dsh-horon` → `dsh-horon`。 */
    fun lastSegment(packageName: String): String =
        packageName.trim().substringAfterLast('/').ifBlank { packageName.trim() }

    /**
     * Release 稳定别名地址：
     * `https://github.com/<repo>/releases/download/<pkg>-latest/<pkg>.tgz`。
     *
     * 仓库约定（AGENTS.md 第 7 条）：发版资产是 `<pkg>-<version>.tgz`，同时发布一个
     * `<pkg>.tgz` 稳定别名挂在 `<pkg>-latest` Release 上；`<pkg>` 就是包目录名，
     * 与包名最后一段相同（当前 8 个包全部满足）。
     */
    fun releaseUrl(repo: String, packageName: String): String {
        val segment = lastSegment(packageName)
        return "https://github.com/$repo/releases/download/$segment-latest/$segment.tgz"
    }

    /**
     * 清单指纹：profile、repo、安装列表（顺序敏感）的规范化文本做 SHA-256。
     * 顺序敏感是有意为之 —— 列表顺序/内容变化都算「清单变了」，状态要重算。
     */
    fun listHash(profile: String, repo: String, packages: List<String>): String {
        val canonical = buildString {
            append("schema=").append(SCHEMA_VERSION).append('\n')
            append("profile=").append(profile).append('\n')
            append("repo=").append(repo).append('\n')
            for (name in packages) append("install=").append(name).append('\n')
        }
        val digest = MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8))
        return DshFiles.hex(digest)
    }

    /** 解析 `plugins.json`；结构不对就抛 [IllegalArgumentException]（调用方转成警告，不阻断引擎）。 */
    fun parsePlan(json: String): PluginPlan {
        val root = JSONObject(json)
        val warnings = ArrayList<String>()
        val schema = root.optInt("schemaVersion", 0)
        require(schema == SCHEMA_VERSION) { "plugins.json schemaVersion 不支持：$schema" }

        val profile = root.optString("profile", "web").ifBlank { "web" }
        val source = root.optJSONObject("source")
            ?: throw IllegalArgumentException("plugins.json 缺少 source")
        val kind = source.optString("kind", "")
        if (kind != "github-release") {
            throw IllegalArgumentException("plugins.json source.kind 只能是 github-release：$kind")
        }
        val repo = source.optString("repo", "")
        require(REPO_RE.matches(repo)) { "plugins.json source.repo 不是 owner/repo：$repo" }

        val installArray: JSONArray = root.optJSONArray("install")
            ?: throw IllegalArgumentException("plugins.json 缺少 install 列表")
        val excludeArray = root.optJSONArray("exclude")
        val excluded = HashSet<String>()
        if (excludeArray != null) {
            for (index in 0 until excludeArray.length()) {
                val name = excludeArray.optString(index, "").trim()
                if (name.isNotEmpty()) excluded.add(name)
            }
        }

        val packages = ArrayList<String>(installArray.length())
        val seen = HashSet<String>()
        for (index in 0 until installArray.length()) {
            val raw = installArray.optString(index, "").trim()
            if (raw.isEmpty()) {
                warnings.add("install 第 ${index + 1} 项为空，忽略")
                continue
            }
            if (raw in excluded) {
                warnings.add("$raw 同时在 exclude 里，按 exclude 处理（不装）")
                continue
            }
            if (!seen.add(raw)) {
                warnings.add("install 里 $raw 重复，忽略重复项")
                continue
            }
            packages.add(raw)
        }
        if (packages.isEmpty()) throw IllegalArgumentException("plugins.json install 列表为空")
        return PluginPlan(profile, repo, packages, warnings)
    }

    /**
     * 该条目的后续行为：
     *  - `installed`（同清单）→ 终态，不再联网；
     *  - 其它状态但还没到 `nextRetryAt` → 冷却跳过；
     *  - 其余（含 `pending`）→ 本次尝试。
     */
    fun shouldAttempt(previous: PluginEntry?, listHashMatches: Boolean, now: Long): Boolean {
        if (previous == null || !listHashMatches) return true
        if (previous.status == STATUS_INSTALLED) return false
        return now >= previous.nextRetryAt
    }
}

class ProfileBootstrap(
    private val context: Context,
    private val dshHome: File,
    private val rootfs: File,
    private val proot: File,
    private val resolvConf: File?,
    private val log: (String) -> Unit,
    private val isCancelled: () -> Boolean = { false },
    private val clock: () -> Long = { System.currentTimeMillis() },
) {

    private companion object {
        /** 每次安装（`dsh plugin add`）的硬超时；单包不该拖过这个值。 */
        const val PER_PACKAGE_TIMEOUT_MS = 180_000L
        /** 整轮引导的总预算：超了就剩下的按 `pending` 留给下次启动，绝不无限拖住 UI。 */
        const val TOTAL_BUDGET_MS = 600_000L
        const val MIN_WORK_MS = 20_000L
        /** 连续这么多次网络探测失败就熔断：断网时不再逐个白等。 */
        const val OFFLINE_BREAK = 2
        const val PROBE_TIMEOUT_MS = 8_000
        const val RETRY_BASE_MS = 15L * 60 * 1000
        const val RETRY_MAX_MS = 6L * 60 * 60 * 1000
        const val OUTPUT_TAIL_LINES = 40
        const val OUTPUT_TAIL_FAILED_LINES = 6
        const val TERMINATE_GRACE_MS = 3_000L
        const val OUTPUT_LINE_MAX = 320
    }

    private enum class Probe { OK, MISSING, NETWORK }

    private data class Marker(
        val schemaVersion: Int,
        val profile: String,
        val listHash: String,
        val runs: Int,
        val entries: List<PluginEntry>,
    )

    private data class Outcome(val status: String, val version: String?, val reason: String?)

    fun markerFile(): File = File(File(dshHome, PluginBootstrapSpec.MARKER_DIR), PluginBootstrapSpec.MARKER_FILE)

    /**
     * 跑一轮引导。**不抛异常**：任何失败都变成状态/日志。
     */
    fun run(): BootstrapResult {
        val startedAt = clock()
        val plan = try {
            readPlan()
        } catch (error: Throwable) {
            val message = error.message ?: error.javaClass.simpleName
            log("[bootstrap][warn] 跳过插件引导：$message")
            return BootstrapResult(
                listHash = "",
                attempted = 0,
                installed = 0,
                skipped = 0,
                failed = 0,
                pending = 0,
                cancelled = false,
                entries = emptyList(),
                error = message,
                durationMs = clock() - startedAt,
            )
        }
        plan.warnings.forEach { log("[bootstrap][warn] $it") }

        val listHash = PluginBootstrapSpec.listHash(plan.profile, plan.repo, plan.packages)
        val markerFile = markerFile()
        val previous = readMarker(markerFile)
        val hashMatches = previous != null && previous.listHash == listHash
        // K2 的数据流分析能从 hashMatches 里推出 previous 非空，这里不需要 !!/额外判空。
        val previousByName = if (hashMatches) previous.entries.associateBy { it.name } else emptyMap()
        val previousRuns = previous?.runs ?: 0

        log(
            "[bootstrap] 插件清单 ${plan.packages.size} 个包（profile=${plan.profile}，" +
                "hash=${listHash.take(12)}，${if (hashMatches) "与上次一致" else "首次/已变更"}）",
        )

        val entries = ArrayList<PluginEntry>(plan.packages.size)
        val deadline = startedAt + TOTAL_BUDGET_MS
        var attempted = 0
        var cancelled = false
        var offlineStreak = 0
        var offlineNoticeLogged = false

        for (name in plan.packages) {
            val url = PluginBootstrapSpec.releaseUrl(plan.repo, name)
            val prior = previousByName[name]

            if (!PluginBootstrapSpec.shouldAttempt(prior, hashMatches, clock())) {
                if (prior != null) {
                    entries.add(if (prior.url == url) prior else prior.copy(url = url))
                    if (prior.status == PluginBootstrapSpec.STATUS_INSTALLED) {
                        log("[bootstrap] $name 已安装 ${prior.version ?: "?"}，跳过")
                    } else {
                        log("[bootstrap] $name 冷却中，跳过（下次重试 ${formatTime(prior.nextRetryAt)}）")
                    }
                }
                continue
            }

            if (cancelled || isCancelled()) {
                cancelled = true
                entries.add(pendingEntry(name, url, prior, "cancelled"))
                log("[bootstrap] 已取消，$name 留待下次启动")
                continue
            }
            if (clock() >= deadline) {
                entries.add(pendingEntry(name, url, prior, "budget"))
                log("[bootstrap] 总预算用尽，$name 留待下次启动")
                continue
            }
            if (offlineStreak >= OFFLINE_BREAK) {
                entries.add(pendingEntry(name, url, prior, "offline"))
                if (!offlineNoticeLogged) {
                    offlineNoticeLogged = true
                    log("[bootstrap] 连续 $offlineStreak 次探测失败（断网），其余包留待下次启动")
                }
                continue
            }

            val attempts = (prior?.attempts ?: 0) + 1
            when (probeRelease(url)) {
                Probe.MISSING -> {
                    entries.add(entry(name, url, PluginBootstrapSpec.STATUS_SKIPPED, null, attempts, "release-missing"))
                    log("[bootstrap] $name 跳过：Release 资产不存在（HTTP 404/410）$url")
                    continue
                }
                Probe.NETWORK -> {
                    offlineStreak++
                    entries.add(entry(name, url, PluginBootstrapSpec.STATUS_FAILED, null, attempts, "network"))
                    log("[bootstrap] $name 失败：探测 Release 时网络不可用（第 $offlineStreak 次）")
                    continue
                }
                Probe.OK -> offlineStreak = 0
            }

            attempted++
            val outcome = install(plan.profile, name, url, deadline, attempts)
            entries.add(entry(name, url, outcome.status, outcome.version, attempts, outcome.reason))
        }

        val installed = entries.count { it.status == PluginBootstrapSpec.STATUS_INSTALLED }
        val skipped = entries.count { it.status == PluginBootstrapSpec.STATUS_SKIPPED }
        val failed = entries.count { it.status == PluginBootstrapSpec.STATUS_FAILED }
        val pending = entries.count { it.status == PluginBootstrapSpec.STATUS_PENDING }
        val durationMs = clock() - startedAt
        val result = BootstrapResult(
            listHash = listHash,
            attempted = attempted,
            installed = installed,
            skipped = skipped,
            failed = failed,
            pending = pending,
            cancelled = cancelled,
            entries = entries,
            error = null,
            durationMs = durationMs,
        )

        writeMarker(markerFile, plan, listHash, previousRuns + 1, result)
        log(
            "[bootstrap] 完成：本次安装 $attempted 个，已装 $installed/${plan.packages.size}，" +
                "跳过 $skipped，失败 $failed，待重试 $pending（${durationMs}ms）" +
                (if (attempted == 0) "（无需安装）" else ""),
        )
        return result
    }

    // ------------------------------------------------------------------
    // 清单 / 标记
    // ------------------------------------------------------------------

    private fun readPlan(): PluginPlan {
        val text = context.assets.open(PluginBootstrapSpec.ASSET).use { stream ->
            stream.readBytes().toString(Charsets.UTF_8)
        }
        return PluginBootstrapSpec.parsePlan(text)
    }

    private fun readMarker(file: File): Marker? {
        if (!file.isFile) return null
        return try {
            val root = JSONObject(file.readText())
            val schema = root.optInt("schemaVersion", 0)
            if (schema != PluginBootstrapSpec.SCHEMA_VERSION) {
                log("[bootstrap][warn] 忽略不兼容的标记文件（schemaVersion=$schema）")
                return null
            }
            val plugins = root.optJSONArray("plugins") ?: JSONArray()
            val entries = ArrayList<PluginEntry>(plugins.length())
            for (index in 0 until plugins.length()) {
                val item = plugins.optJSONObject(index) ?: continue
                PluginEntry.fromJson(item)?.let { entries.add(it) }
            }
            Marker(
                schemaVersion = schema,
                profile = root.optString("profile", ""),
                listHash = root.optString("listHash", ""),
                runs = root.optInt("runs", 0).coerceAtLeast(0),
                entries = entries,
            )
        } catch (error: Throwable) {
            log("[bootstrap][warn] 标记文件不可读，按首次启动处理：${error.message}")
            null
        }
    }

    private fun writeMarker(
        file: File,
        plan: PluginPlan,
        listHash: String,
        runs: Int,
        result: BootstrapResult,
    ) {
        try {
            file.parentFile?.mkdirs()
            val plugins = JSONArray()
            result.entries.forEach { plugins.put(it.toJson()) }
            val document = JSONObject().apply {
                put("schemaVersion", PluginBootstrapSpec.SCHEMA_VERSION)
                put("profile", plan.profile)
                put("source", plan.repo)
                put("listHash", listHash)
                put("updatedAt", clock())
                put("runs", runs)
                put(
                    "lastRun",
                    JSONObject().apply {
                        put("attempted", result.attempted)
                        put("installed", result.installed)
                        put("skipped", result.skipped)
                        put("failed", result.failed)
                        put("pending", result.pending)
                        put("durationMs", result.durationMs)
                    },
                )
                put("plugins", plugins)
            }
            val temporary = File(file.parentFile, "${file.name}.tmp")
            temporary.writeText(document.toString(2) + "\n")
            if (!temporary.renameTo(file)) {
                // rename 失败（极端情况）就直接写目标文件，标记只是加速器不是权威状态。
                file.writeText(document.toString(2) + "\n")
                temporary.delete()
            }
        } catch (error: Throwable) {
            log("[bootstrap][warn] 标记文件写入失败：${error.message}")
        }
    }

    // ------------------------------------------------------------------
    // 单个包：探测 → 安装 → 读版本
    // ------------------------------------------------------------------

    private fun probeRelease(url: String): Probe {
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "HEAD"
                connectTimeout = PROBE_TIMEOUT_MS
                readTimeout = PROBE_TIMEOUT_MS
                // GitHub 的 release 下载会 302 到 CDN：不跟,拿 3xx 本身就能证明资产存在。
                instanceFollowRedirects = false
                useCaches = false
            }
            when (connection.responseCode) {
                in 200..399 -> Probe.OK
                // 404/410 = 资产真的没发（终态跳过）；其余 4xx 多半是限流/临时拒绝，
                // 按网络问题记 failed，交给冷却后的重试，别把「暂时打不开」当成「不存在」。
                404, 410 -> Probe.MISSING
                in 400..499 -> Probe.NETWORK
                else -> Probe.NETWORK
            }
        } catch (_: Throwable) {
            Probe.NETWORK
        } finally {
            try {
                connection?.disconnect()
            } catch (_: Throwable) {
                // 断开失败无所谓。
            }
        }
    }

    private fun install(
        profile: String,
        name: String,
        url: String,
        deadline: Long,
        attempts: Int,
    ): Outcome {
        val instanceMarker = "dsh-bootstrap-" + UUID.randomUUID().toString().substring(0, 12)
        val command = buildCommand(profile, url)
        log("[bootstrap] 安装 $name（第 $attempts 次）← ${RuntimeUrls.redact(url)}")

        val builder = ProcessBuilder(command).apply {
            directory(dshHome)
            // 合并 stderr：pnpm 把进度写 stdout、警告写 stderr，合成一路才不会互相堵塞。
            redirectErrorStream(true)
        }
        configureEnvironment(builder, instanceMarker)

        val process = try {
            builder.start()
        } catch (error: Throwable) {
            log("[bootstrap][warn] $name 无法启动 PRoot：${error.message}")
            return Outcome(PluginBootstrapSpec.STATUS_FAILED, null, "spawn")
        }

        val tail = LineTail(OUTPUT_TAIL_LINES)
        Thread { readOutput(process, tail) }.apply {
            setName("dsh-bootstrap-" + PluginBootstrapSpec.lastSegment(name))
            isDaemon = true
            start()
        }

        val startedAt = clock()
        val timeout = minOf(PER_PACKAGE_TIMEOUT_MS, (deadline - startedAt).coerceAtLeast(MIN_WORK_MS))
        var code = exitCodeOrNull(process)
        while (code == null) {
            if (clock() - startedAt >= timeout) break
            if (isCancelled()) break
            try {
                Thread.sleep(100)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                break
            }
            code = exitCodeOrNull(process)
        }

        if (code == null) {
            ProcessReaper.terminate(process, instanceMarker, TERMINATE_GRACE_MS)
            code = exitCodeOrNull(process)
        }

        // 端口/进程收尾后给 reader 一点时间把最后几行读进来。
        try {
            Thread.sleep(120)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
        val lines = tail.snapshot()

        // 超时或取消时安装可能已经落地：能读到版本就按已装处理，别把成功误判成失败。
        val version = readInstalledVersion(profile, name) ?: parseVersionFromOutput(name, lines)
        if (code == null) {
            val reason = if (isCancelled()) "cancelled" else "install-timeout"
            val status = if (version != null) PluginBootstrapSpec.STATUS_INSTALLED else PluginBootstrapSpec.STATUS_FAILED
            logOutcome(name, status, version, reason, lines, startedAt)
            return Outcome(status, version, if (version != null) null else reason)
        }
        if (code == 0) {
            val status = if (version != null) PluginBootstrapSpec.STATUS_INSTALLED else PluginBootstrapSpec.STATUS_FAILED
            val reason = if (version != null) null else "version-unknown"
            logOutcome(name, status, version, reason, lines, startedAt)
            return Outcome(status, version, reason)
        }
        val reason = "install-exit-$code"
        logOutcome(name, PluginBootstrapSpec.STATUS_FAILED, version, reason, lines, startedAt)
        return Outcome(PluginBootstrapSpec.STATUS_FAILED, version, reason)
    }

    private fun logOutcome(
        name: String,
        status: String,
        version: String?,
        reason: String?,
        lines: List<String>,
        startedAt: Long,
    ) {
        val spent = clock() - startedAt
        if (status == PluginBootstrapSpec.STATUS_INSTALLED) {
            log("[bootstrap] $name 已安装 ${version ?: "?"}（${spent}ms）")
            return
        }
        log("[bootstrap] $name 失败（${reason ?: "?"}，${spent}ms）")
        lines.takeLast(OUTPUT_TAIL_FAILED_LINES).forEach { line ->
            log("[bootstrap][tail] ${RuntimeUrls.redact(line)}")
        }
    }

    /** 已经装进 profile 的版本：`profiles/<profile>/node_modules/<name>/package.json`。 */
    private fun readInstalledVersion(profile: String, name: String): String? {
        val manifest = File(File(dshHome, "profiles/$profile"), "node_modules/$name/package.json")
        if (!manifest.isFile) return null
        return try {
            JSONObject(manifest.readText()).optString("version", "").ifBlank { null }
        } catch (_: Throwable) {
            null
        }
    }

    /** pnpm add 的成功输出形如 `+ dsh-leftpanel 0.1.5`（profile 里没读到 package.json 时的兜底）。 */
    private fun parseVersionFromOutput(name: String, lines: List<String>): String? {
        val segment = PluginBootstrapSpec.lastSegment(name)
        val pattern = Regex("""^\+\s+(\S+)\s+([0-9][0-9A-Za-z.+-]*)\s*$""")
        for (line in lines.asReversed()) {
            val match = pattern.find(line.trim()) ?: continue
            if (match.groupValues[1] == name || match.groupValues[1] == segment) {
                return match.groupValues[2]
            }
        }
        return null
    }

    // ------------------------------------------------------------------
    // PRoot 调用（与 DshRuntimeManager.launch 保持同一套环境/绑定）
    // ------------------------------------------------------------------

    private fun buildCommand(profile: String, url: String): List<String> = buildList {
        add(proot.absolutePath)
        add("-0")
        add("-r")
        add(rootfs.absolutePath)
        add("-b")
        add("/proc")
        add("-b")
        add("/dev")
        add("-b")
        add("/sys")
        if (resolvConf != null && resolvConf.isFile) {
            add("-b")
            add("${resolvConf.absolutePath}:/etc/resolv.conf")
        }
        add("-b")
        add("${dshHome.absolutePath}:/dsh-home")
        add("-w")
        add("/dsh-home")
        add("/usr/bin/env")
        add("DSH_HOME=/dsh-home")
        add("HOME=/dsh-home")
        add("PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin")
        add("TERM=xterm-256color")
        add("LANG=C.UTF-8")
        add("/usr/local/bin/dsh")
        add("plugin")
        add("--profile")
        add(profile)
        add("add")
        add(url)
    }

    private fun configureEnvironment(builder: ProcessBuilder, instanceMarker: String) {
        val environment = builder.environment()
        environment.clear()
        environment["HOME"] = dshHome.absolutePath
        environment["DSH_HOME"] = dshHome.absolutePath
        val prootTmp = File(context.cacheDir, "proot").apply { mkdirs() }
        environment["TMPDIR"] = prootTmp.absolutePath
        environment["PROOT_TMP_DIR"] = prootTmp.absolutePath
        val nativeLibDir = File(context.applicationInfo.nativeLibraryDir)
        environment["LD_LIBRARY_PATH"] = nativeLibDir.absolutePath
        File(nativeLibDir, "libproot-loader.so").takeIf { it.isFile }?.let {
            environment["PROOT_LOADER"] = it.absolutePath
        }
        environment["TERM"] = "xterm-256color"
        environment["LANG"] = "C.UTF-8"
        environment["DSH_RUNTIME_MARKER"] = instanceMarker
        environment["DSH_RUNTIME_OWNER"] = instanceMarker
    }

    private fun readOutput(process: Process, tail: LineTail) {
        try {
            process.inputStream.use { stream: InputStream ->
                BufferedReader(InputStreamReader(stream)).use { reader ->
                    while (true) {
                        val line = reader.readLine() ?: break
                        tail.add(line)
                    }
                }
            }
        } catch (_: Throwable) {
            // 进程被杀时流会异常关闭，属于正常路径。
        }
    }

    private fun exitCodeOrNull(process: Process): Int? = try {
        process.exitValue()
    } catch (_: Throwable) {
        null
    }

    // ------------------------------------------------------------------
    // 条目构造 / 小工具
    // ------------------------------------------------------------------

    private fun entry(
        name: String,
        url: String,
        status: String,
        version: String?,
        attempts: Int,
        reason: String?,
    ): PluginEntry {
        val at = clock()
        val retryAt = if (status == PluginBootstrapSpec.STATUS_INSTALLED) 0L else at + backoffFor(attempts)
        return PluginEntry(
            name = name,
            url = url,
            status = status,
            version = version,
            attempts = attempts,
            at = at,
            nextRetryAt = retryAt,
            reason = reason?.take(PluginEntry.MAX_REASON_LENGTH),
        )
    }

    private fun pendingEntry(name: String, url: String, prior: PluginEntry?, reason: String?): PluginEntry =
        PluginEntry(
            name = name,
            url = url,
            status = PluginBootstrapSpec.STATUS_PENDING,
            version = prior?.version,
            attempts = prior?.attempts ?: 0,
            at = prior?.at ?: 0L,
            // pending 不设冷却：下次启动立即可试。
            nextRetryAt = 0L,
            reason = reason,
        )

    private fun backoffFor(attempts: Int): Long {
        if (attempts <= 0) return 0L
        val shift = (attempts - 1).coerceAtMost(5)
        return minOf(RETRY_BASE_MS * (1L shl shift), RETRY_MAX_MS)
    }

    private fun formatTime(at: Long): String =
        if (at <= 0L) "-" else java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date(at))

    private class LineTail(private val capacity: Int) {
        private val lines = ArrayDeque<String>(capacity)
        private val lock = Any()

        fun add(line: String) {
            val trimmed = line.take(OUTPUT_LINE_MAX)
            synchronized(lock) {
                if (lines.size >= capacity) lines.removeFirst()
                lines.addLast(trimmed)
            }
        }

        fun snapshot(): List<String> = synchronized(lock) { lines.toList() }
    }
}
