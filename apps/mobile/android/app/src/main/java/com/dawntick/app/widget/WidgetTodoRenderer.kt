package com.dawntick.app.widget

import android.content.Context
import android.graphics.Paint
import android.view.View
import android.widget.RemoteViews
import com.dawntick.app.R

/**
 * 待办小组件：一条一行，左侧勾选框（考试是不能点的图标），右侧时间，其余位置点开应用。
 * 行高 44dp 便于点按；放不下的整行不渲染，标题行补「还有 N 项」。
 */
internal object WidgetTodoRenderer {
    private val FALLBACK = WidgetSize(250, 180)
    /** 与 @dimen/widget_todo_row_height 一致。 */
    private const val ROW_DP = 44
    private const val MAX_ROWS = 10
    /** 窄于此宽度时，考试只写剩余天数，给名称留位置。 */
    private const val EXAM_DATE_DP = 300

    fun build(context: Context, read: WidgetReadResult, appWidgetId: Int): RemoteViews =
        WidgetSize.render(context, appWidgetId, FALLBACK) { todos(context, read, it) }

    private fun todos(context: Context, read: WidgetReadResult, size: WidgetSize): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_todo)
        val snapshot = read.snapshot
        val palette = WidgetPalette.of(context, snapshot)
        val now = System.currentTimeMillis()
        val todos = snapshot?.let { WidgetClock.todos(it, now) }.orEmpty()
        val shown = todos.take((size.bodyHeight / ROW_DP).coerceIn(0, MAX_ROWS))
        WidgetPaint.surface(views, palette)
        views.setOnClickPendingIntent(R.id.widget_root, WidgetRenderer.openApp(context))

        views.removeAllViews(R.id.widget_rows)
        val marks = WidgetTodoStore.list(context)
        for ((index, todo) in shown.withIndex()) {
            val zone = WidgetClock.zoneOf(snapshot)
            val row = if (todo.exam) {
                val compact = size.width < EXAM_DATE_DP
                examRow(context, palette, todo, WidgetText.todoExam(context, todo, zone, now, compact, examAccent(palette)))
            } else {
                val marked = WidgetTodoStore.isMarked(marks, todo.id, todo.date)
                row(context, palette, todo, marked, WidgetText.todoTime(context, todo, zone, now), now)
            }
            if (palette.style != WidgetStyle.BLOCK && index < shown.lastIndex) {
                WidgetPaint.fill(row, R.id.widget_row_line, palette.line)
            }
            views.addView(R.id.widget_rows, row)
        }

        val hidden = todos.size - shown.size
        WidgetRenderer.header(
            views,
            palette,
            context.getString(R.string.widget_todo_label),
            if (hidden > 0) context.getString(R.string.widget_todo_more, hidden) else "",
        )
        WidgetRenderer.empty(
            context,
            views,
            palette,
            when {
                read.failed -> R.string.widget_read_error
                snapshot == null -> R.string.widget_no_data
                todos.isEmpty() -> R.string.widget_todo_empty
                else -> null
            },
        )
        return views
    }

    private fun row(
        context: Context,
        palette: WidgetPalette,
        todo: WidgetTodo,
        marked: Boolean,
        time: String,
        now: Long,
    ): RemoteViews {
        val row = RemoteViews(context.packageName, R.layout.widget_todo_row)
        val overdue = !marked && WidgetText.isOverdue(todo, now)
        val tiles = palette.style == WidgetStyle.BLOCK
        if (tiles) tile(context, row, if (overdue) palette.dangerRow else palette.row)
        val danger = if (tiles) palette.onDangerRow else palette.danger

        row.setTextViewText(R.id.widget_row_title, todo.title)
        row.setTextColor(R.id.widget_row_title, if (marked) palette.muted else palette.ink)
        val flags = Paint.ANTI_ALIAS_FLAG or if (marked) Paint.STRIKE_THRU_TEXT_FLAG else 0
        row.setInt(R.id.widget_row_title, "setPaintFlags", flags)
        row.setTextViewText(R.id.widget_row_time, time)
        row.setTextColor(R.id.widget_row_time, if (overdue) danger else palette.muted)
        row.setViewVisibility(R.id.widget_row_time, if (time.isEmpty()) View.GONE else View.VISIBLE)

        row.setImageViewResource(
            R.id.widget_todo_check,
            if (marked) R.drawable.ic_widget_checked else R.drawable.ic_widget_unchecked,
        )
        WidgetPaint.fill(
            row,
            R.id.widget_todo_check,
            when {
                marked -> palette.accent
                overdue -> danger
                else -> palette.outline
            },
        )
        row.setContentDescription(
            R.id.widget_todo_check,
            context.getString(if (marked) R.string.widget_todo_undo else R.string.widget_todo_done, todo.title),
        )
        row.setOnClickPendingIntent(R.id.widget_todo_check, WidgetTodoReceiver.intentFor(context, todo))
        return row
    }

    /** 考试：图标不可点，点整行打开应用。 */
    private fun examRow(context: Context, palette: WidgetPalette, todo: WidgetTodo, time: CharSequence): RemoteViews {
        val row = RemoteViews(context.packageName, R.layout.widget_todo_row)
        if (palette.style == WidgetStyle.BLOCK) tile(context, row, palette.selected)
        row.setTextViewText(R.id.widget_row_title, todo.title)
        row.setTextColor(R.id.widget_row_title, palette.ink)
        row.setTextViewText(R.id.widget_row_time, time)
        row.setTextColor(R.id.widget_row_time, palette.muted)
        row.setViewVisibility(R.id.widget_row_time, if (time.isEmpty()) View.GONE else View.VISIBLE)
        row.setImageViewResource(R.id.widget_todo_check, R.drawable.ic_widget_exam)
        WidgetPaint.fill(row, R.id.widget_todo_check, examAccent(palette))
        row.setContentDescription(R.id.widget_todo_check, context.getString(R.string.widget_todo_exam))
        return row
    }

    private fun examAccent(palette: WidgetPalette): Int =
        if (palette.style == WidgetStyle.BLOCK) palette.onSelected else palette.accent

    /** 课程色块样式的行底色。 */
    private fun tile(context: Context, row: RemoteViews, color: Int) {
        WidgetPaint.fill(row, R.id.widget_row_fill, color)
        val side = WidgetRenderer.dp(context, 10f)
        // 底部留出与 widget_row_fill 相同的间距，文字在色块里居中
        row.setViewPadding(R.id.widget_row_content, side, 0, side, WidgetRenderer.dp(context, 4f))
    }
}
