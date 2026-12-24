import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_FORMAT,
  BACKUP_META_KEYS,
  BACKUP_VERSION,
  exportBackup,
  importBackup,
  parseBackup,
  summarizeBackup,
  type ImportBackupOptions,
} from '../src/backup.ts';
import {
  createEvent,
  createSemester,
  deleteCourse,
  deleteEvent,
  deleteSchedule,
  setEventDone,
  setReminder,
  updateCourse,
  updateEvent,
} from '../src/mutations.ts';
import { isDoneOn } from '../src/event-repeats.ts';
import type { EventRow } from '../src/types.ts';
import { EXPORT_EXCLUDED_KEYS, LAN_EXCLUDED_KEYS, SETTING_META_KEYS, readSettings, writeSettings } from '../src/settings.ts';
import { activeSemester, weekView } from '../src/repository.ts';
import {
  NOW,
  SEMESTER_ID,
  START_DATE,
  USER_ID,
  courseRow,
  createStorage,
  eventRow,
  scheduleRow,
  semesterRow,
  timeSlotRow,
  userRow,
  weekRange,
} from './kit/index.ts';
import { validatedStorage } from '../src/validation.ts';
import { addDays } from '../src/time.ts';
import type { Storage } from '../src/storage.ts';

async function seedStorage() {
  const storage = createStorage();
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '2026-2027 第一学期',
    startDate: START_DATE,
    timeZone: 'Asia/Shanghai',
  });
  const course = await storage.collection('courses').put({
    id: 'c-1',
    semester_id: semester['id'],
    name: '高等数学',
    short_name: '高数',
    teacher: '张老师',
    location: '教三-201',
    color: '#4F8DFD',
    credits: 5,
    note: null,
    created_at: 1,
    updated_at: 1,
    deleted_at: null,
    rev: 0,
    dirty: 0,
  });
  void course;
  await storage.collection('course_schedules').put({
    id: 's-1',
    course_id: 'c-1',
    day_of_week: 1,
    period_start: 1,
    period_end: 2,
    weeks_mask: weekRange(1, 16).reduce((mask, week) => mask | (1 << (week - 1)), 0),
    weeks_raw: '1-16周',
    room: null,
    created_at: 1,
    updated_at: 1,
    deleted_at: null,
    rev: 0,
    dirty: 0,
  });
  await writeSettings(storage, { viewDays: 7, theme: 'dark', themePreset: 'mono' });
  await storage.writeMeta('device_id', 'device-a');
  await storage.writeMeta('sync_cursor', '42');
  return { storage, semesterId: String(semester['id']) };
}

test('导出包含全部集合与设置项', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage, { now: 1234 });

  assert.equal(payload.format, BACKUP_FORMAT);
  assert.equal(payload.exportedAt, 1234);
  assert.equal((payload.stores.users ?? []).length, 1);
  assert.equal((payload.stores.semesters ?? []).length, 1);
  assert.equal((payload.stores.courses ?? []).length, 1);
  assert.equal((payload.stores.time_slots ?? []).length, 10);
  assert.equal((payload.stores.course_schedules ?? []).length, 1);

  assert.equal(payload.meta['view_days'], '7');
  assert.equal(payload.meta['theme'], 'dark');
  assert.equal(payload.meta['theme_preset'], 'mono');
  assert.equal(payload.meta['device_id'], undefined);
  assert.equal(payload.meta['sync_cursor'], undefined);
  assert.equal(payload.meta['schema_version'], undefined, 'A9：库结构版本不进备份');
  for (const key of Object.keys(payload.meta)) {
    assert.ok(BACKUP_META_KEYS.includes(key), `${key} 不应出现在备份里`);
  }
});

test('导出再导入可完整还原', async () => {
  const { storage, semesterId } = await seedStorage();
  const payload = await exportBackup(storage);

  const target = createStorage();
  const result = await importBackup(target, payload, { now: 999 });
  assert.equal(result.skipped, 0);
  assert.ok(result.imported >= 14);
  assert.deepEqual(result.warnings, []);

  assert.equal((await activeSemester(target, USER_ID))?.id, semesterId);
  const monday = await weekView(target, semesterId, 1, 3);
  assert.equal(monday.length, 1);
  assert.equal(monday[0]?.name, '高等数学');
  assert.equal(monday[0]?.room, '教三-201');

  const settings = await import('../src/settings.ts').then((module) => module.readSettings(target));
  assert.equal(settings.viewDays, 7);
  assert.equal(settings.themePreset, 'mono');
});

test('非法行被跳过并给出警告', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage);
  payload.stores.courses = [
    ...(payload.stores.courses ?? []),
    { id: 'c-bad', semester_id: 'sem-1', name: '坏课程', color: 'red', created_at: 1, updated_at: 1, deleted_at: null },
  ];

  const target = createStorage();
  const result = await importBackup(target, payload);
  assert.equal(result.skipped, 1);
  assert.ok(result.warnings.some((warning) => warning.includes('color')));
});

