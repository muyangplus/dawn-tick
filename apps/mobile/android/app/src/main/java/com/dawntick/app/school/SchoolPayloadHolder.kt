package com.dawntick.app.school

import java.util.concurrent.atomic.AtomicReference

/**
 * 教务窗口交回的页面内容，只在本进程内传递。
 *
 * 页面内容可达 1.5 MB，放进 Activity 结果会超过 Binder 事务上限（约 1 MB）而崩溃或丢结果；
 * 两个 Activity 在同一进程，结果里只带标记，内容从这里取。取走即清空，不落盘。
 */
internal object SchoolPayloadHolder {
    private val pending = AtomicReference<String?>(null)

    fun put(payload: String) = pending.set(payload)

    /** 取走内容；没有时返回空串。 */
    fun take(): String = pending.getAndSet(null) ?: ""

    fun clear() = pending.set(null)
}
