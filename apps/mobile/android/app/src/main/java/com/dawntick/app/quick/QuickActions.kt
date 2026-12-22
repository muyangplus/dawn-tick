package com.dawntick.app.quick

import android.content.Context
import android.content.Intent
import com.dawntick.app.MainActivity

/**
 * 快捷入口的动作：图标快捷方式与快捷设置磁贴共用，经启动参数交给 MainActivity。
 *
 * 取值与 apps/web/src/lib/quick-actions.ts 的 QUICK_ACTIONS、res/xml/shortcuts.xml 逐字一致。
 */
internal object QuickActions {
    const val TODAY = "today"
    const val TODO = "todo"
    const val SCAN = "scan"

    /** shortcuts.xml 里写的是同一个字面量。 */
    const val EXTRA_ACTION = "com.dawntick.app.QUICK_ACTION"

    private val KNOWN = setOf(TODAY, TODO, SCAN)

    /** 打开主界面并带上动作；MainActivity 是 singleTask，已打开时走 onNewIntent，不重建页面。 */
    fun mainIntent(context: Context, action: String?): Intent {
        val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (action in KNOWN) intent.putExtra(EXTRA_ACTION, action)
        return intent
    }

    /** 取出动作并从 Intent 里移除，避免 Activity 重建时重复执行；从最近任务恢复的旧 Intent 不算。 */
    fun takeFrom(intent: Intent?): String? {
        val action = intent?.getStringExtra(EXTRA_ACTION) ?: return null
        intent.removeExtra(EXTRA_ACTION)
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
        return action.takeIf { it in KNOWN }
    }
}
