package com.dawntick.app.calendar

import android.content.ContentProviderOperation
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.provider.CalendarContract
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import com.dawntick.app.R

/** 要写进系统日历的一条日程；[key] 由全部内容拼成，内容变了 key 就变。 */
internal class CalendarEntry(
    val key: String,
    val summary: String,
    val start: Long,
    val end: Long,
    val allDay: Boolean,
    val zone: String,
    val location: String?,
    val notes: String?,
)

/**
 * 系统日历里的「晓刻」日历：挂在本机账户下，不随任何账号同步，只读写这一个日历。
 *
 * 按「同步适配器」身份写入，才能建本机日历并使用 SYNC_DATA 列。
 * 日历对用户只读，其他应用做的改动不会读回。
 */
internal class LocalCalendar(private val context: Context) {
    private val resolver = context.contentResolver

    class Result(val added: Int, val removed: Int)

    /** 让日历内容与 [entries] 一致：没变的不动，变了的删掉重写。 */
    fun replaceAll(entries: List<CalendarEntry>): Result {
        val calendarId = find() ?: create()
        val wanted = entries.associateBy { it.key }
        val kept = HashSet<String>()
        val operations = ArrayList<ContentProviderOperation>()
        for ((eventId, key) in existing(calendarId)) {
            if (key != null && wanted.containsKey(key) && kept.add(key)) continue
            operations.add(ContentProviderOperation.newDelete(asSyncAdapter(eventUri(eventId))).build())
        }
        val removed = operations.size
        for (entry in wanted.values) {
            if (entry.key in kept) continue
            val insert = ContentProviderOperation.newInsert(asSyncAdapter(Events.CONTENT_URI))
            operations.add(insert.withValues(valuesOf(calendarId, entry)).build())
        }
        for (batch in operations.chunked(BATCH_SIZE)) {
            resolver.applyBatch(CalendarContract.AUTHORITY, ArrayList(batch))
        }
        return Result(operations.size - removed, removed)
    }

    /** 删掉整个「晓刻」日历，里面的日程一并删除；本来就没有时返回 false。 */
    fun delete(): Boolean {
        val calendarId = find() ?: return false
        val target = ContentUris.withAppendedId(Calendars.CONTENT_URI, calendarId)
        return resolver.delete(asSyncAdapter(target), null, null) > 0
    }

    private fun find(): Long? {
        val selection = "${Calendars.ACCOUNT_NAME} = ? AND ${Calendars.ACCOUNT_TYPE} = ?"
        val arguments = arrayOf(context.packageName, CalendarContract.ACCOUNT_TYPE_LOCAL)
        return resolver.query(Calendars.CONTENT_URI, arrayOf(Calendars._ID), selection, arguments, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getLong(0) else null
        }
    }

    private fun create(): Long {
        val name = context.getString(R.string.calendar_name)
        val values = ContentValues().apply {
            put(Calendars.ACCOUNT_NAME, context.packageName)
            put(Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
            put(Calendars.OWNER_ACCOUNT, context.packageName)
            put(Calendars.NAME, name)
            put(Calendars.CALENDAR_DISPLAY_NAME, name)
            put(Calendars.CALENDAR_COLOR, CALENDAR_COLOR)
            put(Calendars.CALENDAR_ACCESS_LEVEL, Calendars.CAL_ACCESS_READ)
            put(Calendars.VISIBLE, 1)
            put(Calendars.SYNC_EVENTS, 1)
        }
        val created = resolver.insert(asSyncAdapter(Calendars.CONTENT_URI), values)
            ?: throw IllegalStateException("calendar insert returned null")
        return ContentUris.parseId(created)
    }

    private fun existing(calendarId: Long): List<Pair<Long, String?>> {
        val rows = ArrayList<Pair<Long, String?>>()
        val columns = arrayOf(Events._ID, Events.SYNC_DATA1)
        val selection = "${Events.CALENDAR_ID} = ?"
        resolver.query(asSyncAdapter(Events.CONTENT_URI), columns, selection, arrayOf(calendarId.toString()), null)?.use { cursor ->
            while (cursor.moveToNext()) rows.add(cursor.getLong(0) to cursor.getString(1))
        }
        return rows
    }

    private fun valuesOf(calendarId: Long, entry: CalendarEntry) = ContentValues().apply {
        put(Events.CALENDAR_ID, calendarId)
        put(Events.SYNC_DATA1, entry.key)
        put(Events.TITLE, entry.summary)
        put(Events.DTSTART, entry.start)
        put(Events.DTEND, entry.end)
        put(Events.ALL_DAY, if (entry.allDay) 1 else 0)
        put(Events.EVENT_TIMEZONE, entry.zone)
        put(Events.EVENT_LOCATION, entry.location)
        put(Events.DESCRIPTION, entry.notes)
        // 提醒由晓刻自己发，日历里不再提醒一次
        put(Events.HAS_ALARM, 0)
    }

    private fun eventUri(eventId: Long): Uri = ContentUris.withAppendedId(Events.CONTENT_URI, eventId)

    private fun asSyncAdapter(target: Uri): Uri = target.buildUpon()
        .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
        .appendQueryParameter(Calendars.ACCOUNT_NAME, context.packageName)
        .appendQueryParameter(Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
        .build()

    private companion object {
        /** 单批过大会超出跨进程传输上限。 */
        const val BATCH_SIZE = 100

        /** 与应用图标同色。 */
        const val CALENDAR_COLOR = 0xFFFF6B4A.toInt()
    }
}
