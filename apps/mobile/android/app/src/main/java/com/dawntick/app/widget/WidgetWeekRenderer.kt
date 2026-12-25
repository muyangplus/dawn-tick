package com.dawntick.app.widget

import android.content.Context
import android.graphics.Paint
import android.view.View
import android.widget.RemoteViews
import com.dawntick.app.R
import kotlin.math.ceil

/**
 * 一周概览：每天一列，按节次放课程块。
 *
 * RemoteViews 在 Android 12 之前不能改控件高度，课程块因此铺满整列，用上下内边距收到该在的位置。
 */
internal object WidgetWeekRenderer {
    private val FALLBACK = WidgetSize(250, 250)
    /** 与 @dimen/widget_weekday_height、@dimen/widget_weekday_gap 之和一致。 */
    private const val WEEKDAY_DP = 25
    /** 课少时也按这么多节排，避免一节课占满半张卡片。 */
    private const val MIN_PERIODS = 8
    private const val BLOCK_GAP_DP = 3f
    private const val BLOCK_PADDING_DP = 4f
    /** 课名与地点一行的高度，随系统字号放大。 */
    private const val LINE_DP = 14f
    /** 与 widget_week_block 的字号、widget_week_day 的 marginEnd 一致。 */
    private const val TITLE_SP = 11f
    private const val DAY_GAP_DP = 4

    fun build(context: Context, read: WidgetReadResult, appWidgetId: Int): RemoteViews =
        WidgetSize.render(context, appWidgetId, FALLBACK) { week(context, read, it) }

