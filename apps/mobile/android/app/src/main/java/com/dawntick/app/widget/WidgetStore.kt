package com.dawntick.app.widget

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import com.dawntick.app.diag.NativeLog
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * 快照结构由 Web 层 `apps/web/src/widget-snapshot.ts` 定义，本文件只做读取。
 * 字段名与 JSON 键名必须与该文件里的接口一致，由 `tools/verify/check-widget-contract.mjs` 校验。
 */
data class WidgetLesson(
    val title: String,
    val room: String?,
    val startsAt: Long,
    val endsAt: Long,
    /** 课程原色；以下三项旧快照没有，为空串。 */
    val color: String,
    /** 浅色块底色，上面放正文色。 */
    val tint: String,
    /** 实色块底色，上面放白字。 */
    val solid: String,
)

/** 某一天的课；没课的日子也有一项。 */
data class WidgetDay(
    /** 快照时区的日期 `YYYY-MM-DD`。 */
    val date: String,
    val week: Int,
    val lessons: List<WidgetLesson>,
)

data class WidgetGridLesson(
    val title: String,
    val room: String?,
    val color: String,
    val tint: String,
    val solid: String,
    val dayOfWeek: Int,
    val periodStart: Int,
    val periodEnd: Int,
    /** 上课时刻，未知为 0。 */
    val startsAt: Long,
    /** 该课所在日期是否被停课。 */
    val cancelled: Boolean,
)

data class WidgetExam(
    val title: String,
    val date: String,
    val startAt: Long,
    /** 消失时刻（考完或勾选完成次日）；旧快照没有这一列时按开考时间 */
    val hideAt: Long,
)

/** 待办小组件的一行；重复条目的几行 [id] 相同，用 [date] 区分。 */
data class WidgetTodo(
    val id: String,
    /** 条目日期 `YYYY-MM-DD`，没有为空串。 */
    val date: String,
    val title: String,
    /** 考试：不能勾选，显示剩余天数。 */
    val exam: Boolean,
    val repeats: Boolean,
    /** 显示的时刻，没有为 0。 */
    val at: Long,
    /** 过后标为已过期的截止时刻，没有为 0。 */
    val overdueAt: Long,
    /** 到点自动完成或考完的时刻，没有为 0。 */
    val hideAt: Long,
)

/**
 * 设计令牌语义色；旧快照没有该对象，渲染器回退内置常量。
 * 字段名与 `apps/web/src/widget-snapshot.ts` 的 WidgetColors 一一对应，由契约脚本校验。
 */
data class WidgetColors(
    val ink: String,
    val muted: String,
    /** 卡面底色（#RRGGBB 或透明底的 #AARRGGBB）。 */
    val surface: String,
    /** 强调色：与悬浮窗倒计时一致的 primaryStrong。 */
    val accent: String,
    /** 过期等警示文字色；旧快照里也有。 */
    val danger: String,
    /** 以下各项旧快照没有，为空串，由 [WidgetPalette] 推出近似值。 */
    val line: String,
    val outline: String,
    val selected: String,
    val onSelected: String,
    val surfaceFrom: String,
    val surfaceTo: String,
    val heroFrom: String,
    val heroTo: String,
    val onHero: String,
    val row: String,
    val dangerRow: String,
    val onDangerRow: String,
)

data class WidgetSnapshot(
    val updatedAt: Long,
    val week: Int,
    /** [grid] 所在周的周一；旧快照为空，见 [WidgetClock.week]。 */
    val weekStart: String,
    /** 课表时区：日期与时刻都按它换算，见 [WidgetClock.zoneOf]。 */
    val timeZone: String,
    val background: String,
    /** `soft` / `glass` / `block`；旧快照没有，按 `soft`。 */
    val style: String,
    val colors: WidgetColors?,
    /** 从写入当天起连续 7 天的课；旧快照没有这一列，为空。 */
    val days: List<WidgetDay>,
    /** 以下三项是写入时刻的结果，显示时由 [WidgetClock] 按当前时刻重新判断。 */
    val current: WidgetLesson?,
    val next: WidgetLesson?,
    val today: List<WidgetLesson>,
    val grid: List<WidgetGridLesson>,
    /** 下一周的周次与课；旧快照没有，周次为 0。 */
    val nextWeek: Int,
    val nextGrid: List<WidgetGridLesson>,
    val exams: List<WidgetExam>,
    /** 没完成的条目，按时间升序；旧快照没有，为空。 */
    val todos: List<WidgetTodo>,
    /** 最近一场考试放在待办的第一行。 */
    val examFirst: Boolean,
)

