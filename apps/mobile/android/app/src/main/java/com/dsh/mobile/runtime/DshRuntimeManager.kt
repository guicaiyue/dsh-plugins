package com.dsh.mobile.runtime

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import com.dsh.mobile.DshBridge
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * 本机 DSH 引擎生命周期（进程内单例，供 [DshRuntimeModule] 与 [DshRuntimeService] 共用）。
 *
 * 流程：`prepare()` 读资产清单 + 安装 rootfs；`start()` 用 PRoot 起
 * `/usr/local/bin/dsh web --no-open --host 127.0.0.1 --port 0`，从 stdout 抓
 * `dsh web: <url>`，再做一次回环 HTTP 健康检查后才算 running。
 *
 * 关键约束：
 *  - token 只在内存里（[token] 字段 + start() 返回值）；事件、`logs()`、`status()` 全部脱敏；
 *  - PRoot 必须从 `nativeLibraryDir` 执行（Android 10+ 禁止从数据目录执行）；
 *  - 停止时用 [ProcessReaper] 杀掉整棵进程树 + 环境标记匹配到的孤儿，避免端口残留。
 */
object DshRuntimeManager {

    const val EVENT_RUNTIME = "DshRuntimeEvent"

    private const val LOG_CAPACITY = 500
    private const val URL_WAIT_MS = 90_000L
    private const val HEALTH_WAIT_MS = 45_000L
    private const val STOP_GRACE_MS = 5_000L

    const val PHASE_MISSING = "missing"
    const val PHASE_READY = "ready"
    const val PHASE_INSTALLING = "installing"
    const val PHASE_STARTING = "starting"
    const val PHASE_RUNNING = "running"
    const val PHASE_STOPPED = "stopped"
    const val PHASE_ERROR = "error"

    data class PrepareInfo(
        val version: String,
        val status: String,
        val progress: Double,
        val targetId: String?,
    )

    data class StartInfo(
        val url: String,
        val port: Int,
        val token: String,
        val pid: Int,
    )

    data class StatusInfo(
        val running: Boolean,
        val version: String?,
        val url: String?,
        val pid: Int,
        val startedAt: Long,
    )

    private val stateLock = Any()
    private val installLock = Any()

    private val logs = RuntimeLogBuffer(LOG_CAPACITY)

    @Volatile private var appContext: Context? = null
    @Volatile private var manifest: RuntimeManifest? = null
    @Volatile private var installedFor: String? = null
    @Volatile private var process: Process? = null
    @Volatile private var running = false
    @Volatile private var rawUrl: String? = null
    @Volatile private var token: String = ""
    @Volatile private var pid: Int = 0
    @Volatile private var startedAt: Long = 0L
    @Volatile private var marker: String = ""
    @Volatile private var phase: String = PHASE_MISSING
    @Volatile private var progress: Double = 0.0
    @Volatile private var cancelRequested: Boolean = false

    fun attach(context: Context) {
        appContext = context.applicationContext
    }

    private fun requireContext(): Context =
        appContext ?: throw RuntimeFailure(RuntimeErrorCodes.START, "原生运行时尚未初始化（缺少 Application context）")

    // ------------------------------------------------------------------
    // 对外 API
    // ------------------------------------------------------------------

    fun prepare(): PrepareInfo {
        val resolved = ensureReady()
        return PrepareInfo(
            version = resolved.engineVersion,
            status = phase,
            progress = progress,
            targetId = resolved.targetId,
        )
    }

    fun start(): StartInfo {
        val context = requireContext()
        synchronized(stateLock) {
            val existing = rawUrl
            if (running && existing != null && process != null) {
                return StartInfo(existing, RuntimeUrls.portOf(existing), token, pid)
            }
        }
        val resolved = ensureReady()
        val already = synchronized(stateLock) {
            val existing = rawUrl
            if (running && existing != null && process != null) {
                StartInfo(existing, RuntimeUrls.portOf(existing), token, pid)
            } else {
                null
            }
        }
        if (already != null) return already
        return launch(context, resolved)
    }

    fun stop(): Boolean {
        cancelRequested = true
        val context = appContext
        var current: Process? = null
        var currentMarker = ""
        synchronized(stateLock) {
            current = process
            currentMarker = marker
            process = null
            running = false
            rawUrl = null
            token = ""
            pid = 0
            startedAt = 0L
            phase = PHASE_STOPPED
            progress = 0.0
        }
        val target = current
        if (target != null) {
            ProcessReaper.terminate(target, currentMarker, STOP_GRACE_MS)
            logs.add("[runtime] 引擎已停止")
        }
        if (context != null) {
            try {
                DshRuntimeService.stop(context)
            } catch (_: Throwable) {
                // 服务未启动或系统拒绝：不影响停止结果。
            }
        }
        return true
    }

