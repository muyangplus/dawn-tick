package com.dawntick.app.widget

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** 到达 [WidgetAlarm] 排定的时刻时重绘小组件，并排定下一次。 */
class WidgetRefreshReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != WidgetAlarm.ACTION) return
        WidgetRefresher.refreshAll(context)
    }
}
