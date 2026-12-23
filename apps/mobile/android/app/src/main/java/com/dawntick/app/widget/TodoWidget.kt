package com.dawntick.app.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.os.Bundle

/** 4×3 主屏小组件：近期作业与待办，可直接勾选完成；高度可调。 */
class TodoWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        val read = WidgetStore.load(context)
        for (id in appWidgetIds) {
            manager.updateAppWidget(id, WidgetTodoRenderer.build(context, read, id))
        }
        WidgetAlarm.schedule(context, read.snapshot)
    }

    /** 拉高或压低后重算能放几行。 */
    override fun onAppWidgetOptionsChanged(
        context: Context,
        manager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle?,
    ) {
        manager.updateAppWidget(appWidgetId, WidgetTodoRenderer.build(context, WidgetStore.load(context), appWidgetId))
    }
}