    fun status(): StatusInfo {
        val currentManifest = manifest
        synchronized(stateLock) {
            val url = rawUrl?.let { RuntimeUrls.redact(it) }
            return StatusInfo(
                running = running && process != null,
                version = currentManifest?.engineVersion,
                url = url,
                pid = if (pid > 0 && running) pid else 0,
                startedAt = if (running) startedAt else 0L,
            )
        }
    }

    fun recentLogs(): List<String> = logs.snapshot()

    fun wipe(): Boolean {
        stop()
        val context = requireContext()
        val installer = RuntimeInstaller(context, ::onInstallProgress)
        val result = installer.wipe()
        synchronized(stateLock) {
            manifest = null
            installedFor = null
            phase = PHASE_MISSING
            progress = 0.0
        }
        logs.clear()
        logs.add("[runtime] 已清除本机运行时（保留 files/dsh-home）")
        return result
    }

    // ------------------------------------------------------------------
    // 准备（清单 + 安装）
    // ------------------------------------------------------------------

    private fun installKey(resolved: RuntimeManifest): String =
        "${resolved.targetId}:${resolved.engineVersion}:${resolved.rootfsSha256 ?: "nohash"}"

    private fun ensureReady(): RuntimeManifest {
        val context = requireContext()
        val resolved = manifest ?: run {
            setPhase(PHASE_MISSING, 0.0)
            emitProgress("manifest", 0.01, "读取 APK 内 runtime 清单")
            val found = RuntimeManifestResolver.resolve(context.assets)
            found.warnings.forEach { logs.add("[runtime][warn] $it") }
            logs.add(
                "[runtime] target=${found.targetId} abi=${found.abi ?: "?"} engine=${found.engineVersion} " +
                    "rootfs=${found.rootfsAsset} (${found.compression})",
            )
            synchronized(stateLock) { manifest = found }
            found
        }
        val key = installKey(resolved)
        if (installedFor == key) {
            setPhase(PHASE_READY, 1.0)
            return resolved
        }
        synchronized(installLock) {
            if (installedFor == key) return resolved
            val installer = RuntimeInstaller(context, ::onInstallProgress)
            if (installer.isInstalled(resolved)) {
                installedFor = key
                setPhase(PHASE_READY, 1.0)
                emitProgress("complete", 1.0, "运行时已就绪")
                return resolved
            }
            setPhase(PHASE_INSTALLING, 0.0)
            emitProgress("manifest", 0.02, "开始安装本机运行时")
            installer.ensureInstalled(resolved)
            installedFor = key
            setPhase(PHASE_READY, 1.0)
        }
        return resolved
    }

    // ------------------------------------------------------------------
    // 启动
    // ------------------------------------------------------------------