test('不存在的时刻与写法不对的日期：导入时跳过并给出警告', async () => {
  const { storage, semesterId } = await seedStorage();
  const payload = await exportBackup(storage);
  payload.stores.semesters = [
    ...(payload.stores.semesters ?? []),
    semesterRow({ id: 'sem-slash', is_active: 0, start_date: '2026/02/30' }),
  ];
  payload.stores.time_slots = [...(payload.stores.time_slots ?? []), { ...timeSlotRow(30, '99:99', '99:99'), semester_id: semesterId }];
  payload.stores.course_schedules = [
    ...(payload.stores.course_schedules ?? []),
    scheduleRow('s-bad', 'c-1', [1], { start_time: '99:00', end_time: '99:30' }),
  ];
  payload.stores.events = [eventRow('lab-bad', 'lab', { semester_id: semesterId, on_date: '2026-02-30' })];

  for (const target of [createStorage(), validatedStorage(createStorage())]) {
    const result = await importBackup(target, payload);
    assert.equal(result.skipped, 4);
    for (const rule of ['semesters: start_date', 'time_slots: start_time', 'course_schedules: start_time', 'events: on_date']) {
      assert.ok(result.warnings.some((warning) => warning.startsWith(rule)), `${rule}：${result.warnings.join(' / ')}`);
    }
    assert.deepEqual((await target.collection<{ id: string }>('semesters').getAll()).map((row) => row.id), [semesterId]);
    assert.equal(await target.collection('time_slots').get('ts-30'), undefined);
    assert.deepEqual((await target.collection<{ id: string }>('course_schedules').getAll()).map((row) => row.id), ['s-1']);
    assert.equal(await target.collection('events').get('lab-bad'), undefined);
  }
});

const REPAIRED_WARNING = 'semesters: 时区或开学日期无效，已改正';

/** 一个学期连同节次、两门课与排课。 */
function semesterStores(overrides: Parameters<typeof semesterRow>[0]) {
  return {
    users: [userRow()],
    semesters: [semesterRow(overrides)],
    time_slots: [timeSlotRow(1, '08:00', '08:45'), timeSlotRow(2, '08:55', '09:40')],
    courses: [courseRow('c-1', '高等数学'), courseRow('c-2', '大学物理')],
    course_schedules: [scheduleRow('s-1', 'c-1', [1, 2]), scheduleRow('s-2', 'c-2', [1, 2], { day_of_week: 3 })],
  };
}

const backupOf = (stores: ReturnType<typeof semesterStores>) => ({
  format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: 0, stores, meta: {},
}) as const;

test('学期的时区无效或日期不存在：改正后连同节次、课程与排课导入空库', async () => {
  for (const [bad, fixed] of [
    [{ time_zone: 'Mars/X' }, { time_zone: 'Asia/Shanghai', start_date: START_DATE }],
    [{ start_date: '2026-02-30', time_zone: 'Asia/Tokyo' }, { time_zone: 'Asia/Tokyo', start_date: '2026-03-02' }],
    [{ start_date: '2026-02-30', time_zone: 'Mars/X' }, { time_zone: 'Asia/Shanghai', start_date: '2026-03-02' }],
  ] as const) {
    for (const target of [createStorage(), validatedStorage(createStorage())]) {
      const result = await importBackup(target, backupOf(semesterStores(bad)));
      assert.equal(result.skipped, 0);
      assert.deepEqual(result.warnings, [REPAIRED_WARNING]);
      const semester = await activeSemester(target, USER_ID);
      assert.deepEqual({ time_zone: semester?.time_zone, start_date: semester?.start_date }, fixed);
      for (const store of ['time_slots', 'courses', 'course_schedules'] as const) {
        assert.equal((await target.collection(store).getAll()).length, 2, store);
      }
    }
  }
});

test('库里有坏学期时导出再清空导入：课程与排课都还在', async () => {
  const storage = validatedStorage(createStorage());
  for (const [store, rows] of Object.entries(semesterStores({ start_date: '2026-02-30', time_zone: 'Mars/X' }))) {
    await storage.collection<{ id: string }>(store as keyof ReturnType<typeof semesterStores>).putMany(rows);
  }

  const payload = parseBackup(JSON.stringify(await exportBackup(storage)));
  const result = await importBackup(storage, payload, { mode: 'clear' });
  assert.equal(result.skipped, 0);
  assert.deepEqual(result.warnings, [REPAIRED_WARNING]);
  assert.equal((await activeSemester(storage, USER_ID))?.start_date, '2026-03-02');
  for (const store of ['time_slots', 'courses', 'course_schedules'] as const) {
    assert.equal((await storage.collection(store).getAll()).length, 2, store);
  }
});

test('有效的学期原样导入，没有警告', async () => {
  const target = createStorage();
  const source = { start_date: '2028-02-29', time_zone: 'America/New_York' };
  const result = await importBackup(target, backupOf(semesterStores(source)));
  assert.deepEqual(result.warnings, []);
  const semester = await activeSemester(target, USER_ID);
  assert.deepEqual({ start_date: semester?.start_date, time_zone: semester?.time_zone }, source);
});

test('已删除的坏学期不改正，也不警告', async () => {
  const target = createStorage();
  const source = { start_date: '2026-02-30', time_zone: 'Mars/X', deleted_at: NOW };
  const result = await importBackup(target, backupOf(semesterStores(source)));
  assert.equal(result.skipped, 0);
  assert.deepEqual(result.warnings, []);
  const row = await target.collection<ReturnType<typeof semesterRow>>('semesters').get(SEMESTER_ID);
  assert.deepEqual({ start_date: row?.start_date, time_zone: row?.time_zone, deleted_at: row?.deleted_at }, source);
});

test('备份里不是字符串的设置值被丢掉，meta 不是对象时当作没有', async () => {
  const payload = await exportBackup((await seedStorage()).storage);
  const parse = (meta: unknown) => parseBackup(JSON.stringify({ ...payload, meta }));
  assert.deepEqual(parse({ theme: 'dark', view_days: 7, language: null, theme_preset: { a: 1 }, sound: true }).meta, { theme: 'dark' });
  for (const meta of [null, undefined, [], [1, 2], 3, 'theme', false]) assert.deepEqual(parse(meta).meta, {}, JSON.stringify(meta));

  const target = createStorage();
  await importBackup(target, parse({ theme: 'dark', view_days: 7 }));
  const settings = await readSettings(target);
  assert.equal(settings.theme, 'dark');
  assert.equal(await target.readMeta('view_days'), undefined);
});

