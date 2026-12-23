package com.dawntick.app.reminder

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.dawntick.app.MainActivity
import com.dawntick.app.R
import com.dawntick.app.diag.NativeLog

/**
 * 提醒通知的构建与投递（R-07）：只接管提醒通知，A-* 的 LocalNotifications 其它用途保持原样。
 *
 * 通知上的三个按钮由 [ReminderActionTable] 决定；点按钮发的是显式广播，
 * 交给 [ReminderActionReceiver] 处理后再通过动态广播通知 WebView。
 */
internal object ReminderNotifier {
    const val CHANNEL_ID = "dawntick-reminders"
    private const val SCOPE = "reminder"

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.reminder_channel_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = context.getString(R.string.reminder_channel_description)
            enableVibration(true)
        }
        manager.createNotificationChannel(channel)
    }

    fun show(context: Context, record: ReminderRecord) {
        ensureChannel(context)
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_dawntick)
            .setContentTitle(record.title)
            .setContentText(record.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(record.body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(openIntent(context))

        for ((index, action) in ReminderActionTable.ids(record.kind).withIndex()) {
            builder.addAction(0, ReminderActionTable.label(context, action), actionIntent(context, record.id, action, index))
        }

        if (record.alarmAt > System.currentTimeMillis()) {
            val label = context.getString(R.string.reminder_action_alarm, AlarmClockActivity.clockText(record.alarmAt))
            builder.addAction(0, label, alarmIntent(context, record))
        }

        try {
            NotificationManagerCompat.from(context).notify(record.id.toInt(), builder.build())
        } catch (error: SecurityException) {
            // 用户没给 POST_NOTIFICATIONS：权限状态由设置页负责提示
            NativeLog.warn(context, SCOPE, "ReminderNotifier.show 未获通知权限，提醒未展示 id=${record.id}", error)
        }
    }

    fun cancel(context: Context, id: Long) {
        try {
            NotificationManagerCompat.from(context).cancel(id.toInt())
        } catch (error: SecurityException) {
            // 同上：没有权限时本来就没有通知
            NativeLog.warn(context, SCOPE, "ReminderNotifier.cancel 未获通知权限，跳过撤下通知 id=$id", error)
        }
    }

    private fun actionIntent(context: Context, id: Long, action: String, index: Int): PendingIntent {
        val intent = Intent(context, ReminderActionReceiver::class.java).apply {
            this.action = ReminderStore.ACTION_BUTTON
            putExtra(ReminderStore.EXTRA_ID, id)
            putExtra(ReminderStore.EXTRA_ACTION, action)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        // 通知 id 与动作序号拼出唯一 requestCode，避免多个动作互相覆盖
        return PendingIntent.getBroadcast(context, (id % 1_000_000L).toInt() * 10 + index, intent, flags)
    }

    /** 设闹钟要由界面发起，安卓 12 起不允许从广播里打开；经中转页交给系统时钟。 */
    private fun alarmIntent(context: Context, record: ReminderRecord): PendingIntent {
        val intent = Intent(context, AlarmClockActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
            putExtra(AlarmClockActivity.EXTRA_AT, record.alarmAt)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(context, record.id.toInt(), intent, flags)
    }

    private fun openIntent(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        return PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