    private fun launch(context: Context, resolved: RuntimeManifest): StartInfo {
        cancelRequested = false
        val installer = RuntimeInstaller(context, ::onInstallProgress)
        val rootfs = installer.rootfsDir(resolved.targetId)
        if (!rootfs.isDirectory) {
            throw RuntimeFailure(
                RuntimeErrorCodes.INSTALL,
                "rootfs 尚未安装完成：${rootfs.absolutePath}",
            )
        }
        val dshHome = installer.ensureDshHome()
        val proot = resolveProot(context)
        val prootTmp = File(context.cacheDir, "proot").apply { mkdirs() }
        val instanceMarker = "dsh-" + UUID.randomUUID().toString().substring(0, 18)

        val resolvConf = writeResolvConf(context)
        // Phase 5：本机 DSH 首次启动的插件引导（GitHub Release → profiles/web）。
        // 这里刻意不持有 stateLock：引导可能要跑几分钟（网络 + pnpm），锁住的话
        // stop()/status() 会一起卡死；引导失败只落日志，绝不阻断下面的 dsh web。
        runPluginBootstrap(context, rootfs, dshHome, proot, resolvConf)
        val command = buildProotCommand(proot, rootfs, dshHome, resolvConf)
        logs.add("[runtime] 启动 ${command.first()} ${command.drop(1).joinToString(" ")}")

        val builder = ProcessBuilder(command)
        builder.directory(dshHome)
        builder.redirectErrorStream(false)
        val environment = builder.environment()
        environment.clear()
        environment["HOME"] = dshHome.absolutePath
        environment["DSH_HOME"] = dshHome.absolutePath
        environment["TMPDIR"] = prootTmp.absolutePath
        environment["PROOT_TMP_DIR"] = prootTmp.absolutePath
        // Termux PRoot is a bionic PIE; keep its bundled loader and libraries next
        // to libproot.so in nativeLibraryDir (Android forbids exec from app data).
        val nativeLibDir = File(context.applicationInfo.nativeLibraryDir)
        environment["LD_LIBRARY_PATH"] = nativeLibDir.absolutePath
        File(nativeLibDir, "libproot-loader.so").takeIf { it.isFile }?.let {
            environment["PROOT_LOADER"] = it.absolutePath
        }
        environment["TERM"] = "xterm-256color"
        environment["LANG"] = "C.UTF-8"
        environment["DSH_RUNTIME_MARKER"] = instanceMarker
        environment["DSH_RUNTIME_OWNER"] = instanceMarker

        setPhase(PHASE_STARTING, 0.0)
        emitProgress("start", 0.0, "启动本机引擎")

        val started = try {
            builder.start()
        } catch (error: Throwable) {
            throw RuntimeFailure(
                RuntimeErrorCodes.START,
                "无法启动 PRoot（${proot.absolutePath}）：${error.message}",
                error,
            )
        }
        val urlLatch = CountDownLatch(1)
        synchronized(stateLock) {
            process = started
            marker = instanceMarker
            running = true
            rawUrl = null
            token = ""
            pid = ProcessReaper.pidOf(started)
            startedAt = 0L
        }
        startReaders(started, urlLatch)
        startExitWaiter(started)

        try {
            DshRuntimeService.start(context)
        } catch (error: Throwable) {
            logs.add("[runtime][warn] 前台服务启动失败：${error.message}")
        }

        val deadline = System.currentTimeMillis() + URL_WAIT_MS
        while (System.currentTimeMillis() < deadline) {
            if (cancelRequested) {
                abort(started, instanceMarker)
                throw RuntimeFailure(RuntimeErrorCodes.STOP, "启动已被取消")
            }
            if (awaitLatch(urlLatch, 150)) break
            if (!isCurrent(started)) {
                abort(started, instanceMarker)
                throw RuntimeFailure(
                    RuntimeErrorCodes.START,
                    "本机引擎在打印访问地址前退出（详见 logs()）",
                )
            }
        }
        val url = rawUrl
        if (url == null) {
            abort(started, instanceMarker)
            throw RuntimeFailure(
                RuntimeErrorCodes.TIMEOUT,
                "等待 `dsh web:` 地址超时（${URL_WAIT_MS / 1000}s）；详见 logs()",
            )
        }
        emitProgress("start", 0.5, "等待本机引擎监听回环地址")
        if (!waitHealthy(url, started)) {
            abort(started, instanceMarker)
            throw RuntimeFailure(
                RuntimeErrorCodes.HEALTH,
                "本机引擎回环地址健康检查失败：${RuntimeUrls.redact(url)}",
            )
        }
        synchronized(stateLock) {
            if (process === started) {
                rawUrl = url
                token = RuntimeUrls.extractToken(url) ?: ""
                startedAt = System.currentTimeMillis()
                phase = PHASE_RUNNING
                progress = 1.0
            }
        }
        emitProgress("start", 1.0, "本机引擎已启动")
        logs.add("[runtime] ready ${RuntimeUrls.redact(url)}")
        val current = status()
        return StartInfo(
            url = url,
            port = RuntimeUrls.portOf(url),
            token = token,
            pid = current.pid,
        )
    }

    // ------------------------------------------------------------------
    // 插件引导（Phase 5）
    // ------------------------------------------------------------------

    /**
     * 首次启动的插件引导：把 `assets/runtime/plugins.json` 的包逐个从 GitHub Release
     * 装进 `files/dsh-home/profiles/web`（状态/重试语义见 [ProfileBootstrap] 的注释）。
     *
     * 失败绝不外抛 —— 一个插件都没装上时，本机引擎也必须能起 `dsh web`。
     */
    private fun runPluginBootstrap(
        context: Context,
        rootfs: File,
        dshHome: File,
        proot: File,
        resolvConf: File?,
    ) {
        try {
            ProfileBootstrap(
                context = context,
                dshHome = dshHome,
                rootfs = rootfs,
                proot = proot,
                resolvConf = resolvConf,
                log = ::bootstrapLog,
                isCancelled = { cancelRequested },
            ).run()
        } catch (error: Throwable) {
            logs.add(
                "[bootstrap][warn] 插件引导异常（不影响引擎启动）：" +
                    (error.message ?: error.javaClass.simpleName),
            )
        }
    }

