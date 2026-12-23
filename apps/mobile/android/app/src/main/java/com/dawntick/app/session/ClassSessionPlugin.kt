package com.dawntick.app.session

import android.content.ActivityNotFoundException
import android.content.Intent
import android.provider.Settings
import com.dawntick.app.R
import com.dawntick.app.diag.NativeLog
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * 上课自动静音与进度通知。前端给出未来两周的课次，原生侧负责到点开关勿扰与展示通知，
 * 应用关闭后仍然有效。字段与 apps/web/src/lib/plugins.ts、plugins.contract.md 一致。
 */
@CapacitorPlugin(name = "ClassSession")
class ClassSessionPlugin : Plugin() {
    /** 用 `sessions` 整体替换已排的课次；空数组表示关闭，正在静音时立即恢复。 */
    @PluginMethod
    fun sync(call: PluginCall) {
        val rows = call.getArray("sessions")
        if (rows == null) {
            NativeLog.warn(context, SCOPE, "ClassSessionPlugin.sync 缺少参数 sessions")
            call.reject(context.getString(R.string.session_missing_sessions))
            return
        }
        val sessions = (0 until rows.length())
            .mapNotNull { index -> rows.optJSONObject(index)?.let { ClassSessionStore.sessionOf(it) } }
            .filter { it.end > it.start }
        // 关掉静音再打开时，正在上的课要能重新静音
        val handled = ClassSessionStore.handledStart(context)
        if (sessions.none { it.mute && it.start == handled }) ClassSessionStore.setHandledStart(context, 0L)
        ClassSessionStore.replace(context, sessions)
        ClassSessionController.apply(context)
        NativeLog.debug(context, SCOPE, "ClassSessionPlugin.sync 已更新课次 count=${sessions.size}")
        call.resolve()
    }

    /** 是否有勿扰权限；刚授权时顺带重算一次，正在上的课立即静音。 */
    @PluginMethod
    fun policyAccess(call: PluginCall) {
        val granted = ClassSessionController.canMute(context)
        if (granted) ClassSessionController.apply(context)
        call.resolve(JSObject().put("granted", granted))
    }

    /** 打开系统的勿扰权限页。 */
    @PluginMethod
    fun openPolicySettings(call: PluginCall) {
        val opened = try {
            context.startActivity(
                Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            true
        } catch (error: ActivityNotFoundException) {
            NativeLog.warn(context, SCOPE, "ClassSessionPlugin.openPolicySettings 系统没有勿扰权限页", error)
            false
        }
        call.resolve(JSObject().put("opened", opened))
    }

    private companion object {
        const val SCOPE = "reminder"
    }
}
