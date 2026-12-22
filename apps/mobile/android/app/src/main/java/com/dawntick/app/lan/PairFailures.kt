package com.dawntick.app.lan

import java.net.InetAddress

/** 按来源统计配对失败：窗口期内达到上限后拒绝该来源的配对请求。规则与桌面 lan_sync.rs 一致。 */
internal class PairFailures {
    private class Entry(val firstAt: Long, var count: Int)

    private val entries = HashMap<InetAddress, Entry>()

    @Synchronized
    fun blocked(source: InetAddress, now: Long): Boolean {
        val entry = entries[source] ?: return false
        if (now - entry.firstAt > WINDOW_MS) {
            entries.remove(source)
            return false
        }
        return entry.count >= LIMIT
    }

    @Synchronized
    fun record(source: InetAddress, now: Long) {
        entries.getOrPut(source) { Entry(now, 0) }.count += 1
    }

    companion object {
        const val LIMIT = 10
        const val WINDOW_MS = 10 * 60 * 1000L
    }
}
