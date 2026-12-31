package com.dawntick.app.lan

import com.dawntick.app.R
import com.dawntick.app.diag.NativeLog
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * 外部 AI 访问的 Android 监听：核对令牌后把请求排队，协议、工具与写入确认都在 TS。
 *
 * 方法名与字段名逐字对应 apps/web/src/lib/plugins.ts 的 `McpAccessPlugin` 与
 * apps/mobile/docs/plugins.contract.md；桌面对应 mcp_access.rs。令牌不写日志。
 */
@CapacitorPlugin(name = "McpAccess")
class McpAccessPlugin : Plugin() {
    private val lock = Any()
    private var server: LanSyncServer? = null

    /** 重新开始监听；已在监听的先停掉。绑定 socket 是网络操作，放到后台线程。 */
    @PluginMethod
    fun start(call: PluginCall) {
        val port = call.getInt("port")
        val token = call.getString("token")
        if (port == null || port !in 1024..65535 || token == null || token.length < MIN_TOKEN_LENGTH) {
            call.reject("缺少 port / token")
            return
        }
        background("mcp-access-start") {
            try {
                val started = synchronized(lock) {
                    stopServer()
                    LanSyncServer.startMcp(context, port, McpGate(token) { notifyListeners(REQUEST_EVENT, JSObject()) })
                        .also { server = it }
                }
                NativeLog.info(context, "app", "McpAccess.start 外部 AI 访问已开启 port=${started.port}")
                call.resolve(
                    JSObject().put("port", started.port).apply {
                        if (started.host.isNotEmpty()) put("lanHost", started.host)
                    },
                )
            } catch (error: Exception) {
                NativeLog.warn(context, "app", "McpAccess.start 外部 AI 访问开启失败", error)
                call.reject(NativeLog.describe(error), error)
            }
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        background("mcp-access-stop") {
            synchronized(lock) { stopServer() }
            call.resolve()
        }
    }

    /** 取一条待处理请求；没有时 resolve 空对象。 */
    @PluginMethod
    fun poll(call: PluginCall) {
        val request = synchronized(lock) { server }?.poll()
        if (request == null) call.resolve() else call.resolve(request.toJsObject())
    }

    @PluginMethod
    fun respond(call: PluginCall) {
        // 桥过来的数字可能是 Integer/Long/Double，统一按 Number 取
        val id = (call.data.opt("id") as? Number)?.toLong()
        val status = (call.data.opt("status") as? Number)?.toInt()
        val body = call.getString("body")
        if (id == null || status == null || body == null) {
            call.reject("缺少 id / status / body")
            return
        }
        val active = synchronized(lock) { server }
        if (active == null) {
            call.reject(context.getString(R.string.mcp_access_not_running))
            return
        }
        try {
            active.respond(id, status, body)
            call.resolve()
        } catch (error: Exception) {
            NativeLog.warn(context, "app", "McpAccess.respond 回写结果失败 id=$id status=$status", error)
            call.reject(NativeLog.describe(error), error)
        }
    }

    override fun handleOnDestroy() {
        synchronized(lock) { stopServer() }
    }

    private fun stopServer() {
        server?.stop()
        server = null
    }

    private fun background(name: String, task: () -> Unit) {
        Thread(task, name).apply {
            isDaemon = true
            start()
        }
    }

    private companion object {
        const val REQUEST_EVENT = "request"
        /** 与桌面 mcp_access.rs 一致 */
        const val MIN_TOKEN_LENGTH = 32
    }
}
