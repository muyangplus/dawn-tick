import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PERIODS,
  REMINDER_LIMIT,
  activateSemester,
  appendTimeSlot,
  clearReschedules,
  createCourse,
  createEvent,
  createReschedule,
  createSchedule,
  createSemester,
  deleteCourse,
  deleteEvent,
  deleteSemesterDeep,
  deleteTimeSlot,
  ensureUser,
  listManagedCourses,
  listReschedules,
  replaceTimeSlots,
  setReminder,
  setReminders,
  setSchedules,
  updateCourse,
  updateSemester,
  updateTimeSlot,
  uuidv7,
} from '../src/mutations.ts';
import { addMinutes } from '../src/timetable.ts';
import { listTimeSlots } from '../src/repository.ts';
import { backfillWeeksRaw } from '../src/backfill.ts';
import { describeWeeks, weeksToMask } from '../src/weeks.ts';

type Row = Record<string, unknown>;
import { DEFAULT_SETTINGS, readSettings, writeSettings } from '../src/settings.ts';
import { weekView } from '../src/repository.ts';
import { ValidationError, validatedStorage } from '../src/validation.ts';
import { openNodeSqlite } from '../src/drivers/node-sqlite.ts';
import { migrate } from '../src/migrate.ts';
import { sqliteStorage } from '../src/sqlite-storage.ts';
import type { SemesterRow } from '../src/types.ts';
import { MemoryStorage, type Storage } from '../src/storage.ts';
import {
  SEMESTER_ID,
  START_DATE,
  USER_ID,
  courseRow,
  createStorage,
  eventRow,
  migrations,
  scheduleRow,
  seedStorage,
  semesterRow,
  trackWrites,
  userRow,
  weekRange,
} from './kit/index.ts';

const FIXED = (() => {
  let counter = 0;
  return () => {
    counter += 1;
    return `id-${counter}`;
  };
})();

function fixedClock(): () => number {
  let tick = 1759900000000;
  return () => {
    tick += 1000;
    return tick;
  };
}

test('uuidv7 编码 48 位时间戳且版本位正确', () => {
  const value = uuidv7(1759900000000);
  assert.match(value, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const stampOf = (uuid: string): bigint => BigInt(`0x${uuid.replace(/-/g, '').slice(0, 12)}`);
  assert.equal(stampOf(value), 1759900000000n);
  assert.equal(stampOf(uuidv7(1759900005000)), 1759900005000n);
  assert.ok(stampOf(uuidv7(1759900005000)) > stampOf(value));
});

test('ensureUser 幂等', async () => {
  const storage = createStorage();
  const first = await ensureUser(storage, USER_ID);
  const second = await ensureUser(storage, USER_ID, '别人');
  assert.equal(first['id'], second['id']);
  assert.equal(second['nickname'], '我');
  assert.equal((await storage.collection('users').getAll()).length, 1);
});

test('新建学期会把旧学期取消当前状态', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const first = await createSemester(storage, { userId: USER_ID, name: '第一学期', startDate: START_DATE }, options);
  const second = await createSemester(storage, { userId: USER_ID, name: '第二学期', startDate: '2027-02-22' }, options);

  const rows = await storage.collection<Record<string, unknown>>('semesters').getAll();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row['id'] === first['id'])?.['is_active'], 0);
  assert.equal(rows.find((row) => row['id'] === second['id'])?.['is_active'], 1);
});

/** 某学期节次表里要沿用的字段。 */
async function periodFieldsOf(storage: Storage, semesterId: unknown): Promise<unknown[]> {
  return (await listTimeSlots(storage, String(semesterId))).map((row) => [
    row.period_no,
    row.start_time,
    row.end_time,
    row.section,
    row.label,
  ]);
}

const DEFAULT_PERIOD_FIELDS = DEFAULT_PERIODS.map((item) => [item.periodNo, item.startTime, item.endTime, item.section, null]);

test('新建学期沿用节次表：节次、起止时间、分段与显示名都复制，来源不变', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const source = await createSemester(storage, { userId: USER_ID, name: '第一学期', startDate: START_DATE }, options);
  const sourceId = String(source['id']);
  await replaceTimeSlots(
    storage,
    sourceId,
    [
      { periodNo: 1, startTime: '08:20', endTime: '09:05', section: 'am', label: '早一' },
      { periodNo: 2, startTime: '13:30', endTime: '14:15', section: 'pm' },
      { periodNo: 3, startTime: '18:40', endTime: '19:25', section: 'night', label: '晚课' },
    ],
    options,
  );
  const before = await listTimeSlots(storage, sourceId);

  const created = await createSemester(
    storage,
    { userId: USER_ID, name: '第二学期', startDate: '2027-02-22', timeSlotsFrom: sourceId },
    options,
  );
  assert.deepEqual(await periodFieldsOf(storage, created['id']), [
    [1, '08:20', '09:05', 'am', '早一'],
    [2, '13:30', '14:15', 'pm', null],
    [3, '18:40', '19:25', 'night', '晚课'],
  ]);
  assert.deepEqual(await listTimeSlots(storage, sourceId), before);

  // 复制出来的是独立的行：改新学期不影响来源
  const [first] = await listTimeSlots(storage, String(created['id']));
  assert.ok(first !== undefined);
  await updateTimeSlot(storage, first.id, { startTime: '08:00', label: '改名' }, options);
  assert.deepEqual(await listTimeSlots(storage, sourceId), before);
});

test('新建学期沿用节次表：来源没有节次、已删除或不存在时用默认节次', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const bare = await createSemester(
    storage,
    { userId: USER_ID, name: '空节次', startDate: START_DATE, withDefaultTimeSlots: false },
    options,
  );
  const removed = await createSemester(storage, { userId: USER_ID, name: '已删', startDate: START_DATE }, options);
  await replaceTimeSlots(
    storage,
    String(removed['id']),
    [{ periodNo: 1, startTime: '09:00', endTime: '09:45', section: 'am' }],
    options,
  );
  await deleteSemesterDeep(storage, String(removed['id']), options);
  assert.deepEqual(await periodFieldsOf(storage, bare['id']), []);

  for (const timeSlotsFrom of [String(bare['id']), String(removed['id']), 'sem-missing']) {
    const created = await createSemester(
      storage,
      { userId: USER_ID, name: '新学期', startDate: '2027-02-22', timeSlotsFrom },
      options,
    );
    assert.deepEqual(await periodFieldsOf(storage, created['id']), DEFAULT_PERIOD_FIELDS, timeSlotsFrom);
  }
});

test('新建学期后可立即用于周视图', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const semester = await createSemester(
    storage,
    { userId: USER_ID, name: '第一学期', startDate: START_DATE },
    options,
  );
  const course = await createCourse(
    storage,
    { semesterId: String(semester['id']), name: '高等数学', shortName: '高数', location: '教三-201' },
    options,
  );
  await createSchedule(
    storage,
    {
      courseId: String(course['id']),
      dayOfWeek: 1,
      periodStart: 1,
      periodEnd: 2,
      weeks: weekRange(1, 16),
    },
    options,
  );

  const rows = await weekView(storage, String(semester['id']), 1, 3);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.name, '高等数学');
  assert.equal(rows[0]?.room, '教三-201');
});