    private fun week(context: Context, read: WidgetReadResult, size: WidgetSize): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_week)
        val snapshot = read.snapshot
        val palette = WidgetPalette.of(context, snapshot)
        val now = System.currentTimeMillis()
        val week = snapshot?.let { WidgetClock.week(it, now) }
        val lessons = week?.lessons.orEmpty()
        WidgetPaint.surface(views, palette)
        views.setOnClickPendingIntent(R.id.widget_root, WidgetRenderer.openApp(context))
        WidgetRenderer.header(
            views,
            palette,
            context.getString(R.string.widget_week_title),
            if (week == null) "" else context.getString(R.string.widget_week_note, week.week),
        )
        views.removeAllViews(R.id.widget_days)
        views.setViewVisibility(R.id.widget_days, if (lessons.isEmpty()) View.GONE else View.VISIBLE)
        WidgetRenderer.empty(
            context,
            views,
            palette,
            when {
                read.failed -> R.string.widget_read_error
                snapshot == null -> R.string.widget_no_data
                week == null -> R.string.widget_stale
                lessons.isEmpty() -> R.string.widget_week_no_lesson
                else -> null
            },
        )
        if (lessons.isEmpty()) return views

        val today = WidgetClock.dayOfWeek(now, WidgetClock.zoneOf(snapshot))
        val current = snapshot?.let { WidgetClock.current(it, now) }
        // 周末没课且今天不是周末时只排五天，每列更宽
        val lastDay = maxOf(5, today, lessons.maxOf { it.dayOfWeek })
        val days = if (lastDay > 5) 7 else 5
        val periods = maxOf(MIN_PERIODS, lessons.maxOf { it.periodEnd })
        val columnHeight = (size.bodyHeight - WEEKDAY_DP).coerceAtLeast(periods).toFloat()
        val columnWidth = (size.innerWidth + DAY_GAP_DP).toFloat() / days - DAY_GAP_DP
        for (day in 1..days) {
            val column = RemoteViews(context.packageName, R.layout.widget_week_day)
            dayName(context, column, palette, day, day == today)
            column.removeAllViews(R.id.widget_day_lessons)
            for (lesson in lessons.filter { it.dayOfWeek == day }.sortedBy { it.periodStart }) {
                val live = current != null && lesson.startsAt == current.startsAt && !lesson.cancelled
                column.addView(
                    R.id.widget_day_lessons,
                    block(context, palette, lesson, live, columnWidth, columnHeight, columnHeight / periods),
                )
            }
            views.addView(R.id.widget_days, column)
        }
        return views
    }

    private fun dayName(context: Context, column: RemoteViews, palette: WidgetPalette, day: Int, today: Boolean) {
        column.setTextViewText(R.id.widget_day_name, WidgetText.weekday(context, day))
        val glass = palette.style == WidgetStyle.GLASS
        if (today) WidgetPaint.fill(column, R.id.widget_day_fill, if (glass) palette.heroFrom else palette.selected)
        column.setTextColor(
            R.id.widget_day_name,
            when {
                !today -> palette.muted
                glass -> palette.onHero
                else -> palette.ink
            },
        )
    }

    private fun block(
        context: Context,
        palette: WidgetPalette,
        lesson: WidgetGridLesson,
        live: Boolean,
        columnWidth: Float,
        columnHeight: Float,
        periodHeight: Float,
    ): RemoteViews {
        val block = RemoteViews(context.packageName, R.layout.widget_week_block)
        val top = (lesson.periodStart - 1) * periodHeight
        val height = (lesson.periodEnd - lesson.periodStart + 1) * periodHeight - BLOCK_GAP_DP
        block.setViewPadding(
            R.id.widget_block,
            0,
            WidgetRenderer.dp(context, top),
            0,
            WidgetRenderer.dp(context, (columnHeight - top - height).coerceAtLeast(0f)),
        )

        val tiles = palette.style == WidgetStyle.BLOCK
        val solid = if (tiles && live) WidgetPalette.parse(lesson.solid) else null
        val ink = if (solid != null) WidgetRenderer.WHITE else if (lesson.cancelled) palette.muted else palette.ink
        val fill = solid
            ?: if (lesson.cancelled) palette.row else WidgetPalette.parse(lesson.tint) ?: palette.selected
        WidgetPaint.fill(block, R.id.widget_row_fill, fill)
        if (tiles) {
            block.setViewVisibility(R.id.widget_row_bar, View.GONE)
        } else {
            WidgetPaint.fill(block, R.id.widget_row_bar, WidgetPalette.parse(lesson.color) ?: palette.accent)
        }
        val start = if (tiles) 5f else 9f
        val end = 2f
        block.setViewPadding(
            R.id.widget_row_content,
            WidgetRenderer.dp(context, start),
            WidgetRenderer.dp(context, 3f),
            WidgetRenderer.dp(context, end),
            0,
        )

        // 课名优先：课名占完还有空行才显示地点
        val fontScale = context.resources.configuration.fontScale
        val lines = ((height - BLOCK_PADDING_DP) / (LINE_DP * fontScale)).toInt().coerceAtLeast(1)
        val titleLines = lineCount(lesson.title, TITLE_SP * fontScale, columnWidth - start - end)
        val room = if (lesson.cancelled) context.getString(R.string.widget_cancelled) else lesson.room.orEmpty()
        val roomLines = if (room.isEmpty()) 0 else (lines - titleLines).coerceAtLeast(if (lines > 2) 1 else 0)
        block.setTextViewText(R.id.widget_row_title, lesson.title)
        block.setTextColor(R.id.widget_row_title, ink)
        block.setInt(R.id.widget_row_title, "setMaxLines", lines - roomLines)
        if (lesson.cancelled) {
            block.setInt(R.id.widget_row_title, "setPaintFlags", Paint.ANTI_ALIAS_FLAG or Paint.STRIKE_THRU_TEXT_FLAG)
        }
        val roomView = if (roomLines == 1) R.id.widget_row_room_line else R.id.widget_row_room
        for (id in intArrayOf(R.id.widget_row_room, R.id.widget_row_room_line)) {
            block.setViewVisibility(id, if (id == roomView && roomLines > 0) View.VISIBLE else View.GONE)
        }
        block.setTextViewText(roomView, room)
        block.setTextColor(roomView, ink)
        if (roomLines > 1) block.setInt(roomView, "setMaxLines", roomLines)
        return block
    }

    /** 估算文字折成几行：汉字按一个字宽，其余字符按 0.6 个。 */
    private fun lineCount(text: String, charWidth: Float, width: Float): Int {
        val chars = text.fold(0f) { sum, char -> sum + if (char.code < 0x2E80) 0.6f else 1f }
        // 一行放不下半个字，先按整字数取整
        val perLine = (width / charWidth).toInt().coerceAtLeast(1)
        return ceil(chars / perLine).toInt().coerceAtLeast(1)
    }
}
