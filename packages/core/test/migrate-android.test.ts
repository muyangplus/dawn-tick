import test from 'node:test';
import assert from 'node:assert/strict';
import { migrate, readMeta, readSchemaVersion, SCHEMA_VERSION_KEY, writeMeta, type Migration } from '../src/migrate.ts';
import { EMPTY_STATEMENT_ERROR, getStatementsArray, openFakeAndroidSqlite } from './kit/android-sqlite.ts';
import {
  courseRow,
  createSqlite,
  eventRow,
  insertSql,
  migrations,
  scheduleRow,
  semesterRow,
  tableNames,
  timeSlotRow,
  userRow,
} from './kit/index.ts';
import type { SqlDriver, SqlValue } from '../src/db.ts';

type Row = Record<string, SqlValue>;

const LIST = migrations();
const LATEST = LIST.at(-1)!.id;

const versionNo = (id: string): number => Number(id.slice(0, 3));

async function columnsOf(db: SqlDriver, table: string): Promise<string[]> {
  return (await db.all<{ name: string }>(`PRAGMA table_info(${table})`)).map((row) => row.name);
}

/** 写入一行；起始版本还没有的列只允许是空值或 0，免得样例数据被悄悄丢掉。 */
async function put(db: SqlDriver, table: string, row: object): Promise<void> {
  const columns = await columnsOf(db, table);
  const entries = Object.entries(row) as Array<[string, SqlValue]>;
  for (const [column, value] of entries) {
    assert.ok(columns.includes(column) || value === null || value === 0, `${table}.${column} 在起始版本不存在`);
  }
  await insertSql(db, table, Object.fromEntries(entries.filter(([column]) => columns.includes(column))));
}

/** 全部业务表与 app_meta 的内容；版本号随迁移变化，单独断言。 */
async function dump(db: SqlDriver): Promise<Record<string, Row[]>> {
  const out: Record<string, Row[]> = {};
  for (const table of await tableNames(db)) {
    const rows = await db.all<Row>(`SELECT * FROM ${table} ORDER BY 1`);
    out[table] = rows.map((row) => ({ ...row })).filter((row) => row['key'] !== SCHEMA_VERSION_KEY);
  }
  return out;
}

async function schemaOf(db: SqlDriver): Promise<Row[]> {
  return (await db.all<Row>('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name')).map((row) => ({ ...row }));
}

/** 忽略空白与引号差异：插件会把多行语句并成一行，改名重建也会给表名加引号。 */
async function normalizedSchema(db: SqlDriver): Promise<string[]> {
  return (await schemaOf(db)).map((row) => `${row['type']} ${row['name']} ${String(row['sql']).replace(/--[^\n]*/g, '').replace(/[\s"]+/g, '')}`);
}

/** 停在 `id` 版本、各表都有数据的库；只用该版本已有的列与取值。 */
async function databaseAt(id: string): Promise<SqlDriver> {
  const db = openFakeAndroidSqlite();
  assert.equal(await migrate(db, LIST.filter((item) => item.id <= id)), id);
  const version = versionNo(id);
  const since = (from: number, extra: object): object => (version >= from ? extra : {});

  await put(db, 'users', userRow({ nickname: '小明', rev: 2 }));
  await put(db, 'semesters', semesterRow({ total_weeks: 18 }));
  await put(db, 'time_slots', { ...timeSlotRow(1, '08:00', '08:45'), label: '早课', section: 'am' });
  await put(db, 'courses', courseRow('c-1', '高等数学', { teacher: '张老师', location: '教三-201', credits: 3.5, note: '第一行;\n-- 第二行' }));
  await put(db, 'course_schedules', {
    ...scheduleRow('s-1', 'c-1', [1, 2, 5], { day_of_week: 3, weeks_raw: '1-2,5周', room: '201' }),
    ...since(3, { start_time: '19:00', end_time: '20:30' }),
  });

  // 子条目的 id 排在父条目之前：拷表顺序不能影响外键
  await put(db, 'events', eventRow('z-parent', 'todo', { title: '论文', due_at: 123, priority: 1, note: '备注', dirty: 1 }));
  await put(db, 'events', eventRow('a-child', 'todo', { title: '查资料', parent_id: 'z-parent', done: 1 }));
  await put(db, 'events', eventRow('exam', 'exam', { start_at: 10, end_at: 20, subject: '高数', seat_no: '12', location: '一教' }));
  await put(db, 'events', eventRow('holiday', 'holiday', { on_date: '2026-10-01', source: 'manual' }));
  await put(db, 'events', eventRow('move', 'reschedule', {
    on_date: '2026-09-14', ref_schedule_id: 's-1', action: 'move', new_date: '2026-09-15',
    new_period_start: 3, new_period_end: 4, new_room: '教三',
  }));
  await put(db, 'events', eventRow('gone', 'temp', { start_at: 5, end_at: 6, all_day: 1, deleted_at: 7 }));
  // 实验、作业从 002 起才有
  if (version >= 2) {
    await put(db, 'events', {
      ...eventRow('lab', 'lab', { on_date: '2026-09-11', period_start: 3, period_end: 4, weeks_mask: 7, countdown: 1, manual_done: 1, nature: 'lab' }),
      ...since(3, { start_time: '10:00', end_time: '11:30' }),
      ...since(5, { due_at: 456 }),
    });
    await put(db, 'events', {
      ...eventRow('homework', 'homework', { on_date: '2026-09-10', due_at: 789, subject: 'c-1' }),
      ...since(4, { show_in_timetable: 1 }),
      ...since(8, { weeks_mask: 3, done_mask: 1 }),
    });
  }
  if (version >= 9) {
    await put(db, 'events', {
      ...eventRow('repeat', 'temp', { on_date: '2026-09-10', priority: 2 }),
      repeat_freq: 'day', repeat_until: '2026-09-12', done_dates: '2026-09-10', skip_dates: '2026-09-11',
    });
  }

  const reminder = (rid: string, targetType: string, targetId: string, advance: number): Promise<void> =>
    put(db, 'reminders', {
      id: rid, user_id: 'u1', target_type: targetType, target_id: targetId, advance_minutes: advance,
      enabled: 0, skip_holidays: 0, sound: 0, vibrate: 1, dnd: 2, snooze_minutes: 15,
      created_at: 11, updated_at: 12, deleted_at: null, rev: 3, dirty: 1,
    });
  await reminder('r-event', 'event', 'z-parent', version >= 7 ? 10080 : 1440);
  await reminder('r-course', 'course', 'c-1', 30);
  await writeMeta(db, 'time_zone', 'Asia/Shanghai');
  return db;
}

