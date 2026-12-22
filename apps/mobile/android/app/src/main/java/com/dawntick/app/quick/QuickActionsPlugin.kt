package com.dawntick.app.quick

import android.content.Intent
import com.dawntick.app.diag.NativeLog
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * 把快捷方式与磁贴的动作交给 Web 层：动作先存着，界面就绪后用 take 取走。
 * 应用已打开时另发 quickAction 事件，提醒 Web 层来取。
 *
 * 契约（插件名、方法名、返回字段）见 apps/web/src/lib/plugins.ts 与 apps/mobile/docs/plugins.contract.md。
 */
@CapacitorPlugin(name = "QuickActions")
class QuickActionsPlugin : Plugin() {
    private val lock = Any()
    private var pending: String? = null

    override fun load() {
        super.load()
        accept(activity.intent)
    }

    override fun handleOnNewIntent(intent: Intent?) {
        super.handleOnNewIntent(intent)
        if (accept(intent)) notifyListeners("quickAction", JSObject())
    }

    @PluginMethod
    fun take(call: PluginCall) {
        val action = synchronized(lock) { pending.also { pending = null } }
        val result = JSObject()
        if (action != null) result.put("action", action)
        call.resolve(result)
    }

    /** 只保留最后一次：连点两个入口时以后点的为准。 */
    private fun accept(intent: Intent?): Boolean {
        val action = QuickActions.takeFrom(intent) ?: return false
        synchronized(lock) { pending = action }
        NativeLog.info(context, "app", "QuickActionsPlugin.accept 收到快捷入口 action=$action")
        return true
    }
}