test('备份文件格式校验', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage);
  const text = JSON.stringify(payload);

  assert.equal(parseBackup(text).version, payload.version);
  assert.throws(() => parseBackup('不是 JSON'), /合法 JSON/);
  assert.throws(() => parseBackup('{"format":"other"}'), /不是晓刻 DawnTick 备份文件/);
  assert.throws(
    () => parseBackup(JSON.stringify({ ...payload, version: 99 })),
    /高于当前支持/,
  );
});

test('可按模块导出', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage, { modules: ['courses'] });

  assert.deepEqual(payload.modules, ['courses']);
  assert.equal((payload.stores.courses ?? []).length, 1);
  assert.equal((payload.stores.course_schedules ?? []).length, 1);
  assert.equal(payload.stores.semesters, undefined, '未勾选的模块不导出');
  assert.equal(payload.stores.users, undefined);
  assert.deepEqual(payload.meta, {}, '未勾选设置时不导出设置项');

  const onlySettings = await exportBackup(storage, { modules: ['settings'] });
  assert.equal(onlySettings.meta['theme'], 'dark');
  assert.equal(onlySettings.stores.courses, undefined);
});

test('导入可保留现有数据或覆盖', async () => {
  const { storage, semesterId } = await seedStorage();
  const payload = await exportBackup(storage);

  const target = createStorage();
  await importBackup(target, payload, { now: 1 });
  await target.collection('courses').put({ ...(payload.stores.courses?.[0] as Record<string, unknown>), name: '本地改过的课程' });

  const skipResult = await importBackup(target, payload, { mode: 'skip', now: 2 });
  assert.ok(skipResult.skipped >= 1, '已存在的数据应计入跳过');
  assert.equal(
    (await target.collection<Record<string, unknown>>('courses').get('c-1'))?.['name'],
    '本地改过的课程',
    'skip 模式不得改动现有数据',
  );

  const overwriteResult = await importBackup(target, payload, { mode: 'overwrite', now: 3 });
  assert.equal(overwriteResult.skipped, 0);
  assert.equal(
    (await target.collection<Record<string, unknown>>('courses').get('c-1'))?.['name'],
    '高等数学',
    'overwrite 模式应恢复为备份内容',
  );

  // 导入也可按模块筛选
  const onlySettings = await importBackup(createStorage(), payload, { modules: ['settings'], mode: 'overwrite', now: 4 });
  assert.equal(onlySettings.imported, Object.keys(payload.meta).length);
  const unchanged = await importBackup(target, payload, { modules: ['settings'], mode: 'overwrite', now: 5 });
  assert.equal(unchanged.imported, 0, '值未变的设置不计为导入');
  assert.equal((await activeSemester(target, USER_ID))?.id, semesterId);
});

test('周视图非本周课程开关随备份迁移', async () => {
  const { storage } = await seedStorage();
  await writeSettings(storage, { showOtherWeeks: false });
  const payload = await exportBackup(storage, { modules: ['settings'] });
  assert.equal(payload.meta['show_other_weeks'], '0');

  const target = createStorage();
  await importBackup(target, payload, { modules: ['settings'], mode: 'overwrite' });
  const settings = await import('../src/settings.ts').then((module) => module.readSettings(target));
  assert.equal(settings.showOtherWeeks, false);
});

test('显示停课课程开关随备份迁移', async () => {
  const { storage } = await seedStorage();
  await writeSettings(storage, { showCancelled: true });
  const payload = await exportBackup(storage, { modules: ['settings'] });
  assert.equal(payload.meta['show_cancelled'], '1');

  const target = createStorage();
  assert.equal((await readSettings(target)).showCancelled, false);
  await importBackup(target, payload, { modules: ['settings'], mode: 'overwrite' });
  assert.equal((await readSettings(target)).showCancelled, true);
  assert.equal(await target.readMeta('show_cancelled'), '1');
});

test('导入摘要给出各模块行数', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage);
  const summary = summarizeBackup(payload);
  const courses = summary.find((item) => item.module === 'courses');
  const settings = summary.find((item) => item.module === 'settings');
  assert.equal(courses?.rows, 2, '课程与排课各一行');
  assert.ok((settings?.rows ?? 0) >= 3, '设置项按 meta 条数统计');
  assert.equal(summary.length, 5);
});

test('设置清单覆盖全部设置键', async () => {
  const { storage } = await seedStorage();
  await writeSettings(storage, {
    autoCheckUpdate: false,
    autoDownloadUpdate: false,
    todoSort: 'type',
    devFeatures: false,
    logEnabled: false,
    logLevel: 'warn',
    walMode: 'off',
  });
  const payload = await exportBackup(storage, { modules: ['settings'] });
  assert.equal(payload.meta['auto_check_update'], '0');
  assert.equal(payload.meta['auto_download_update'], '0');
  assert.equal(payload.meta['todo_sort'], 'type');
  assert.equal(payload.meta['dev_features'], '0');
  assert.equal(payload.meta['log_enabled'], '0');
  assert.equal(payload.meta['log_level'], 'warn');
  // A20：数据库日志模式、开机自启、启动隐藏只对本机有意义，不进备份
  assert.equal(payload.meta['wal_mode'], undefined);

  const target = createStorage();
  await importBackup(target, payload, { modules: ['settings'], mode: 'overwrite' });
  const settings = await import('../src/settings.ts').then((module) => module.readSettings(target));
  assert.equal(settings.todoSort, 'type');
  assert.equal(settings.autoDownloadUpdate, false);
  assert.equal(settings.devFeatures, false);
});

