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
import { createSqlite, eventKindsSql, eventRow, initSql, insertSql, migrations, scheduleRow, semesterRow, tableNames, userRow, courseRow } from './kit/index.ts';
import type { SqlDriver, SqlValue } from '../src/db.ts';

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
  for (let count = 1; count <= list.length; count += 1) {
    const db = openNodeSqlite(':memory:');
    await migrate(db, list.slice(0, count));
    // 006 只写版本键，表结构与 005 相同
    const id = list[count - 1]!.id;
    assert.equal(await probeSchemaVersion(db), id === '006_schema_version' ? '005_due_at_any' : id);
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

test('版本号被改小也不重放：007 到 009 的库都直接补到最新', async () => {
  const list = migrations();
  for (const id of ['007_reminder_advance', '008_weekly_done', '009_event_repeat']) {
    const db = openNodeSqlite(':memory:');
    await migrate(db, list.filter((item) => item.id <= id));
    assert.equal(await probeSchemaVersion(db), id);
    await writeMeta(db, 'schema_version', '005_due_at_any');
    assert.equal(await migrate(db, list), LATEST);
  }
});

/** 停在 007 的库：一个学期，带步骤的作业、勾完的重复实验、调课、假日，以及指向作业的提醒。 */
async function before008(): Promise<SqlDriver> {
  const list = migrations();
  const db = openNodeSqlite(':memory:');
  await migrate(db, list.slice(0, list.findIndex((item) => item.id === '008_weekly_done')));
  const put = (table: string, row: object): Promise<void> => insertSql(db, table, row as Record<string, SqlValue>);
  await put('users', userRow());
  await put('semesters', semesterRow());
  await put('courses', courseRow('c-1', '高等数学'));
  await put('course_schedules', scheduleRow('s-1', 'c-1', [1, 2]));
  await put('events', eventRow('hw', 'homework', { title: '论文', on_date: '2026-09-10', due_at: 123, subject: 'c-1', note: '备注', rev: 4, dirty: 1 }));
  await put('events', eventRow('step', 'todo', { title: '查资料', parent_id: 'hw', done: 1 }));
  await put('events', eventRow('lab', 'lab', { on_date: '2026-09-11', period_start: 3, period_end: 4, weeks_mask: 7, as_day_of_week: 5, done: 1, show_in_timetable: 1, countdown: 1, nature: 'lab' }));
  await put('events', eventRow('move', 'reschedule', { on_date: '2026-09-14', ref_schedule_id: 's-1', action: 'move', new_date: '2026-09-15', new_period_start: 3, new_period_end: 4, new_room: '教三' }));
  await put('events', eventRow('holiday', 'holiday', { on_date: '2026-10-01', source: 'manual' }));
  await db.run(
    `INSERT INTO reminders (id, user_id, target_type, target_id, advance_minutes, created_at, updated_at) VALUES ('r-1', 'u1', 'event', 'hw', 30, 1, 1)`,
  );
  return db;
}

test('008 起的迁移：旧条目逐列保留，新列补默认值，提醒不动', async () => {
  const db = await before008();
  const events = await db.all<Record<string, unknown>>('SELECT * FROM events ORDER BY id');
  const reminders = await db.all('SELECT * FROM reminders');
  assert.equal(await migrate(db, migrations()), LATEST);
  assert.deepEqual(
    (await db.all<Record<string, unknown>>('SELECT * FROM events ORDER BY id')).map((row) => ({ ...row })),
    events.map((row) => ({ ...row, done_mask: 0, repeat_freq: null, repeat_until: null, done_dates: '', skip_dates: '' })),
  );
  assert.deepEqual(await db.all('SELECT * FROM reminders'), reminders);
  assert.deepEqual(await db.all('PRAGMA foreign_key_check'), []);
  assert.ok(!(await tableNames(db)).some((name) => name.includes('legacy')));
});

test('008 迁移：索引与唯一约束仍在', async () => {
  const indexes = async (db: SqlDriver): Promise<unknown[]> =>
    (await db.all<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events' AND sql IS NOT NULL ORDER BY name",
    )).map((row) => [row.name, row.sql.replace(/\s+/g, ' ')]);
  const db = await before008();
  const before = await indexes(db);
  assert.equal(before.length, 5);
  await migrate(db, migrations());
  assert.deepEqual(await indexes(db), before);
  await assert.rejects(insertSql(db, 'events', { ...eventRow('again', 'makeup', { on_date: '2026-10-01', as_day_of_week: 1 }) } as Record<string, SqlValue>));
});

