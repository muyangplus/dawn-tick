-- 009：日程可按每天、每周或每月重复（repeat_freq，到 repeat_until 当天为止，首次为 on_date）；
-- done_dates 与 skip_dates 记已完成和跳过的日期，YYYY-MM-DD 升序、逗号分隔，没有时为空串。
-- 优先级（1 高、2 中、3 低）放宽到日程、作业、考试与实验。
-- 事件表带 CHECK，SQLite 改约束需重建：先改名，再建新表，拷数据，最后删旧表。

ALTER TABLE events RENAME TO events_legacy_009;

CREATE TABLE events (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  semester_id      TEXT REFERENCES semesters(id) ON DELETE SET NULL,
  parent_id        TEXT REFERENCES events(id) ON DELETE CASCADE,
  type             TEXT NOT NULL CHECK (type IN (
                     'exam','todo','temp','homework','lab','reschedule','holiday','makeup','workday')),
  title            TEXT NOT NULL,
  on_date          TEXT,
  start_at         INTEGER,
  end_at           INTEGER,
  all_day          INTEGER NOT NULL DEFAULT 0,
  location         TEXT,
  note             TEXT,
  done             INTEGER NOT NULL DEFAULT 0,
  countdown        INTEGER NOT NULL DEFAULT 0 CHECK (countdown IN (0,1)),
  manual_done      INTEGER NOT NULL DEFAULT 0 CHECK (manual_done IN (0,1)),
  nature           TEXT CHECK (nature IN ('course','lab')),
  priority         INTEGER CHECK (priority IN (1,2,3)),
  due_at           INTEGER,
  subject          TEXT,
  seat_no          TEXT,
  period_start     INTEGER CHECK (period_start BETWEEN 1 AND 40),
  period_end       INTEGER CHECK (period_end   BETWEEN 1 AND 40),
  weeks_mask       INTEGER,
  start_time       TEXT,
  end_time         TEXT,
  show_in_timetable INTEGER NOT NULL DEFAULT 0 CHECK (show_in_timetable IN (0,1)),
  done_mask        INTEGER NOT NULL DEFAULT 0 CHECK (done_mask >= 0),
  repeat_freq      TEXT CHECK (repeat_freq IN ('day','week','month')),
  repeat_until     TEXT,
  done_dates       TEXT NOT NULL DEFAULT '',
  skip_dates       TEXT NOT NULL DEFAULT '',
  ref_schedule_id  TEXT REFERENCES course_schedules(id) ON DELETE CASCADE,
  action           TEXT CHECK (action IN ('move','cancel','room_change','add')),
  new_date         TEXT,
  new_period_start INTEGER CHECK (new_period_start BETWEEN 1 AND 40),
  new_period_end   INTEGER CHECK (new_period_end   BETWEEN 1 AND 40),
  new_room         TEXT,
  as_day_of_week   INTEGER CHECK (as_day_of_week BETWEEN 1 AND 7),
  source           TEXT CHECK (source IN ('builtin','manual','from_school')),
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  deleted_at       INTEGER,
  rev              INTEGER NOT NULL DEFAULT 0,
  dirty            INTEGER NOT NULL DEFAULT 0,

  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK (priority IS NULL OR type IN ('todo','temp','homework','exam','lab')),
  CHECK (subject  IS NULL OR type IN ('exam','todo','homework','lab')),
  CHECK (seat_no  IS NULL OR type = 'exam'),
  CHECK (period_start IS NULL OR type = 'lab'),
  CHECK (period_end   IS NULL OR type = 'lab'),
  CHECK (weeks_mask   IS NULL OR type IN ('lab','homework')),
  CHECK (repeat_freq  IS NULL OR type IN ('todo','temp')),
  CHECK ((repeat_freq IS NULL) = (repeat_until IS NULL)),
  CHECK (repeat_freq  IS NULL OR (on_date IS NOT NULL AND repeat_until >= on_date)),
  CHECK (type <> 'lab' OR (on_date IS NOT NULL AND period_start IS NOT NULL)),
  CHECK (type <> 'reschedule' OR (ref_schedule_id IS NOT NULL AND action IS NOT NULL)),
  CHECK (type <> 'reschedule' OR action <> 'move' OR new_date IS NOT NULL),
  CHECK (type NOT IN ('holiday','makeup','workday') OR on_date IS NOT NULL),
  CHECK (type <> 'makeup'      OR as_day_of_week IS NOT NULL),
  CHECK (type <> 'reschedule'  OR (new_period_end IS NULL OR new_period_start IS NOT NULL)),
  CHECK (period_end IS NULL OR period_start IS NULL OR period_end >= period_start),
  CHECK (new_period_end IS NULL OR new_period_start IS NULL OR new_period_end >= new_period_start)
);

INSERT INTO events (
  id, user_id, semester_id, parent_id, type, title, on_date, start_at, end_at, all_day,
  location, note, done, countdown, manual_done, nature, priority, due_at, subject, seat_no,
  period_start, period_end, weeks_mask, start_time, end_time, show_in_timetable, done_mask,
  ref_schedule_id, action, new_date, new_period_start, new_period_end, new_room,
  as_day_of_week, source, created_at, updated_at, deleted_at, rev, dirty
)
SELECT
  id, user_id, semester_id, parent_id, type, title, on_date, start_at, end_at, all_day,
  location, note, done, countdown, manual_done, nature, priority, due_at, subject, seat_no,
  period_start, period_end, weeks_mask, start_time, end_time, show_in_timetable, done_mask,
  ref_schedule_id, action, new_date, new_period_start, new_period_end, new_room,
  as_day_of_week, source, created_at, updated_at, deleted_at, rev, dirty
FROM events_legacy_009;

DROP TABLE events_legacy_009;

CREATE INDEX ix_events_user_time ON events(user_id, start_at);
CREATE INDEX ix_events_semester  ON events(semester_id);
CREATE INDEX ix_events_type_date ON events(type, on_date);
CREATE INDEX ix_events_parent    ON events(parent_id);
CREATE UNIQUE INDEX ux_events_day_kind
  ON events(semester_id, on_date)
  WHERE type IN ('holiday','makeup','workday') AND deleted_at IS NULL;

-- Windows 侧由原生插件执行迁移，版本号随迁移写入（其余端由 migrate() 写同一个键）
INSERT INTO app_meta (key, value) VALUES ('schema_version', '009_event_repeat')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