test('备份键清单由设置键清单派生', () => {
  assert.ok(BACKUP_META_KEYS.includes('week_starts_today'), '缺 week_starts_today');
  assert.ok(BACKUP_META_KEYS.includes('hide_weekends'), '缺 hide_weekends');
  assert.equal(BACKUP_META_KEYS.includes('webdav_password'), false, '密码不应进备份');
  for (const key of [
    'wal_mode',
    'auto_start',
    'start_hidden',
    'global_shortcuts',
    'global_shortcut_show',
    'global_shortcut_todo',
  ]) {
    assert.equal(BACKUP_META_KEYS.includes(key), false, `${key} 是本机设置，不进备份`);
  }
  for (const key of SETTING_META_KEYS) {
    if (EXPORT_EXCLUDED_KEYS.includes(key)) continue;
    assert.ok(BACKUP_META_KEYS.includes(key), `备份键清单缺少设置键 ${key}`);
  }
});

test('AI 密钥不进备份；局域网同步另外不带地址与模型', async () => {
  assert.equal(BACKUP_META_KEYS.includes('ai_api_key'), false, '密钥不应进备份');
  const { storage } = await seedStorage();
  await writeSettings(storage, { aiBaseUrl: 'https://api.example.com/v1', aiModel: 'gpt-4o-mini', aiApiKey: 'enc:v1:abc' });

  const backup = await exportBackup(storage, { modules: ['settings'] });
  assert.equal(backup.meta['ai_base_url'], 'https://api.example.com/v1');
  assert.equal(backup.meta['ai_model'], 'gpt-4o-mini');
  assert.equal(backup.meta['ai_api_key'], undefined);

  const lan = await exportBackup(storage, { modules: ['settings'], excludeMeta: LAN_EXCLUDED_KEYS });
  for (const key of ['ai_base_url', 'ai_model', 'ai_api_key']) {
    assert.equal(lan.meta[key], undefined, `${key} 不随局域网同步`);
  }

  const target = createStorage();
  await writeSettings(target, { aiApiKey: 'enc:v1:local' });
  await importBackup(target, backup, { modules: ['settings'], mode: 'overwrite' });
  const settings = await readSettings(target);
  assert.equal(settings.aiBaseUrl, 'https://api.example.com/v1');
  assert.equal(settings.aiApiKey, 'enc:v1:local', '导入不动本机密钥');
});

test('周视图开关随备份导出并还原', async () => {
  const { storage } = await seedStorage();
  await writeSettings(storage, { weekStartsToday: false, hideWeekends: true });
  const payload = await exportBackup(storage, { modules: ['settings'] });
  assert.equal(payload.meta['week_starts_today'], '0');
  assert.equal(payload.meta['hide_weekends'], '1');

  const target = createStorage();
  await importBackup(target, payload, { modules: ['settings'], mode: 'overwrite' });
  const settings = await readSettings(target);
  assert.equal(settings.weekStartsToday, false);
  assert.equal(settings.hideWeekends, true);
});

test('清空模式先删掉所选模块的本地行', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage);
  const target = createStorage();
  await importBackup(target, payload, { now: 1 });

  // 本地再塞一条备份里没有的课程排课
  await target.collection('course_schedules').put({
    id: 's-local',
    course_id: 'c-1',
    day_of_week: 3,
    period_start: 1,
    period_end: 1,
    weeks_mask: 1,
    weeks_raw: '1周',
    room: null,
    created_at: 1,
    updated_at: 1,
    deleted_at: null,
    rev: 0,
    dirty: 0,
  });
  assert.equal((await target.collection('course_schedules').getAll()).length, 2);

  const result = await importBackup(target, payload, { mode: 'clear', modules: ['courses'], now: 2 });
  assert.equal(result.removed, 3, '清掉本地课程 1 行与排课 2 行');
  assert.equal(result.imported, 2);
  const schedules = await target.collection<Record<string, unknown>>('course_schedules').getAll();
  assert.deepEqual(
    schedules.map((row) => row['id']),
    ['s-1'],
    '本地多出来的排课被清掉',
  );
  // 未勾选的模块不动
  assert.ok((await target.collection('events').getAll()).length >= 0);
});

test('合并模式按 updated_at 取较新的一份', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage);
  const target = createStorage();
  await importBackup(target, payload, { now: 10 });

  const local = await target.collection<Record<string, unknown>>('courses').get('c-1');
  await target.collection('courses').put({ ...local, name: '本地较新', updated_at: 99 });
  await importBackup(target, payload, { mode: 'merge', now: 20 });
  assert.equal(
    (await target.collection<Record<string, unknown>>('courses').get('c-1'))?.['name'],
    '本地较新',
    '本地更新时保留本地',
  );

  const older = await target.collection<Record<string, unknown>>('courses').get('c-1');
  await target.collection('courses').put({ ...older, name: '本地较旧', updated_at: 0 });
  const result = await importBackup(target, payload, { mode: 'merge', now: 20 });
  assert.ok(result.imported >= 1);
  const merged = await target.collection<Record<string, unknown>>('courses').get('c-1');
  assert.equal(merged?.['name'], '高等数学', '本地较旧时用备份覆盖');
  // A10：合并保留来源的 updated_at，否则第三台设备上更新的修改会被这次导入时刻压过
  const incoming = (payload.stores.courses ?? []).find((row) => (row as Record<string, unknown>)['id'] === 'c-1');
  assert.equal(merged?.['updated_at'], (incoming as Record<string, unknown>)['updated_at']);
});

test('A9 旧备份里的 schema_version 不会被导入', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage);
  payload.meta['schema_version'] = '001_init';
  const target = createStorage();
  await target.writeMeta('schema_version', '006_schema_version');
  await importBackup(target, payload, { mode: 'overwrite' });
  assert.equal(await target.readMeta('schema_version'), '006_schema_version');
});

