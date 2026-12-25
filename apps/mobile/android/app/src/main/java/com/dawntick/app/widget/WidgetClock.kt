package com.dawntick.app.widget

import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** 今日课表要显示的内容；[week] 为当天所属周次。 */
data class WidgetToday(val week: Int, val lessons: List<WidgetLesson>)

/** 一周概览要显示的内容。 */
data class WidgetWeek(val week: Int, val lessons: List<WidgetGridLesson>)

/**
 * 按显示时刻从快照里选课：今天、本周、正在上、下一节，以及下一次该重绘的时刻。
 *
 * 快照只在打开应用时写入，写入时算好的「今天 / 下一节」隔几小时就过期，所以这里重新判断。
 * 只依赖 JDK，不碰 Android 类。
 */
object WidgetClock {
    /** 上课时进度条的重绘间隔。 */
    private const val PROGRESS_STEP = 5 * 60_000L

    /** 快照时区；为空或系统不认识时用设备时区。 */
    fun zoneOf(snapshot: WidgetSnapshot?): TimeZone {
        val id = snapshot?.timeZone.orEmpty()
        if (id.isEmpty()) return TimeZone.getDefault()
        val zone = TimeZone.getTimeZone(id)
        // getTimeZone 对不认识的 id 返回 GMT
        return if (zone.id == "GMT" && id != "GMT") TimeZone.getDefault() else zone
    }

    /** 今天的课；快照没覆盖到今天时为 null。 */
    fun today(snapshot: WidgetSnapshot, now: Long): WidgetToday? {
        val zone = zoneOf(snapshot)
        val date = dateOf(now, zone)
        if (snapshot.days.isNotEmpty()) {
            return snapshot.days.firstOrNull { it.date == date }?.let { WidgetToday(it.week, it.lessons) }
        }
        // 旧快照只有写入当天的课
        return if (dateOf(snapshot.updatedAt, zone) == date) WidgetToday(snapshot.week, snapshot.today) else null
    }

    /** 显示时刻所在周的课；快照只带写入当周与下一周，再往后为 null。 */
    fun week(snapshot: WidgetSnapshot, now: Long): WidgetWeek? {
        val zone = zoneOf(snapshot)
        // 旧快照没有 weekStart，它的 grid 就是写入那周的课
        val written = snapshot.weekStart.ifEmpty { mondayOf(snapshot.updatedAt, zone) }
        return when (written) {
            mondayOf(now, zone) -> WidgetWeek(snapshot.week, snapshot.grid)
            mondayOf(now, zone, weeksAgo = 1) ->
                if (snapshot.nextWeek > 0) WidgetWeek(snapshot.nextWeek, snapshot.nextGrid) else null
            else -> null
        }
    }

    fun current(snapshot: WidgetSnapshot, now: Long): WidgetLesson? =
        lessons(snapshot).firstOrNull { it.startsAt <= now && now < it.endsAt }

    fun next(snapshot: WidgetSnapshot, now: Long): WidgetLesson? =
        lessons(snapshot).firstOrNull { it.startsAt > now }

    /** 已知的课都过完、且快照没覆盖到今天：需要打开应用才能知道后面的课。 */
    fun isStale(snapshot: WidgetSnapshot, now: Long): Boolean =
        today(snapshot, now) == null && current(snapshot, now) == null && next(snapshot, now) == null

    /** 此刻该列出的待办：到点自动完成与考完的去掉，按设置把最近一场考试放到第一行。 */
    fun todos(snapshot: WidgetSnapshot, now: Long): List<WidgetTodo> {
        val todos = snapshot.todos.filter { it.hideAt <= 0L || it.hideAt > now }
        val first = if (snapshot.examFirst) todos.firstOrNull { it.exam } else null
        return if (first == null) todos else listOf(first) + (todos - first)
    }

    /** 课已上了多少，0 到 10000，供进度条使用。 */
    fun progress(lesson: WidgetLesson, now: Long): Int {
        val total = lesson.endsAt - lesson.startsAt
        if (total <= 0) return 0
        return ((now - lesson.startsAt).coerceIn(0, total) * 10_000 / total).toInt()
    }

    /**
     * [lessons] 放不下时显示哪一段：先略过已下课的，仍放不下的留在后面。
     * 返回要显示的课与后面没显示的节数。
     */
    fun fit(lessons: List<WidgetLesson>, capacity: Int, now: Long): Pair<List<WidgetLesson>, Int> {
        if (capacity <= 0) return emptyList<WidgetLesson>() to lessons.count { it.endsAt > now }
        val finished = lessons.count { it.endsAt <= now }
        val start = minOf(finished, maxOf(0, lessons.size - capacity))
        val shown = lessons.drop(start).take(capacity)
        return shown to lessons.size - start - shown.size
    }

    /**
     * 下一次内容会变的时刻：上课、下课、考试消失、待办过期、过零点里最早的一个，一定晚于 [now]。
     * [withProgress] 为真时，上课期间另按 [PROGRESS_STEP] 重绘进度条。
     */
    fun nextBoundary(snapshot: WidgetSnapshot, now: Long, withProgress: Boolean): Long {
        val moments = lessons(snapshot).flatMap { listOf(it.startsAt, it.endsAt) } +
            snapshot.exams.map { it.hideAt } +
            snapshot.todos.flatMap { listOf(it.overdueAt, it.hideAt) } +
            nextMidnight(now, zoneOf(snapshot)) +
            listOfNotNull(if (withProgress && current(snapshot, now) != null) now + PROGRESS_STEP else null)
        return moments.filter { it > now }.min()
    }

    /** [instant] 是周几，周一为 1。 */
    fun dayOfWeek(instant: Long, zone: TimeZone): Int =
        Calendar.getInstance(zone).run {
            timeInMillis = instant
            (get(Calendar.DAY_OF_WEEK) + 5) % 7 + 1
        }

    /** `YYYY-MM-DD`，与快照里的日期同一写法。 */
    fun dateOf(instant: Long, zone: TimeZone): String =
        SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = zone }.format(Date(instant))

    /** `YYYY-MM-DD` 当天零点；不是日期时为 null。 */
    fun startOfDate(date: String, zone: TimeZone): Long? = try {
        SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = zone }.parse(date)?.time
    } catch (_: ParseException) {
        null
    }

    fun startOfDay(instant: Long, zone: TimeZone): Long = Calendar.getInstance(zone).apply {
        timeInMillis = instant
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }.timeInMillis

    /** [instant] 所在周（往前数 [weeksAgo] 周）的周一，`YYYY-MM-DD`。 */
    private fun mondayOf(instant: Long, zone: TimeZone, weeksAgo: Int = 0): String =
        Calendar.getInstance(zone).run {
            timeInMillis = instant
            // DAY_OF_WEEK 以周日为 1，换成距周一的天数
            add(Calendar.DAY_OF_MONTH, -(get(Calendar.DAY_OF_WEEK) + 5) % 7 - weeksAgo * 7)
            dateOf(timeInMillis, zone)
        }

    fun nextMidnight(now: Long, zone: TimeZone): Long = Calendar.getInstance(zone).apply {
        timeInMillis = startOfDay(now, zone)
        add(Calendar.DAY_OF_MONTH, 1)
    }.timeInMillis

    /** 快照里已知的全部课，按开始时间升序；7 天之后的下一节来自 `next`。 */
    private fun lessons(snapshot: WidgetSnapshot): List<WidgetLesson> =
        (snapshot.days.flatMap { it.lessons } + snapshot.today + listOfNotNull(snapshot.current, snapshot.next))
            .filter { it.startsAt > 0 }
            .distinct()
            .sortedBy { it.startsAt }
}