/**
 * 一次读取的状态，用来区分「本来就没数据」与「有库但读不出来」：
 * - [NO_DATABASE] / [NO_SNAPSHOT]：渲染「尚未创建学期」；
 * - [OPEN_FAILED] / [PARSE_FAILED]：渲染「读取数据失败，请打开晓刻后重试」。
 */
enum class WidgetReadStatus {
    OK,
    NO_DATABASE,
    NO_SNAPSHOT,
    OPEN_FAILED,
    PARSE_FAILED,
}

/** 读取结果：快照 + 状态 + 失败原因（已同时写入 NativeLog）。 */
data class WidgetReadResult(
    val snapshot: WidgetSnapshot?,
    val status: WidgetReadStatus,
    /** `类名: message`；成功或没有数据时为 null。 */
    val error: String? = null,
) {
    /** 库/快照存在但读取失败：显示重试文案，而不是「尚未创建学期」。 */
    val failed: Boolean
        get() = status == WidgetReadStatus.OPEN_FAILED || status == WidgetReadStatus.PARSE_FAILED
}

/** 读取 Web 层写入 app_meta.widget_snapshot 的快照，避免小组件重复实现课表逻辑。 */
object WidgetStore {
    private const val SNAPSHOT_KEY = "widget_snapshot"

    private val databaseCandidates = listOf(
        "dawn_tick",
        "dawn_tick.db",
        "dawn_tickSQLite.db",
        "dawn_tickSQLite",
    )

    fun load(context: Context): WidgetReadResult {
        val candidates = databaseCandidates.map { context.getDatabasePath(it) }
        val existing = candidates.filter { it.exists() }
        if (existing.isEmpty()) {
            NativeLog.debug(
                context,
                "widget",
                "WidgetStore.load 候选库都不存在 candidates=${candidates.joinToString(",") { it.name }}",
            )
            return WidgetReadResult(null, WidgetReadStatus.NO_DATABASE)
        }
        NativeLog.trace(
            context,
            "widget",
            "WidgetStore.load 找到候选库 existing=${existing.joinToString(",") { it.name }} total=${candidates.size}",
        )

        var openError: String? = null
        var parseError: String? = null
        for (file in existing) {
            val value = readValue(context, file)
            if (value.error != null) {
                NativeLog.warn(context, "widget", "WidgetStore.load 打开或查询候选库失败 file=${file.name} cause=${value.error}")
                if (openError == null) openError = value.error
                continue
            }
            if (!value.found) {
                NativeLog.debug(context, "widget", "WidgetStore.load 候选库没有快照行 file=${file.name} key=$SNAPSHOT_KEY")
                continue
            }
            if (value.json.isNullOrBlank()) {
                NativeLog.warn(context, "widget", "WidgetStore.load 快照行为空 file=${file.name} key=$SNAPSHOT_KEY")
                continue
            }
            val snapshot = try {
                parseSnapshot(value.json)
            } catch (error: Exception) {
                NativeLog.warn(
                    context,
                    "widget",
                    "WidgetStore.load 解析快照 JSON 失败 file=${file.name} key=$SNAPSHOT_KEY",
                    error,
                )
                if (parseError == null) parseError = NativeLog.describe(error)
                continue
            }
            NativeLog.debug(
                context,
                "widget",
                "WidgetStore.load 读取快照成功 file=${file.name} bytes=${value.json.length} week=${snapshot.week}",
            )
            return WidgetReadResult(snapshot, WidgetReadStatus.OK)
        }

        // 有库文件但没有可用快照：优先报「解析失败」，其次「打开失败」，都没有才算没数据
        return when {
            parseError != null -> {
                NativeLog.error(context, "widget", "WidgetStore.load 快照存在但解析失败 cause=$parseError")
                WidgetReadResult(null, WidgetReadStatus.PARSE_FAILED, parseError)
            }
            openError != null -> {
                NativeLog.error(context, "widget", "WidgetStore.load 候选库存在但读取失败 cause=$openError")
                WidgetReadResult(null, WidgetReadStatus.OPEN_FAILED, openError)
            }
            else -> {
                NativeLog.debug(context, "widget", "WidgetStore.load 没有可用快照，按尚未创建学期处理 key=$SNAPSHOT_KEY")
                WidgetReadResult(null, WidgetReadStatus.NO_SNAPSHOT)
            }
        }
    }