test('更新会递增 rev 并置 dirty', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const semester = await createSemester(storage, { userId: USER_ID, name: '第一学期', startDate: START_DATE }, options);
  const course = await createCourse(storage, { semesterId: String(semester['id']), name: '高等数学' }, options);
  const updated = await updateCourse(storage, String(course['id']), { name: '高等数学（改）' }, options);

  assert.equal(updated['name'], '高等数学（改）');
  assert.equal(updated['rev'], 1);
  assert.equal(updated['dirty'], 1);
});

test('删除课程会软删除排课并清理提醒', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const semester = await createSemester(storage, { userId: USER_ID, name: '第一学期', startDate: START_DATE }, options);
  const course = await createCourse(storage, { semesterId: String(semester['id']), name: '高等数学' }, options);
  const schedule = await createSchedule(
    storage,
    { courseId: String(course['id']), dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: weekRange(1, 16) },
    options,
  );
  await setReminder(
    storage,
    { userId: USER_ID, targetType: 'course', targetId: String(course['id']), advanceMinutes: 15 },
    options,
  );

  await deleteCourse(storage, String(course['id']), options);

  const schedules = await storage.collection<Record<string, unknown>>('course_schedules').get(String(schedule['id']));
  assert.ok((schedules?.['deleted_at'] as number) > 0);
  const reminders = await storage.collection<Record<string, unknown>>('reminders').getAll();
  assert.ok(reminders.every((row) => (row['deleted_at'] as number) > 0));
  assert.deepEqual(await weekView(storage, String(semester['id']), 1, 3), []);
});

test('删除待办会连带删除子任务', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  await ensureUser(storage, USER_ID, '我', options);
  const parent = await createEvent(storage, { userId: USER_ID, type: 'todo', title: '交实验报告' }, options);
  const child = await createEvent(
    storage,
    { userId: USER_ID, type: 'todo', title: '写实验一', parentId: String(parent['id']) },
    options,
  );

  await deleteEvent(storage, String(parent['id']), options);
  const events = await storage.collection<Record<string, unknown>>('events').getAll();
  assert.ok(events.every((row) => (row['deleted_at'] as number) > 0));
  assert.equal(events.length, 2);
  assert.ok(events.some((row) => row['id'] === child['id']));
});

test('同一目标的提醒只保留一条', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  await ensureUser(storage, USER_ID, '我', options);
  await setReminder(storage, { userId: USER_ID, targetType: 'course', targetId: 'c-1', advanceMinutes: 5 }, options);
  const second = await setReminder(
    storage,
    { userId: USER_ID, targetType: 'course', targetId: 'c-1', advanceMinutes: 30, dnd: 2 },
    options,
  );

  const rows = await storage.collection<Record<string, unknown>>('reminders').getAll();
  assert.equal(rows.length, 1);
  assert.equal(second['advance_minutes'], 30);
  assert.equal(second['dnd'], 2);
});

/** 目标 c-1 现存的提醒，按提前量排。 */
async function courseReminders(storage: Storage): Promise<Row[]> {
  return (await storage.collection<Row>('reminders').getAll())
    .filter((row) => row['deleted_at'] === null && row['target_id'] === 'c-1')
    .sort((left, right) => Number(left['advance_minutes']) - Number(right['advance_minutes']));
}

const advancesOf = (rows: readonly Row[]): unknown[] => rows.map((row) => row['advance_minutes']);

async function reminderFixture(advances: readonly number[]) {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const target = { userId: USER_ID, targetType: 'course' as const, targetId: 'c-1' };
  await ensureUser(storage, USER_ID, '我', options);
  await setReminders(storage, { ...target, advances }, options);
  return { storage, options, target, before: await courseReminders(storage) };
}

test('多次提醒：重复的提前量只算一次，按由近到远返回', async () => {
  const { storage, options, target } = await reminderFixture([]);
  const saved = await setReminders(storage, { ...target, advances: [1440, 10, 1440, 30, 10], dnd: 2 }, options);
  assert.deepEqual(advancesOf(saved), [10, 30, 1440]);
  const rows = await courseReminders(storage);
  assert.deepEqual(advancesOf(rows), [10, 30, 1440]);
  assert.ok(rows.every((row) => row['dnd'] === 2), '其他设置写到每一次');
});

test('多次提醒：提前量没变的行不写库', async () => {
  const { storage, options, target, before } = await reminderFixture([10, 30]);
  await setReminders(storage, { ...target, advances: [30, 10] }, options);
  assert.deepEqual(await courseReminders(storage), before);

  await setReminders(storage, { ...target, advances: [10, 30, 60] }, options);
  const after = await courseReminders(storage);
  assert.deepEqual(after.slice(0, 2), before, '新增一次不动已有的行');
  assert.deepEqual(advancesOf(after), [10, 30, 60]);
});

test('多次提醒：改动的提前量改写多出来的行，不够再新增', async () => {
  const { storage, options, target, before } = await reminderFixture([10, 30]);
  await setReminders(storage, { ...target, advances: [5, 30, 60] }, options);
  const after = await courseReminders(storage);
  assert.deepEqual(advancesOf(after), [5, 30, 60]);
  assert.equal(after[0]?.['id'], before[0]?.['id'], '10 分钟那行改成 5 分钟');
  assert.equal(after[0]?.['rev'], 1);
  assert.deepEqual(after[1], before[1]);
  assert.equal((await storage.collection<Row>('reminders').getAll()).length, 3);
});

test('多次提醒：提前量不变但其他设置变了，沿用原行改写', async () => {
  const { storage, options, target, before } = await reminderFixture([10, 30]);
  await setReminders(storage, { ...target, advances: [10, 30], skipHolidays: false }, options);
  const after = await courseReminders(storage);
  assert.deepEqual(after.map((row) => row['id']), before.map((row) => row['id']));
  assert.deepEqual(after.map((row) => [row['skip_holidays'], row['rev']]), [[0, 1], [0, 1]]);
});

test('多次提醒：空数组删除该目标全部提醒，不影响其他目标', async () => {
  const { storage, options, target } = await reminderFixture([10, 30]);
  await setReminders(storage, { ...target, targetId: 'c-2', advances: [15] }, options);
  await setReminders(storage, { ...target, targetType: 'event', advances: [20] }, options);
  assert.deepEqual(await setReminders(storage, { ...target, advances: [] }, options), []);
  const live = (await storage.collection<Row>('reminders').getAll()).filter((row) => row['deleted_at'] === null);
  assert.deepEqual(
    live.map((row) => [row['target_type'], row['target_id'], row['advance_minutes']]).sort(),
    [['course', 'c-2', 15], ['event', 'c-1', 20]],
  );
});

test('多次提醒：去重后超过上限抛 RangeError，原提醒不动', async () => {
  const { storage, options, target, before } = await reminderFixture([10]);
  assert.equal(REMINDER_LIMIT, 5);
  await assert.rejects(setReminders(storage, { ...target, advances: [1, 2, 3, 4, 5, 6] }, options), RangeError);
  assert.deepEqual(await courseReminders(storage), before);
  await setReminders(storage, { ...target, advances: [1, 2, 3, 4, 5, 5] }, options);
  assert.deepEqual(advancesOf(await courseReminders(storage)), [1, 2, 3, 4, 5]);
});

