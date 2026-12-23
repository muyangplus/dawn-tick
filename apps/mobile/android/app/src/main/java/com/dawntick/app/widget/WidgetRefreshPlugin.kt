package com.dawntick.app.widget

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * 由 Web 层在数据变更后调用，实现小组件即时刷新；并把待办小组件里的勾选交给 Web 层写入数据库。
 *
 * 契约（插件名、方法名、返回字段）见 apps/web/src/lib/plugins.ts 与 apps/mobile/docs/plugins.contract.md。
 */
@CapacitorPlugin(name = "WidgetRefresh")
class WidgetRefreshPlugin : Plugin() {
    override fun load() {
        super.load()
        active = this
    }

    override fun handleOnDestroy() {
        if (active === this) active = null
        super.handleOnDestroy()
    }

    @PluginMethod
    fun refresh(call: PluginCall) {
        WidgetRefresher.refreshAll(context)
        call.resolve()
    }

    /** 还没写进数据库的勾选；取后仍保留，写完由 [clearTodos] 清掉。 */
    @PluginMethod
    fun pendingTodos(call: PluginCall) {
        val todos = JSArray()
        for (mark in WidgetTodoStore.list(context)) {
            todos.put(JSObject().put("id", mark.id).put("date", mark.date))
        }
        call.resolve(JSObject().put("todos", todos))
    }

    @PluginMethod
    fun clearTodos(call: PluginCall) {
        val rows = call.getArray("todos") ?: JSArray()
        val done = (0 until rows.length()).mapNotNull { index ->
            rows.optJSONObject(index)?.let { it.optString("id") to it.optString("date") }
        }
        WidgetTodoStore.clear(context, done.toSet())
        call.resolve()
    }

    private fun announceTodoMarked() = notifyListeners("todoMarked", JSObject())

    companion object {
        @Volatile
        private var active: WidgetRefreshPlugin? = null

        internal fun notifyTodoMarked() {
            active?.announceTodoMarked()
        }
    }
}
