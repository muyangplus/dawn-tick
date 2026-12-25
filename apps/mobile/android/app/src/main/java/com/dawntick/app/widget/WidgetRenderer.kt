package com.dawntick.app.widget

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import com.dawntick.app.MainActivity
import com.dawntick.app.R
import java.util.TimeZone

/**
 * 下一节课与考试倒计时，以及各小组件共用的标题行与点击动作。
 *
 * 不出现省略号：放不下的整行不渲染，单行文字超出部分直接裁掉。
 */
object WidgetRenderer {
    private val SMALL = WidgetSize(110, 110)
    /** 低于这个高度时，下一节课不显示地点与进度条。 */
    private const val NEXT_FULL_DP = 134
    /** 低于这个高度时，考试倒计时用小号数字且不显示日期。 */
    private const val EXAM_FULL_DP = 134
    /** 达到这个高度才放得下第二场考试。 */
    private const val EXAM_SECOND_DP = 160
    private const val HOUR = 3_600_000L

    fun buildNext(context: Context, read: WidgetReadResult, appWidgetId: Int): RemoteViews =
        WidgetSize.render(context, appWidgetId, SMALL) { next(context, read, it) }

    fun buildExamCountdown(context: Context, read: WidgetReadResult, appWidgetId: Int): RemoteViews =
        WidgetSize.render(context, appWidgetId, SMALL) { exam(context, read, it) }