test('多次提醒：合并后超过上限的可以减着存，不能再加', async () => {
  const { storage, options, target, before } = await reminderFixture([1, 2, 3, 4, 5]);
  // 另一台设备合并来的两条
  for (const minutes of [6, 7]) {
    await storage.collection<Row>('reminders').put({ ...before[0], id: `r-merged-${minutes}`, advance_minutes: minutes });
  }
  await assert.rejects(setReminders(storage, { ...target, advances: [1, 2, 3, 4, 5, 6, 7, 8] }, options), RangeError);
  assert.equal((await courseReminders(storage)).length, 7, '被拦下时原提醒不动');
  await setReminders(storage, { ...target, advances: [1, 2, 3, 4, 5, 6, 7], enabled: false }, options);
  assert.ok((await courseReminders(storage)).every((row) => row['enabled'] === 0), '次数不变可改其他设置');
  await setReminders(storage, { ...target, advances: [1, 2, 3, 4, 5, 6] }, options);
  assert.deepEqual(advancesOf(await courseReminders(storage)), [1, 2, 3, 4, 5, 6]);
  await assert.rejects(setReminders(storage, { ...target, advances: [1, 2, 3, 4, 5, 6, 7] }, options), RangeError);
  await setReminders(storage, { ...target, advances: [1, 2] }, options);
  await assert.rejects(setReminders(storage, { ...target, advances: [1, 2, 3, 4, 5, 6] }, options), RangeError, '减到上限内后按上限算');
});

test('多次提醒：先写后删，写入失败时原提醒都还在', async () => {
  const { storage, options, target, before } = await reminderFixture([10, 30]);
  const broken = Object.create(storage) as Storage;
  broken.collection = ((name: Parameters<Storage['collection']>[0]) => {
    const inner = storage.collection<Row>(name);
    const copy = Object.create(inner) as typeof inner;
    copy.get = (id) => inner.get(id);
    copy.getAll = () => inner.getAll();
    copy.put = async (row) => {
      if (row['deleted_at'] === null) throw new Error('写入失败');
      await inner.put(row);
    };
    return copy;
  }) as Storage['collection'];
  await assert.rejects(setReminders(broken, { ...target, advances: [60] }, options), { message: '写入失败' });
  assert.deepEqual(await courseReminders(storage), before);
});

test('setReminder 把已有的多次提醒收成一次', async () => {
  const { storage, options, target, before } = await reminderFixture([5, 30, 1440]);
  const saved = await setReminder(storage, { ...target, advanceMinutes: 30 }, options);
  assert.equal(saved['id'], before[1]?.['id']);
  assert.deepEqual(await courseReminders(storage), [before[1]]);
});

test('写入前校验会拦截非法值', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const semester = await createSemester(storage, { userId: USER_ID, name: '第一学期', startDate: START_DATE }, options);
  await assert.rejects(
    () => createCourse(storage, { semesterId: String(semester['id']), name: '坏色', color: 'red' }, options),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    () => createSemester(storage, { userId: USER_ID, name: '坏周数', startDate: START_DATE, totalWeeks: 99 }, options),
    (error: unknown) => error instanceof ValidationError,
  );
});

test('课程名为空或全是空白时拒绝写入', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const semester = await createSemester(storage, { userId: USER_ID, name: '第一学期', startDate: START_DATE }, options);
  const semesterId = String(semester['id']);

  for (const name of ['', '   ', '\t']) {
    await assert.rejects(
      () => createCourse(storage, { semesterId, name }, options),
      (error: unknown) => error instanceof RangeError && error.message.includes('课程名不能为空'),
      `createCourse 应拒绝空名 ${JSON.stringify(name)}`,
    );
  }

  const course = await createCourse(storage, { semesterId, name: '  高等数学  ' }, options);
  assert.equal(course['name'], '高等数学', '名称两端的空白会被去掉');

  await assert.rejects(
    () => updateCourse(storage, String(course['id']), { name: '  ' }, options),
    (error: unknown) => error instanceof RangeError && error.message.includes('课程名不能为空'),
    'updateCourse 应拒绝把名称改成空白',
  );
  const stored = await storage.collection<Record<string, unknown>>('courses').get(String(course['id']));
  assert.equal(stored?.['name'], '高等数学', '被拒的空名不会写回');
});

test('设置默认值与读写回环', async () => {
  const storage = new MemoryStorage();
  assert.deepEqual(await readSettings(storage), DEFAULT_SETTINGS);

  const saved = await writeSettings(storage, {
    viewDays: 7,
    theme: 'dark',
    themePreset: 'muted',
    autoTimeZone: true,
    autoStart: true,
    startHidden: false,
  });
  assert.equal(saved.viewDays, 7);
  assert.equal(saved.theme, 'dark');
  assert.equal(saved.themePreset, 'muted');
  assert.equal(saved.autoTimeZone, true);
  assert.equal(saved.autoStart, true);
  assert.equal(saved.startHidden, false);
  assert.equal(saved.timeZone, DEFAULT_SETTINGS.timeZone);

  assert.deepEqual(await readSettings(storage), saved);
});

test('开机自启默认关闭，隐藏窗口默认开启', async () => {
  const storage = new MemoryStorage();
  const settings = await readSettings(storage);
  assert.equal(settings.autoStart, false);
  assert.equal(settings.startHidden, true);

  await storage.writeMeta('auto_start', '1');
  await storage.writeMeta('start_hidden', '0');
  const loaded = await readSettings(storage);
  assert.equal(loaded.autoStart, true);
  assert.equal(loaded.startHidden, false);
});

test('设置非法值被拒或回退', async () => {
  const storage = new MemoryStorage();
  await assert.rejects(() => writeSettings(storage, { viewDays: 0 }), RangeError);
  await assert.rejects(() => writeSettings(storage, { viewDays: 8 }), RangeError);
  await assert.rejects(() => writeSettings(storage, { timeZone: '' }), RangeError);

  await storage.writeMeta('view_days', '99');
  await storage.writeMeta('theme', 'neon');
  await storage.writeMeta('theme_preset', 'unknown');
  const settings = await readSettings(storage);
  assert.equal(settings.viewDays, DEFAULT_SETTINGS.viewDays);
  assert.equal(settings.theme, DEFAULT_SETTINGS.theme);
  assert.equal(settings.themePreset, DEFAULT_SETTINGS.themePreset);
});

test('新建学期会带默认节次时间表', async () => {
  const storage = createStorage();
  const semester = await createSemester(
    storage,
    { userId: USER_ID, name: '第一学期', startDate: START_DATE },
    { now: fixedClock(), id: FIXED },
  );
  const slots = await storage.collection<Record<string, unknown>>('time_slots').getAll();
  assert.equal(slots.length, DEFAULT_PERIODS.length);
  assert.equal(slots.filter((row) => row['semester_id'] === semester['id']).length, DEFAULT_PERIODS.length);
  const first = slots.find((row) => row['period_no'] === 1);
  assert.equal(first?.['start_time'], '08:00');
  assert.equal(first?.['section'], 'am');

  const withoutSlots = await createSemester(
    storage,
    { userId: USER_ID, name: '第二学期', startDate: '2027-02-22', withDefaultTimeSlots: false },
    { now: fixedClock(), id: FIXED },
  );
  const rows = await storage.collection<Record<string, unknown>>('time_slots').getAll();
  assert.equal(rows.filter((row) => row['semester_id'] === withoutSlots['id']).length, 0);
});