    /** 单个候选库的读取结果；[found] 为 false 表示没有快照行。 */
    private data class ValueRead(val json: String?, val found: Boolean, val error: String?)

    /**
     * 先按只读打开；只读打不开或没读到行时，如果存在 `-wal`/`-shm`，改用读写再试一次：
     * 应用对自己的数据库目录有写权限，读写打开会触发 WAL 回放，能读到还没 checkpoint 的快照。
     * 仍失败时保留失败原因，交给上层决定显示「读取失败」。
     */
    private fun readValue(context: Context, file: File): ValueRead {
        var outcome = query(file, SQLiteDatabase.OPEN_READONLY)
        val wal = File(file.path + "-wal")
        val shm = File(file.path + "-shm")
        // 打开失败、没有快照行、或者行的值为空，都说明只读视图可能没看到 WAL 里的提交
        val emptyResult = outcome.error != null || !outcome.found || outcome.json.isNullOrBlank()
        if (emptyResult && (wal.exists() || shm.exists())) {
            NativeLog.debug(
                context,
                "widget",
                "WidgetStore.readValue 只读未命中，改用读写重试 file=${file.name} cause=${outcome.error ?: "无快照行"}",
            )
            val retried = query(file, SQLiteDatabase.OPEN_READWRITE)
            if (retried.error == null && retried.found && !retried.json.isNullOrBlank()) {
                NativeLog.debug(context, "widget", "WidgetStore.readValue 读写重试成功，WAL 已回放 file=${file.name}")
                outcome = retried
            } else {
                NativeLog.debug(
                    context,
                    "widget",
                    "WidgetStore.readValue 读写重试仍未读到快照 file=${file.name} cause=${retried.error ?: "无快照行"}",
                )
                // 第一次只读失败、第二次也失败时，保留第一次原因（通常是只读模式拒绝 WAL）
                if (outcome.error == null && retried.error != null) outcome = retried
            }
        }
        return outcome
    }

    /** 打开库并查一行；异常转成 `类名: message`，不把异常抛给小组件渲染。 */
    private fun query(file: File, flags: Int): ValueRead = try {
        SQLiteDatabase.openDatabase(file.path, null, flags).use { database ->
            database.query(
                "app_meta",
                arrayOf("value"),
                "key = ?",
                arrayOf(SNAPSHOT_KEY),
                null,
                null,
                null,
            ).use { cursor ->
                if (cursor.moveToFirst()) {
                    ValueRead(cursor.getString(0), true, null)
                } else {
                    ValueRead(null, false, null)
                }
            }
        }
    } catch (error: Exception) {
        ValueRead(null, false, NativeLog.describe(error))
    }

    private fun parseSnapshot(json: String): WidgetSnapshot {
        val root = JSONObject(json)

        val days = mutableListOf<WidgetDay>()
        root.optJSONArray("days")?.let { array ->
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                days.add(
                    WidgetDay(
                        date = item.optString("date"),
                        week = item.optInt("week", 0),
                        lessons = parseLessons(item.optJSONArray("lessons")),
                    ),
                )
            }
        }

