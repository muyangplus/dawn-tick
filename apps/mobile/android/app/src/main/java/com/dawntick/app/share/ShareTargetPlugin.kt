package com.dawntick.app.share

import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import com.dawntick.app.R
import com.dawntick.app.diag.NativeLog
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.ByteArrayOutputStream

/**
 * 把其他应用分享来的文件或文字交给 Web 层：先存着，界面就绪后用 take 取走。
 * 应用已打开时另发 shareReceived 事件，提醒 Web 层来取。
 *
 * 契约（插件名、方法名、返回字段）见 apps/web/src/lib/plugins.ts 与 apps/mobile/docs/plugins.contract.md。
 * 内容由谁处理在 TS 决定；这里只读字节，不落盘。
 */
@CapacitorPlugin(name = "ShareTarget")
class ShareTargetPlugin : Plugin() {
    private val lock = Any()
    private var pending: IncomingShare? = null

    override fun load() {
        super.load()
        accept(activity.intent)
    }

    override fun handleOnNewIntent(intent: Intent?) {
        super.handleOnNewIntent(intent)
        if (accept(intent)) notifyListeners("shareReceived", JSObject())
    }

    @PluginMethod
    fun take(call: PluginCall) {
        val share = synchronized(lock) { pending.also { pending = null } }
        when (share) {
            null -> call.resolve(JSObject())
            is IncomingShare.Text -> call.resolve(JSObject().put("type", "text").put("text", share.content))
            is IncomingShare.Stream -> resolveStream(call, share)
        }
    }

    private fun resolveStream(call: PluginCall, share: IncomingShare.Stream) {
        try {
            val bytes = readLimited(share.source)
            if (bytes == null) {
                NativeLog.warn(context, SCOPE, "ShareTargetPlugin.take 文件超过大小上限")
                call.reject(context.getString(R.string.share_target_too_large, MAX_BYTES / MEGABYTE))
                return
            }
            val result = JSObject()
                .put("type", "file")
                .put("name", displayName(share.source))
                .put("mimeType", mimeTypeOf(share))
                .put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
            call.resolve(result)
        } catch (error: Exception) {
            NativeLog.warn(context, SCOPE, "ShareTargetPlugin.take 读取失败 cause=${error.javaClass.simpleName}")
            call.reject(context.getString(R.string.share_target_unreadable))
        }
    }

    /** 读完整个文件；超过上限返回 null。 */
    private fun readLimited(source: Uri): ByteArray? {
        val input = context.contentResolver.openInputStream(source) ?: throw IllegalStateException("no stream")
        input.use { stream ->
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(BUFFER_BYTES)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) return output.toByteArray()
                if (output.size() + count > MAX_BYTES) return null
                output.write(buffer, 0, count)
            }
        }
    }

    /** 发送方常给 `*` 通配或 octet-stream：这时以提供方报的类型为准。 */
    private fun mimeTypeOf(share: IncomingShare.Stream): String {
        val declared = share.mimeType
        if (declared != null && !declared.contains('*') && declared != "application/octet-stream") return declared
        return context.contentResolver.getType(share.source) ?: declared ?: ""
    }

    /** 提供方给的文件名；没有时退回地址最后一段。 */
    private fun displayName(source: Uri): String {
        val columns = arrayOf(OpenableColumns.DISPLAY_NAME)
        val name = context.contentResolver.query(source, columns, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else null
        }
        return name ?: source.lastPathSegment?.substringAfterLast('/') ?: ""
    }

    /** 只保留最后一次：连续分享两次时以后一次为准。 */
    private fun accept(intent: Intent?): Boolean {
        val share = ShareIntent.takeFrom(context, intent) ?: return false
        synchronized(lock) { pending = share }
        NativeLog.info(context, SCOPE, "ShareTargetPlugin.accept 收到分享 kind=${share.javaClass.simpleName}")
        return true
    }

    private companion object {
        const val SCOPE = "import"
        const val MEGABYTE = 1024 * 1024
        const val MAX_BYTES = 20 * MEGABYTE
        const val BUFFER_BYTES = 64 * 1024
    }
}