test('调课记录可写入、查询与撤销', async () => {
  const storage = createStorage();
  await seedStorage(storage);

  const created = await createReschedule(storage, {
    userId: USER_ID,
    semesterId: 'sem-1',
    refScheduleId: 's-1',
    onDate: '2026-09-21',
    action: 'move',
    newDate: '2026-09-22',
    newPeriodStart: 3,
    newPeriodEnd: 4,
  });
  assert.equal(created['type'], 'reschedule');
  assert.equal(created['action'], 'move');

  const found = await listReschedules(storage, 's-1', '2026-09-21');
  assert.equal(found.length, 1);
  assert.equal(found[0]?.['new_period_start'], 3);
  assert.deepEqual(await listReschedules(storage, 's-1', '2026-09-28'), []);

  assert.equal(await clearReschedules(storage, 's-1', '2026-09-21'), 1);
  assert.deepEqual(await listReschedules(storage, 's-1', '2026-09-21'), []);

  const cancel = await createReschedule(storage, {
    userId: USER_ID,
    semesterId: 'sem-1',
    refScheduleId: 's-1',
    onDate: '2026-09-28',
    action: 'cancel',
  });
  assert.equal(cancel['title'], '停课');
});

test('调课记录缺少字段时被校验拒绝', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  await assert.rejects(
    () =>
      createReschedule(storage, {
        userId: USER_ID,
        semesterId: 'sem-1',
        refScheduleId: 's-1',
        onDate: '2026-09-21',
        action: 'move',
      }),
    /new_date|new_period|校验/,
  );
});

test('级联删除学期会清理课程、排课、节次、日程与提醒', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  await createReschedule(storage, {
    userId: USER_ID,
    semesterId: SEMESTER_ID,
    refScheduleId: 's-1',
    onDate: '2026-09-21',
    action: 'move',
    newDate: '2026-09-22',
    newPeriodStart: 3,
    newPeriodEnd: 4,
  });
  await setReminder(storage, {
    userId: USER_ID,
    targetType: 'course',
    targetId: 'c-1',
    advanceMinutes: 10,
  });

  const report = await deleteSemesterDeep(storage, SEMESTER_ID);
  assert.ok(report.courses >= 1, `课程应被清理，实际 ${report.courses}`);
  assert.ok(report.schedules >= 1, `排课应被清理，实际 ${report.schedules}`);
  assert.ok(report.slots >= 1, `节次应被清理，实际 ${report.slots}`);
  assert.ok(report.events >= 1, `日程应被清理，实际 ${report.events}`);
  assert.ok(report.reminders >= 1, `提醒应被清理，实际 ${report.reminders}`);
  assert.equal((await storage.collection<Row>('semesters').get(SEMESTER_ID))?.['deleted_at'] === null, false);
  assert.deepEqual(
    (await storage.collection<Row>('courses').getAll()).filter((row) => row['deleted_at'] === null),
    [],
  );

  const second = await createSemester(storage, {
    userId: USER_ID,
    name: '第二个学期',
    startDate: '2027-02-22',
    totalWeeks: 18,
  });
  const third = await createSemester(storage, {
    userId: USER_ID,
    name: '第三个学期',
    startDate: '2027-09-06',
    totalWeeks: 18,
  });
  await deleteSemesterDeep(storage, String(third['id']));
  const active = await storage.collection<Row>('semesters').get(String(second['id']));
  assert.equal(active?.['is_active'], 1, '删除当前学期后应切到剩余学期');
});

test('删除不存在的学期不报错且返回全零', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  assert.deepEqual(await deleteSemesterDeep(storage, 'sem-missing'), {
    courses: 0,
    schedules: 0,
    slots: 0,
    events: 0,
    reminders: 0,
  });
});

test('时间表可整体替换、追加与受限删除', async () => {
  const storage = createStorage();
  await seedStorage(storage);

  const replaced = await replaceTimeSlots(storage, SEMESTER_ID, [
    { periodNo: 1, startTime: '08:00', endTime: '08:45', section: 'am' },
    { periodNo: 2, startTime: '08:55', endTime: '09:40', section: 'am' },
  ]);
  assert.equal(replaced.length, 2);
  const slots = await listTimeSlots(storage, SEMESTER_ID);
  assert.deepEqual(
    slots.map((slot) => `${slot.period_no} ${slot.start_time}`),
    ['1 08:00', '2 08:55'],
  );

  const appended = await appendTimeSlot(storage, SEMESTER_ID, 45, 10);
  assert.equal(appended['period_no'], 3);
  assert.equal(appended['start_time'], '09:50');
  assert.equal(appended['end_time'], '10:35');

  // 种子数据里的排课使用第 1-2 节，删除第 1 节应被拒绝
  const blocked = await deleteTimeSlot(storage, SEMESTER_ID, 1);
  assert.equal(blocked.deleted, false);
  assert.ok(blocked.usedBy >= 1);

  // 把全部排课收敛到第 1-2 节后，第 3 节可删除
  for (const course of await listManagedCourses(storage, SEMESTER_ID)) {
    await setSchedules(storage, course.id, [
      { dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: [1, 2, 3] },
    ]);
  }
  const removed = await deleteTimeSlot(storage, SEMESTER_ID, 3);
  assert.equal(removed.deleted, true);
  assert.equal((await listTimeSlots(storage, SEMESTER_ID)).length, 2);
});

test('课程管理列表带出排课并可整体替换排课', async () => {
  const storage = createStorage();
  await seedStorage(storage);

  const list = await listManagedCourses(storage, SEMESTER_ID);
  const course = list.find((item) => item.name.length > 0);
  assert.ok(course !== undefined);
  assert.ok(course.schedules.length >= 1);
  assert.ok(course.schedules[0]?.weeks.length ?? 0 >= 1);

  const target = course.schedules[0]?.id ?? '';
  await setSchedules(storage, course.id, [
    { dayOfWeek: 3, periodStart: 5, periodEnd: 6, weeks: [1, 3, 5], room: '教三-301' },
  ]);
  const after = await listManagedCourses(storage, SEMESTER_ID);
  const updated = after.find((item) => item.id === course.id);
  assert.equal(updated?.schedules.length, 1);
  assert.equal(updated?.schedules[0]?.dayOfWeek, 3);
  assert.deepEqual(updated?.schedules[0]?.weeks, [1, 3, 5]);
  assert.equal(updated?.schedules[0]?.room, '教三-301');
  assert.equal(
    (await storage.collection<Row>('course_schedules').get(target))?.['deleted_at'] === null,
    false,
  );
});

test('可单独修改某节课次的时间', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const before = await listTimeSlots(storage, SEMESTER_ID);
  const third = before.find((slot) => slot.period_no === 3);
  assert.ok(third !== undefined, '默认时间表应有第 3 节');

  const updated = await updateTimeSlot(storage, third.id, { startTime: '10:20', endTime: '11:05' });
  assert.equal(updated['start_time'], '10:20');
  assert.equal(updated['end_time'], '11:05');
  assert.equal(updated['section'], 'am');

  const after = await listTimeSlots(storage, SEMESTER_ID);
  assert.equal(after.find((slot) => slot.period_no === 3)?.start_time, '10:20');
  assert.equal(after.find((slot) => slot.period_no === 2)?.start_time, '08:55', '其他课次不受影响');

  await assert.rejects(() => updateTimeSlot(storage, third.id, { startTime: '25:00' }), /超出范围/);
  await assert.rejects(() => updateTimeSlot(storage, third.id, { startTime: '十点' }), /HH:MM/);

  const evening = await updateTimeSlot(storage, third.id, { startTime: '19:30', endTime: '20:15' });
  assert.equal(evening['section'], 'night', '时段归属随开始时间更新');
});