        val exams = mutableListOf<WidgetExam>()
        root.optJSONArray("exams")?.let { array ->
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                exams.add(
                    WidgetExam(
                        title = item.optString("title"),
                        date = item.optString("date"),
                        startAt = item.optLong("startAt"),
                        hideAt = item.optLong("hideAt", item.optLong("startAt")),
                    ),
                )
            }
        }

        val todos = mutableListOf<WidgetTodo>()
        root.optJSONArray("todos")?.let { array ->
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                todos.add(
                    WidgetTodo(
                        id = item.optString("id"),
                        date = item.optString("date"),
                        title = item.optString("title"),
                        exam = item.optBoolean("exam", false),
                        repeats = item.optBoolean("repeats", false),
                        at = item.optLong("at"),
                        overdueAt = item.optLong("overdueAt"),
                        hideAt = item.optLong("hideAt"),
                    ),
                )
            }
        }

        return WidgetSnapshot(
            updatedAt = root.optLong("updatedAt", 0L),
            week = root.optInt("week", 0),
            weekStart = root.optString("weekStart", ""),
            timeZone = root.optString("timeZone", ""),
            background = root.optString("background", "light"),
            style = root.optString("style", "soft"),
            colors = root.optJSONObject("colors")?.let { parseColors(it) },
            days = days,
            current = root.optJSONObject("current")?.let { parseLesson(it) },
            next = root.optJSONObject("next")?.let { parseLesson(it) },
            today = parseLessons(root.optJSONArray("today")),
            grid = parseGrid(root.optJSONArray("grid")),
            nextWeek = root.optInt("nextWeek", 0),
            nextGrid = parseGrid(root.optJSONArray("nextGrid")),
            exams = exams,
            todos = todos,
            examFirst = root.optBoolean("examFirst", false),
        )
    }

    private fun parseLessons(array: JSONArray?): List<WidgetLesson> {
        if (array == null) return emptyList()
        return (0 until array.length()).mapNotNull { index -> array.optJSONObject(index)?.let { parseLesson(it) } }
    }

    private fun parseGrid(array: JSONArray?): List<WidgetGridLesson> {
        if (array == null) return emptyList()
        return (0 until array.length()).mapNotNull { index ->
            array.optJSONObject(index)?.let { item ->
                WidgetGridLesson(
                    title = item.optString("title"),
                    room = if (item.isNull("room")) null else item.optString("room").ifEmpty { null },
                    color = item.optString("color"),
                    tint = item.optString("tint"),
                    solid = item.optString("solid"),
                    dayOfWeek = item.optInt("dayOfWeek", 1),
                    periodStart = item.optInt("periodStart", 1),
                    periodEnd = item.optInt("periodEnd", 1),
                    startsAt = item.optLong("startsAt"),
                    cancelled = item.optBoolean("cancelled", false),
                )
            }
        }
    }

    private fun parseLesson(item: JSONObject): WidgetLesson = WidgetLesson(
        title = item.optString("title"),
        room = if (item.isNull("room")) null else item.optString("room").ifEmpty { null },
        startsAt = item.optLong("startsAt"),
        endsAt = item.optLong("endsAt"),
        color = item.optString("color"),
        tint = item.optString("tint"),
        solid = item.optString("solid"),
    )

    /** 空串表示旧快照或字段缺失，渲染器会回退内置常量。 */
    private fun parseColors(item: JSONObject): WidgetColors = WidgetColors(
        ink = item.optString("ink"),
        muted = item.optString("muted"),
        surface = item.optString("surface"),
        accent = item.optString("accent"),
        danger = item.optString("danger"),
        line = item.optString("line"),
        outline = item.optString("outline"),
        selected = item.optString("selected"),
        onSelected = item.optString("onSelected"),
        surfaceFrom = item.optString("surfaceFrom"),
        surfaceTo = item.optString("surfaceTo"),
        heroFrom = item.optString("heroFrom"),
        heroTo = item.optString("heroTo"),
        onHero = item.optString("onHero"),
        row = item.optString("row"),
        dangerRow = item.optString("dangerRow"),
        onDangerRow = item.optString("onDangerRow"),
    )
}
