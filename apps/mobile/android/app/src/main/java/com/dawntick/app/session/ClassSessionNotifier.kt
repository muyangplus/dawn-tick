package com.dawntick.app.session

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
 * 上课进度通知：剩余时间由系统的倒计时显示，不需要定时刷新。
 * 安卓 16 请求显示为实时更新；更早的系统是普通的常驻通知。
 */
internal object ClassSessionNotifier {
    private const val CHANNEL_ID = "dawntick-class-progress"
    /** 提醒通知的 id 是哈希值；同时带 tag，不会互相覆盖。 */
    private const val TAG = "class-progress"
    private const val NOTIFICATION_ID = 1
    private const val SCOPE = "reminder"

    fun apply(context: Context, session: ClassSession?, now: Long) {
        val shown = ClassSessionStore.shown(context)
        if (session == null) {
            if (shown.isEmpty()) return
            NotificationManagerCompat.from(context).cancel(TAG, NOTIFICATION_ID)
            ClassSessionStore.setShown(context, "")
            return
        }
        val signature = "${session.start}|${session.end}|${session.title}|${session.body}"
        if (signature == shown) return
        // 没有通知权限时系统直接丢弃，不抛异常：不记为已展示，授权后再补上
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        ensureChannel(context)
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_dawntick)
            .setContentTitle(session.title)
            .setContentText(session.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(session.body))
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(true)
            .setWhen(session.end)
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            // 下课的闹钟被系统推迟时，也不会一直挂着
            .setTimeoutAfter(session.end - now)
            .setRequestPromotedOngoing(true)
            .setContentIntent(openIntent(context))
            .build()
        try {
            NotificationManagerCompat.from(context).notify(TAG, NOTIFICATION_ID, notification)
            ClassSessionStore.setShown(context, signature)
        } catch (error: SecurityException) {
            NativeLog.warn(context, SCOPE, "ClassSessionNotifier 未获通知权限，进度未展示", error)
        }
    }

    private fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.session_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply { description = context.getString(R.string.session_channel_description) }
        manager.createNotificationChannel(channel)
    }

    private fun openIntent(context: Context): PendingIntent = PendingIntent.getActivity(
        context,
        0,
        Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
}
