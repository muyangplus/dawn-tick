package com.dawntick.app.calendar

import android.Manifest
import com.dawntick.app.R
import com.dawntick.app.diag.NativeLog
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * 把课程与考试写进系统日历里单独的「晓刻」日历。
 *
 * 契约（插件名、方法名、返回字段）见 apps/web/src/lib/plugins.ts 与 apps/mobile/docs/plugins.contract.md。
 * 写哪些内容由 TS 决定；日志只记条数，不记标题与地点。
 */
@CapacitorPlugin(
    name = "SystemCalendar",
    permissions = [
        Permission(
            alias = SystemCalendarPlugin.ACCESS,
            strings = [Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR],
        ),
    ],
)
class SystemCalendarPlugin : Plugin() {
    /** 首次写入有几百条：单独排队，不占用各插件共用的线程。 */
    private val worker = Executors.newSingleThreadExecutor()

    override fun handleOnDestroy() {
        worker.shutdown()
        super.handleOnDestroy()
    }

    /** 只读权限状态，不弹窗。 */
    @PluginMethod
    fun access(call: PluginCall) {
        call.resolve(accessState())
    }

    /** 没有权限时弹系统授权框。 */
    @PluginMethod
    fun requestAccess(call: PluginCall) {
        if (isGranted()) call.resolve(accessState()) else requestPermissionForAlias(ACCESS, call, "onAccessResult")
    }

    @PermissionCallback
    private fun onAccessResult(call: PluginCall) {
        call.resolve(accessState())
    }

    /** 让「晓刻」日历与传入的日程完全一致。 */
    @PluginMethod
    fun replaceAll(call: PluginCall) {
        if (rejectWithoutAccess(call, "replaceAll")) return
        worker.execute { write(call) }
    }

    private fun write(call: PluginCall) {
        try {
            val items = call.getArray("events")
            val entries = (0 until items.length()).map { index -> entryOf(items.getJSONObject(index)) }
            val result = LocalCalendar(context).replaceAll(entries)
            NativeLog.info(
                context,
                SCOPE,
                "SystemCalendarPlugin.replaceAll 已写入 total=${entries.size} added=${result.added} removed=${result.removed}",
            )
            call.resolve(JSObject().put("added", result.added).put("removed", result.removed))
        } catch (error: Exception) {
            NativeLog.warn(context, SCOPE, "SystemCalendarPlugin.replaceAll 写入失败 cause=${error.javaClass.simpleName}")
            call.reject(context.getString(R.string.calendar_write_failed))
        }
    }

    /** 删除「晓刻」日历。 */
    @PluginMethod
    fun clear(call: PluginCall) {
        if (rejectWithoutAccess(call, "clear")) return
        worker.execute { delete(call) }
    }

    private fun delete(call: PluginCall) {
        try {
            call.resolve(JSObject().put("removed", LocalCalendar(context).delete()))
        } catch (error: Exception) {
            NativeLog.warn(context, SCOPE, "SystemCalendarPlugin.clear 删除失败 cause=${error.javaClass.simpleName}")
            call.reject(context.getString(R.string.calendar_delete_failed))
        }
    }

    private fun rejectWithoutAccess(call: PluginCall, method: String): Boolean {
        if (isGranted()) return false
        NativeLog.warn(context, SCOPE, "SystemCalendarPlugin.$method 没有日历权限")
        call.reject(context.getString(R.string.calendar_no_access))
        return true
    }

    private fun isGranted(): Boolean = getPermissionState(ACCESS) == PermissionState.GRANTED

    private fun accessState(): JSObject = JSObject().put("state", getPermissionState(ACCESS).toString())

    private fun entryOf(item: JSONObject) = CalendarEntry(
        key = item.getString("key"),
        summary = item.getString("title"),
        start = item.getLong("start"),
        end = item.getLong("end"),
        allDay = item.optBoolean("allDay"),
        zone = item.getString("timeZone"),
        location = item.optString("location").ifEmpty { null },
        notes = item.optString("description").ifEmpty { null },
    )

    companion object {
        const val ACCESS = "calendar"
        private const val SCOPE = "timetable"
    }
}