    /** 引导日志：进环形缓冲（写入即脱敏）并作为 log 事件推给 JS，UI 能看到进度。 */
    private fun bootstrapLog(line: String) {
        logs.add(line)
        emitLog("stdout", line)
    }

    private fun resolveProot(context: Context): File {
        val nativeLibDir = try {
            File(context.applicationInfo.nativeLibraryDir)
        } catch (_: Throwable) {
            null
        }
        val candidates = listOfNotNull(nativeLibDir?.let { File(it, "libproot.so") }, nativeLibDir?.let { File(it, "proot") })
        val proot = candidates.firstOrNull { it.isFile && it.canExecute() }
        if (proot != null) return proot
        throw RuntimeFailure(
            RuntimeErrorCodes.START,
            "缺少 PRoot：请把 Android bionic proot（Termux 版）作为 jniLibs/<abi>/libproot.so 一起打包" +
                "（nativeLibraryDir=${nativeLibDir?.absolutePath ?: "?"}）。",
        )
    }

    private fun buildProotCommand(
        proot: File,
        rootfs: File,
        dshHome: File,
        resolvConf: File?,
    ): List<String> = buildList {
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
        if (resolvConf != null) {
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
        add("web")
        add("--no-open")
        add("--host")
        add("127.0.0.1")
        add("--port")
        add("0")
    }

    /**
     * Docker exports an empty /etc/resolv.conf (it was a bind mount in the
     * image), so the guest glibc has no DNS and pnpm/DSH requests fail with
     * "Temporary failure in name resolution". Write the Android active
     * network's DNS servers and bind that file into the guest.
     */
    private fun writeResolvConf(context: Context): File? {
        val servers = try {
            val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val properties: LinkProperties? = manager?.activeNetwork?.let { manager.getLinkProperties(it) }
            properties?.dnsServers
                ?.mapNotNull { it.hostAddress }
                ?.filter { it.isNotBlank() }
                ?.distinct()
                ?.take(3)
                .orEmpty()
        } catch (_: Throwable) {
            emptyList()
        }
        val effective = servers.ifEmpty { listOf("10.0.2.3", "8.8.8.8") }
        return try {
            val file = File(context.filesDir, "runtime/resolv.conf")
            file.parentFile?.mkdirs()
            file.writeText(effective.joinToString("\n") { "nameserver $it" } + "\n")
            file
        } catch (_: Throwable) {
            null
        }
    }

    // ------------------------------------------------------------------
    // 输出读取 / 退出
    // ------------------------------------------------------------------

    private fun startReaders(process: Process, urlLatch: CountDownLatch) {
        // 进程退出后流会关闭，线程自然结束；不用 join，避免阻塞调用线程。
        Thread {
            readStream(process.inputStream.bufferedReader(), "stdout", urlLatch, process)
        }.apply {
            name = "dsh-runtime-stdout"
            isDaemon = true
            start()
        }
        Thread {
            readStream(process.errorStream.bufferedReader(), "stderr", urlLatch, process)
        }.apply {
            name = "dsh-runtime-stderr"
            isDaemon = true
            start()
        }
    }

    private fun readStream(
        reader: BufferedReader,
        stream: String,
        urlLatch: CountDownLatch,
        process: Process,
    ) {
        try {
            reader.use { buffered ->
                while (true) {
                    val line = buffered.readLine() ?: break
                    if (line.isEmpty()) continue
                    logs.add(if (stream == "stderr") "[stderr] $line" else line)
                    emitLog(stream, line)
                    // 只接受「当前这次启动」的进程输出，避免已停止/已重启的旧 reader 写回旧地址。
                    if (rawUrl == null && isCurrent(process)) {
                        val found = RuntimeUrls.firstLoopbackUrl(line)
                        if (found != null) {
                            synchronized(stateLock) {
                                if (rawUrl == null && process === this.process) rawUrl = found
                            }
                            urlLatch.countDown()
                        }
                    }
                }
            }
        } catch (_: Throwable) {
            // 进程关闭流属于正常退出路径。
        }
    }

    private fun startExitWaiter(process: Process) {
        Thread {
            val code = try {
                process.waitFor()
            } catch (_: Throwable) {
                -1
            }
            handleExit(process, code)
        }.apply {
            name = "dsh-runtime-exit"
            isDaemon = true
            start()
        }
    }

    private fun handleExit(process: Process, code: Int) {
        synchronized(stateLock) {
            if (this.process !== process) return
            this.process = null
            running = false
            rawUrl = null
            token = ""
            pid = 0
            startedAt = 0L
            phase = if (code == 0) PHASE_STOPPED else PHASE_ERROR
        }
        logs.add("[runtime] 引擎进程退出（code=$code）")
        emitExit(code)
        val context = appContext ?: return
        try {
            DshRuntimeService.stop(context)
        } catch (_: Throwable) {
            // 服务已不存在。
        }
    }

    private fun abort(process: Process, instanceMarker: String) {
        ProcessReaper.terminate(process, instanceMarker, STOP_GRACE_MS)
        synchronized(stateLock) {
            if (this.process === process) {
                this.process = null
                running = false
                rawUrl = null
                token = ""
                pid = 0
                startedAt = 0L
                phase = PHASE_ERROR
            }
        }
        val context = appContext ?: return
        try {
            DshRuntimeService.stop(context)
        } catch (_: Throwable) {
        }
    }

    private fun isCurrent(candidate: Process): Boolean = synchronized(stateLock) { process === candidate }

    // ------------------------------------------------------------------
    // 健康检查
    // ------------------------------------------------------------------

    private fun awaitLatch(latch: CountDownLatch, timeoutMs: Long): Boolean = try {
        latch.await(timeoutMs, TimeUnit.MILLISECONDS)
    } catch (_: InterruptedException) {
        Thread.currentThread().interrupt()
        cancelRequested = true
        false
    }

    private fun waitHealthy(url: String, process: Process): Boolean {
        val deadline = System.currentTimeMillis() + HEALTH_WAIT_MS
        var attempt = 0
        while (System.currentTimeMillis() < deadline) {
            if (cancelRequested || !isCurrent(process)) return false
            if (probe(url)) {
                logs.add("[runtime] 健康检查通过（第 ${attempt + 1} 次）")
                return true
            }
            attempt++
            try {
                Thread.sleep(300)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                return false
            }
        }
        return false
    }

    private fun probe(url: String): Boolean {
        var connection: HttpURLConnection? = null
        try {
            connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 2000
                readTimeout = 2000
                instanceFollowRedirects = false
                useCaches = false
            }
            val code = connection.responseCode
            // 401/403 也说明服务在监听（token 校验生效）；只要不是 5xx / 连不上就算健康。
            return code in 200..499
        } catch (_: Throwable) {
            return false
        } finally {
            try {
                connection?.disconnect()
            } catch (_: Throwable) {
            }
        }
    }

