package com.dawntick.app.quick

import android.app.Activity
import android.os.Bundle

/**
 * 图标快捷方式的中转页，不显示界面。
 *
 * 系统启动静态快捷方式时固定带 CLEAR_TASK，直接指向 MainActivity 会销毁已打开的页面，
 * 没保存的表单随之丢失；这里用独立的 taskAffinity 接住，再唤起 MainActivity。
 */
class ShortcutActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        startActivity(QuickActions.mainIntent(this, intent?.getStringExtra(QuickActions.EXTRA_ACTION)))
        finish()
    }
}
