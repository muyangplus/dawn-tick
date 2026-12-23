package com.dawntick.app.widget

import android.content.Context
import com.dawntick.app.R
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

/**
 * 小组件的时间/课程行文案格式化。
 *
 * 从 `WidgetRenderer` 拆出的纯文本部分：渲染器只管布局与配色，行格式集中在这里，
 * 既方便单独核对文案（与日程页时间线一致），也让单文件保持在 400 行以内。
 * 行格式：`08:00–09:40 高等数学 · A101`、`2026-01-08 大学英语`。
 */
object WidgetText {
    private const val TIME_SEPARATOR = "–"

    /** 课程行：08:00–09:40 高等数学 · A101。 */
    fun lessonLine(lesson: WidgetLesson, zone: TimeZone): String = buildString {
        append(timeText(lesson.startsAt, lesson.endsAt, zone))
        append(' ')
        append(lesson.title)
        if (!lesson.room.isNullOrEmpty()) append(" · ").append(lesson.room)
    }

    /** 考试行：2026-01-08 大学英语。 */
    fun examLine(date: String, title: String): String = buildString {
        if (date.isNotEmpty()) append(date).append(' ')
        append(title)
    }

    /** 待办行：今天 23:00 高数习题；12月20日 报告；没有时间的只有标题。过期的前面加「已过期」。 */
    fun todoLine(context: Context, todo: WidgetTodo, zone: TimeZone, now: Long): String {
        val date = if (todo.at > 0) WidgetClock.dateOf(todo.at, zone) else todo.date
        return listOf(
            if (isOverdue(todo, now)) context.getString(R.string.widget_todo_overdue) else "",
            dayText(context, date, zone, now),
            if (todo.at > 0) timeText(todo.at, 0L, zone) else "",
            todo.title,
        ).filter { it.isNotEmpty() }.joinToString(" ")
    }

    fun isOverdue(todo: WidgetTodo, now: Long): Boolean = todo.overdueAt in 1..now

    /** `YYYY-MM-DD` 写成今天、明天或「12月20日」。 */
    private fun dayText(context: Context, date: String, zone: TimeZone, now: Long): String {
        val parts = date.split("-").mapNotNull { it.toIntOrNull() }
        return when {
            parts.size != 3 -> ""
            date == WidgetClock.dateOf(now, zone) -> context.getString(R.string.widget_exam_today)
            date == WidgetClock.dateOf(WidgetClock.nextMidnight(now, zone), zone) ->
                context.getString(R.string.widget_tomorrow)
            else -> context.getString(R.string.widget_month_day, parts[1], parts[2])
        }
    }

    private fun timeText(startsAt: Long, endsAt: Long, zone: TimeZone): String = buildString {
        val timeFormat = SimpleDateFormat("HH:mm", Locale.getDefault()).apply { timeZone = zone }
        append(timeFormat.format(Date(startsAt)))
        if (endsAt > startsAt) {
            append(TIME_SEPARATOR)
            append(timeFormat.format(Date(endsAt)))
        }
    }

    fun countdown(context: Context, startsAt: Long): String {
        val diff = startsAt - System.currentTimeMillis()
        if (diff <= 0) return context.getString(R.string.widget_starting_soon)
        val totalSeconds = diff / 1000
        val hours = totalSeconds / 3600
        val minutes = (totalSeconds % 3600) / 60
        val seconds = totalSeconds % 60
        return if (hours > 0) {
            String.format(Locale.getDefault(), "%d:%02d:%02d", hours, minutes, seconds)
        } else {
            String.format(Locale.getDefault(), "%02d:%02d", minutes, seconds)
        }
    }

    /** 距课程结束的剩余时间，格式与倒计时一致；课程已结束时返回 00:00。 */
    fun remaining(endsAt: Long): String {
        val diff = endsAt - System.currentTimeMillis()
        if (diff <= 0) return "00:00"
        val totalSeconds = diff / 1000
        val hours = totalSeconds / 3600
        val minutes = (totalSeconds % 3600) / 60
        val seconds = totalSeconds % 60
        return if (hours > 0) {
            String.format(Locale.getDefault(), "%d:%02d:%02d", hours, minutes, seconds)
        } else {
            String.format(Locale.getDefault(), "%02d:%02d", minutes, seconds)
        }
    }

    /** 距考试还有几天，按课表时区的日历日算。 */
    fun daysLeft(context: Context, startsAt: Long, zone: TimeZone): String {
        val gap = WidgetClock.startOfDay(startsAt, zone) - WidgetClock.startOfDay(System.currentTimeMillis(), zone)
        // 夏令时切换日不足或超过 24 小时，四舍五入到天
        val days = (gap / TimeUnit.DAYS.toMillis(1).toDouble()).roundToInt()
        return if (days <= 0) {
            context.getString(R.string.widget_exam_today)
        } else {
            context.getString(R.string.widget_exam_days, days)
        }
    }
}