    // ------------------------------------------------------------------
    // 事件
    // ------------------------------------------------------------------

    private fun onInstallProgress(installPhase: String, overall: Double, message: String?) {
        setPhase(if (installPhase == "complete") PHASE_READY else PHASE_INSTALLING, overall)
        emitProgress(installPhase, overall, message)
    }

    private fun setPhase(next: String, nextProgress: Double) {
        synchronized(stateLock) {
            phase = next
            progress = nextProgress.coerceIn(0.0, 1.0)
        }
    }

    private fun emitProgress(eventPhase: String, value: Double, message: String?) {
        emit(Arguments.createMap().apply {
            putString("type", "progress")
            putString("phase", eventPhase)
            putDouble("progress", value.coerceIn(0.0, 1.0))
            if (message != null) putString("message", message) else putNull("message")
        })
    }

    private fun emitLog(stream: String, line: String) {
        emit(Arguments.createMap().apply {
            putString("type", "log")
            putString("stream", stream)
            putString("line", RuntimeUrls.redact(line))
            putDouble("at", System.currentTimeMillis().toDouble())
        })
    }

    private fun emitExit(code: Int) {
        emit(Arguments.createMap().apply {
            putString("type", "exit")
            putInt("code", code)
            putNull("signal")
            putDouble("at", System.currentTimeMillis().toDouble())
        })
    }

    fun emitError(code: String, message: String) {
        emit(Arguments.createMap().apply {
            putString("type", "error")
            putString("code", code)
            putString("message", RuntimeUrls.redact(message))
        })
    }

    private fun emit(payload: WritableMap) {
        DshBridge.emit(EVENT_RUNTIME, payload)
    }

    /** 供测试/诊断：当前是否认为引擎在运行。 */
    fun isRunning(): Boolean = synchronized(stateLock) { running && process != null }

    /** 供服务重启兜底：系统重启服务但进程没了时，直接收摊。 */
    fun shouldHoldService(): Boolean = isRunning()
}