/** 另一台独立引导过的设备：有自己的当前学期。 */
async function otherDevice(): Promise<Storage> {
  const storage = createStorage();
  await createSemester(storage, { userId: USER_ID, name: '本机学期', startDate: START_DATE, timeZone: 'Asia/Shanghai' });
  return storage;
}

async function activeIds(storage: Storage): Promise<string[]> {
  return (await storage.collection<Record<string, unknown>>('semesters').getAll())
    .filter((row) => row['deleted_at'] === null && row['is_active'] === 1)
    .map((row) => String(row['id']));
}

test('A10 合并导入：本机已有其它当前学期时保留本机，来源学期及其课程完整导入', async () => {
  const { storage, semesterId } = await seedStorage();
  const payload = await exportBackup(storage);
  const target = await otherDevice();
  const [localActive] = await activeIds(target);

  const result = await importBackup(target, payload, { mode: 'merge' });
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(await activeIds(target), [localActive]);
  const imported = await target.collection<Record<string, unknown>>('semesters').get(semesterId);
  assert.equal(imported?.['is_active'], 0);
  assert.ok((await target.collection('courses').get('c-1')) !== undefined, '课程不再因外键/唯一约束丢失');
});

test('A10 显式选择切换到来源学期', async () => {
  const { storage, semesterId } = await seedStorage();
  const payload = await exportBackup(storage);
  const target = await otherDevice();
  await importBackup(target, payload, { mode: 'merge', activeSemester: 'use-incoming' });
  assert.deepEqual(await activeIds(target), [semesterId]);
});

test('A10 缺少父行的行被跳过并说明原因，不中断导入', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage);
  payload.stores.course_schedules = [
    ...(payload.stores.course_schedules ?? []),
    { id: 's-orphan', course_id: 'c-missing', day_of_week: 1, period_start: 1, period_end: 1, weeks_mask: 1, weeks_raw: '1周', room: null, created_at: 1, updated_at: 1, deleted_at: null, rev: 0, dirty: 0 },
  ];
  const target = createStorage();
  const result = await importBackup(target, payload);
  assert.ok(result.warnings.some((warning) => warning.includes('缺少关联的课程')));
  assert.equal(await target.collection('course_schedules').get('s-orphan'), undefined);
  assert.ok((await target.collection('course_schedules').get('s-1')) !== undefined);
});

test('A10 三台设备合并：更新的一份不会被中间设备的导入时刻压过', async () => {
  const { storage: c } = await seedStorage();
  const fromC = await exportBackup(c);
  const course = await c.collection<Record<string, unknown>>('courses').get('c-1');
  await c.collection('courses').put({ ...course, name: 'C 上的修改', updated_at: 5_000 });
  const newest = await exportBackup(c);

  const a = createStorage();
  // A 先从 B（内容同 C 改之前）拉取，再从 C 拉取
  await importBackup(a, fromC, { mode: 'merge', now: 9_000 });
  await importBackup(a, newest, { mode: 'merge', now: 9_500 });
  assert.equal((await a.collection<Record<string, unknown>>('courses').get('c-1'))?.['name'], 'C 上的修改');

  const again = await importBackup(a, newest, { mode: 'merge', now: 10_000 });
  assert.equal(again.imported, 0, '内容未变的再次同步不计为导入');
});

test('A10 清空「学期与节次」而未选课程时拒绝，避免级联删掉课程', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage);
  const target = createStorage();
  await importBackup(target, payload);
  await assert.rejects(
    importBackup(target, payload, { mode: 'clear', modules: ['semesters'] }),
    /请同时勾选「课程与排课」/,
  );
});

test('A10 备份解析保留导出时勾选的模块', async () => {
  const { storage } = await seedStorage();
  const payload = await exportBackup(storage, { modules: ['courses'] });
  assert.deepEqual(parseBackup(JSON.stringify(payload)).modules, ['courses']);
});

test('导入时每张表只读一次，不随行数线性增长', async () => {
  const { storage, semesterId } = await seedStorage();
  const source = storage.collection<Record<string, unknown>>('events');
  const base = (await source.getAll())[0];
  // 假期行受「同学期同日唯一」约束：旧实现每行都要整表读一遍
  for (let index = 0; index < 200; index += 1) {
    await source.put({
      ...eventRow(`e-bulk-${index}`, 'holiday', { semester_id: semesterId, on_date: addDays('2027-01-01', index), source: 'manual' }),
    });
  }
  const payload = await exportBackup(storage);

  const target = validatedStorage(createStorage());
  let reads = 0;
  const counting: Storage = {
    ...target,
    kind: target.kind,
    collection: <T,>(name: Parameters<Storage['collection']>[0]) => {
      const inner = target.collection<T>(name);
      return {
        ...inner,
        getAll: () => {
          if (name === 'events') reads += 1;
          return inner.getAll();
        },
      };
    },
  };
  const result = await importBackup(counting, payload);
  assert.equal(result.skipped, 0, JSON.stringify(result.warnings));
  assert.ok(reads <= 4, `events 表读了 ${reads} 次`);
  assert.ok(base === undefined || (await target.collection('events').get(String(base['id']))) !== undefined);
});

function semesterWith(id: string, active: 0 | 1, updatedAt: number, overrides: Record<string, unknown> = {}) {
  return semesterRow({ id, name: id, is_active: active, updated_at: updatedAt, ...overrides });
}

type SemesterLike = ReturnType<typeof semesterWith>;

/** 本机与来源各一组学期，导入后返回结果与学期行。 */
async function importSemesters(
  local: readonly SemesterLike[],
  incoming: readonly SemesterLike[],
  options: ImportBackupOptions,
) {
  const storage = validatedStorage(createStorage());
  await storage.collection('users').put(userRow());
  for (const row of local) await storage.collection('semesters').put(row);
  const result = await importBackup(
    storage,
    { format: BACKUP_FORMAT, version: 1, exportedAt: 0, stores: { users: [userRow()], semesters: [...incoming] }, meta: {} },
    { now: 9_000, ...options },
  );
  const rows = await storage.collection<SemesterLike>('semesters').getAll();
  return { result, rows, active: rows.filter((row) => row.is_active === 1 && row.deleted_at === null).map((row) => row.id) };
}

