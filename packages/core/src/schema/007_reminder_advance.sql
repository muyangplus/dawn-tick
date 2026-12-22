-- 007：提醒最多提前 7 天（10080 分钟）。
-- 之前上限是 1 天，「提前三天 / 一周」存不进去；提醒表带 CHECK，SQLite 改约束需重建。
-- 顺序：先改名，再建新表，拷数据，最后删旧表（旧表的索引随之删除）。

ALTER TABLE reminders RENAME TO reminders_legacy_007;

CREATE TABLE reminders (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type     TEXT NOT NULL CHECK (target_type IN ('course','schedule','event')),
  target_id       TEXT NOT NULL,
  advance_minutes INTEGER NOT NULL DEFAULT 10 CHECK (advance_minutes BETWEEN 0 AND 10080),
  enabled         INTEGER NOT NULL DEFAULT 1,
  skip_holidays   INTEGER NOT NULL DEFAULT 1,
  sound           INTEGER NOT NULL DEFAULT 1,
  vibrate         INTEGER NOT NULL DEFAULT 1,
  dnd             INTEGER NOT NULL DEFAULT 0 CHECK (dnd IN (0, 1, 2)),
  snooze_minutes  INTEGER CHECK (snooze_minutes IS NULL OR snooze_minutes BETWEEN 1 AND 120),
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  deleted_at      INTEGER,
  rev             INTEGER NOT NULL DEFAULT 0,
  dirty           INTEGER NOT NULL DEFAULT 0
);

INSERT INTO reminders (
  id, user_id, target_type, target_id, advance_minutes, enabled, skip_holidays, sound, vibrate,
  dnd, snooze_minutes, created_at, updated_at, deleted_at, rev, dirty
)
SELECT
  id, user_id, target_type, target_id, advance_minutes, enabled, skip_holidays, sound, vibrate,
  dnd, snooze_minutes, created_at, updated_at, deleted_at, rev, dirty
FROM reminders_legacy_007;

DROP TABLE reminders_legacy_007;

CREATE INDEX ix_reminders_target ON reminders(target_type, target_id);

-- Windows 侧由原生插件执行迁移，版本号随迁移写入（其余端由 migrate() 写同一个键）
INSERT INTO app_meta (key, value) VALUES ('schema_version', '007_reminder_advance')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
