package com.dawntick.app.lan

import android.content.Context
import com.dawntick.app.R
import com.dawntick.app.diag.NativeLog
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * 局域网同步（I-14）的 Android 传输层：只做监听、排队、取请求与回响应。
 *
 * 边界：
 * - socket 绑定**通配地址**（`ServerSocket(0)`，不指定网卡），对外广播/展示的是选中网卡的
 *   局域网 IPv4；逐请求仍校验来源必须是局域网地址（安全边界不在绑定地址上）；
 * - 配对码、令牌、范围与数据导出导入全在 TS（apps/web/src/lan-sync*.ts），
 *   这里不读数据库、不解释业务 JSON，只把请求编号入队，等 TS 的 poll/respond；
 * - 协议与两端对照见 apps/mobile/docs/lan-sync.contract.md。
 */
data class LanRequest(
    val id: Long,
    val method: String,
    val path: String,
    val query: String,
    val authorization: String?,
    val body: String,
    val receivedAt: Long,
    /** `mcp-` 开头的请求头，键为小写；只有外部 AI 会带 */
    val headers: Map<String, String> = emptyMap(),
) {
    /** 字段名与 Rust `lan_sync_poll`、TS `LanSyncRequest` 逐字一致。 */
    /** 转成 Capacitor 的 JSObject：call.resolve 只认 JSObject，JSONObject 不兼容。 */
    fun toJsObject(): com.getcapacitor.JSObject = com.getcapacitor.JSObject()
        .put("id", id)
        .put("method", method)
        .put("path", path)
        .put("query", query)
        .put("body", body)
        .put("receivedAt", receivedAt)
        .apply {
            authorization?.let { put("authorization", it) }
            if (headers.isNotEmpty()) put("headers", JSONObject(headers))
        }
}

/**
 * 外部 AI 访问的准入规则，与桌面 lan_sync.rs 的 `McpGate` 一致：
 * 只有 `POST /mcp`，令牌在排队之前就核对。
 */
class McpGate(private val token: String, val onRequest: () -> Unit) {
    /** 比较耗时不随内容变化，免得按响应时间逐字猜出令牌。 */
    fun accepts(authorization: String?): Boolean {
        val separator = authorization?.indexOf(' ') ?: -1
        if (authorization == null || separator <= 0 || token.isEmpty()) return false
        if (!authorization.substring(0, separator).equals("bearer", ignoreCase = true)) return false
        val given = authorization.substring(separator + 1).trim()
        return MessageDigest.isEqual(given.toByteArray(Charsets.UTF_8), token.toByteArray(Charsets.UTF_8))
    }
}

