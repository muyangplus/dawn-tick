package com.dawntick.app.session

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.dawntick.app.diag.NativeLog

/**
 * 上课时的勿扰与进度通知：每到上课、下课时刻按当前时间重算一次状态，再排下一个时刻的闹钟。
 * 重算是幂等的，前端同步、开机、改系统时间、授权变化时都直接调用 [apply]。
 */
internal object ClassSessionController {
    const val ACTION_BOUNDARY = "com.dawntick.app.session.BOUNDARY"
    private const val SCOPE = "reminder"

    @Synchronized
    fun apply(context: Context) {
        val now = System.currentTimeMillis()
        val sessions = ClassSessionStore.list(context)
        val active = sessions.filter { it.start <= now && now < it.end }
        applyMute(context, active.filter { it.mute })
        ClassSessionNotifier.apply(context, active.filter { it.notify }.maxByOrNull { it.start }, now)
        scheduleNext(context, sessions, now)
    }

    fun canMute(context: Context): Boolean = notificationManager(context).isNotificationPolicyAccessGranted

    private fun applyMute(context: Context, active: List<ClassSession>) {
        val muted = ClassSessionStore.isMuted(context)
        if (active.isEmpty()) {
            if (muted) unmute(context)
            // 时间被拨回上课前时，到点还要能再静音
            ClassSessionStore.setHandledStart(context, 0L)
            return
        }
        val start = active.maxOf { it.start }
        // 每次课只处理一次：用户中途关掉勿扰，要到下一次课才再打开。没有授权时不记，授权后仍能静音
        if (start <= ClassSessionStore.handledStart(context) || !canMute(context)) return
        ClassSessionStore.setHandledStart(context, start)
        val manager = notificationManager(context)
        // 安卓 15 起各应用的勿扰规则互相独立；更早的系统只有一个开关，用户已经开着就不接管
        if (!ownsRule() && manager.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL) return
        if (setFilter(context, NotificationManager.INTERRUPTION_FILTER_PRIORITY)) {
            ClassSessionStore.setMuted(context, true)
            NativeLog.info(context, SCOPE, "ClassSessionController 上课，已开启勿扰")
        }
    }

    private fun unmute(context: Context) {
        // 上课期间用户改成了别的勿扰模式：保留用户的选择
        val ours = ownsRule() ||
            notificationManager(context).currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_PRIORITY
        // 安卓 14 及更早收回授权后勿扰仍开着：保留标记，重新授权时再恢复。15 起系统会撤销本应用的规则
        if (!canMute(context) && !ownsRule()) return
        // 恢复失败时同样保留标记，下个时刻再试
        if (ours && canMute(context) && !setFilter(context, NotificationManager.INTERRUPTION_FILTER_ALL)) return
        ClassSessionStore.setMuted(context, false)
        NativeLog.info(context, SCOPE, "ClassSessionController 下课，已恢复勿扰")
    }

    private fun setFilter(context: Context, filter: Int): Boolean = try {
        notificationManager(context).setInterruptionFilter(filter)
        true
    } catch (error: SecurityException) {
        NativeLog.warn(context, SCOPE, "ClassSessionController 没有勿扰权限 filter=$filter", error)
        false
    }

    /** 目标版本 35 起，setInterruptionFilter 只开关本应用自己的规则，不影响用户的勿扰。 */
    private fun ownsRule(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM

    private fun scheduleNext(context: Context, sessions: List<ClassSession>, now: Long) {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = boundaryIntent(context)
        val next = sessions.flatMap { listOf(it.start, it.end) }.filter { it > now }.minOrNull()
        if (next == null) {
            manager.cancel(pending)
            return
        }
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms()
        try {
            if (exact) {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
            } else {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
            }
        } catch (error: SecurityException) {
            NativeLog.warn(context, SCOPE, "ClassSessionController 精确闹钟被拒，改用非精确闹钟", error)
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
        }
        NativeLog.debug(context, SCOPE, "ClassSessionController 已排定下个时刻 at=$next exact=$exact")
    }

    private fun boundaryIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context,
        0,
        Intent(context, ClassSessionReceiver::class.java).setAction(ACTION_BOUNDARY),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun notificationManager(context: Context) =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
}
