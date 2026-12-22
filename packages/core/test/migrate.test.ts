import test from 'node:test';
import assert from 'node:assert/strict';
import { openNodeSqlite } from '../src/drivers/node-sqlite.ts';
import {
  inspectSqlxBaseline,
  LEGACY_SQLX_BASELINE_KEY,
  migrate,
  probeSchemaVersion,
  readMeta,
  readSchemaVersion,
  writeLegacySqlxBaseline,
  writeMeta,
} from '../src/migrate.ts';
import { createSqlite, eventKindsSql, initSql, migrations, tableNames } from './kit/index.ts';

/** 最新迁移 id：由 src/schema 目录推出，新增迁移时用例不必改。 */
const LATEST = migrations().at(-1)!.id;

test('迁移建立全部表并记录版本', async () => {
  const db = await createSqlite();
  assert.deepEqual(await tableNames(db), [
    'app_meta',
    'course_schedules',
    'courses',
    'events',
    'reminders',
    'semesters',
    'time_slots',
    'users',
  ]);
  assert.equal(await readSchemaVersion(db), LATEST);
});

test('迁移可重复执行', async () => {
  const db = openNodeSqlite(':memory:');
  const list = migrations();
  assert.equal(await migrate(db, list), LATEST);
  assert.equal(await migrate(db, list), LATEST);
});