test('新建学期使用固定 id 生成器便于断言', async () => {
  const storage = createStorage();
  let first = true;
  const semester = await createSemester(
    storage,
    { userId: USER_ID, name: '第一学期', startDate: START_DATE },
    {
      now: fixedClock(),
      id: () => {
        if (first) {
          first = false;
          return SEMESTER_ID;
        }
        return `slot-${Math.random().toString(16).slice(2)}`;
      },
    },
  );
  assert.equal(semester['id'], SEMESTER_ID);
});

test('setSchedules 由周次位图派生 weeks_raw', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const courses = await listManagedCourses(storage, SEMESTER_ID);
  const course = courses[0];
  assert.ok(course !== undefined);

  await setSchedules(
    storage,
    course.id,
    [{ dayOfWeek: 2, periodStart: 3, periodEnd: 4, weeks: weekRange(1, 16) }],
    { totalWeeks: 20 },
  );
  const rows = (await storage.collection<Row>('course_schedules').getAll()).filter(
    (row) => row['course_id'] === course.id && row['deleted_at'] === null,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.['weeks_raw'], describeWeeks(weeksToMask(weekRange(1, 16)), 20));
  assert.equal(rows[0]?.['weeks_raw'], '1-16周');

  await setSchedules(storage, course.id, [
    { dayOfWeek: 4, periodStart: 1, periodEnd: 2, weeks: [2, 4, 6, 8] },
  ]);
  const after = (await storage.collection<Row>('course_schedules').getAll()).filter(
    (row) => row['course_id'] === course.id && row['deleted_at'] === null,
  );
  assert.equal(after[0]?.['weeks_raw'], '2-8周(双)');
});

test('启动回填历史排课的 weeks_raw 且幂等', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const collection = storage.collection<Row>('course_schedules');
  const seeded = await collection.getAll();
  const target = seeded[0];
  assert.ok(target !== undefined);
  // 模拟历史数据：只写了位图，没有周次文本
  await collection.put({ ...target, weeks_raw: null });
  const before = await collection.getAll();
  const blanks = before.filter(
    (row) => (row['weeks_raw'] === null || row['weeks_raw'] === '') && Number(row['weeks_mask'] ?? 0) > 0,
  );
  assert.ok(blanks.length >= 1, '构造出的历史排课应缺周次文本');

  const filled = await backfillWeeksRaw(storage);
  assert.equal(filled, blanks.length);
  for (const row of blanks) {
    const after = await collection.get(String(row['id']));
    assert.equal(after?.['weeks_raw'], describeWeeks(Number(row['weeks_mask'])));
  }
  assert.equal(await storage.readMeta('weeks_raw_backfill_v1'), '1');
  assert.equal(await backfillWeeksRaw(storage), 0, '第二次调用不再改动');
});

/** 某门课当前的排课行。 */
async function aliveSchedules(storage: Storage, courseId: string): Promise<Row[]> {
  return (await storage.collection<Row>('course_schedules').getAll()).filter(
    (row) => row['course_id'] === courseId && row['deleted_at'] === null,
  );
}

test('A4 setSchedules 保存自定义上课时间', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const [course] = await listManagedCourses(storage, SEMESTER_ID);
  assert.ok(course !== undefined);
  await setSchedules(storage, course.id, [
    { dayOfWeek: 2, periodStart: 3, periodEnd: 4, weeks: [1, 2], startTime: '13:30', endTime: '15:00' },
  ]);
  const [row] = await aliveSchedules(storage, course.id);
  assert.equal(row?.['start_time'], '13:30');
  assert.equal(row?.['end_time'], '15:00');
});

test('A5 重新保存课程保留排课 id 与其上的停课、排课级提醒', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const [course] = await listManagedCourses(storage, SEMESTER_ID);
  const schedule = course?.schedules[0];
  assert.ok(course !== undefined && schedule !== undefined);
  const cancel = await createReschedule(storage, {
    userId: USER_ID,
    semesterId: SEMESTER_ID,
    refScheduleId: schedule.id,
    onDate: '2026-09-21',
    action: 'cancel',
  });
  const rule = await setReminder(storage, { userId: USER_ID, targetType: 'schedule', targetId: schedule.id });

  // 表单原样带回 id，只改了教室
  await setSchedules(storage, course.id, [{ ...schedule, room: '新教室' }]);
  const [after] = await aliveSchedules(storage, course.id);
  assert.equal(after?.['id'], schedule.id, '原地更新而非新建');
  assert.equal(after?.['room'], '新教室');
  assert.equal((await storage.collection<Row>('events').get(String(cancel['id'])))?.['deleted_at'], null);
  assert.equal((await storage.collection<Row>('reminders').get(String(rule['id'])))?.['deleted_at'], null);
});

test('A5 不带 id 时按星期与节次认回原排课；被移除的排课连同停课与提醒一起删除', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const [course] = await listManagedCourses(storage, SEMESTER_ID);
  const schedule = course?.schedules[0];
  assert.ok(course !== undefined && schedule !== undefined);

  const { id: _drop, ...withoutId } = schedule;
  await setSchedules(storage, course.id, [{ ...withoutId, weeks: [1, 2, 3] }]);
  assert.equal((await aliveSchedules(storage, course.id))[0]?.['id'], schedule.id);

  const cancel = await createReschedule(storage, {
    userId: USER_ID,
    semesterId: SEMESTER_ID,
    refScheduleId: schedule.id,
    onDate: '2026-09-21',
    action: 'cancel',
  });
  const rule = await setReminder(storage, { userId: USER_ID, targetType: 'schedule', targetId: schedule.id });
  await setSchedules(storage, course.id, [{ dayOfWeek: 6, periodStart: 7, periodEnd: 8, weeks: [1] }]);
  const rows = await aliveSchedules(storage, course.id);
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0]?.['id'], schedule.id);
  assert.notEqual((await storage.collection<Row>('events').get(String(cancel['id'])))?.['deleted_at'], null);
  assert.notEqual((await storage.collection<Row>('reminders').get(String(rule['id'])))?.['deleted_at'], null);
});

test('删除课程同时删除排课级提醒与停课记录', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const [course] = await listManagedCourses(storage, SEMESTER_ID);
  const schedule = course?.schedules[0];
  assert.ok(course !== undefined && schedule !== undefined);
  const cancel = await createReschedule(storage, {
    userId: USER_ID,
    semesterId: SEMESTER_ID,
    refScheduleId: schedule.id,
    onDate: '2026-09-21',
    action: 'cancel',
  });
  const rule = await setReminder(storage, { userId: USER_ID, targetType: 'schedule', targetId: schedule.id });
  await deleteCourse(storage, course.id);
  assert.notEqual((await storage.collection<Row>('events').get(String(cancel['id'])))?.['deleted_at'], null);
  assert.notEqual((await storage.collection<Row>('reminders').get(String(rule['id'])))?.['deleted_at'], null);
});

