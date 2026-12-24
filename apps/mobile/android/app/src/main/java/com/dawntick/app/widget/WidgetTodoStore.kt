package com.dawntick.app.widget

import android.content.Context
import com.dawntick.app.diag.NativeLog
import org.json.JSONArray
import org.json.JSONObject

/**
 * 小组件里勾选、还没写进数据库的条目。
 *
 * 原生侧不写课表数据库：完成状态的规则（按周完成、修改时间）只在 Web 层有一份。
 * 勾选先存在这里，小组件按它显示为已完成；Web 层运行时取走写入，再调用 [clear]。
 */
internal object WidgetTodoStore {
    private const val PREFS = "dawntick.widget.todos"
    private const val KEY_MARKED = "marked"
    private const val SCOPE = "widget"

    /** [until]：重复条目这一次的时刻，之后几周的提醒不受影响；0 表示整条完成。 */
    data class Mark(val id: String, val date: String, val until: Long)

    @Synchronized
    fun list(context: Context): List<Mark> {
        val raw = prefs(context).getString(KEY_MARKED, "[]") ?: "[]"
        val rows = try {
            JSONArray(raw)
        } catch (error: Exception) {
            NativeLog.warn(context, SCOPE, "WidgetTodoStore.list 勾选记录解析失败，已按空处理 cause=${error.javaClass.simpleName}")
            JSONArray()
        }
        return (0 until rows.length()).mapNotNull { index ->
            rows.optJSONObject(index)?.let { Mark(it.optString("id"), it.optString("date"), it.optLong("until")) }
        }
    }

    fun isMarked(marks: List<Mark>, id: String, date: String): Boolean = marks.any { it.id == id && it.date == date }

    /** 勾选；已勾选、还没写进数据库的再点一次取消。 */
    @Synchronized
    fun toggle(context: Context, mark: Mark) {
        val marks = list(context)
        val kept = marks.filterNot { it.id == mark.id && it.date == mark.date }
        write(context, if (kept.size == marks.size) kept + mark else kept)
    }

    /** 去掉已写进数据库的。 */
    @Synchronized
    fun clear(context: Context, done: Set<Pair<String, String>>) {
        write(context, list(context).filterNot { (it.id to it.date) in done })
    }

    /** 条目已在小组件里勾选：应用没打开时排好的提醒到点不再弹。 */
    fun silences(context: Context, targetId: String, at: Long): Boolean =
        list(context).any { it.id == targetId && (it.until == 0L || at <= it.until) }

    /** 广播处理完进程可能立即被杀，用 commit 确保写完。 */
    private fun write(context: Context, marks: List<Mark>) {
        val rows = JSONArray()
        for (mark in marks) {
            rows.put(JSONObject().put("id", mark.id).put("date", mark.date).put("until", mark.until))
        }
        prefs(context).edit().putString(KEY_MARKED, rows.toString()).commit()
    }

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