test('008 迁移：外键仍级联，删作业带走步骤，删排课带走调课，删学期只清空归属', async () => {
  const db = await before008();
  await migrate(db, migrations());
  const ids = async (): Promise<string[]> => (await db.all<{ id: string }>('SELECT id FROM events ORDER BY id')).map((row) => row.id);
  await db.run("DELETE FROM events WHERE id = 'hw'");
  assert.deepEqual(await ids(), ['holiday', 'lab', 'move']);
  await db.run("DELETE FROM course_schedules WHERE id = 's-1'");
  assert.deepEqual(await ids(), ['holiday', 'lab']);
  await db.run("DELETE FROM semesters WHERE id = 'sem-1'");
  assert.equal((await db.get<{ semester_id: string | null }>("SELECT semester_id FROM events WHERE id = 'lab'"))?.semester_id, null);
  await db.run("DELETE FROM users WHERE id = 'u1'");
  assert.deepEqual(await ids(), []);
});

test('008 迁移：作业可带周次，待办与考试仍不行，done_mask 不能为负', async () => {
  const db = await before008();
  const weekly = (id: string, type: 'homework' | 'todo' | 'exam', extra: object = {}): Promise<void> =>
    insertSql(db, 'events', { ...eventRow(id, type, { on_date: '2026-09-10', weeks_mask: 3 }), ...extra } as Record<string, SqlValue>);
  await assert.rejects(weekly('early', 'homework'), '迁移前作业不能带周次');
  await migrate(db, migrations());
  await weekly('ok', 'homework', { done_mask: 1 });
  await assert.rejects(weekly('todo', 'todo'));
  await assert.rejects(weekly('exam', 'exam'));
  await assert.rejects(weekly('negative', 'homework', { done_mask: -1 }));
});

/** 停在 008 的库：在 008 之前的样例上再加两周只完成一周的作业、待办优先级与已删除的日程。 */
async function before009(): Promise<SqlDriver> {
  const list = migrations();
  const db = await before008();
  await migrate(db, list.slice(0, list.findIndex((item) => item.id === '009_event_repeat')));
  const put = (row: object): Promise<void> => insertSql(db, 'events', row as Record<string, SqlValue>);
  await put({ ...eventRow('weekly', 'homework', { on_date: '2026-09-10', weeks_mask: 3, as_day_of_week: 4 }), done_mask: 1 });
  await put(eventRow('prio', 'todo', { priority: 2, start_time: '08:00', end_time: '09:00', all_day: 1, manual_done: 1 }));
  await put(eventRow('gone', 'temp', { start_at: 5, end_at: 6, deleted_at: 7 }));
  return db;
}

test('009 迁移：旧条目逐列保留，重复列补默认值，提醒与外键不受影响', async () => {
  const db = await before009();
  const read = async () => (await db.all<Record<string, unknown>>('SELECT * FROM events ORDER BY id')).map((row) => ({ ...row }));
  const events = await read();
  const reminders = await db.all('SELECT * FROM reminders');
  assert.equal(events.length, 8);
  assert.equal(await migrate(db, migrations()), LATEST);
  assert.deepEqual(await read(), events.map((row) => ({ ...row, repeat_freq: null, repeat_until: null, done_dates: '', skip_dates: '' })));
  assert.deepEqual(await db.all('SELECT * FROM reminders'), reminders);
  assert.deepEqual(await db.all('PRAGMA foreign_key_check'), []);
  assert.ok(!(await tableNames(db)).some((name) => name.includes('legacy')));
  await db.run("DELETE FROM events WHERE id = 'hw'");
  assert.equal(await db.get("SELECT id FROM events WHERE id = 'step'"), undefined, '删作业仍带走步骤');
});

test('009 迁移：之后日程可带优先级与重复，作业仍不能按日期重复', async () => {
  const db = await before009();
  const put = (id: string, type: 'temp' | 'homework', extra: object): Promise<void> =>
    insertSql(db, 'events', { ...eventRow(id, type, { on_date: '2026-09-10' }), ...extra } as Record<string, SqlValue>);
  const rule = { repeat_freq: 'day', repeat_until: '2026-09-12' };
  await assert.rejects(put('early', 'temp', { priority: 1 }), '迁移前日程不能带优先级');
  await migrate(db, migrations());
  await put('ok', 'temp', { priority: 1, ...rule });
  await assert.rejects(put('hw-daily', 'homework', rule));
  await assert.rejects(put('half', 'temp', { repeat_freq: 'day' }));
});