test('删除事件连带删除子孙事件及其提醒', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  await ensureUser(storage, USER_ID, '我', options);
  const parent = await createEvent(storage, { userId: USER_ID, type: 'todo', title: '课程设计' }, options);
  const child = await createEvent(storage, { userId: USER_ID, type: 'todo', title: '需求', parentId: String(parent['id']) }, options);
  const grandchild = await createEvent(
    storage,
    { userId: USER_ID, type: 'todo', title: '访谈', parentId: String(child['id']) },
    options,
  );
  await setReminder(storage, { userId: USER_ID, targetType: 'event', targetId: String(grandchild['id']), advanceMinutes: 5 }, options);

  await deleteEvent(storage, String(parent['id']), options);
  const events = await storage.collection<Record<string, unknown>>('events').getAll();
  assert.equal(events.length, 3);
  assert.ok(events.every((row) => (row['deleted_at'] as number) > 0));
  const reminders = await storage.collection<Record<string, unknown>>('reminders').getAll();
  assert.ok(reminders.every((row) => (row['deleted_at'] as number) > 0), '孙事件的提醒也删除');
});

test('删除学期连带删除挂在其排课上的调课（即使调课没记学期）', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const semester = await createSemester(storage, { userId: USER_ID, name: '第一学期', startDate: START_DATE }, options);
  const course = await createCourse(storage, { semesterId: String(semester['id']), name: '高等数学' }, options);
  const schedule = await createSchedule(
    storage,
    { courseId: String(course['id']), dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: weekRange(1, 16) },
    options,
  );
  const reschedule = await createReschedule(
    storage,
    {
      userId: USER_ID,
      semesterId: String(semester['id']),
      refScheduleId: String(schedule['id']),
      onDate: START_DATE,
      action: 'cancel',
    },
    options,
  );
  const events = storage.collection<Record<string, unknown>>('events');
  await events.put({ ...(await events.get(String(reschedule['id']))), semester_id: null });

  const report = await deleteSemesterDeep(storage, String(semester['id']), options);
  assert.equal(report.events, 1);
  assert.ok(((await events.get(String(reschedule['id'])))?.['deleted_at'] as number) > 0);
});

test('节次上限统一为 40', async () => {
  const storage = createStorage();
  const options = { now: fixedClock(), id: FIXED };
  const semester = await createSemester(storage, { userId: USER_ID, name: '第一学期', startDate: START_DATE }, options);
  const semesterId = String(semester['id']);
  // 从 08:00 起每 10 分钟一节：默认作息末节是 20:40，往后排不下 40 节
  const clock = (index: number): string => addMinutes('08:00', index * 10);
  await replaceTimeSlots(
    storage,
    semesterId,
    Array.from({ length: 10 }, (_, index) => ({ periodNo: index + 1, startTime: clock(index), endTime: clock(index + 1), section: 'am' as const })),
    options,
  );
  for (let index = 10; index < 40; index += 1) await appendTimeSlot(storage, semesterId, 10, 0, options);
  assert.equal((await listTimeSlots(storage, semesterId)).length, 40);
  await assert.rejects(appendTimeSlot(storage, semesterId, 10, 0, options), /40 节/);
});

/** 学期 sem-1 的节次，按节号列出起止。 */
async function slotTimes(storage: Storage): Promise<Array<[number, string, string]>> {
  return (await listTimeSlots(storage, SEMESTER_ID)).map((row): [number, string, string] => [row.period_no, row.start_time, row.end_time]);
}

async function seededStorage(): Promise<Storage> {
  const storage = createStorage();
  await seedStorage(storage);
  return storage;
}

test('整体替换节次表：有一节不对就整张拒绝，原表不动', async () => {
  const storage = await seededStorage();
  const before = await slotTimes(storage);
  const good = { periodNo: 1, startTime: '08:00', endTime: '08:45', section: 'am' as const };
  for (const bad of [
    { periodNo: 2, startTime: '23:30', endTime: '00:15', section: 'am' as const },
    { periodNo: 1, startTime: '09:00', endTime: '09:45', section: 'am' as const },
    { periodNo: 41, startTime: '09:00', endTime: '09:45', section: 'am' as const },
  ]) {
    await assert.rejects(replaceTimeSlots(storage, SEMESTER_ID, [good, bad]));
    assert.deepEqual(await slotTimes(storage), before, JSON.stringify(bad));
  }
});

test('追加节次过零点时拒绝且不写入', async () => {
  const storage = await seededStorage();
  await replaceTimeSlots(storage, SEMESTER_ID, [{ periodNo: 1, startTime: '22:40', endTime: '23:25', section: 'am' }]);
  await assert.rejects(appendTimeSlot(storage, SEMESTER_ID, 45, 10), /过零点/);
  assert.equal((await slotTimes(storage)).length, 1);
});

test('修改节次：结束不晚于开始时拒绝，只给一端时与库里的另一端比较', async () => {
  const storage = await seededStorage();
  await updateTimeSlot(storage, 'ts-3', { startTime: '10:00', endTime: '10:45' });
  const before = await storage.collection('time_slots').get('ts-3');
  for (const changes of [
    { startTime: '11:00', endTime: '10:00' },
    { startTime: '11:00', endTime: '11:00' },
    { startTime: '19:30' },
    { startTime: '10:45' },
    { endTime: '10:00' },
    { endTime: '09:30' },
    { endTime: '00:15' },
  ]) {
    await assert.rejects(updateTimeSlot(storage, 'ts-3', changes), JSON.stringify(changes));
    assert.deepEqual(await storage.collection('time_slots').get('ts-3'), before, JSON.stringify(changes));
  }
});

test('修改节次：起止一起给可以跨时段，单改一端只要先后正确也可以', async () => {
  const storage = await seededStorage();
  const evening = await updateTimeSlot(storage, 'ts-3', { startTime: '19:30', endTime: '20:15' });
  assert.equal(evening['section'], 'night');
  await updateTimeSlot(storage, 'ts-3', { startTime: '19:20' });
  await updateTimeSlot(storage, 'ts-3', { endTime: '20:05' });
  assert.deepEqual((await slotTimes(storage))[2], [3, '19:20', '20:05']);
});

test('修改节次：只改备注不校验起止时间', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const slots = storage.collection<Row>('time_slots');
  const row = await slots.get('ts-3');
  assert.ok(row !== undefined);
  // 旧版本留下的倒置时间
  await slots.put({ ...row, start_time: '19:30', end_time: '10:45' });
  const updated = await updateTimeSlot(storage, 'ts-3', { label: '大课间后' });
  assert.equal(updated['label'], '大课间后');
  assert.deepEqual((await slotTimes(storage))[2], [3, '19:30', '10:45']);
});

test('调课改到某一节后该节不能删除，撤销调课后可以', async () => {
  for (const semesterId of [SEMESTER_ID, null]) {
    const storage = await seededStorage();
    await appendTimeSlot(storage, SEMESTER_ID, 45, 10);
    const move = await createReschedule(storage, {
      userId: USER_ID,
      semesterId: SEMESTER_ID,
      refScheduleId: 's-1',
      onDate: '2026-09-14',
      action: 'move',
      newDate: '2026-09-16',
      newPeriodStart: 7,
      newPeriodEnd: 7,
    });
    await storage.collection<Row>('events').put({ ...move, semester_id: semesterId });
    assert.deepEqual(await deleteTimeSlot(storage, SEMESTER_ID, 7), { deleted: false, usedBy: 1 });
    await clearReschedules(storage, 's-1', '2026-09-14');
    assert.deepEqual(await deleteTimeSlot(storage, SEMESTER_ID, 7), { deleted: true, usedBy: 0 });
  }
});