class LanSyncServer private constructor(
    private val context: Context,
    val host: String,
    val port: Int,
    private val serverSocket: ServerSocket,
    private val gate: McpGate?,
) {
    private class Reply(val status: Int, val body: String)

    private class RequestHead(
        val method: String,
        val path: String,
        val query: String,
        val authorization: String?,
        val contentLength: Int,
        val origin: String?,
        val host: String?,
        val headers: Map<String, String>,
    )

    private class RequestException(val status: Int, message: String) : Exception(message)

    private val running = AtomicBoolean(true)
    private val queue = LinkedBlockingQueue<LanRequest>(MAX_PENDING)
    private val waiters = ConcurrentHashMap<Long, ArrayBlockingQueue<Reply>>()
    private val nextId = AtomicLong(0)
    /** 正在处理的连接数：每个连接一个线程。 */
    private val active = AtomicInteger(0)
    private val pairFailures = PairFailures()
    // 线程启动即进入 acceptLoop，它用到的字段都要在这之前初始化
    private val acceptThread = Thread { acceptLoop() }.apply {
        isDaemon = true
        name = "lan-sync-accept"
        start()
    }

    /** 取一条待处理请求；队列空时 null。 */
    fun poll(): LanRequest? = queue.poll()

    /** 回写 TS 的处理结果；请求已超时或不存在时抛错。 */
    fun respond(id: Long, status: Int, body: String) {
        if (status !in 100..599) throw IllegalArgumentException("HTTP 状态码不合法：$status")
        if (body.toByteArray(Charsets.UTF_8).size > MAX_RESPONSE_BYTES) {
            throw IllegalArgumentException("响应体超过 20 MB 上限")
        }
        val waiter = waiters.remove(id) ?: throw IllegalStateException("请求已超时或不存在")
        waiter.offer(Reply(status, body))
    }

    /** 停止监听：关 socket 让 accept 退出，并清空队列与等待中的连接。 */
    fun stop() {
        if (!running.compareAndSet(true, false)) return
        runCatching { serverSocket.close() }
        waiters.clear()
        queue.clear()
    }

    private fun acceptLoop() {
        while (running.get()) {
            val client = try {
                serverSocket.accept()
            } catch (error: Exception) {
                if (!running.get()) break
                // 偶发错误不结束监听，只有 stop() 才退出；停顿一下避免空转
                NativeLog.warn(context, "sync", "LanSyncServer.acceptLoop 接受连接失败，继续监听", error)
                Thread.sleep(ACCEPT_ERROR_BACKOFF_MS)
                continue
            }
            if (active.get() >= MAX_CONNECTIONS) {
                client.use { runCatching { writeJson(it, 503, errorBody("busy", "连接过多，请稍后重试")) } }
                continue
            }
            active.incrementAndGet()
            Thread {
                try {
                    handle(client)
                } finally {
                    active.decrementAndGet()
                }
            }.apply {
                isDaemon = true
                start()
            }
        }
    }

    private fun handle(client: Socket) {
        client.use { socket ->
            socket.soTimeout = READ_TIMEOUT_MS
            try {
                if (!isLanAddress(socket.inetAddress)) {
                    writeJson(socket, 403, errorBody("forbidden", "只接受同一局域网内的请求"))
                    return
                }
                val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(REQUEST_DEADLINE_MS)
                val head = readHead(socket.getInputStream(), deadline) ?: run {
                    writeJson(socket, 400, errorBody("bad_request", "请求不完整"))
                    return
                }
                // 只服务本应用的原生客户端：带 Origin 的是浏览器网页的跨域请求；
                // Host 须为 IPv4 字面量 + 本服务端口，挡住 DNS 重绑定（与桌面 lan_sync.rs 同一规则）
                val rejected = originRejection(head, socket.localPort)
                if (rejected != null) {
                    writeJson(socket, 403, errorBody("forbidden", rejected))
                    return
                }
                val expected = expectedMethod(head.path)
                if (expected == null) {
                    writeJson(socket, 404, errorBody("not_found", "没有该接口"))
                    return
                }
                if (head.method != expected) {
                    writeJson(socket, 405, errorBody("method_not_allowed", "请求方法不对"))
                    return
                }
                val body = readBody(socket.getInputStream(), head.contentLength, deadline)
                // 读完正文再答：提前关闭连接，对方可能收不到 401
                if (gate != null && !gate.accepts(head.authorization)) {
                    writeJson(socket, 401, errorBody("unauthorized", "访问令牌不正确"))
                    return
                }
                val pairing = head.path == "/pair"
                if (pairing && pairFailures.blocked(socket.inetAddress, nowMs())) {
                    writeJson(socket, 429, errorBody("too_many_attempts", "配对失败次数过多，请稍后重试"))
                    return
                }
                val id = nextId.incrementAndGet()
                val waiter = ArrayBlockingQueue<Reply>(1)
                waiters[id] = waiter
                val request = LanRequest(
                    id = id,
                    method = head.method,
                    path = head.path,
                    query = head.query,
                    // 外部 AI 的令牌已在这里核对过，不再往外传
                    authorization = if (gate == null) head.authorization else null,
                    body = body,
                    receivedAt = System.currentTimeMillis(),
                    headers = head.headers,
                )
                if (!queue.offer(request)) {
                    waiters.remove(id)
                    writeJson(socket, 503, errorBody("busy", "请求队列已满，请稍后重试"))
                    return
                }
                gate?.onRequest?.invoke()
                val timeoutMs = if (gate == null) RESPONSE_TIMEOUT_MS else MCP_RESPONSE_TIMEOUT_MS
                val reply = waiter.poll(timeoutMs, TimeUnit.MILLISECONDS)
                if (reply == null) {
                    waiters.remove(id)
                    queue.removeIf { item -> item.id == id }
                    writeJson(socket, 504, errorBody("timeout", if (gate == null) "本机没有在 10 秒内处理请求" else "晓刻没有及时处理请求，请打开晓刻窗口后重试"))
                } else {
                    if (pairing && (reply.status == 401 || reply.status == 403)) {
                        pairFailures.record(socket.inetAddress, nowMs())
                    }
                    writeJson(socket, reply.status, reply.body)
                }
            } catch (error: RequestException) {
                runCatching { writeJson(socket, error.status, errorBody(codeFor(error.status), error.message ?: "请求不合法")) }
            } catch (error: Exception) {
                runCatching { writeJson(socket, 400, errorBody("bad_request", error.message ?: "请求解析失败")) }
            }
        }
    }

    /** 逐字节读到 `\r\n\r\n`，再解析请求行与头；超长或格式不对抛 RequestException。 */
    private fun readHead(input: InputStream, deadline: Long): RequestHead? {
        val buffer = ByteArrayOutputStream()
        val tail = intArrayOf(-1, -1, -1, -1)
        while (true) {
            checkDeadline(deadline)
            val byte = input.read()
            if (byte < 0) return null
            buffer.write(byte)
            tail[0] = tail[1]
            tail[1] = tail[2]
            tail[2] = tail[3]
            tail[3] = byte
            if (tail[0] == 13 && tail[1] == 10 && tail[2] == 13 && tail[3] == 10) break
            if (buffer.size() > HEADER_LIMIT) throw RequestException(431, "请求头过大")
        }
        val text = buffer.toString("UTF-8")
        val end = text.indexOf("\r\n\r\n")
        val lines = text.substring(0, if (end < 0) text.length else end).split("\r\n")
        val requestLine = lines.firstOrNull() ?: throw RequestException(400, "缺少请求行")
        val parts = requestLine.split(" ")
        if (parts.size < 3) throw RequestException(400, "不是 HTTP 请求")
        val method = parts[0]
        // 外部 AI 会用 DELETE 结束会话：放到后面按路径答 405
        if (method != "GET" && method != "POST" && method != "OPTIONS" && !(gate != null && method == "DELETE")) {
            throw RequestException(405, "不支持的请求方法")
        }
        val target = parts[1]
        if (!target.startsWith("/")) throw RequestException(400, "请求路径不正确")
        val queryIndex = target.indexOf('?')
        val path = if (queryIndex < 0) target else target.substring(0, queryIndex)
        val query = if (queryIndex < 0) "" else target.substring(queryIndex + 1)
        var authorization: String? = null
        var origin: String? = null
        var host: String? = null
        var contentLength = 0
        val headers = HashMap<String, String>()
        for (line in lines.drop(1)) {
            val separator = line.indexOf(':')
            if (separator <= 0) continue
            val name = line.substring(0, separator).trim()
            val value = line.substring(separator + 1).trim()
            when {
                name.equals("authorization", ignoreCase = true) -> authorization = value
                name.equals("origin", ignoreCase = true) -> origin = value
                name.equals("host", ignoreCase = true) -> host = value
                name.equals("content-length", ignoreCase = true) -> {
                    val parsed = value.toIntOrNull() ?: throw RequestException(400, "Content-Length 不正确")
                    if (parsed > MAX_BODY_BYTES) throw RequestException(413, "请求体超过 5 MB 上限")
                    contentLength = parsed
                }
                name.startsWith("mcp-", ignoreCase = true) -> headers[name.lowercase(Locale.ROOT)] = value
            }
        }
        return RequestHead(method, path, query, authorization, contentLength, origin, host, headers)
    }

    private fun readBody(input: InputStream, length: Int, deadline: Long): String {
        if (length == 0) return ""
        val body = ByteArray(length)
        var offset = 0
        while (offset < length) {
            checkDeadline(deadline)
            val read = input.read(body, offset, length - offset)
            if (read <= 0) throw RequestException(400, "请求体不完整")
            offset += read
        }
        return String(body, Charsets.UTF_8)
    }

    /** 头与体共用一个截止时刻：逐字节慢发时单次读超时不会触发，靠它放手。 */
    private fun checkDeadline(deadline: Long) {
        if (System.nanoTime() - deadline > 0) throw RequestException(408, "请求发送太慢")
    }

    private fun originRejection(head: RequestHead, localPort: Int): String? {
        if (head.origin != null) return "不接受浏览器网页发起的请求"
        val host = head.host ?: return "缺少 Host"
        val separator = host.lastIndexOf(':')
        if (separator <= 0) return "Host 必须带端口"
        val address = host.substring(0, separator)
        val parts = address.split('.')
        // localhost 总是解析到本机，不能用来重绑定
        val localName = gate != null && address.equals("localhost", ignoreCase = true)
        val isIpv4 = parts.size == 4 && parts.all { part -> part.toIntOrNull()?.let { it in 0..255 } == true }
        if (!localName && !isIpv4) return "Host 必须是 IP 地址"
        if (host.substring(separator + 1).toIntOrNull() != localPort) return "Host 端口不正确"
        return null
    }

    private fun expectedMethod(path: String): String? = if (gate != null) {
        if (path == "/mcp") "POST" else null
    } else when (path) {
        "/ping" -> "GET"
        "/pair", "/pair/refresh", "/pair/revoke" -> "POST"
        "/export" -> "GET"
        "/import" -> "POST"
        else -> null
    }

    private fun writeJson(socket: Socket, status: Int, body: String) {
        val bytes = body.toByteArray(Charsets.UTF_8)
        val head = "HTTP/1.1 $status ${reason(status)}\r\n" +
            "Content-Type: application/json; charset=utf-8\r\n" +
            "Content-Length: ${bytes.size}\r\n" +
            CORS_HEADERS +
            "Connection: close\r\n\r\n"
        socket.getOutputStream().apply {
            write(head.toByteArray(Charsets.UTF_8))
            write(bytes)
            flush()
        }
    }

    private fun errorBody(code: String, message: String): String =
        JSONObject().put("error", JSONObject().put("code", code).put("message", message)).toString()

    private fun codeFor(status: Int): String = when (status) {
        401 -> "unauthorized"
        403 -> "forbidden"
        404 -> "not_found"
        405 -> "method_not_allowed"
        408 -> "timeout"
        413 -> "payload_too_large"
        431, 400 -> "bad_request"
        503 -> "busy"
        504 -> "timeout"
        else -> "bad_request"
    }

    private fun reason(status: Int): String = when (status) {
        200 -> "OK"
        202 -> "Accepted"
        204 -> "No Content"
        400 -> "Bad Request"
        401 -> "Unauthorized"
        403 -> "Forbidden"
        404 -> "Not Found"
        405 -> "Method Not Allowed"
        408 -> "Request Timeout"
        409 -> "Conflict"
        413 -> "Payload Too Large"
        429 -> "Too Many Requests"
        431 -> "Request Header Fields Too Large"
        500 -> "Internal Server Error"
        503 -> "Service Unavailable"
        504 -> "Gateway Timeout"
        else -> "OK"
    }

    companion object {
        const val MAX_BODY_BYTES = 5 * 1024 * 1024
        const val MAX_RESPONSE_BYTES = 20 * 1024 * 1024
        const val MAX_PENDING = 32
        const val RESPONSE_TIMEOUT_MS = 10_000L
        /** 外部 AI 访问最多等 TS 处理多久；常见客户端 60 秒放弃 */
        const val MCP_RESPONSE_TIMEOUT_MS = 28_000L
        const val READ_TIMEOUT_MS = 5_000
        const val HEADER_LIMIT = 16 * 1024
        // 以下限制与桌面 lan_sync.rs 一致
        /** 同时处理的连接上限，满了直接 503。 */
        const val MAX_CONNECTIONS = 16
        /** 整个请求（头 + 体）的读取时限，超出 408。 */
        const val REQUEST_DEADLINE_MS = 15_000L
        private const val ACCEPT_ERROR_BACKOFF_MS = 500L

        /** 单调时钟毫秒：配对失败窗口不受改系统时间影响。 */
        private fun nowMs(): Long = TimeUnit.NANOSECONDS.toMillis(System.nanoTime())

        /** 不给浏览器跨域许可：浏览器网页不是本服务的客户端。 */
        private const val CORS_HEADERS = "Cache-Control: no-store\r\n"

        /**
         * 绑定通配地址与系统分配的端口，并确认 socket 已 bind；`host` 只决定对外展示的地址。
         *
         * 绑定通配地址（不指定网卡）能避开部分机型「指定地址绑定失败」的问题；
         * 安全性由逐请求的局域网来源校验保证。绑定失败抛出带原始异常信息的可读错误。
         */
        fun start(context: Context, host: String? = null): LanSyncServer {
            val advertised = if (!host.isNullOrBlank()) {
                LanNetworks.findAddress(host)
                    ?: throw IllegalArgumentException(context.getString(R.string.lan_address_not_local, host.trim()))
            } else {
                LanNetworks.preferredAddress()
                    ?: throw IllegalStateException(context.getString(R.string.lan_no_address))
            }
            val address = advertised.hostAddress ?: throw IllegalStateException(context.getString(R.string.lan_no_address))
            return listen(context, address, 0, null)
        }

        /** 外部 AI 访问：端口固定，外部软件的配置才不会失效；`host` 为空表示当前没有局域网地址。 */
        fun startMcp(context: Context, port: Int, gate: McpGate): LanSyncServer =
            listen(context, LanNetworks.preferredAddress()?.hostAddress.orEmpty(), port, gate)

        private fun listen(context: Context, host: String, port: Int, gate: McpGate?): LanSyncServer {
            val socket = try {
                ServerSocket().apply {
                    // 重新开启时，上次的连接可能还占着同一个端口
                    reuseAddress = true
                    bind(InetSocketAddress(port), 8)
                }
            } catch (error: Throwable) {
                throw IllegalStateException(
                    context.getString(R.string.lan_listen_failed, error.message ?: error.javaClass.simpleName),
                    error,
                )
            }
            if (!socket.isBound || socket.localPort !in 1..65535) {
                runCatching { socket.close() }
                throw IllegalStateException(context.getString(R.string.lan_listen_not_bound))
            }
            return LanSyncServer(
                context.applicationContext,
                host,
                socket.localPort,
                socket,
                gate,
            )
        }

        private fun isLanAddress(address: InetAddress): Boolean {
            if (address.isLoopbackAddress || address.isSiteLocalAddress || address.isLinkLocalAddress) {
                return true
            }
            val octets = address.address
            // 100.64.0.0/10：运营商级 NAT，手机热点与部分校园网会出现
            return address is Inet4Address && octets.size == 4 &&
                (octets[0].toInt() and 0xFF) == 100 && (octets[1].toInt() and 0xFF) in 64..127
        }
    }
}