test('002 迁移保留旧库数据并补齐新列', async () => {
  const db = openNodeSqlite(':memory:');
  await migrate(db, [{ id: '001_init', sql: initSql() }]);
  await db.run(
    `INSERT INTO users (id, nickname, created_at, updated_at) VALUES (?, ?, ?, ?)`,
    ['u1', '我', 1, 1],
  );
  await db.run(
    `INSERT INTO events (id, user_id, type, title, done, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['old-exam', 'u1', 'exam', '旧考试', 0, 1, 1],
  );
  assert.equal(await migrate(db, migrations()), LATEST);
  const row = await db.get<{ countdown: number; manual_done: number; title: string }>(
    "SELECT countdown, manual_done, title FROM events WHERE id = 'old-exam'",
  );
  assert.equal(row?.title, '旧考试');
  assert.equal(row?.countdown, 1);
  assert.equal(row?.manual_done, 0);
  const legacy = await db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%legacy%'");
  assert.deepEqual(legacy, []);
});

test('003 迁移为自定义时间加列且老数据保留', async () => {
  const db = openNodeSqlite(':memory:');
  await migrate(db, [{ id: '001_init', sql: initSql() }]);
  await db.run(`INSERT INTO users (id, nickname, created_at, updated_at) VALUES (?, ?, ?, ?)`, ['u2', '我', 1, 1]);
  await db.run(
    `INSERT INTO semesters (id, user_id, name, start_date, total_weeks, time_zone, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ['sem-2', 'u2', '旧学期', '2026-09-07', 20, 'Asia/Shanghai', 1, 1, 1],
  );
  await db.run(
    `INSERT INTO courses (id, semester_id, name, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ['c-old', 'sem-2', '旧课', '#123456', 1, 1],
  );
  await db.run(
    `INSERT INTO course_schedules (id, course_id, day_of_week, period_start, period_end, weeks_mask, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['s-old', 'c-old', 2, 1, 2, 3, 1, 1],
  );
  assert.equal(await migrate(db, migrations()), LATEST);
  const eventCols = (await db.all<{ name: string }>("PRAGMA table_info(events)")).map((row) => row.name);
  const scheduleCols = (await db.all<{ name: string }>("PRAGMA table_info(course_schedules)")).map((row) => row.name);
  assert.ok(eventCols.includes('start_time') && eventCols.includes('end_time'));
  assert.ok(scheduleCols.includes('start_time') && scheduleCols.includes('end_time'));
  await db.run(`UPDATE course_schedules SET start_time = ?, end_time = ? WHERE id = 's-old'`, ['19:00', '21:00']);
  const row = await db.get<{ room: string | null; start_time: string }>(
    "SELECT room, start_time FROM course_schedules WHERE id = 's-old'",
  );
  assert.equal(row?.start_time, '19:00');
  assert.equal(row?.room, null);
});

test('004 迁移默认不占课表并把实验回填为显示', async () => {
  const db = openNodeSqlite(':memory:');
  await migrate(db, [
    { id: '001_init', sql: initSql() },
    { id: '002_event_kinds', sql: eventKindsSql() },
  ]);
  await db.run(`INSERT INTO users (id, nickname, created_at, updated_at) VALUES (?, ?, ?, ?)`, ['u3', '我', 1, 1]);
  await db.run(
    `INSERT INTO events (id, user_id, type, title, on_date, period_start, period_end, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ['e-lab', 'u3', 'lab', '物理实验', '2026-10-13', 3, 4, 1, 1],
  );
  await db.run(
    `INSERT INTO events (id, user_id, type, title, on_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['e-todo', 'u3', 'todo', '交作业', '2026-10-13', 1, 1],
  );
  assert.equal(await migrate(db, migrations()), LATEST);
  const lab = await db.get<{ show_in_timetable: number }>("SELECT show_in_timetable FROM events WHERE id = 'e-lab'");
  const todo = await db.get<{ show_in_timetable: number }>("SELECT show_in_timetable FROM events WHERE id = 'e-todo'");
  assert.equal(lab?.show_in_timetable, 1);
  assert.equal(todo?.show_in_timetable, 0);
});

test('外键开关在连接建立时生效', async () => {
  const db = await createSqlite();
  assert.equal((await db.get<{ foreign_keys: number }>('PRAGMA foreign_keys'))?.foreign_keys, 1);
});

test('app_meta 读写', async () => {
  const db = await createSqlite();
  await writeMeta(db, 'time_zone', 'Asia/Shanghai');
  assert.equal(await readMeta(db, 'time_zone'), 'Asia/Shanghai');
  await writeMeta(db, 'time_zone', 'America/New_York');
  assert.equal(await readMeta(db, 'time_zone'), 'America/New_York');
  assert.equal(await readMeta(db, 'missing'), undefined);
});

test('有 users 缺 _sqlx_migrations 的旧库能被识别并补写基线', async () => {
  // 早期纯 JS 迁移建库：表齐全、app_meta 有版本，但没有 sqlx 的记账表
  const db = openNodeSqlite(':memory:');
  await migrate(db, migrations());
  const state = await inspectSqlxBaseline(db);
  assert.equal(state.hasUsers, true);
  assert.equal(state.hasSqlxMigrations, false);
  assert.equal(state.legacy, true);
  assert.equal(state.schemaVersion, LATEST);
  assert.equal(await writeLegacySqlxBaseline(db, state.schemaVersion), true);
  assert.equal(await readMeta(db, LEGACY_SQLX_BASELINE_KEY), LATEST);
  // 重复调用幂等：基线已记过就不再写
  assert.equal(await writeLegacySqlxBaseline(db, state.schemaVersion), false);
  assert.equal(await inspectSqlxBaseline(db).then((next) => next.legacy), true);
});

test('有 _sqlx_migrations 的库不算旧库，空库也不触发', async () => {
  const db = await createSqlite();
  await db.exec(
    `CREATE TABLE _sqlx_migrations (
      version BIGINT PRIMARY KEY,
      description TEXT NOT NULL,
      installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      success BOOLEAN NOT NULL,
      checksum BLOB NOT NULL,
      execution_time BIGINT NOT NULL
    )`,
  );
  const migrated = await inspectSqlxBaseline(db);
  assert.equal(migrated.legacy, false);
  assert.equal(await writeLegacySqlxBaseline(db, ''), false);
  assert.equal(await readMeta(db, LEGACY_SQLX_BASELINE_KEY), undefined);

  const empty = openNodeSqlite(':memory:');
  assert.deepEqual(await inspectSqlxBaseline(empty), {
    hasUsers: false,
    hasSqlxMigrations: false,
    schemaVersion: '',
    legacy: false,
  });
});

test('A9 schema_version 被改小（旧备份导回）时按表结构修正，不再重放迁移', async () => {
  const db = openNodeSqlite(':memory:');
  await migrate(db, migrations());
  await writeMeta(db, 'schema_version', '003_custom_time');
  assert.equal(await migrate(db, migrations()), LATEST);
});

test('A9 表结构探测与各迁移对应', async () => {
  const list = migrations();
  for (let count = 1; count <= 5; count += 1) {
    const db = openNodeSqlite(':memory:');
    await migrate(db, list.slice(0, count));
    assert.equal(await probeSchemaVersion(db), list[count - 1]?.id);
  }
});

test('007 迁移保留提醒并放宽到 7 天，索引仍在', async () => {
  const list = migrations();
  const until = list.findIndex((item) => item.id.startsWith('007'));
  assert.ok(until > 0, '缺少 007 迁移');
  const db = openNodeSqlite(':memory:');
  await migrate(db, list.slice(0, until));
  const insert = (id: string, advance: number): Promise<unknown> =>
    db.run(
      `INSERT INTO reminders (id, user_id, target_type, target_id, advance_minutes, enabled, skip_holidays, sound, vibrate, dnd, snooze_minutes, created_at, updated_at, deleted_at, rev, dirty)
       VALUES (?, 'u1', 'event', 'e-1', ?, 0, 0, 0, 1, 2, 15, 11, 12, NULL, 3, 1)`,
      [id, advance],
    );
  await db.run('INSERT INTO users (id, nickname, created_at, updated_at) VALUES (?, ?, 1, 1)', ['u1', '我']);
  await insert('r-old', 1440);
  await assert.rejects(insert('r-early', 10080));
  const before = await db.get('SELECT * FROM reminders WHERE id = ?', ['r-old']);

  assert.equal(await migrate(db, list), LATEST);
  assert.deepEqual(await db.get('SELECT * FROM reminders WHERE id = ?', ['r-old']), before);
  await insert('r-week', 10080);
  await assert.rejects(insert('r-over', 10081));
  const index = await db.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'ix_reminders_target'");
  assert.equal(index?.name, 'ix_reminders_target');
  assert.ok(!(await tableNames(db)).some((name) => name.includes('legacy')));
  await db.run('DELETE FROM users WHERE id = ?', ['u1']);
  assert.equal((await db.all('SELECT id FROM reminders')).length, 0, '删除用户仍级联删除提醒');
});

test('007 之后版本号被改小也不重放', async () => {
  const db = await createSqlite();
  assert.equal(await probeSchemaVersion(db), '007_reminder_advance');
  await writeMeta(db, 'schema_version', '005_due_at_any');
  assert.equal(await migrate(db, migrations()), LATEST);
});