    private fun next(context: Context, read: WidgetReadResult, size: WidgetSize): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_next)
        val snapshot = read.snapshot
        val palette = WidgetPalette.of(context, snapshot)
        val now = System.currentTimeMillis()
        val current = snapshot?.let { WidgetClock.current(it, now) }
        val lesson = current ?: snapshot?.let { WidgetClock.next(it, now) }
        views.setOnClickPendingIntent(R.id.widget_root, openApp(context))
        views.setTextViewText(
            R.id.widget_label,
            context.getString(if (current != null) R.string.widget_in_class else R.string.widget_next_label),
        )
        if (lesson == null) {
            val stale = snapshot != null && WidgetClock.isStale(snapshot, now)
            val message = when {
                read.failed -> R.string.widget_read_error
                snapshot == null -> R.string.widget_no_data
                stale -> R.string.widget_stale
                else -> R.string.widget_no_lesson
            }
            WidgetPaint.surface(views, palette)
            views.setTextColor(R.id.widget_label, palette.muted)
            views.setTextViewText(R.id.widget_title, context.getString(message))
            views.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, 14f)
            views.setTextColor(R.id.widget_title, palette.ink)
            views.setViewVisibility(R.id.widget_room, View.GONE)
            views.setViewVisibility(R.id.widget_count_note, View.GONE)
            return views
        }

        val solid = WidgetPalette.parse(lesson.solid)
        val filled = palette.style == WidgetStyle.GLASS || (palette.style == WidgetStyle.BLOCK && solid != null)
        when {
            !filled -> WidgetPaint.surface(views, palette)
            palette.style == WidgetStyle.BLOCK && solid != null -> WidgetPaint.hero(views, palette, solid, solid)
            else -> WidgetPaint.hero(views, palette, palette.heroFrom, palette.heroTo)
        }
        val onFill = if (palette.style == WidgetStyle.BLOCK) WHITE else palette.onHero
        val ink = if (filled) onFill else palette.ink
        val muted = if (filled) onFill else palette.muted
        val accent = if (filled) onFill else palette.accent

        views.setTextColor(R.id.widget_label, accent)
        views.setTextViewText(R.id.widget_title, lesson.title)
        views.setTextColor(R.id.widget_title, ink)
        val full = size.height >= NEXT_FULL_DP
        views.setInt(R.id.widget_title, "setMaxLines", if (full) 2 else 1)
        val showRoom = full && !lesson.room.isNullOrEmpty()
        views.setViewVisibility(R.id.widget_room, if (showRoom) View.VISIBLE else View.GONE)
        views.setTextViewText(R.id.widget_room, lesson.room.orEmpty())
        views.setTextColor(R.id.widget_room, muted)

        countdown(context, views, lesson, current != null, WidgetClock.zoneOf(snapshot), now, accent, muted)
        if (current != null && full) {
            views.setViewVisibility(R.id.widget_progress, View.VISIBLE)
            WidgetPaint.fill(views, R.id.widget_progress_track, if (filled) TRACK_ON_FILL else palette.selected)
            WidgetPaint.fill(views, R.id.widget_progress_bar, accent)
            views.setInt(R.id.widget_progress_bar, "setImageLevel", WidgetClock.progress(current, now))
        }
        return views
    }

    /** 当天的课用系统计时控件逐秒倒数，不需要重绘；以后的课写明哪天几点。 */
    private fun countdown(
        context: Context,
        views: RemoteViews,
        lesson: WidgetLesson,
        inClass: Boolean,
        zone: TimeZone,
        now: Long,
        accent: Int,
        muted: Int,
    ) {
        val target = if (inClass) lesson.endsAt else lesson.startsAt
        if (!inClass && target >= WidgetClock.nextMidnight(now, zone)) {
            views.setViewVisibility(R.id.widget_when, View.VISIBLE)
            views.setTextViewText(R.id.widget_when, WidgetText.startDay(context, target, zone, now))
            views.setTextColor(R.id.widget_when, accent)
            views.setViewVisibility(R.id.widget_count_note, View.GONE)
            return
        }
        val left = target - now
        views.setViewVisibility(R.id.widget_count, View.VISIBLE)
        views.setChronometerCountDown(R.id.widget_count, true)
        views.setChronometer(R.id.widget_count, SystemClock.elapsedRealtime() + left, null, true)
        // 带小时的 2:05:30 用小一号，免得挤掉后面的说明
        views.setTextViewTextSize(R.id.widget_count, TypedValue.COMPLEX_UNIT_SP, if (left < HOUR) 26f else 20f)
        views.setTextColor(R.id.widget_count, accent)
        views.setTextViewText(
            R.id.widget_count_note,
            context.getString(if (inClass) R.string.widget_until_end else R.string.widget_until_start),
        )
        views.setTextColor(R.id.widget_count_note, muted)
    }

    private fun exam(context: Context, read: WidgetReadResult, size: WidgetSize): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_exam)
        val snapshot = read.snapshot
        val palette = WidgetPalette.of(context, snapshot)
        val zone = WidgetClock.zoneOf(snapshot)
        val now = System.currentTimeMillis()
        WidgetPaint.surface(views, palette)
        views.setOnClickPendingIntent(R.id.widget_root, openApp(context))
        views.setTextColor(R.id.widget_label, palette.muted)
        views.setTextColor(R.id.widget_title, palette.ink)

        val exams = snapshot?.exams.orEmpty().filter { it.hideAt <= 0L || it.hideAt > now }.sortedBy { it.startAt }
        val nearest = exams.firstOrNull()
        if (nearest == null) {
            views.setViewVisibility(R.id.widget_exam_count, View.GONE)
            views.setViewVisibility(R.id.widget_exam_date, View.GONE)
            views.setTextViewText(
                R.id.widget_title,
                context.getString(if (read.failed) R.string.widget_read_error else R.string.widget_exam_none),
            )
            views.setInt(R.id.widget_title, "setMaxLines", 3)
            views.setViewPadding(R.id.widget_title, 0, dp(context, 4f), 0, 0)
            views.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, 14f)
            return views
        }

        val full = size.height >= EXAM_FULL_DP
        val days = WidgetText.daysLeft(nearest.startAt, zone, now)
        val number = if (days == 0) context.getString(R.string.widget_exam_today) else days.toString()
        views.setTextViewText(R.id.widget_exam_days, number)
        views.setTextViewTextSize(
            R.id.widget_exam_days,
            TypedValue.COMPLEX_UNIT_SP,
            if (!full) 28f else if (days == 0) 32f else 42f,
        )
        views.setTextColor(R.id.widget_exam_days, palette.accent)
        views.setTextColor(R.id.widget_exam_unit, palette.accent)
        views.setViewVisibility(R.id.widget_exam_unit, if (days == 0) View.GONE else View.VISIBLE)
        views.setTextViewText(R.id.widget_title, nearest.title)
        views.setViewVisibility(R.id.widget_exam_date, if (full) View.VISIBLE else View.GONE)
        views.setTextViewText(R.id.widget_exam_date, WidgetText.examDate(context, nearest, zone))
        views.setTextColor(R.id.widget_exam_date, palette.muted)

        val second = exams.getOrNull(1)
        if (second != null && size.height >= EXAM_SECOND_DP) {
            val left = WidgetText.daysLeft(second.startAt, zone, now)
            views.setViewVisibility(R.id.widget_exam_second, View.VISIBLE)
            WidgetPaint.fill(views, R.id.widget_exam_line, palette.line)
            views.setTextViewText(R.id.widget_exam_second_title, second.title)
            views.setTextColor(R.id.widget_exam_second_title, palette.ink)
            views.setTextViewText(
                R.id.widget_exam_second_days,
                if (left == 0) context.getString(R.string.widget_exam_today)
                else context.getString(R.string.widget_exam_days, left),
            )
            views.setTextColor(R.id.widget_exam_second_days, palette.muted)
        }
        return views
    }

    /** 标题行：左侧标题，右侧补充信息。 */
    internal fun header(views: RemoteViews, palette: WidgetPalette, title: String, note: String) {
        views.setTextViewText(R.id.widget_header, title)
        views.setTextColor(R.id.widget_header, palette.ink)
        views.setTextViewText(R.id.widget_header_note, note)
        views.setTextColor(R.id.widget_header_note, palette.muted)
    }

    /** 列表为空时居中显示的一句话；[message] 为 null 时收起。 */
    internal fun empty(context: Context, views: RemoteViews, palette: WidgetPalette, message: Int?) {
        views.setViewVisibility(R.id.widget_empty, if (message == null) View.GONE else View.VISIBLE)
        if (message == null) return
        views.setTextViewText(R.id.widget_empty, context.getString(message))
        views.setTextColor(R.id.widget_empty, palette.muted)
    }

    internal fun dp(context: Context, value: Float): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, context.resources.displayMetrics).toInt()

    internal fun openApp(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    internal const val WHITE = 0xFFFFFFFF.toInt()
    private const val TRACK_ON_FILL = 0x4DFFFFFF
}
