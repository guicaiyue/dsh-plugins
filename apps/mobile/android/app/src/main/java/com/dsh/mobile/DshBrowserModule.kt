package com.dsh.mobile

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.UUID
import java.util.concurrent.Executors

/**
 * 内置浏览器回环桥原生模块（DshBrowser）。
 *
 * JS 侧 `src/native/browser/index.ts` 负责启动/停止与事件订阅：
 *  - startBridge({ url, headers, target }) → { port, sessionId }
 *  - stopBridge(sessionId?) → true
 *  - getStatus() → { running, port, activeConnections, ... }
 *  - 事件 DshBrowserEvent：connection-opened / connection-closed / upgrade-failed / error
 *
 * 只有 Android 实现真实回环桥；iOS 在 JS 侧降级为 E_UNSUPPORTED（T6b 补齐）。
 */
@ReactModule(name = DshBrowserModule.NAME)
class DshBrowserModule(private val appContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(appContext) {

    companion object {
        const val NAME = "DshBrowser"
        const val EVENT_BROWSER = "DshBrowserEvent"
    }

    private data class TargetInfo(
        val host: String,
        val port: Int,
        val scheme: String,
        val mode: String?,
    )

    private val controlExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "dsh-browser-control").apply { isDaemon = true }
    }
    private val lock = Any()
    private var bridge: DshBrowserBridge? = null

    override fun getName(): String = NAME

    // NativeEventEmitter 要求
    @ReactMethod
    fun addListener(eventName: String) {
    }

    @ReactMethod
    fun removeListeners(count: Double) {
    }

    @ReactMethod
    fun startBridge(options: ReadableMap, promise: Promise) {
        controlExecutor.execute {
            try {
                val url = if (options.hasKey("url") && !options.isNull("url")) {
                    options.getString("url")
                } else {
                    null
                }
                if (url.isNullOrBlank()) {
                    promise.reject("E_BROWSER_OPTIONS", "缺少 url")
                    return@execute
                }
                val headers = parseHeaders(options)
                val target = parseTarget(options)
                val connectTimeoutMs = if (
                    options.hasKey("connectTimeoutMs") && !options.isNull("connectTimeoutMs")
                ) {
                    options.getDouble("connectTimeoutMs").toLong()
                } else {
                    10_000L
                }
                val sessionId = UUID.randomUUID().toString()
                val next = DshBrowserBridge(
                    sessionId = sessionId,
                    wsUrl = url,
                    headers = headers,
                    targetHost = target.host,
                    targetPort = target.port,
                    targetScheme = target.scheme,
                    targetMode = target.mode,
                    connectTimeoutMs = connectTimeoutMs,
                    onEvent = { payload -> emitEvent(payload) },
                )
                synchronized(lock) {
                    val old = bridge
                    bridge = null
                    if (old != null) old.stop()
                }
                next.start()
                synchronized(lock) {
                    bridge = next
                }
                val result = Arguments.createMap()
                result.putString("sessionId", sessionId)
                result.putInt("port", next.port)
                promise.resolve(result)
            } catch (error: Throwable) {
                promise.reject(
                    "E_BROWSER_BRIDGE",
                    error.message ?: "无法启动预览回环桥",
                    error,
                )
            }
        }
    }

    @ReactMethod
    fun stopBridge(sessionId: String?, promise: Promise) {
        controlExecutor.execute {
            try {
                synchronized(lock) {
                    val current = bridge
                    if (current != null && (sessionId == null || sessionId == current.sessionId)) {
                        bridge = null
                        current.stop()
                    }
                }
                promise.resolve(true)
            } catch (error: Throwable) {
                promise.reject(
                    "E_BROWSER_BRIDGE",
                    error.message ?: "停止预览回环桥失败",
                    error,
                )
            }
        }
    }

    @ReactMethod
    fun getStatus(promise: Promise) {
        controlExecutor.execute {
            synchronized(lock) {
                val current = bridge
                val map = Arguments.createMap()
                map.putBoolean("running", current != null)
                if (current != null) {
                    map.putString("sessionId", current.sessionId)
                    map.putInt("port", current.port)
                    map.putInt("activeConnections", current.activeConnectionCount())
                    map.putInt("totalConnections", current.totalConnectionCount())
                    map.putString("targetHost", current.targetHost)
                    map.putInt("targetPort", current.targetPort)
                    map.putString("targetScheme", current.targetScheme)
                    if (current.targetMode != null) {
                        map.putString("mode", current.targetMode)
                    }
                }
                promise.resolve(map)
            }
        }
    }

    override fun invalidate() {
        try {
            controlExecutor.execute {
                synchronized(lock) {
                    bridge?.stop()
                    bridge = null
                }
            }
        } catch (_: Throwable) {
        }
        controlExecutor.shutdown()
        super.invalidate()
    }

    private fun parseHeaders(options: ReadableMap): List<Pair<String, String>> {
        if (!options.hasKey("headers") || options.isNull("headers")) return emptyList()
        val map = options.getMap("headers") ?: return emptyList()
        val result = mutableListOf<Pair<String, String>>()
        val iterator = map.keySetIterator()
        while (iterator.hasNextKey()) {
            val key = iterator.nextKey()
            if (map.hasKey(key) && !map.isNull(key)) {
                val value = map.getString(key)
                if (value != null) result.add(key to value)
            }
        }
        return result
    }

    private fun parseTarget(options: ReadableMap): TargetInfo {
        val map = if (options.hasKey("target") && !options.isNull("target")) {
            options.getMap("target")
        } else {
            null
        }
        val host = if (map != null && map.hasKey("host") && !map.isNull("host")) {
            map.getString("host") ?: "localhost"
        } else {
            "localhost"
        }
        val port = if (map != null && map.hasKey("port") && !map.isNull("port")) {
            readInt(map, "port")
        } else {
            0
        }
        val scheme = if (map != null && map.hasKey("scheme") && !map.isNull("scheme")) {
            map.getString("scheme") ?: "http"
        } else {
            "http"
        }
        val mode = if (map != null && map.hasKey("mode") && !map.isNull("mode")) {
            map.getString("mode")
        } else {
            null
        }
        return TargetInfo(host, port, scheme, mode)
    }

    private fun readInt(map: ReadableMap, key: String): Int {
        return try {
            map.getInt(key)
        } catch (_: Throwable) {
            try {
                map.getDouble(key).toInt()
            } catch (_: Throwable) {
                0
            }
        }
    }

    private fun emitEvent(payload: Map<String, Any?>) {
        val map = Arguments.createMap()
        for ((key, value) in payload) {
            when (value) {
                null -> map.putNull(key)
                is String -> map.putString(key, value)
                is Int -> map.putInt(key, value)
                is Long -> map.putDouble(key, value.toDouble())
                is Boolean -> map.putBoolean(key, value)
                is Double -> map.putDouble(key, value)
                else -> map.putString(key, value.toString())
            }
        }
        try {
            appContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_BROWSER, map)
        } catch (_: Throwable) {
            // JS 运行时尚未就绪或已销毁：忽略事件，由 JS 侧下一次状态/操作恢复。
        }
    }
}