test('实验用到的节次不能删除，删掉实验后可以', async () => {
  const storage = await seededStorage();
  await appendTimeSlot(storage, SEMESTER_ID, 45, 10);
  await storage.collection('events').put(eventRow('lab-1', 'lab', { on_date: '2026-09-17', period_start: 6, period_end: 7 }));
  assert.deepEqual(await deleteTimeSlot(storage, SEMESTER_ID, 7), { deleted: false, usedBy: 1 });
  await deleteEvent(storage, 'lab-1');
  assert.deepEqual(await deleteTimeSlot(storage, SEMESTER_ID, 7), { deleted: true, usedBy: 0 });
});

test('保存排课：没带 id 的条目不会占走别的条目按 id 指定的行', async () => {
  const storage = await seededStorage();
  const cancel = await createReschedule(storage, {
    userId: USER_ID,
    semesterId: SEMESTER_ID,
    refScheduleId: 's-1',
    onDate: '2026-09-21',
    action: 'cancel',
  });
  await setSchedules(storage, 'c-1', [
    { dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: [9, 10], room: null },
    { id: 's-1', dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: [1, 2, 3], room: null },
  ]);
  const rows = (await storage.collection<Row>('course_schedules').getAll()).filter(
    (row) => row['course_id'] === 'c-1' && row['deleted_at'] === null,
  );
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row['id'] === 's-1')?.['weeks_mask'], weeksToMask([1, 2, 3]));
  assert.equal(rows.find((row) => row['id'] !== 's-1')?.['weeks_mask'], weeksToMask([9, 10]));
  assert.equal((await storage.collection<Row>('events').get(String(cancel['id'])))?.['deleted_at'], null);
});

// ---------- 整批写入 ----------

const NEW_PERIODS = [
  { periodNo: 1, startTime: '09:00', endTime: '09:45', section: 'am' as const },
  { periodNo: 2, startTime: '09:55', endTime: '10:40', section: 'am' as const },
];

/** 在当前学期 sem-1 之外再放两个学期，另有一个用户的当前学期。 */
async function semestersFixture(): Promise<Storage> {
  const storage = await seededStorage();
  await storage.collection('users').put(userRow({ id: 'u2', nickname: '同学' }));
  await storage.collection('semesters').putMany([
    semesterRow({ id: 'sem-old', start_date: '2026-02-23', is_active: 0 }),
    semesterRow({ id: 'sem-new', start_date: '2027-02-22', is_active: 0 }),
    semesterRow({ id: 'sem-u2', user_id: 'u2', start_date: '2028-02-21' }),
  ]);
  return storage;
}

async function activeIds(storage: Storage): Promise<string[]> {
  return (await storage.collection<SemesterRow>('semesters').getAll())
    .filter((row) => row.deleted_at === null && row.is_active === 1)
    .map((row) => row.id)
    .sort();
}

