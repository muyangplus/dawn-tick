# 数据模型

说明数据表、时间口径、三端存储实现与数据库迁移。字段的完整定义以 `packages/core/src/schema/` 下的 SQL 为准。

## 数据表

| 表 | 用途 | 主要字段 |
|---|---|---|
| `users` | 使用者 | `nickname` |
| `semesters` | 学期 | `start_date`、`total_weeks`（1–30）、`time_zone`、`is_active` |
| `time_slots` | 节次 | `period_no`（1–40）、`start_time`、`end_time`、`label`、`section` |
| `courses` | 课程 | `name`、`short_name`、`teacher`、`location`、`color` |
| `course_schedules` | 排课 | `day_of_week`（1–7）、`period_start`、`period_end`、`weeks_mask`、`room` |
| `events` | 条目 | `type`、`title`、`on_date`、`start_at`、`end_at`、`due_at` |
| `reminders` | 提醒 | `target_type`、`target_id`、`advance_minutes`、`dnd`、`snooze_minutes` |
| `app_meta` | 键值数据 | `key`、`value` |

除 `app_meta` 外，每张表都有 `id`（UUIDv7，考前复习除外）、`created_at`、`updated_at`、`deleted_at`、`rev` 与 `dirty`。`rev` 与 `dirty` 预留给行级同步，目前没有使用它们的同步流程。

### 条目类型

| `type` | 含义 | 特有字段 |
|---|---|---|
| `temp` | 日程 | `start_at`、`end_at`、`all_day`、`repeat_freq`、`repeat_until` |
| `homework` | 作业 | `due_at`、`subject`、`weeks_mask` |
| `exam` | 考试 | `subject`、`seat_no`、`location`、`start_at` |
| `lab` | 实验 | `period_start`、`period_end`、`weeks_mask`、`nature` |
| `todo` | 待办 | `due_at`、`done`、`parent_id`、`repeat_freq`、`repeat_until` |
| `reschedule` | 调课与停课 | `ref_schedule_id`、`action`、`on_date`、`new_date`、`new_period_start` |
| `holiday` | 放假 | `on_date`、`source` |
| `makeup` | 调休补课 | `on_date`、`as_day_of_week`、`source` |
| `workday` | 上课日 | `on_date`、`source` |

- 作业与实验带 `weeks_mask` 时每周重复，星期取 `as_day_of_week`。`done_mask` 记已完成的周次；`done` 为 1 表示全部周次已完成。读取某一次用 `isDoneOn`，写入用 `setEventDone`。
- 日程与待办带 `repeat_freq`（`day`、`week`、`month`）时按日期重复，从 `on_date` 到 `repeat_until` 当天，最长两年，不受学期限制。每月重复跳过没有这一天的月份。
- 按日期重复的条目只存一行：`done_dates` 记已完成的日期，`skip_dates` 记跳过的日期，均为升序、逗号分隔的 `YYYY-MM-DD`。`done` 为 1 表示每一次都已完成。跳过某一次用 `setEventSkipped`，展开日期用 `ruleDates`。
- `priority` 取 1（高）、2（中）、3（低）或空，用于日程、待办、作业、考试与实验。
- 考前复习的 `id` 带考试 id，格式与判断见 `packages/core/src/auto-review.ts`。已软删的行用来防止重复安排，不要清除。
- 作业的步骤是 `parent_id` 指向该作业的 `todo` 行，只用 `title` 与 `done`。读取条目时用 `isStepRow` 排除。
- 调课动作写入时只使用 `move` 与 `cancel`；`move` 必须有 `new_date`。
- 假期来源的优先级为 `manual`、`from_school`、`builtin`。
- `countdown`、`manual_done` 与 `show_in_timetable` 取 0 或 1。

### 唯一约束

- 每个用户只有一个当前学期。
- 同一学期内节次序号不重复。
- 同一学期的同一天只有一条放假、调休或上课日记录。

### `app_meta`

设置项由 `packages/core/src/settings.ts` 声明，其余键登记在 `apps/web/src/lib/meta-keys.ts`。新增键时在对应文件登记，不改已有的键名。

备份包含的键由 `SETTING_META_KEYS` 减去 `EXPORT_EXCLUDED_KEYS` 得到，不另行维护清单。

勿扰时段 `quiet_hours` 是 JSON：