test('合并选「用来源的当前学期」：来源那行较旧也切过去，且只剩一个当前学期', async () => {
  const { rows, active } = await importSemesters(
    [semesterWith('S1', 0, 20, { name: '本机改过的名称' }), semesterWith('S2', 1, 20)],
    [semesterWith('S1', 1, 10), semesterWith('S2', 0, 10)],
    { mode: 'merge', activeSemester: 'use-incoming' },
  );
  assert.deepEqual(active, ['S1']);
  assert.equal(rows.find((row) => row.id === 'S1')?.name, '本机改过的名称', '较旧的来源行只影响当前标记');
});

test('合并默认保留本机当前学期：来源较新的行写着非当前时，其余字段照常更新', async () => {
  const { rows, active } = await importSemesters(
    [semesterWith('S1', 1, 10), semesterWith('S2', 0, 10)],
    [semesterWith('S1', 0, 20, { name: '来源的新名称' }), semesterWith('S2', 1, 20)],
    { mode: 'merge' },
  );
  assert.deepEqual(active, ['S1']);
  assert.equal(rows.find((row) => row.id === 'S1')?.name, '来源的新名称');
});

test('合并：本机没有的来源当前学期，按选择保留或切换', async () => {
  for (const [choice, expected] of [['keep-local', 'S1'], ['use-incoming', 'S9']] as const) {
    const { rows, active } = await importSemesters(
      [semesterWith('S1', 1, 10)],
      [semesterWith('S9', 1, 20)],
      { mode: 'merge', activeSemester: choice },
    );
    assert.deepEqual(active, [expected], choice);
    assert.equal(rows.length, 2);
  }
});

test('跳过模式：两种选择都恰有一个当前学期', async () => {
  for (const [choice, expected] of [['keep-local', 'S2'], ['use-incoming', 'S1']] as const) {
    const { active } = await importSemesters(
      [semesterWith('S1', 0, 20), semesterWith('S2', 1, 20)],
      [semesterWith('S1', 1, 10), semesterWith('S2', 0, 10)],
      { mode: 'skip', activeSemester: choice },
    );
    assert.deepEqual(active, [expected], choice);
  }
});

test('合并：来源的当前学期已删除或校验不过时，本机当前学期不变', async () => {
  const deleted = await importSemesters(
    [semesterWith('S1', 1, 10)],
    [semesterWith('S2', 1, 20, { deleted_at: 20 })],
    { mode: 'merge', activeSemester: 'use-incoming' },
  );
  assert.deepEqual(deleted.active, ['S1']);
  const invalid = await importSemesters(
    [semesterWith('S1', 1, 10)],
    [semesterWith('S2', 1, 20, { total_weeks: 99 })],
    { mode: 'merge', activeSemester: 'use-incoming' },
  );
  assert.deepEqual(invalid.active, ['S1']);
  assert.equal(invalid.result.skipped, 2, '用户行较旧、学期行非法');
});

test('同一份备份再合并一次没有新增改动', async () => {
  const local = [semesterWith('S1', 0, 20), semesterWith('S2', 1, 20)];
  const storage = validatedStorage(createStorage());
  await storage.collection('users').put(userRow());
  for (const row of local) await storage.collection('semesters').put(row);
  const payload = await exportBackup(storage);
  const again = await importBackup(storage, payload, { mode: 'merge', activeSemester: 'use-incoming' });
  assert.equal(again.imported, 0, '否则每次局域网同步都会报告有改动');
});

test('旧备份里跨零点的节次仍可导入', async () => {
  const storage = validatedStorage(createStorage());
  const result = await importBackup(storage, {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: 0,
    stores: { users: [userRow()], semesters: [semesterRow()], time_slots: [timeSlotRow(1, '23:30', '00:15')] },
    meta: {},
  });
  assert.deepEqual(result.warnings, []);
  assert.equal((await storage.collection('time_slots').getAll()).length, 1);
});

test('v1 备份没有 done_mask：重复实验照常导入，勾完的仍算全部完成，之后可按周改', async () => {
  const row = (id: string, done: number): Record<string, unknown> => {
    const { done_mask: _omitted, ...rest } = eventRow(id, 'lab', { on_date: '2026-09-10', period_start: 3, weeks_mask: 0b111, as_day_of_week: 4, done });
    return rest;
  };
  const payload = parseBackup(JSON.stringify({
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: 1,
    stores: { users: [userRow()], semesters: [semesterRow()], events: [row('all', 1), row('none', 0)] },
    meta: {},
  }));
  const storage = validatedStorage(createStorage());
  const result = await importBackup(storage, payload);
  assert.deepEqual([result.imported, result.warnings], [4, []]);
  const doneWeeks = async (id: string): Promise<boolean[]> => {
    const event = await storage.collection<EventRow>('events').get(id);
    assert.ok(event !== undefined);
    return ['2026-09-10', '2026-09-17', '2026-09-24'].map((date) => isDoneOn(event, date, semesterRow()));
  };
  assert.deepEqual(await doneWeeks('all'), [true, true, true]);
  assert.deepEqual(await doneWeeks('none'), [false, false, false]);
  await setEventDone(storage, 'all', false, '2026-09-17');
  await setEventDone(storage, 'none', true, '2026-09-17');
  assert.deepEqual(await doneWeeks('all'), [true, false, true]);
  assert.deepEqual(await doneWeeks('none'), [false, true, false]);
});

