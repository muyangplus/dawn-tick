package com.dawntick.app.widget

import android.content.Context
import android.graphics.Typeface
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import com.dawntick.app.R
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

/** 小组件的时间与日期文案。渲染器只管版面与配色，写法集中在这里。 */
object WidgetText {
    private const val TIME_SEPARATOR = "–"

    /** 08:00–09:40；没有结束时间的只写开始。 */
    fun timeRange(startsAt: Long, endsAt: Long, zone: TimeZone): String =
        if (endsAt > startsAt) time(startsAt, zone) + TIME_SEPARATOR + time(endsAt, zone) else time(startsAt, zone)

    fun time(instant: Long, zone: TimeZone): String =
        SimpleDateFormat("HH:mm", Locale.getDefault()).apply { timeZone = zone }.format(Date(instant))

    /** 今天以后的上课时间：明天 08:00、周一 08:00；一周以后写日期。 */
    fun startDay(context: Context, startsAt: Long, zone: TimeZone, now: Long): String {
        val days = daysBetween(now, startsAt, zone)
        val day = when {
            days in 2..6 -> weekday(context, WidgetClock.dayOfWeek(startsAt, zone))
            else -> day(context, WidgetClock.dateOf(startsAt, zone), zone, now)
        }
        return "$day ${time(startsAt, zone)}"
    }

    /** 考试日期：1月6日 周三。 */
    fun examDate(context: Context, exam: WidgetExam, zone: TimeZone): String {
        if (exam.startAt <= 0L) return monthDay(context, exam.date)
        val weekday = weekday(context, WidgetClock.dayOfWeek(exam.startAt, zone))
        return "${monthDay(context, WidgetClock.dateOf(exam.startAt, zone))} $weekday"
    }

    /** 待办的时间：已过期 · 昨天 23:00、今天 23:00、12月20日；没有时间的为空。 */
    fun todoTime(context: Context, todo: WidgetTodo, zone: TimeZone, now: Long): String {
        val date = if (todo.at > 0) WidgetClock.dateOf(todo.at, zone) else todo.date
        val at = listOf(day(context, date, zone, now), if (todo.at > 0) time(todo.at, zone) else "")
            .filter { it.isNotEmpty() }
            .joinToString(" ")
        return listOf(if (isOverdue(todo, now)) context.getString(R.string.widget_todo_overdue) else "", at)
            .filter { it.isNotEmpty() }
            .joinToString(" · ")
    }

    /**
     * 考试的剩余天数与时间：3 天 · 12月28日 09:00，剩余天数用 [accent] 突出。
     * 今天和明天不另写天数；[compact] 时两天及以后只写天数。没填日期的为空。
     */
    fun todoExam(
        context: Context,
        todo: WidgetTodo,
        zone: TimeZone,
        now: Long,
        compact: Boolean,
        accent: Int,
    ): CharSequence {
        val at = if (todo.at > 0) todo.at else WidgetClock.startOfDate(todo.date, zone) ?: return ""
        val days = daysLeft(at, zone, now)
        val left = if (days < 2) todoTime(context, todo, zone, now) else context.getString(R.string.widget_exam_days, days)
        val rest = if (days < 2 || compact) "" else " · " + todoTime(context, todo, zone, now)
        return SpannableString(left + rest).apply {
            setSpan(ForegroundColorSpan(accent), 0, left.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            setSpan(StyleSpan(Typeface.BOLD), 0, left.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }

    fun isOverdue(todo: WidgetTodo, now: Long): Boolean = todo.overdueAt in 1..now

    /** R.array.widget_weekdays 与 packages/core/src/time.ts 的 WEEKDAY_LABELS 同源；[day] 周一为 1。 */
    fun weekday(context: Context, day: Int): String =
        context.resources.getStringArray(R.array.widget_weekdays)[day - 1]

    /** 距考试还有几天，按课表时区的日历日算；当天及以后为 0。 */
    fun daysLeft(startsAt: Long, zone: TimeZone, now: Long): Int = maxOf(0, daysBetween(now, startsAt, zone))

    /** 夏令时切换日不足或超过 24 小时，四舍五入到天。 */
    private fun daysBetween(from: Long, to: Long, zone: TimeZone): Int {
        val gap = WidgetClock.startOfDay(to, zone) - WidgetClock.startOfDay(from, zone)
        return (gap / TimeUnit.DAYS.toMillis(1).toDouble()).roundToInt()
    }

    /** `YYYY-MM-DD` 写成昨天、今天、明天或「12月20日」。 */
    private fun day(context: Context, date: String, zone: TimeZone, now: Long): String = when (date) {
        WidgetClock.dateOf(WidgetClock.startOfDay(now, zone) - 1, zone) -> context.getString(R.string.widget_yesterday)
        WidgetClock.dateOf(now, zone) -> context.getString(R.string.widget_exam_today)
        WidgetClock.dateOf(WidgetClock.nextMidnight(now, zone), zone) -> context.getString(R.string.widget_tomorrow)
        else -> monthDay(context, date)
    }

    private fun monthDay(context: Context, date: String): String {
        val parts = date.split("-").mapNotNull { it.toIntOrNull() }
        return if (parts.size == 3) context.getString(R.string.widget_month_day, parts[1], parts[2]) else ""
    }
}
