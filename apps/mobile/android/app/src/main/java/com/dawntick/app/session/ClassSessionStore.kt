package com.dawntick.app.session

import android.content.Context
import com.dawntick.app.diag.NativeLog
import org.json.JSONArray
import org.json.JSONObject

/** 一次上课：起止时刻、通知内容，以及要不要静音、要不要显示进度。 */
internal data class ClassSession(
    val start: Long,
    val end: Long,
    val title: String,
    val body: String,
    val mute: Boolean,
    val notify: Boolean,
)

/** 课次与当前状态的持久化：进程被杀、重启后仍能按时恢复勿扰。 */
internal object ClassSessionStore {
    private const val PREFS = "dawntick.sessions"
    private const val KEY_SESSIONS = "sessions"
    private const val KEY_MUTED = "muted"
    private const val KEY_HANDLED = "handled_start"
    private const val KEY_SHOWN = "shown"
    private const val SCOPE = "reminder"

    private fun prefs(context: Context) = context.applicationContext
        .getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun sessionOf(json: JSONObject) = ClassSession(
        start = json.optLong("start"),
        end = json.optLong("end"),
        title = json.optString("title"),
        body = json.optString("body"),
        mute = json.optBoolean("mute", false),
        notify = json.optBoolean("notify", false),
    )

    private fun toJson(session: ClassSession) = JSONObject()
        .put("start", session.start)
        .put("end", session.end)
        .put("title", session.title)
        .put("body", session.body)
        .put("mute", session.mute)
        .put("notify", session.notify)

    fun list(context: Context): List<ClassSession> {
        val raw = prefs(context).getString(KEY_SESSIONS, "[]") ?: "[]"
        val rows = try {
            JSONArray(raw)
        } catch (error: Exception) {
            // JSONException 的 message 会带课程名，只记类名
            NativeLog.warn(context, SCOPE, "ClassSessionStore.list 解析失败，已按空列表处理 cause=${error.javaClass.simpleName}")
            JSONArray()
        }
        return (0 until rows.length()).mapNotNull { index -> rows.optJSONObject(index)?.let { sessionOf(it) } }
    }

    fun replace(context: Context, sessions: List<ClassSession>) {
        val array = JSONArray()
        for (session in sessions) array.put(toJson(session))
        prefs(context).edit().putString(KEY_SESSIONS, array.toString()).apply()
    }

    /** 勿扰是由晓刻打开的，下课时要恢复。 */
    fun isMuted(context: Context): Boolean = prefs(context).getBoolean(KEY_MUTED, false)

    fun setMuted(context: Context, muted: Boolean) {
        prefs(context).edit().putBoolean(KEY_MUTED, muted).apply()
    }

    /** 已经处理过静音的那次上课的开始时刻：用户中途关掉勿扰后，同一次课不再打开。 */
    fun handledStart(context: Context): Long = prefs(context).getLong(KEY_HANDLED, 0L)

    fun setHandledStart(context: Context, start: Long) {
        prefs(context).edit().putLong(KEY_HANDLED, start).apply()
    }

    /** 已展示的进度通知的内容标识：用户划掉后，内容没变就不再弹。 */
    fun shown(context: Context): String = prefs(context).getString(KEY_SHOWN, "") ?: ""

    fun setShown(context: Context, signature: String) {
        prefs(context).edit().putString(KEY_SHOWN, signature).apply()
    }
}
