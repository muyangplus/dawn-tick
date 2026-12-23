package com.dawntick.app.reminder

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.AlarmClock
import android.widget.Toast
import com.dawntick.app.R
import com.dawntick.app.diag.NativeLog
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * 每晚预告「设闹钟」的中转页，不显示界面：把时刻交给系统时钟应用。
 *
 * 系统闹钟只认几点几分，按设备时区响在下一个该时刻；隔了一天才点会设到错误的日子，直接提示已过时间。
 */
class AlarmClockActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setAlarm(intent?.getLongExtra(EXTRA_AT, 0L) ?: 0L)
        finish()
    }

    private fun setAlarm(at: Long) {
        val ahead = at - System.currentTimeMillis()
        if (ahead <= 0 || ahead >= TimeUnit.DAYS.toMillis(1)) {
            toast(getString(R.string.reminder_alarm_expired))
            return
        }
        val clock = Calendar.getInstance().apply { timeInMillis = at }
        val request = Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, clock.get(Calendar.HOUR_OF_DAY))
            .putExtra(AlarmClock.EXTRA_MINUTES, clock.get(Calendar.MINUTE))
            .putExtra(AlarmClock.EXTRA_MESSAGE, getString(R.string.reminder_alarm_label))
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        try {
            startActivity(request)
            NativeLog.info(this, "reminder", "AlarmClockActivity.setAlarm 已交给系统时钟 at=$at")
            toast(getString(R.string.reminder_alarm_sent, clockText(at)))
        } catch (error: Exception) {
            // 没有时钟应用，或厂商时钟拒绝外部请求
            NativeLog.warn(this, "reminder", "AlarmClockActivity.setAlarm 系统时钟打不开", error)
            toast(getString(R.string.reminder_alarm_failed))
        }
    }

    private fun toast(text: String) = Toast.makeText(applicationContext, text, Toast.LENGTH_LONG).show()

    internal companion object {
        const val EXTRA_AT = "com.dawntick.app.reminder.ALARM_AT"

        /** 设备时区的 HH:MM，与系统闹钟响的时刻一致。 */
        fun clockText(at: Long): String = SimpleDateFormat("HH:mm", Locale.US).format(Date(at))
    }
}
