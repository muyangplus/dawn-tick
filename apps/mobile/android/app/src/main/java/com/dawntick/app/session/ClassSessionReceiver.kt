package com.dawntick.app.session

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** 上下课时刻到点，以及开机、应用更新、改系统时间后：重算状态并重排闹钟。 */
class ClassSessionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            // 重启和更新会清掉通知，还在上课就重新展示
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> ClassSessionStore.setShown(context, "")
            Intent.ACTION_TIME_CHANGED, ClassSessionController.ACTION_BOUNDARY -> Unit
            else -> return
        }
        ClassSessionController.apply(context)
    }
}