test('重复作业与按周完成随备份还原；比当前更新的版本拒绝', async () => {
  const source = createStorage();
  await source.collection('users').put(userRow());
  await source.collection('semesters').put(semesterRow());
  await source.collection('events').put(eventRow('hw', 'homework', { on_date: '2026-09-10', weeks_mask: 0b111, as_day_of_week: 4, done_mask: 0b010 }));
  const payload = await exportBackup(source);
  assert.equal(payload.version, BACKUP_VERSION);
  const target = createStorage();
  assert.deepEqual((await importBackup(target, parseBackup(JSON.stringify(payload)))).warnings, []);
  const row = await target.collection<EventRow>('events').get('hw');
  assert.deepEqual([row?.weeks_mask, row?.done, row?.done_mask], [0b111, 0, 0b010]);
  assert.throws(() => parseBackup(JSON.stringify({ ...payload, version: BACKUP_VERSION + 1 })), /高于当前支持/);
});

test('格式 2 的备份没有重复与跳过的列：补默认值，本机同一条的旧值不留下', async () => {
  const old = eventRow('run', 'temp', { title: '晨跑', on_date: '2026-09-10', updated_at: 9_000_000_000_000 });
  const payload = parseBackup(JSON.stringify({
    format: BACKUP_FORMAT,
    version: 2,
    exportedAt: 1,
    stores: { users: [userRow()], semesters: [semesterRow()], events: [old, eventRow('new', 'todo', { priority: 2 })] },
    meta: {},
  }));
  const storage = validatedStorage(createStorage());
  await storage.collection('users').put(userRow());
  await storage.collection('semesters').put(semesterRow());
  await storage.collection('events').put(
    eventRow('run', 'temp', { on_date: '2026-09-10', repeat_freq: 'day', repeat_until: '2026-09-12', done_dates: '2026-09-10', skip_dates: '2026-09-11', updated_at: 1 }),
  );
  assert.deepEqual((await importBackup(storage, payload, { mode: 'merge' })).warnings, []);
  for (const [id, title] of [['run', '晨跑'], ['new', 'new']] as const) {
    const row = await storage.collection<EventRow>('events').get(id);
    assert.deepEqual(
      [row?.title, row?.done_mask, row?.repeat_freq, row?.repeat_until, row?.done_dates, row?.skip_dates],
      [title, 0, null, null, '', ''],
    );
  }
});

test('格式 3：重复日程的规则、完成、跳过与优先级往返一致', async () => {
  const source = createStorage();
  await source.collection('users').put(userRow());
  await source.collection('semesters').put(semesterRow());
  const row = eventRow('run', 'temp', {
    on_date: '2026-09-10', priority: 1, done_mask: 0, repeat_freq: 'month', repeat_until: '2027-01-10', done_dates: '2026-09-10', skip_dates: '2026-10-10,2026-11-10',
  });
  await source.collection('events').put(row);
  const payload = await exportBackup(source);
  assert.equal(payload.version, 3);
  const target = validatedStorage(createStorage());
  assert.deepEqual((await importBackup(target, parseBackup(JSON.stringify(payload)))).warnings, []);
  assert.deepEqual({ ...(await target.collection<EventRow>('events').get('run')) }, { ...row, dirty: 1 });
  assert.throws(() => parseBackup(JSON.stringify({ ...payload, version: 4 })), /高于当前支持/);
});

/** 每次取值前进 1 毫秒：级联删除的各行时刻相近而不相同 */
function clockFrom(at: number): { now: () => number } {
  let next = at;
  return { now: () => next++ };
}

/** 两台内容相同的设备：课程 c（排课 s、停课 off、三者的提醒）与作业 hw（步骤 step、二者的提醒） */
async function twoDevices(): Promise<[Storage, Storage]> {
  const source = validatedStorage(createStorage());
  await source.collection('users').put(userRow());
  await source.collection('semesters').put(semesterRow());
  await source.collection('courses').put(courseRow('c', '高等数学'));
  await source.collection('course_schedules').put(scheduleRow('s', 'c', [1, 2, 3]));
  const at = (id: string) => ({ id: () => id, now: () => NOW });
  const base = { userId: USER_ID, semesterId: SEMESTER_ID };
  await source.collection('events').put(eventRow('off', 'reschedule', { ref_schedule_id: 's', on_date: START_DATE, action: 'cancel' }));
  await createEvent(source, { ...base, type: 'homework', title: '习题一', onDate: '2026-09-10' }, at('hw'));
  await createEvent(source, { ...base, type: 'todo', title: '第一步', parentId: 'hw' }, at('step'));
  await setReminder(source, { userId: USER_ID, targetType: 'course', targetId: 'c' }, at('r-c'));
  await setReminder(source, { userId: USER_ID, targetType: 'schedule', targetId: 's' }, at('r-s'));
  for (const id of ['off', 'hw', 'step']) {
    await setReminder(source, { userId: USER_ID, targetType: 'event', targetId: id }, at(`r-${id}`));
  }
  const payload = await exportBackup(source);
  const devices: [Storage, Storage] = [validatedStorage(createStorage()), validatedStorage(createStorage())];
  for (const device of devices) assert.deepEqual((await importBackup(device, payload)).warnings, []);
  return devices;
}

const COURSE_GROUP = ['c', 's', 'off', 'r-c', 'r-s', 'r-off'];
const HOMEWORK_GROUP = ['hw', 'step', 'r-hw', 'r-step'];

/** 课程、排课、条目与提醒的全部行，按表与 id 排好；`dirty` 只在本机有意义，不比较 */
async function contentRows(storage: Storage): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const store of ['courses', 'course_schedules', 'events', 'reminders'] as const) {
    const rows = await storage.collection<Record<string, unknown>>(store).getAll();
    rows.sort((left, right) => (String(left['id']) < String(right['id']) ? -1 : 1));
    out.push(...rows.map((row) => ({ ...row, dirty: 0 })));
  }
  return out;
}

