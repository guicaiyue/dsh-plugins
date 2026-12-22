package com.dsh.mobile.runtime

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * 本机 DSH 引擎原生模块（`DshRuntime`）。
 *
 * JS 侧 `apps/mobile/src/native/runtime/index.ts` 是唯一消费者：
 *  - prepare() → { version, status, progress, targetId? }
 *  - start()   → { url, port, token, pid }（url 带 token，只在这里返回）
 *  - stop()    → true
 *  - status()  → { running, version, url(脱敏), pid, startedAt }
 *  - logs()    → string[]（最近日志，token 已脱敏）
 *  - wipe()    → true（保留 files/dsh-home）
 *  - 事件 `DshRuntimeEvent`：progress / log / exit / error
 *
 * 所有方法在单线程执行器上串行执行，避免并发 prepare/start 互相踩状态；
 * 失败通过 [RuntimeFailure.code] 直接作为 Promise reject code（E_RUNTIME_*）。
 */
@ReactModule(name = DshRuntimeModule.NAME)
class DshRuntimeModule(private val appContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(appContext) {

    companion object {
        const val NAME = "DshRuntime"
        const val EVENT_RUNTIME = "DshRuntimeEvent"
    }

    private val executor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "dsh-runtime-control").apply { isDaemon = true }
    }

    init {
        DshRuntimeManager.attach(appContext)
    }

    override fun getName(): String = NAME

    // NativeEventEmitter 要求
    @ReactMethod
    fun addListener(eventName: String) {
    }

    @ReactMethod
    fun removeListeners(count: Double) {
    }

    @ReactMethod
    fun prepare(promise: Promise) {
        runPromise(promise) {
            val info = DshRuntimeManager.prepare()
            Arguments.createMap().apply {
                putString("version", info.version)
                putString("status", info.status)
                putDouble("progress", info.progress)
                if (info.targetId != null) putString("targetId", info.targetId) else putNull("targetId")
            }
        }
    }

    @ReactMethod
    fun start(promise: Promise) {
        runPromise(promise) {
            val info = DshRuntimeManager.start()
            Arguments.createMap().apply {
                putString("url", info.url)
                putInt("port", info.port)
                putString("token", info.token)
                putInt("pid", info.pid)
            }
        }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        runPromise(promise) {
            DshRuntimeManager.stop()
            true
        }
    }

    @ReactMethod
    fun status(promise: Promise) {
        runPromise(promise) {
            val info = DshRuntimeManager.status()
            Arguments.createMap().apply {
                putBoolean("running", info.running)
                if (info.version != null) putString("version", info.version) else putNull("version")
                if (info.url != null) putString("url", info.url) else putNull("url")
                putInt("pid", info.pid)
                putDouble("startedAt", info.startedAt.toDouble())
            }
        }
    }

    @ReactMethod
    fun logs(promise: Promise) {
        runPromise(promise) {
            val array: WritableArray = Arguments.createArray()
            for (line in DshRuntimeManager.recentLogs()) array.pushString(line)
            array
        }
    }

    @ReactMethod
    fun wipe(promise: Promise) {
        runPromise(promise) {
            DshRuntimeManager.wipe()
            true
        }
    }

    private fun runPromise(promise: Promise, block: () -> Any?) {
        try {
            executor.execute {
                try {
                    val result = block()
                    when (result) {
                        null -> promise.resolve(null)
                        is WritableMap -> promise.resolve(result)
                        is WritableArray -> promise.resolve(result)
                        is Boolean -> promise.resolve(result)
                        is String -> promise.resolve(result)
                        is Number -> promise.resolve(result.toDouble())
                        else -> promise.resolve(result.toString())
                    }
                } catch (failure: RuntimeFailure) {
                    val message = failure.message ?: failure.code
                    DshRuntimeManager.emitError(failure.code, message)
                    promise.reject(failure.code, message, failure)
                } catch (error: Throwable) {
                    val message = error.message ?: error.javaClass.simpleName
                    DshRuntimeManager.emitError("E_RUNTIME", message)
                    promise.reject("E_RUNTIME", message, error)
                }
            }
        } catch (rejected: Throwable) {
            // 执行器已关闭（模块已 invalidate）：直接拒绝，避免 Promise 悬挂。
            promise.reject("E_RUNTIME", rejected.message ?: "运行时模块已销毁", rejected)
        }
    }

    override fun invalidate() {
        // 注意：不在这里杀引擎进程 —— JS 重载/Activity 重建时本机引擎应继续跑（由前台服务持有）。
        try {
            executor.shutdown()
        } catch (_: Throwable) {
        }
        super.invalidate()
    }
}
