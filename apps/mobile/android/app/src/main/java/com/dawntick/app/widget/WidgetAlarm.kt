package com.dawntick.app.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import com.dawntick.app.diag.NativeLog

/**
 * 在下一次内容变化的时刻重绘小组件：上课、下课、过零点、考试消失、待办过期。
 *
 * 用不唤醒设备的闹钟：熄屏时推迟到设备醒来再触发。有精确闹钟权限时准点重绘，
 * 否则下课后倒计时会走到负数，直到系统触发。
 * 重启与应用更新会清掉闹钟，系统随后调用各小组件的 onUpdate，在那里重新排定。
 */
internal object WidgetAlarm {
    const val ACTION = "com.dawntick.app.widget.REFRESH"

    fun schedule(context: Context, snapshot: WidgetSnapshot?) {
        if (snapshot == null) return
        val manager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        // 只有「下一节课」画进度条
        val nextWidgets = AppWidgetManager.getInstance(context)
            .getAppWidgetIds(ComponentName(context, NextLessonWidget::class.java))
        val at = WidgetClock.nextBoundary(snapshot, System.currentTimeMillis(), withProgress = nextWidgets.isNotEmpty())
        val intent = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, WidgetRefreshReceiver::class.java).setAction(ACTION),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms()
        try {
            if (exact) manager.setExact(AlarmManager.RTC, at, intent) else manager.set(AlarmManager.RTC, at, intent)
        } catch (error: Exception) {
            // 部分系统限制单个应用的闹钟数量；排不上时仍有 30 分钟的周期刷新
            NativeLog.warn(context, "widget", "WidgetAlarm.schedule 排定重绘失败", error)
        }
    }
}