test('Android 插件：空库迁移到最新', async () => {
  const db = openFakeAndroidSqlite();
  assert.equal(await migrate(db, LIST), LATEST);
  assert.equal(await readSchemaVersion(db), LATEST);
  assert.deepEqual(await normalizedSchema(db), await normalizedSchema(await createSqlite()), '表结构与桌面端一致');
  assert.equal(await migrate(db, LIST), LATEST, '重复执行');
});

for (const { id } of LIST.slice(0, -1)) {
  test(`Android 插件：${id} 的库升到最新，数据逐列保留`, async () => {
    const db = await databaseAt(id);
    const before = await dump(db);
    assert.equal(await migrate(db, LIST), LATEST);
    assert.equal(await readSchemaVersion(db), LATEST);

    const after = await dump(db);
    for (const [table, rows] of Object.entries(before)) {
      assert.ok(rows.length > 0, `${table} 没有样例数据`);
      const columns = Object.keys(rows[0]!);
      const kept = after[table]!.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]])));
      assert.deepEqual(kept, rows, table);
    }
    assert.deepEqual(Object.keys(after), Object.keys(before), '没有多出或残留的表');
    assert.deepEqual(await db.all('PRAGMA foreign_key_check'), []);
    assert.deepEqual(await normalizedSchema(db), await normalizedSchema(await createSqlite()));
  });
}

test('Android 插件：迁移在任一语句处失败都整段回滚，换回正常迁移后可升级', async () => {
  const previous = LIST.at(-2)!.id;
  const latest = LIST.at(-1)!;
  const pieces = latest.sql.trimEnd().replace(/;$/, '').split(';\n');
  for (let at = 1; at <= pieces.length; at += 1) {
    const broken: Migration = {
      id: latest.id,
      sql: [...pieces.slice(0, at), 'INSERT INTO no_such_table VALUES (1)', ...pieces.slice(at)].join(';\n') + ';\n',
    };
    const db = await databaseAt(previous);
    const schema = await schemaOf(db);
    const data = await dump(db);
    await assert.rejects(migrate(db, [...LIST.slice(0, -1), broken]), /no_such_table/);
    assert.deepEqual(await schemaOf(db), schema, `第 ${at} 条后失败：表结构`);
    assert.deepEqual(await dump(db), data, `第 ${at} 条后失败：数据`);
    assert.equal(await readMeta(db, SCHEMA_VERSION_KEY), previous);

    assert.equal(await migrate(db, LIST), LATEST);
    assert.equal((await dump(db))['events']!.length, data['events']!.length);
    assert.deepEqual(await db.all('PRAGMA foreign_key_check'), []);
  }
});

test('模拟插件：空语句报错并回滚', async () => {
  const db = openFakeAndroidSqlite();
  const rejected = { message: EMPTY_STATEMENT_ERROR };
  await assert.rejects(db.exec('CREATE TABLE a (x);\n;\nCREATE TABLE b (x);'), rejected);
  await assert.rejects(db.exec('CREATE TABLE a (x);\n-- 只有注释;\nCREATE TABLE b (x);'), rejected);
  await assert.rejects(db.exec('CREATE TABLE a (x);\n/* 只有注释 */;\nCREATE TABLE b (x);'), rejected);
  assert.deepEqual(await tableNames(db), []);
  await db.exec('CREATE TABLE a (x);\nCREATE TABLE b (x);\n');
  assert.deepEqual(await tableNames(db), ['a', 'b']);
});

test('模拟插件：切分规则与 getStatementsArray 一致', () => {
  assert.deepEqual(getStatementsArray('A;\n;\nB;'), ['A', '', 'B;']);
  assert.deepEqual(getStatementsArray('A;\nB;\n\n'), ['A', 'B']);
  assert.deepEqual(getStatementsArray('A; B;\r\nC;\n'), ['A; B; C']);
  assert.deepEqual(getStatementsArray("-- 说明\nSELECT 1, -- 列\n  'a--b';\n"), ["SELECT 1,  'a"]);
  assert.deepEqual(getStatementsArray('T BEGIN\n  A;\nend;\nB;\n'), ['T BEGIN A; END', 'B']);
  assert.deepEqual(getStatementsArray('T BEGIN\n  A;\n  B;\nEND;\n'), ['T BEGIN A', 'B; END']);
});
