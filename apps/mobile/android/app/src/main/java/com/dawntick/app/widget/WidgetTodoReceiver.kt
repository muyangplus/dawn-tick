package com.dawntick.app.widget

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.dawntick.app.diag.NativeLog

/** 点了待办小组件的勾选框：存下来、立即重绘，应用在运行时通知 Web 层写入数据库。 */
class WidgetTodoReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION) return
        val id = intent.getStringExtra(EXTRA_ID).orEmpty()
        if (id.isEmpty()) return
        val date = intent.getStringExtra(EXTRA_DATE).orEmpty()
        WidgetTodoStore.toggle(context, WidgetTodoStore.Mark(id, date, intent.getLongExtra(EXTRA_UNTIL, 0L)))
        NativeLog.info(context, "widget", "WidgetTodoReceiver.onReceive 小组件勾选 id=$id date=$date")
        WidgetRefresher.refreshAll(context)
        WidgetRefreshPlugin.notifyTodoMarked()
    }

    internal companion object {
        private const val ACTION = "com.dawntick.app.widget.TODO_TOGGLE"
        private const val EXTRA_ID = "id"
        private const val EXTRA_DATE = "date"
        private const val EXTRA_UNTIL = "until"

        fun intentFor(context: Context, todo: WidgetTodo): PendingIntent {
            val intent = Intent(context, WidgetTodoReceiver::class.java)
                .setAction(ACTION)
                // 附加数据不参与 PendingIntent 的区分，用地址让每行各有一个
                .setData(Uri.Builder().scheme("dawntick").authority("todo").appendPath(todo.id).appendPath(todo.date).build())
                .putExtra(EXTRA_ID, todo.id)
                .putExtra(EXTRA_DATE, todo.date)
                .putExtra(EXTRA_UNTIL, if (todo.repeats) maxOf(todo.at, todo.overdueAt, todo.hideAt) else 0L)
            return PendingIntent.getBroadcast(
                context,
                0,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
