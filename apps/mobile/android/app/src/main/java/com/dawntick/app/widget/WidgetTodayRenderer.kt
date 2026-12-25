package com.dawntick.app.widget

import android.content.Context
import android.view.View
import android.widget.RemoteViews
import com.dawntick.app.R
import java.util.TimeZone

/** 今日课表：一节一行；课程色块样式横向排开。放不下时先略过已下课的。 */
internal object WidgetTodayRenderer {
    private val FALLBACK = WidgetSize(250, 110)
    /** 与 @dimen/widget_lesson_row_height 一致。 */
    private const val ROW_DP = 29
    private const val MAX_ROWS = 12
    /** 一个色块至少要这么宽才放得下四个字；间距与 widget_today_tile 的 marginEnd 一致。 */
    private const val TILE_DP = 72
    private const val TILE_GAP_DP = 6
    /** 色块的上下内边距加时间行；其余按行高分给课名与地点。 */
    private const val TILE_FIXED_DP = 36f
    private const val TILE_LINE_DP = 19f

    fun build(context: Context, read: WidgetReadResult, appWidgetId: Int): RemoteViews =
        WidgetSize.render(context, appWidgetId, FALLBACK) { today(context, read, it) }

    private fun today(context: Context, read: WidgetReadResult, size: WidgetSize): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_today)
        val snapshot = read.snapshot
        val palette = WidgetPalette.of(context, snapshot)
        val zone = WidgetClock.zoneOf(snapshot)
        val now = System.currentTimeMillis()
        val today = snapshot?.let { WidgetClock.today(it, now) }
        val lessons = today?.lessons.orEmpty()
        val tiles = palette.style == WidgetStyle.BLOCK
        WidgetPaint.surface(views, palette)
        views.setOnClickPendingIntent(R.id.widget_root, WidgetRenderer.openApp(context))

        val capacity =
            if (tiles) (size.innerWidth + TILE_GAP_DP) / (TILE_DP + TILE_GAP_DP)
            else (size.bodyHeight / ROW_DP).coerceAtMost(MAX_ROWS)
        val (shown, hidden) = WidgetClock.fit(lessons, capacity, now)
        val list = if (tiles) R.id.widget_tiles else R.id.widget_rows
        views.setViewVisibility(R.id.widget_rows, if (tiles) View.GONE else View.VISIBLE)
        views.setViewVisibility(R.id.widget_tiles, if (tiles) View.VISIBLE else View.GONE)
        views.removeAllViews(list)
        for (lesson in shown) {
            views.addView(list, if (tiles) tile(context, palette, lesson, zone, now, size) else row(context, palette, lesson, zone, now))
        }

        WidgetRenderer.header(
            views,
            palette,
            context.getString(R.string.widget_today_title),
            when {
                today == null -> ""
                hidden > 0 -> context.getString(R.string.widget_lesson_more, hidden)
                else -> context.getString(
                    R.string.widget_today_note,
                    WidgetText.weekday(context, WidgetClock.dayOfWeek(now, zone)),
                    today.week,
                )
            },
        )
        WidgetRenderer.empty(
            context,
            views,
            palette,
            when {
                read.failed -> R.string.widget_read_error
                snapshot == null -> R.string.widget_no_data
                today == null -> R.string.widget_stale
                lessons.isEmpty() -> R.string.widget_today_empty
                else -> null
            },
        )
        return views
    }

    private fun isCurrent(lesson: WidgetLesson, now: Long): Boolean = now in lesson.startsAt until lesson.endsAt

    private fun row(context: Context, palette: WidgetPalette, lesson: WidgetLesson, zone: TimeZone, now: Long): RemoteViews {
        val row = RemoteViews(context.packageName, R.layout.widget_today_row)
        val current = isCurrent(lesson, now)
        val hero = current && palette.style == WidgetStyle.GLASS
        if (hero) {
            WidgetPaint.fill(row, R.id.widget_row_fill, palette.heroFrom)
            WidgetPaint.fill(row, R.id.widget_row_hero, palette.heroTo)
        } else if (current) {
            WidgetPaint.fill(row, R.id.widget_row_fill, palette.selected)
        }
        val muted = if (hero) palette.onHero else palette.muted
        val title = when {
            hero -> palette.onHero
            lesson.endsAt <= now -> palette.muted
            else -> palette.ink
        }
        WidgetPaint.fill(row, R.id.widget_row_bar, if (hero) palette.onHero else WidgetPalette.parse(lesson.color) ?: palette.accent)
        row.setTextViewText(R.id.widget_row_time, WidgetText.timeRange(lesson.startsAt, lesson.endsAt, zone))
        row.setTextColor(R.id.widget_row_time, muted)
        row.setTextViewText(R.id.widget_row_title, lesson.title)
        row.setTextColor(R.id.widget_row_title, title)
        row.setTextViewText(R.id.widget_row_room, lesson.room.orEmpty())
        row.setTextColor(R.id.widget_row_room, muted)
        return row
    }

    private fun tile(
        context: Context,
        palette: WidgetPalette,
        lesson: WidgetLesson,
        zone: TimeZone,
        now: Long,
        size: WidgetSize,
    ): RemoteViews {
        val tile = RemoteViews(context.packageName, R.layout.widget_today_tile)
        val solid = if (isCurrent(lesson, now)) WidgetPalette.parse(lesson.solid) else null
        val finished = lesson.endsAt <= now
        val fill = solid ?: if (finished) palette.row else WidgetPalette.parse(lesson.tint) ?: palette.selected
        val ink = when {
            solid != null -> WidgetRenderer.WHITE
            finished -> palette.muted
            else -> palette.ink
        }
        // 先保证课名有一行，再放地点，剩下的行都给课名
        val lineHeight = TILE_LINE_DP * context.resources.configuration.fontScale
        val lines = ((size.bodyHeight - TILE_FIXED_DP) / lineHeight).toInt().coerceAtLeast(1)
        val showRoom = lines >= 2 && !lesson.room.isNullOrEmpty()
        tile.setInt(R.id.widget_row_title, "setMaxLines", if (showRoom) lines - 1 else lines)
        tile.setViewVisibility(R.id.widget_row_room, if (showRoom) View.VISIBLE else View.GONE)
        WidgetPaint.fill(tile, R.id.widget_row_fill, fill)
        tile.setTextViewText(R.id.widget_row_time, WidgetText.time(lesson.startsAt, zone))
        tile.setTextViewText(R.id.widget_row_title, lesson.title)
        tile.setTextViewText(R.id.widget_row_room, lesson.room.orEmpty())
        for (id in intArrayOf(R.id.widget_row_time, R.id.widget_row_title, R.id.widget_row_room)) tile.setTextColor(id, ink)
        return tile
    }
}