for (const [name, wrap] of [['不带校验', (inner: Storage) => inner], ['带校验', validatedStorage]] as const) {
  test(`节次表写入失败时原表不动，成功时一次写完（${name}）`, async () => {
    const base = await seededStorage();
    const before = await base.collection('time_slots').getAll();
    await assert.rejects(replaceTimeSlots(wrap(trackWrites(base, ['time_slots']).storage), SEMESTER_ID, NEW_PERIODS), /写入失败/);
    assert.deepEqual(await base.collection('time_slots').getAll(), before);

    const { storage, writes } = trackWrites(base);
    await replaceTimeSlots(wrap(storage), SEMESTER_ID, NEW_PERIODS);
    assert.deepEqual(writes, [{ store: 'time_slots', rows: before.length + 2 }]);
    assert.deepEqual(await slotTimes(base), [[1, '09:00', '09:45'], [2, '09:55', '10:40']]);
  });

  test(`新建学期写入失败时当前学期不变，成功时一次写完（${name}）`, async () => {
    const base = await semestersFixture();
    const before = await base.collection('semesters').getAll();
    const input = { userId: USER_ID, name: '下一学期', startDate: '2027-09-06' };
    await assert.rejects(createSemester(wrap(trackWrites(base, ['semesters']).storage), input), /写入失败/);
    assert.deepEqual(await base.collection('semesters').getAll(), before);
    await assert.rejects(createSemester(wrap(base), { ...input, startDate: '2027/02/30' }), ValidationError);
    assert.deepEqual(await base.collection('semesters').getAll(), before);

    const { storage, writes } = trackWrites(base);
    const created = await createSemester(wrap(storage), input);
    assert.deepEqual(writes.filter((item) => item.store === 'semesters'), [{ store: 'semesters', rows: 2 }]);
    assert.deepEqual(await activeIds(base), [String(created['id']), 'sem-u2'].sort());
  });

  test(`切换当前学期：每个用户恰有一个，别的用户不动（${name}）`, async () => {
    const base = await semestersFixture();
    const semesters = base.collection<SemesterRow>('semesters');
    const others = [await semesters.get('sem-old'), await semesters.get('sem-u2')];
    const { storage, writes } = trackWrites(base);
    await activateSemester(wrap(storage), 'sem-new');
    assert.deepEqual(await activeIds(base), ['sem-new', 'sem-u2']);
    assert.deepEqual(writes, [{ store: 'semesters', rows: 2 }]);
    assert.deepEqual([await semesters.get('sem-old'), await semesters.get('sem-u2')], others);
    const changed = await semesters.get('sem-new');
    assert.equal(changed?.rev, 1);
    assert.equal(changed?.dirty, 1);

    writes.length = 0;
    await activateSemester(wrap(storage), 'sem-new');
    assert.deepEqual(writes, [], '已是当前学期时不写库');
  });

  test(`切换当前学期：写入失败、不存在或已删除时保持原样（${name}）`, async () => {
    const base = await semestersFixture();
    await base.collection('semesters').put(semesterRow({ id: 'sem-gone', is_active: 0, deleted_at: 1 }));
    const before = await base.collection('semesters').getAll();
    await assert.rejects(activateSemester(wrap(trackWrites(base, ['semesters']).storage), 'sem-new'), /写入失败/);
    await assert.rejects(activateSemester(wrap(base), 'sem-missing'), /不存在/);
    await assert.rejects(activateSemester(wrap(base), 'sem-gone'), /不存在/);
    assert.deepEqual(await base.collection('semesters').getAll(), before);
  });

  test(`保存排课：有一条不对时整批不写，写入次数不随条数增加（${name}）`, async () => {
    const base = await seededStorage();
    const before = await base.collection('course_schedules').getAll();
    const good = { dayOfWeek: 2, periodStart: 1, periodEnd: 2, weeks: [1, 2] };
    await assert.rejects(setSchedules(wrap(base), 'c-1', [good, { ...good, dayOfWeek: 8 }]), ValidationError);
    assert.deepEqual(await base.collection('course_schedules').getAll(), before);

    const { storage, writes } = trackWrites(base);
    const many = Array.from({ length: 20 }, (_, index) => ({ ...good, dayOfWeek: (index % 7) + 1, periodStart: 3 + index, periodEnd: 3 + index }));
    await setSchedules(wrap(storage), 'c-1', many);
    assert.deepEqual(writes, [{ store: 'course_schedules', rows: 20 }, { store: 'course_schedules', rows: 1 }], '写入新的，再删掉原来的一条');
    const alive = (await base.collection<Row>('course_schedules').getAll()).filter((row) => row['course_id'] === 'c-1' && row['deleted_at'] === null);
    assert.equal(alive.length, 20);
  });

  test(`删除课程与学期：写入次数不随行数增加（${name}）`, async () => {
    const countOf = async (perCourse: number, remove: (storage: Storage) => Promise<unknown>): Promise<number> => {
      const base = await semestersFixture();
      for (const courseId of ['c-1', 'c-2']) {
        const ids = Array.from({ length: perCourse }, (_, index) => `${courseId}-x${index}`);
        await base.collection('course_schedules').putMany(ids.map((id) => scheduleRow(id, courseId, [1, 2])));
        await base.collection('events').putMany(ids.map((id) => eventRow(`e-${id}`, 'reschedule', { ref_schedule_id: id, action: 'cancel', on_date: START_DATE })));
        for (const id of ids) await setReminder(base, { userId: USER_ID, targetType: 'schedule', targetId: id, advanceMinutes: 10 });
        await setReminder(base, { userId: USER_ID, targetType: 'course', targetId: courseId, advanceMinutes: 10 });
      }
      const { storage, writes } = trackWrites(base);
      await remove(wrap(storage));
      // 每张表至多写一次
      assert.equal(new Set(writes.map((item) => item.store)).size, writes.length, JSON.stringify(writes));
      return writes.length;
    };
    const dropCourse = (storage: Storage) => deleteCourse(storage, 'c-1');
    const dropSemester = (storage: Storage) => deleteSemesterDeep(storage, SEMESTER_ID);
    assert.equal(await countOf(1, dropCourse), 4);
    assert.equal(await countOf(12, dropCourse), 4);
    assert.equal(await countOf(1, dropSemester), 6);
    assert.equal(await countOf(12, dropSemester), 6);
  });

  test(`删除当前学期：换成开学最晚的一个，写入失败时仍是原来的（${name}）`, async () => {
    const base = await semestersFixture();
    const before = await base.collection('semesters').getAll();
    await assert.rejects(deleteSemesterDeep(wrap(trackWrites(base, ['semesters']).storage), SEMESTER_ID), /写入失败/);
    assert.deepEqual(await base.collection('semesters').getAll(), before);

    await deleteSemesterDeep(wrap(base), SEMESTER_ID);
    assert.deepEqual(await activeIds(base), ['sem-new', 'sem-u2']);
    await deleteSemesterDeep(wrap(base), 'sem-old');
    assert.deepEqual(await activeIds(base), ['sem-new', 'sem-u2'], '删的不是当前学期时不切换');
  });

  for (const [label, bad] of [['时区不存在', { time_zone: 'Mars/X' }], ['开学日期不存在', { start_date: '2026-02-30' }]] as const) {
    const withBad = async (isActive: 0 | 1): Promise<Storage> => {
      const base = await seededStorage();
      if (isActive === 1) await updateSemester(base, SEMESTER_ID, { is_active: 0 });
      await base.collection('semesters').put(semesterRow({ id: 'sem-bad', is_active: isActive, ...bad }));
      return base;
    };

    test(`${label}的学期可以改名、停用与重新启用（${name}）`, async () => {
      const base = await withBad(1);
      const semesters = base.collection<Row>('semesters');
      await updateSemester(wrap(base), 'sem-bad', { name: '改过的名字' });
      assert.equal((await semesters.get('sem-bad'))?.['name'], '改过的名字');
      await activateSemester(wrap(base), SEMESTER_ID);
      assert.deepEqual(await activeIds(base), [SEMESTER_ID]);
      await activateSemester(wrap(base), 'sem-bad');
      assert.deepEqual(await activeIds(base), ['sem-bad']);
      for (const [key, value] of Object.entries(bad)) assert.equal((await semesters.get('sem-bad'))?.[key], value);
    });

    test(`当前学期${label}时可以新建学期（${name}）`, async () => {
      const base = await withBad(1);
      const created = await createSemester(wrap(base), { userId: USER_ID, name: '下一学期', startDate: '2027-09-06' });
      assert.deepEqual(await activeIds(base), [String(created['id'])]);
      assert.equal((await listTimeSlots(base, String(created['id']))).length, DEFAULT_PERIODS.length);
    });

    test(`删除当前学期后换成${label}的学期，不留下删了一半的数据（${name}）`, async () => {
      const base = await withBad(0);
      await setReminder(base, { userId: USER_ID, targetType: 'course', targetId: 'c-1', advanceMinutes: 10 });
      await base.collection('events').put(eventRow('e-sem', 'todo', { semester_id: SEMESTER_ID }));
      const report = await deleteSemesterDeep(wrap(base), SEMESTER_ID);
      for (const [key, count] of Object.entries(report)) assert.ok(count > 0, key);
      assert.deepEqual(await activeIds(base), ['sem-bad']);
      assert.notEqual((await base.collection<Row>('semesters').get(SEMESTER_ID))?.['deleted_at'], null);
      for (const store of ['courses', 'course_schedules', 'time_slots', 'events', 'reminders'] as const) {
        const left = (await base.collection<Row>(store).getAll()).filter((row) => row['deleted_at'] === null);
        assert.deepEqual(left, [], store);
      }
    });
  }
}

test('删除课程不动别的课程的排课、提醒与停课', async () => {
  const storage = await seededStorage();
  await storage.collection('courses').put(courseRow('c-9', '体育'));
  await storage.collection('course_schedules').put(scheduleRow('s-9', 'c-9', [1]));
  await storage.collection('events').put(eventRow('e-9', 'reschedule', { ref_schedule_id: 's-9', action: 'cancel', on_date: START_DATE }));
  const kept = await setReminder(storage, { userId: USER_ID, targetType: 'schedule', targetId: 's-9', advanceMinutes: 10 });
  await deleteCourse(storage, 'c-1');
  for (const [store, id] of [['courses', 'c-9'], ['course_schedules', 's-9'], ['events', 'e-9'], ['reminders', String(kept['id'])]] as const) {
    assert.equal((await storage.collection<Row>(store).get(id))?.['deleted_at'], null, `${store} ${id}`);
  }
});

test('SQLite：换满 40 节的节次表与切换学期各只发一条写语句', async () => {
  const db = openNodeSqlite(':memory:');
  await migrate(db, migrations());
  const written: string[] = [];
  const storage = sqliteStorage({
    exec: (sql) => db.exec(sql),
    all: (sql, params) => db.all(sql, params),
    get: (sql, params) => db.get(sql, params),
    run: (sql, params) => {
      written.push(sql);
      return db.run(sql, params);
    },
    close: () => db.close(),
  });
  await seedStorage(storage);
  await storage.collection('semesters').put(semesterRow({ id: 'sem-new', is_active: 0 }));
  const periods = Array.from({ length: 40 }, (_, index) => ({
    periodNo: index + 1,
    startTime: addMinutes('08:00', index * 10),
    endTime: addMinutes('08:00', index * 10 + 10),
    section: 'am' as const,
  }));
  await storage.collection('time_slots').clear();
  await replaceTimeSlots(storage, SEMESTER_ID, periods);
  written.length = 0;
  await replaceTimeSlots(storage, SEMESTER_ID, periods);
  assert.equal(written.length, 1);
  await activateSemester(storage, 'sem-new');
  assert.equal(written.length, 2);
  assert.deepEqual(await activeIds(storage), ['sem-new']);
});