```json
{ "enabled": true, "mode": "defer", "rules": [{ "days": [1, 2], "start": "22:00", "end": "07:00" }] }
```

- `mode` 为 `defer`（顺延）或 `skip`（跳过）。
- `days` 是时段开始那天的星期，1 为周一。
- `end` 不晚于 `start` 时在次日结束，两者相等表示 24 小时。

## 时间口径

| 数据 | 存储形式 |
|---|---|
| 时刻，如考试开始、截止、`updated_at` | INTEGER，UTC 毫秒 |
| 日期，如开学日、假期、调课日期 | TEXT，`YYYY-MM-DD`，不带时区 |
| 上课时间，如节次起止、自定义时间 | TEXT，`HH:MM`，按 `semesters.time_zone` 解释 |
| 周次集合 | INTEGER 位图，第 N 周对应第 N−1 位 |

- 第 1 周是开学日期所在的那一周，从周一开始。
- 日期不做时区换算。日期与上课时间结合学期时区后才得到时刻。
- 显示时区在 `auto_time_zone` 为 `1` 时取设备时区，否则取 `time_zone`；无效时使用 `Asia/Shanghai`。
- 改动时间逻辑必须在 `packages/core/test/` 增加用例，断言不能依赖运行机器的时区。

## 三端存储

| 平台 | 存储 | 驱动 |
|---|---|---|
| Web | IndexedDB，库名 `dawn-tick` | `apps/web/src/db/idb-storage.ts` |
| Windows | SQLite，文件 `dawn-tick.db` | `apps/web/src/db/tauri-driver.ts` |
| Android | SQLite，库名 `dawn_tick` | `apps/web/src/db/capacitor-driver.ts` |
| 测试与脚本 | 内存或 `node:sqlite` | `packages/core/src/storage.ts`、`packages/core/src/drivers/` |

业务代码只通过 `Storage` 接口访问数据。

`CHECK`、外键与唯一索引只在 SQLite 中生效，每次建立连接都会执行 `PRAGMA foreign_keys = ON`。IndexedDB 依靠共用的写入校验达到同样效果，所以测试会在内存存储与 SQLite 上各跑一遍。

## 迁移

| 迁移 | 作用 |
|---|---|
| `001_init` | 建表与索引 |
| `002_event_kinds` | 扩充条目类型与逐条开关，重建条目表 |
| `003_custom_time` | 条目与排课增加自定义起止时间 |
| `004_timetable_entries` | 增加「显示在课表上」，已有实验设为显示 |
| `005_due_at_any` | 所有条目类型都能设置截止时刻，重建条目表 |
| `006_schema_version` | 统一三端的版本记录 |
| `007_reminder_advance` | 提醒提前量上限从 1 天放宽到 7 天，重建提醒表 |
| `008_weekly_done` | 作业也能每周重复，重复条目按周记完成，重建条目表 |
| `009_event_repeat` | 日程可按日期重复，优先级放宽到各类条目，重建条目表 |

- Windows 由 `tauri-plugin-sql` 执行迁移；Web 与 Android 每次启动时调用 `migrate`。
- 已执行到的迁移记录在 `app_meta.schema_version`。
- 迁移前会按表结构探测实际版本，记录落后时先修正，避免重复执行。

### 新增迁移

**已发布的迁移文件不能修改。** `tauri-plugin-sql` 会核对校验和，改动后老用户的数据库无法打开。

1. 在 `packages/core/src/schema/` 追加编号递增的 SQL 文件。
2. 在 `packages/core/package.json` 的 `exports` 登记。
3. 加入两份迁移列表：Windows 在 `apps/desktop/src-tauri/src/lib.rs`，Web 与 Android 在 `apps/web/src/db/platform.ts` 的 `MIGRATIONS`。
4. 更新 `tools/schema-check/validate_schema.py`。
5. 按下面的写法检查 SQL，由 `packages/core/test/migrate-android.test.ts` 核对。
6. 运行[数据模型校验](../development/testing.md#单独运行)，并补充迁移测试。

Android 的 SQLite 插件按「分号加换行」切分语句，切错时整个迁移回滚，或漏执行后一条语句。迁移文件中不要出现：

- 空语句，如连续两个分号；
- 语句后跟同一行的注释，以半角分号结尾的注释行，或以注释结尾的文件；
- 含 `--` 的字符串；
- 含多条语句的触发器。