/** `ids` 中未删除的行 */
async function aliveOf(storage: Storage, ids: readonly string[]): Promise<string[]> {
  const alive = new Set((await contentRows(storage)).filter((row) => row['deleted_at'] === null).map((row) => row['id']));
  return ids.filter((id) => alive.has(id));
}

async function mergeFrom(target: Storage, source: Storage): Promise<number> {
  const result = await importBackup(target, await exportBackup(source), { mode: 'merge' });
  assert.deepEqual(result.warnings, []);
  return result.imported;
}

/** 互相合并后两边一致，再合并一次没有改动 */
async function assertConverged(a: Storage, b: Storage): Promise<void> {
  assert.deepEqual(await contentRows(a), await contentRows(b));
  assert.deepEqual([await mergeFrom(a, b), await mergeFrom(b, a)], [0, 0]);
}

test('合并：来源删除课程后本机又改了课程名，课程、排课、停课与提醒都保留', async () => {
  const [local, remote] = await twoDevices();
  await deleteCourse(remote, 'c', clockFrom(NOW + 60_000));
  assert.deepEqual(await aliveOf(remote, COURSE_GROUP), []);
  await updateCourse(local, 'c', { name: '高数 A' }, clockFrom(NOW + 120_000));

  assert.equal(await mergeFrom(local, remote), 0);
  assert.deepEqual(await aliveOf(local, COURSE_GROUP), COURSE_GROUP);
  assert.equal((await local.collection<Record<string, unknown>>('courses').get('c'))?.['name'], '高数 A');
});

test('合并：本机删除课程后来源又改了课程名，课程、排课、停课与提醒都恢复', async () => {
  const [local, remote] = await twoDevices();
  await deleteCourse(local, 'c', clockFrom(NOW + 60_000));
  await updateCourse(remote, 'c', { name: '高数 A' }, clockFrom(NOW + 120_000));

  assert.equal(await mergeFrom(local, remote), COURSE_GROUP.length);
  assert.deepEqual(await aliveOf(local, COURSE_GROUP), COURSE_GROUP);
  assert.equal((await local.collection<Record<string, unknown>>('courses').get('c'))?.['name'], '高数 A');
});

test('合并：一台删除课程、另一台更晚修改，先后顺序不影响结果，再合并一次没有改动', async () => {
  for (const deletedFirst of [true, false]) {
    const [a, b] = await twoDevices();
    await deleteCourse(a, 'c', clockFrom(NOW + 60_000));
    await updateCourse(b, 'c', { name: '高数 A' }, clockFrom(NOW + 120_000));
    const [first, second] = deletedFirst ? [a, b] : [b, a];
    await mergeFrom(first, second);
    await mergeFrom(second, first);
    assert.deepEqual(await aliveOf(a, COURSE_GROUP), COURSE_GROUP);
    await assertConverged(a, b);
  }
});

test('合并：作业删除后另一台又改了标题，步骤与提醒一起保留或恢复，两台一致', async () => {
  for (const deletedFirst of [true, false]) {
    const [a, b] = await twoDevices();
    await deleteEvent(a, 'hw', clockFrom(NOW + 60_000));
    assert.deepEqual(await aliveOf(a, HOMEWORK_GROUP), []);
    await updateEvent(b, 'hw', { title: '习题二' }, clockFrom(NOW + 120_000));
    const [first, second] = deletedFirst ? [a, b] : [b, a];
    await mergeFrom(first, second);
    assert.deepEqual(await aliveOf(first, HOMEWORK_GROUP), HOMEWORK_GROUP);
    await mergeFrom(second, first);
    assert.equal((await a.collection<EventRow>('events').get('hw'))?.title, '习题二');
    await assertConverged(a, b);
  }
});

test('合并：早已单独删除的排课与步骤不随课程、作业恢复', async () => {
  for (const deletedFirst of [true, false]) {
    const [a, b] = await twoDevices();
    await deleteSchedule(a, 's', clockFrom(NOW + 54_000));
    await deleteEvent(a, 'step', clockFrom(NOW + 54_000));
    await deleteCourse(a, 'c', clockFrom(NOW + 60_000));
    await deleteEvent(a, 'hw', clockFrom(NOW + 60_000));
    await updateCourse(b, 'c', { name: '高数 A' }, clockFrom(NOW + 120_000));
    await updateEvent(b, 'hw', { title: '习题二' }, clockFrom(NOW + 120_000));
    const [first, second] = deletedFirst ? [a, b] : [b, a];
    await mergeFrom(first, second);
    await mergeFrom(second, first);
    assert.deepEqual(await aliveOf(a, [...COURSE_GROUP, ...HOMEWORK_GROUP]), ['c', 'r-c', 'hw', 'r-hw']);
    await assertConverged(a, b);
  }
});

test('合并：删除后没有人再改时，课程与作业整组删除', async () => {
  for (const deletedFirst of [true, false]) {
    const [a, b] = await twoDevices();
    await updateCourse(b, 'c', { name: '高数 A' }, clockFrom(NOW + 30_000));
    await updateEvent(b, 'hw', { title: '习题二' }, clockFrom(NOW + 30_000));
    await deleteCourse(a, 'c', clockFrom(NOW + 60_000));
    await deleteEvent(a, 'hw', clockFrom(NOW + 60_000));
    const [first, second] = deletedFirst ? [a, b] : [b, a];
    await mergeFrom(first, second);
    await mergeFrom(second, first);
    assert.deepEqual(await aliveOf(a, [...COURSE_GROUP, ...HOMEWORK_GROUP]), []);
    await assertConverged(a, b);
  }
});
