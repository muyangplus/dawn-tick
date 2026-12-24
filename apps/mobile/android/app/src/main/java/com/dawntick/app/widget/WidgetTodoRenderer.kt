package com.dawntick.app.widget

import android.content.Context
import android.graphics.Paint
import android.view.View
import android.widget.RemoteViews
import com.dawntick.app.R

/**
 * 待办小组件：一条一行，左侧勾选框，其余位置点开应用。
 * 行高 44dp 便于点按；放不下的整行不渲染，标题补「还有 N 项」。
 */
internal object WidgetTodoRenderer {
    /** 与 @dimen/widget_todo_row_height 一致。 */
    private const val ROW_DP = 44
    private const val MAX_ROWS = 10

    fun build(context: Context, read: WidgetReadResult, appWidgetId: Int): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_todo)
        val snapshot = read.snapshot
        val palette = WidgetRenderer.applyTheme(
            views,
            context,
            snapshot,
            primaryIds = intArrayOf(R.id.widget_empty),
            mutedIds = intArrayOf(R.id.widget_header),
        )
        val capacity = WidgetRenderer.rowCapacity(context, appWidgetId, maxRows = MAX_ROWS, countDp = 0, rowDp = ROW_DP)
        val now = System.currentTimeMillis()
        val zone = WidgetClock.zoneOf(snapshot)
        val marks = WidgetTodoStore.list(context)
        val todos = snapshot?.let { WidgetClock.todos(it, now) }.orEmpty()

        views.removeAllViews(R.id.widget_todo_list)
        for (todo in todos.take(capacity)) {
            val marked = WidgetTodoStore.isMarked(marks, todo.id, todo.date)
            val row = RemoteViews(context.packageName, R.layout.widget_todo_row)
            row.setTextViewText(R.id.widget_todo_text, WidgetText.todoLine(context, todo, zone, now))
            val color = when {
                marked -> palette.muted
                WidgetText.isOverdue(todo, now) -> palette.accent
                else -> palette.ink
            }
            row.setTextColor(R.id.widget_todo_text, color)
            val flags = Paint.ANTI_ALIAS_FLAG or if (marked) Paint.STRIKE_THRU_TEXT_FLAG else 0
            row.setInt(R.id.widget_todo_text, "setPaintFlags", flags)
            row.setImageViewResource(
                R.id.widget_todo_check,
                if (marked) R.drawable.ic_widget_checked else R.drawable.ic_widget_unchecked,
            )
            row.setInt(R.id.widget_todo_check, "setColorFilter", if (marked) palette.muted else palette.ink)
            row.setContentDescription(
                R.id.widget_todo_check,
                context.getString(if (marked) R.string.widget_todo_undo else R.string.widget_todo_done, todo.title),
            )
            row.setOnClickPendingIntent(R.id.widget_todo_check, WidgetTodoReceiver.intentFor(context, todo))
            views.addView(R.id.widget_todo_list, row)
        }

        val hidden = todos.size - minOf(todos.size, capacity)
        val label = context.getString(R.string.widget_todo_label)
        views.setTextViewText(
            R.id.widget_header,
            when {
                read.failed -> context.getString(R.string.widget_read_error)
                snapshot == null -> context.getString(R.string.widget_no_data)
                hidden > 0 -> label + " · " + context.getString(R.string.widget_todo_more, hidden)
                else -> label
            },
        )
        val showEmpty = snapshot != null && !read.failed && todos.isEmpty()
        views.setViewVisibility(R.id.widget_empty, if (showEmpty) View.VISIBLE else View.GONE)
        views.setOnClickPendingIntent(R.id.widget_root, WidgetRenderer.openApp(context))
        return views
    }
}
