package com.dawntick.app.adapt

import com.dawntick.app.BuildConfig
import com.dawntick.app.R
import com.dawntick.app.adapt.AdaptOrigin.Companion.toHex
import com.dawntick.app.diag.NativeLog
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * 学校适配信息的提交：CapacitorHttp 会改写请求正文，来源验证按原始字节计算，所以在这里发送。
 *
 * 地址写死，不提供通用的签名能力。契约见 apps/mobile/docs/plugins.contract.md。
 */
@CapacitorPlugin(name = "AdaptUpload")
class AdaptUploadPlugin : Plugin() {
    private val executor: ExecutorService = Executors.newSingleThreadExecutor()

    /** 提交：参数 `body` 与服务器时间 `now`（秒），返回 `status` 与 `body`。 */
    @PluginMethod
    fun submit(call: PluginCall) {
        val body = call.getString("body")?.toByteArray(Charsets.UTF_8)
        val now = call.data.optLong("now", 0L)
        if (body == null || body.isEmpty() || body.size > MAX_BODY_BYTES || now <= 0L) {
            NativeLog.warn(context, SCOPE, "AdaptUploadPlugin.submit 参数无效 bytes=${body?.size ?: 0}")
            call.reject(context.getString(R.string.adapt_upload_bad_args))
            return
        }
        executor.execute { send(call, body, now) }
    }

    override fun handleOnDestroy() {
        executor.shutdownNow()
        super.handleOnDestroy()
    }

    private fun send(call: PluginCall, body: ByteArray, now: Long) {
        val connection = try {
            URL(ENDPOINT).openConnection() as HttpURLConnection
        } catch (error: Exception) {
            fail(call, error)
            return
        }
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            connection.instanceFollowRedirects = false
            connection.doOutput = true
            connection.setFixedLengthStreamingMode(body.size)
            connection.setRequestProperty("Content-Type", "application/json")
            val origin = AdaptOrigin.of(BuildConfig.GIVE_FROM, BuildConfig.GIVE_KEY, BuildConfig.GIVE_HEADER)
            if (origin != null) connection.setRequestProperty(origin.header, origin.sign(now, nonce(), body))
            connection.outputStream.use { it.write(body) }
            val status = connection.responseCode
            val stream = if (status >= 400) connection.errorStream else connection.inputStream
            val text = stream?.use { readLimited(it) } ?: ""
            call.resolve(JSObject().put("status", status).put("body", text))
        } catch (error: Exception) {
            fail(call, error)
        } finally {
            connection.disconnect()
        }
    }

    private fun fail(call: PluginCall, error: Exception) {
        NativeLog.warn(context, SCOPE, "AdaptUploadPlugin 提交失败 cause=${error.javaClass.simpleName}")
        call.reject(context.getString(R.string.adapt_upload_failed, error.javaClass.simpleName))
    }

    private fun nonce(): String = ByteArray(16).also { SecureRandom().nextBytes(it) }.toHex()

    private fun readLimited(stream: InputStream): String {
        val buffer = ByteArray(MAX_REPLY_BYTES)
        var size = 0
        while (size < buffer.size) {
            val read = stream.read(buffer, size, buffer.size - size)
            if (read < 0) break
            size += read
        }
        return String(buffer, 0, size, Charsets.UTF_8)
    }

    private companion object {
        const val SCOPE = "app"
        const val ENDPOINT = "https://www.muyangplus.top/give/dawn-tick/school"
        const val TIMEOUT_MS = 15_000
        const val MAX_BODY_BYTES = 64 * 1024
        const val MAX_REPLY_BYTES = 4 * 1024
    }
}
