package com.dsh.mobile

import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * 内置浏览器本地回环桥（T6a）。
 *
 * 在 127.0.0.1 的临时端口上监听 TCP；每条本地连接对应一条到宿主
 * `/api/mobile/v1/preview` 的 WebSocket，原始 HTTP/WS 字节以二进制帧双向搬运：
 *  - 本地 → 宿主：WebView 写出的请求字节（支持 keep-alive、chunked、Cookie、WS 升级）；
 *  - 宿主 → 本地：宿主预览管道返回的响应字节（含宿主生成的失败页）；
 *  - 并发：每条连接一个读线程 + OkHttp WebSocket 回调，连接数有上限；
 *  - 取消：本地 socket 关闭或 stop() 会 cancel 对应 WS 并关闭连接；
 *  - 错误页：WS 升级失败（如 401/403/503）或连不上宿主时，给 WebView 回一段 HTML 错误页；
 *    同时发出 DshBrowserEvent，JS 侧按 401 触发 hostWeb 令牌刷新。
 */
internal class DshBrowserBridge(
    val sessionId: String,
    wsUrl: String,
    private val headers: List<Pair<String, String>>,
    val targetHost: String,
    val targetPort: Int,
    val targetScheme: String,
    val targetMode: String?,
    connectTimeoutMs: Long,
    private val onEvent: (Map<String, Any?>) -> Unit,
) {
    private val stopped = AtomicBoolean(false)
    private val activeConnections = AtomicInteger(0)
    private val totalConnections = AtomicInteger(0)
    private val connections = ConcurrentHashMap<String, BridgeConnection>()
    private val serverSocket = ServerSocket()
    private val executor: ExecutorService = Executors.newCachedThreadPool { runnable ->
        Thread(runnable, "dsh-browser-io").apply { isDaemon = true }
    }
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(connectTimeoutMs.coerceIn(1000L, 30_000L), TimeUnit.MILLISECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .retryOnConnectionFailure(false)
        .build()
    private val wsUrl: String = normalizeWsUrl(wsUrl)

    val port: Int
        get() = serverSocket.localPort

    fun activeConnectionCount(): Int = activeConnections.get()

    fun totalConnectionCount(): Int = totalConnections.get()

    fun start() {
        serverSocket.reuseAddress = true
        serverSocket.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0))
        executor.execute { acceptLoop() }
    }

    fun stop() {
        if (!stopped.compareAndSet(false, true)) return
        try {
            serverSocket.close()
        } catch (_: Throwable) {
        }
        for (connection in connections.values) {
            connection.close()
        }
        connections.clear()
        try {
            client.dispatcher.cancelAll()
            client.dispatcher.executorService.shutdown()
        } catch (_: Throwable) {
        }
        try {
            client.connectionPool.evictAll()
        } catch (_: Throwable) {
        }
        executor.shutdownNow()
    }

    private fun acceptLoop() {
        while (!stopped.get()) {
            val socket = try {
                serverSocket.accept()
            } catch (error: IOException) {
                if (stopped.get()) break
                Log.w(TAG, "accept failed: ${error.message}")
                continue
            }
            if (stopped.get()) {
                closeQuietly(socket)
                break
            }
            if (activeConnections.get() >= MAX_CONNECTIONS) {
                executor.execute {
                    writeSimpleErrorAndClose(
                        socket,
                        503,
                        "预览连接数已达上限",
                        "Too many preview connections.",
                    )
                }
                continue
            }
            executor.execute { handleSocket(socket) }
        }
    }

    private fun handleSocket(socket: Socket) {
        val id = UUID.randomUUID().toString()
        val connection = BridgeConnection(
            socket = socket,
            onClosed = {
                connections.remove(id)
                val remaining = activeConnections.decrementAndGet().coerceAtLeast(0)
                emit(
                    mapOf(
                        "type" to "connection-closed",
                        "sessionId" to sessionId,
                        "connectionId" to id,
                        "activeConnections" to remaining,
                    ),
                )
            },
        )
        connections[id] = connection
        val active = activeConnections.incrementAndGet()
        totalConnections.incrementAndGet()
        emit(
            mapOf(
                "type" to "connection-opened",
                "sessionId" to sessionId,
                "connectionId" to id,
                "activeConnections" to active,
            ),
        )

        try {
            socket.tcpNoDelay = true
            val requestBuilder = Request.Builder().url(wsUrl)
            for ((name, value) in headers) {
                try {
                    requestBuilder.header(name, value)
                } catch (_: IllegalArgumentException) {
                    // OkHttp 不允许手工设置的握手头（Host/Upgrade 等）跳过，由 WS 握手自己生成。
                }
            }
            val listener = object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    connection.attach(webSocket)
                    if (stopped.get() || connection.isClosed()) {
                        try {
                            webSocket.cancel()
                        } catch (_: Throwable) {
                        }
                    }
                }

                override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                    connection.writeToLocal(bytes.toByteArray())
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    connection.writeToLocal(text.toByteArray(StandardCharsets.UTF_8))
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    try {
                        webSocket.close(1000, null)
                    } catch (_: Throwable) {
                    }
                    connection.close()
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    connection.close()
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    if (connection.isClosed()) {
                        // 本地 socket 已关闭/桥已停止触发的取消，不是需要报给 JS 的错误。
                        try {
                            response?.close()
                        } catch (_: Throwable) {
                        }
                        return
                    }
                    val status = response?.code
                    if (status != null) {
                        emit(
                            mapOf(
                                "type" to "upgrade-failed",
                                "sessionId" to sessionId,
                                "status" to status,
                                "message" to response.message.ifBlank { t.message ?: "upgrade failed" },
                            ),
                        )
                        if (!connection.hasStartedResponse()) {
                            connection.writeErrorPage(
                                status,
                                "预览服务拒绝连接（HTTP $status）",
                                "Preview bridge rejected the connection (HTTP $status).",
                            )
                        }
                    } else {
                        emit(
                            mapOf(
                                "type" to "error",
                                "sessionId" to sessionId,
                                "message" to (t.message ?: "websocket error"),
                            ),
                        )
                        if (!connection.hasStartedResponse()) {
                            connection.writeErrorPage(
                                502,
                                "无法连接到宿主预览服务",
                                "Cannot reach the host preview service.",
                            )
                        }
                    }
                    try {
                        response?.close()
                    } catch (_: Throwable) {
                    }
                    connection.close()
                }
            }
            val ws = client.newWebSocket(requestBuilder.build(), listener)
            connection.attach(ws)
            if (stopped.get() || connection.isClosed()) {
                try {
                    ws.cancel()
                } catch (_: Throwable) {
                }
                return
            }

            val input = socket.getInputStream()
            val buffer = ByteArray(READ_BUFFER_BYTES)
            while (!stopped.get() && !connection.isClosed()) {
                val read = try {
                    input.read(buffer)
                } catch (_: IOException) {
                    -1
                }
                if (read < 0) break
                if (read == 0) continue
                // 发往宿主方向的水位：WS 排队超过阈值就暂缓读本地 socket，形成 TCP 背压。
                var waited = 0
                while (
                    !stopped.get() &&
                    !connection.isClosed() &&
                    ws.queueSize() > HIGH_WATER_BYTES &&
                    waited < BACKPRESSURE_MAX_WAIT_MS
                ) {
                    try {
                        Thread.sleep(20)
                    } catch (_: InterruptedException) {
                        break
                    }
                    waited += 20
                }
                if (stopped.get() || connection.isClosed()) break
                val chunk = buffer.copyOf(read).toByteString()
                if (!ws.send(chunk)) break
            }
            if (!connection.isClosed()) {
                try {
                    ws.close(1000, "local closed")
                } catch (_: Throwable) {
                }
                connection.close()
            }
        } catch (error: Throwable) {
            if (!connection.isClosed()) {
                emit(
                    mapOf(
                        "type" to "error",
                        "sessionId" to sessionId,
                        "message" to (error.message ?: "bridge error"),
                    ),
                )
            }
            connection.close()
        }
    }

    private fun emit(payload: Map<String, Any?>) {
        try {
            onEvent(payload)
        } catch (_: Throwable) {
        }
    }

    private fun writeSimpleErrorAndClose(
        socket: Socket,
        status: Int,
        title: String,
        detail: String,
    ) {
        try {
            val body = errorHtml(title, detail, status).toByteArray(StandardCharsets.UTF_8)
            val head = "HTTP/1.1 $status ${reasonPhrase(status)}\r\n" +
                "Content-Type: text/html; charset=utf-8\r\n" +
                "Content-Length: ${body.size}\r\n" +
                "Connection: close\r\n\r\n"
            val out = socket.getOutputStream()
            out.write(head.toByteArray(StandardCharsets.US_ASCII))
            out.write(body)
            out.flush()
        } catch (_: Throwable) {
        } finally {
            closeQuietly(socket)
        }
    }

    private inner class BridgeConnection(
        private val socket: Socket,
        private val onClosed: () -> Unit,
    ) {
        private val closed = AtomicBoolean(false)
        private val responseStarted = AtomicBoolean(false)

        @Volatile
        private var webSocket: WebSocket? = null

        fun attach(ws: WebSocket) {
            webSocket = ws
        }

        fun isClosed(): Boolean = closed.get()

        fun hasStartedResponse(): Boolean = responseStarted.get()

        fun writeToLocal(bytes: ByteArray) {
            if (bytes.isEmpty() || closed.get()) return
            responseStarted.set(true)
            try {
                val out = socket.getOutputStream()
                out.write(bytes)
                out.flush()
            } catch (_: IOException) {
                close()
            } catch (_: Throwable) {
                close()
            }
        }

        fun writeErrorPage(status: Int, title: String, detail: String) {
            if (closed.get() || !responseStarted.compareAndSet(false, true)) return
            try {
                val body = errorHtml(title, detail, status).toByteArray(StandardCharsets.UTF_8)
                val head = "HTTP/1.1 $status ${reasonPhrase(status)}\r\n" +
                    "Content-Type: text/html; charset=utf-8\r\n" +
                    "Content-Length: ${body.size}\r\n" +
                    "Connection: close\r\n\r\n"
                val out = socket.getOutputStream()
                out.write(head.toByteArray(StandardCharsets.US_ASCII))
                out.write(body)
                out.flush()
            } catch (_: Throwable) {
            }
        }

        fun close() {
            if (!closed.compareAndSet(false, true)) return
            try {
                webSocket?.cancel()
            } catch (_: Throwable) {
            }
            closeQuietly(socket)
            try {
                onClosed()
            } catch (_: Throwable) {
            }
        }
    }

    companion object {
        private const val TAG = "DshBrowserBridge"
        private const val MAX_CONNECTIONS = 64
        private const val READ_BUFFER_BYTES = 16 * 1024
        private const val HIGH_WATER_BYTES = 4L * 1024 * 1024
        private const val BACKPRESSURE_MAX_WAIT_MS = 15_000

        private fun normalizeWsUrl(raw: String): String {
            val trimmed = raw.trim()
            return when {
                trimmed.startsWith("ws://", true) || trimmed.startsWith("wss://", true) -> trimmed
                trimmed.startsWith("http://", true) -> "ws://" + trimmed.substring(7)
                trimmed.startsWith("https://", true) -> "wss://" + trimmed.substring(8)
                else -> throw IllegalArgumentException("url 必须是 ws:// 或 wss://")
            }
        }

        private fun reasonPhrase(status: Int): String = when (status) {
            400 -> "Bad Request"
            401 -> "Unauthorized"
            403 -> "Forbidden"
            404 -> "Not Found"
            502 -> "Bad Gateway"
            503 -> "Service Unavailable"
            else -> "Error"
        }

        private fun errorHtml(title: String, detail: String, status: Int): String =
            "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">" +
                "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
                "<title>$title</title><style>" +
                "body{margin:0;padding:28px 20px;font:15px/1.7 -apple-system,\"PingFang SC\",\"Noto Sans CJK SC\",sans-serif;" +
                "background:#14161a;color:#e6e8ec}" +
                "h1{margin:0 0 10px;font-size:17px;font-weight:600}" +
                "p{margin:0 0 10px;color:#a9b0bb}" +
                "code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#f0b849}" +
                "</style></head><body>" +
                "<h1>$title</h1><p>$detail</p><p>HTTP <code>$status</code></p></body></html>"

        private fun closeQuietly(socket: Socket) {
            try {
                socket.close()
            } catch (_: Throwable) {
            }
        }
    }
}
