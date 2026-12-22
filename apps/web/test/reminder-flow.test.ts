import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  addDays,
  computeReminders,
  createCourse,
  createEvent,
  createSchedule,
  createSemester,
  dayOfWeek,
  formatDate,
  loadReminderData,
  setEventDone,
  setReminder,
  setReminders,
  updateEvent,
  validatedStorage,
  weekOfDate,
  weekStart,
  type QuietHours,
  weeksToMask,
  type Storage,
} from '@dawn-tick/core';
import { countReads } from '@dawn-tick/core/testing';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { collect } from '../src/reminder-collect.ts';
import { beforeEach } from 'node:test';
import { freezeDate } from './kit/clock.ts';

// 依赖“今天”与“下一节课”的断言统一用固定时刻，避免跨午夜、跨周与时段抖动
beforeEach((t) => freezeDate(t));

const USER_ID = 'u1';
const TIME_ZONE = 'Asia/Shanghai';

async function open(name: string): Promise<Storage> {
  return validatedStorage(await openIndexedDbStorage(name));
}

async function seedTodayLesson(storage: Storage): Promise<void> {
  const today = formatDate(Date.now(), TIME_ZONE);
  const start = weekStart(today);
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '测试学期',
    startDate: start,
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });
  const course = await createCourse(storage, {
    semesterId: String(semester['id']),
    name: '高等数学',
    location: '教三-201',
  });
  await createSchedule(storage, {
    courseId: String(course['id']),
    dayOfWeek: dayOfWeek(today),
    periodStart: 1,
    periodEnd: 2,
    weeks: Array.from({ length: 20 }, (_, index) => index + 1),
  });
  return undefined;
}

async function remindersFor(storage: Storage): Promise<ReturnType<typeof computeReminders>> {
  const semester = await storage.collection<Record<string, unknown>>('semesters').getAll();
  const semesterId = String(semester[0]?.['id']);
  const today = formatDate(Date.now(), TIME_ZONE);
  const data = await loadReminderData(storage, semesterId, today, addDays(today, 7));
  assert.ok(data !== undefined);
  return computeReminders({
    occurrences: data.occurrences,
    reminders: data.reminders,
    events: data.events,
    dayKinds: data.dayKinds,
    timeZone: data.timeZone,
    now: Date.now(),
    horizonMs: 8 * 24 * 60 * 60 * 1000,
  });
}

test('未设置提醒时没有待触发提醒', async () => {
  const storage = await open('reminder-none');
  await seedTodayLesson(storage);
  const items = await remindersFor(storage);
  assert.equal(items.filter((item) => item.startsAt > Date.now()).length, 0);
});

test('通过接口设置提醒后能算出待触发提醒', async () => {
  const storage = await open('reminder-set');
  await seedTodayLesson(storage);
  const courses = await storage.collection<Record<string, unknown>>('courses').getAll();
  const courseId = String(courses[0]?.['id']);

  await setReminder(storage, {
    userId: USER_ID,
    targetType: 'course',
    targetId: courseId,
    advanceMinutes: 15,
    skipHolidays: true,
    snoozeMinutes: 5,
  });

  const items = await remindersFor(storage);
  const upcoming = items.filter((item) => item.startsAt > Date.now());
  assert.ok(upcoming.length >= 1, '本周同一节次应产生提醒');
  const first = upcoming[0];
  assert.equal(first?.advanceMinutes, 15);
  assert.equal(first?.snoozeMinutes, 5);
  assert.equal(first?.startsAt - (first?.triggerAt ?? 0), 15 * 60_000);
});

test('重复设置同一目标只保留一条提醒', async () => {
  const storage = await open('reminder-cover');
  await seedTodayLesson(storage);
  const courses = await storage.collection<Record<string, unknown>>('courses').getAll();
  const courseId = String(courses[0]?.['id']);

  await setReminder(storage, { userId: USER_ID, targetType: 'course', targetId: courseId, advanceMinutes: 5 });
  await setReminder(storage, { userId: USER_ID, targetType: 'course', targetId: courseId, advanceMinutes: 30 });

  const rows = await storage.collection<Record<string, unknown>>('reminders').getAll();
  const active = rows.filter((row) => row['deleted_at'] === null);
  assert.equal(active.length, 1);
  assert.equal(active[0]?.['advance_minutes'], 30);
});

test('默认设置仍可用于提醒计算', async () => {
  const storage = await open('reminder-defaults');
  await seedTodayLesson(storage);
  const items = await remindersFor(storage);
  assert.ok(Array.isArray(items));
  assert.equal(DEFAULT_SETTINGS.timeZone, TIME_ZONE);
});

test('已完成的日程不再进入投递队列', async () => {
  const storage = await open('reminder-done');
  await seedTodayLesson(storage);
  const semesters = await storage.collection<Record<string, unknown>>('semesters').getAll();
  const semesterId = String(semesters[0]?.['id']);
  const today = formatDate(Date.now(), TIME_ZONE);
  const exam = await createEvent(storage, {
    userId: USER_ID,
    semesterId,
    type: 'exam',
    title: '期末模拟考',
    onDate: today,
    startAt: Date.now() + 2 * 60 * 60 * 1000,
  });
  await setReminder(storage, {
    userId: USER_ID,
    targetType: 'event',
    targetId: String(exam['id']),
    advanceMinutes: 30,
    skipHolidays: true,
  });

  const before = await collect(storage, semesterId, TIME_ZONE, { enabled: false, minutes: 10 });
  const hit = before.find((item) => item.targetId === String(exam['id']));
  assert.ok(hit !== undefined, '未完成的考试应在投递队列里');
  assert.equal(hit?.kind, 'exam');

  await updateEvent(storage, String(exam['id']), { done: 1 });
  const after = await collect(storage, semesterId, TIME_ZONE, { enabled: false, minutes: 10 });
  assert.equal(
    after.some((item) => item.targetId === String(exam['id'])),
    false,
    '已完成条目不应再次提醒',
  );
});

test('重复作业只有完成的那一周不进投递队列', async () => {
  const storage = await open('reminder-weekly-done');
  await seedTodayLesson(storage);
  const semesters = await storage.collection<Record<string, unknown>>('semesters').getAll();
  const semesterId = String(semesters[0]?.['id']);
  // 学期从 2026-10-12 起，现在是周二 10:30
  const due = Date.UTC(2026, 9, 14, 12, 0);
  const homework = await createEvent(storage, {
    userId: USER_ID, semesterId, type: 'homework', title: '周报', onDate: '2026-10-14', startAt: due, dueAt: due,
    weeksMask: weeksToMask([1, 2]), asDayOfWeek: 3,
  });
  const id = String(homework['id']);
  await setReminder(storage, { userId: USER_ID, targetType: 'event', targetId: id, advanceMinutes: 30 });
  const dates = async (): Promise<string[]> =>
    (await collect(storage, semesterId, TIME_ZONE, { enabled: false, minutes: 10 }))
      .filter((item) => item.targetId === id)
      .map((item) => formatDate(item.startsAt, TIME_ZONE));
  assert.deepEqual(await dates(), ['2026-10-14', '2026-10-21']);
  await setEventDone(storage, id, true, '2026-10-14');
  assert.deepEqual(await dates(), ['2026-10-21']);
  await setEventDone(storage, id, true, '2026-10-21');
  assert.deepEqual(await dates(), []);
});

test('连续扫描不重复读库，写库后立即反映新数据', async () => {
  const { storage: raw, reads } = countReads(await openIndexedDbStorage('reminder-reuse'));
  const storage = validatedStorage(raw);
  await seedTodayLesson(storage);
  const semesters = await storage.collection<Record<string, unknown>>('semesters').getAll();
  const semesterId = String(semesters[0]?.['id']);
  const scan = () => collect(storage, semesterId, TIME_ZONE, { enabled: true, minutes: 10 });

  const first = await scan();
  assert.ok(first.length > 0);
  await storage.writeMeta('log_entries', '[]');
  reads.length = 0;
  assert.deepEqual(await scan(), first);
  assert.deepEqual(reads, []);

  const courses = await storage.collection<Record<string, unknown>>('courses').getAll();
  await setReminder(storage, { userId: USER_ID, targetType: 'course', targetId: String(courses[0]?.['id']), advanceMinutes: 25 });
  const changed = await scan();
  assert.ok(changed.length > 0);
  assert.ok(changed.every((item) => item.startsAt - item.triggerAt === 25 * 60_000), '提醒规则的改动立即生效');
});

test('同一条目的多次提醒各自投递，通知 id 不相同', async () => {
  const storage = await open('reminder-several');
  await seedTodayLesson(storage);
  const semesters = await storage.collection<Record<string, unknown>>('semesters').getAll();
  const semesterId = String(semesters[0]?.['id']);
  const startAt = Date.now() + 3 * 24 * 60 * 60_000;
  const exam = await createEvent(storage, {
    userId: USER_ID,
    semesterId,
    type: 'exam',
    title: '期末',
    onDate: formatDate(startAt, TIME_ZONE),
    startAt,
  });
  await setReminders(storage, { userId: USER_ID, targetType: 'event', targetId: String(exam['id']), advances: [30, 1440, 2880] });
  const items = await collect(storage, semesterId, TIME_ZONE, { enabled: false, minutes: 10 });
  assert.deepEqual(items.map((item) => (item.startsAt - item.triggerAt) / 60_000), [2880, 1440, 30]);
  assert.equal(new Set(items.map((item) => item.key)).size, 3);
  assert.equal(new Set(items.map((item) => item.notificationId)).size, 3);
});

/** 今天（周二）有第 1 节课的库；`collect` 从 `now` 起扫描，只取每晚预告。 */
async function previewFixture(name: string) {
  const storage = await open(name);
  await seedTodayLesson(storage);
  const semesterId = String((await storage.collection<Record<string, unknown>>('semesters').getAll())[0]?.['id']);
  const scan = (now: string, time: string | undefined, extra: { since?: string; quietHours?: QuietHours } = {}) =>
    collect(
      storage,
      semesterId,
      TIME_ZONE,
      {
        enabled: false,
        minutes: 10,
        ...(time === undefined ? {} : { nightlyPreviewTime: time }),
        ...(extra.quietHours === undefined ? {} : { quietHours: extra.quietHours }),
      },
      { now: at(now), ...(extra.since === undefined ? {} : { since: at(extra.since) }) },
    );
  return { storage, semesterId, scan };
}

const at = (local: string): number => Date.parse(`${local}+08:00`);

test('每晚预告：只在第二天有安排的晚上发，没开时不发', async () => {
  const { scan } = await previewFixture('preview-days');
  assert.deepEqual(await scan('2026-10-13T10:30:00', undefined), []);
  const items = await scan('2026-10-13T10:30:00', '21:00');
  // 只有周二有课：前瞻 14 天内是 19 日与 26 日两个周一晚上
  assert.deepEqual(items.map((item) => item.triggerAt), [at('2026-10-19T21:00:00'), at('2026-10-26T21:00:00')]);
  const [first] = items;
  assert.ok(first !== undefined);
  assert.deepEqual([first.kind, first.targetId, first.occurrence, first.startsAt], ['preview', '', null, first.triggerAt]);
  assert.equal(first.title, '明天（周二）的安排');
  assert.equal(first.detail, '1 节课，第一节 08:00 高等数学 · 教三-201');
  assert.equal(new Set(items.map((item) => item.notificationId)).size, 2);
});

test('每晚预告：内容没变 key 不变，变了就换 key', async () => {
  const { storage, semesterId, scan } = await previewFixture('preview-key');
  const evening = async () => (await scan('2026-10-19T12:00:00', '21:00')).find((item) => item.triggerAt === at('2026-10-19T21:00:00'));
  const before = await evening();
  assert.equal((await evening())?.key, before?.key);
  await createEvent(storage, {
    userId: USER_ID,
    semesterId,
    type: 'exam',
    title: '期中',
    onDate: '2026-10-20',
    startAt: at('2026-10-20T14:00:00'),
  });
  const after = await evening();
  assert.match(after?.detail ?? '', /考试 1 场：14:00 期中/);
  assert.notEqual(after?.key, before?.key);
  assert.notEqual(after?.notificationId, before?.notificationId);
});

test('每晚预告：不受勿扰影响，与提醒一起按时刻排', async () => {
  const { storage, semesterId, scan } = await previewFixture('preview-quiet');
  const exam = await createEvent(storage, {
    userId: USER_ID,
    semesterId,
    type: 'exam',
    title: '期中',
    onDate: '2026-10-14',
    startAt: at('2026-10-14T09:00:00'),
  });
  await setReminders(storage, { userId: USER_ID, targetType: 'event', targetId: String(exam['id']), advances: [30, 660, 1080] });
  const quietHours: QuietHours = { enabled: true, mode: 'skip', rules: [{ days: [1, 2, 3, 4, 5, 6, 7], start: '20:30', end: '07:00' }] };
  const items = (await scan('2026-10-13T10:30:00', '21:00', { quietHours })).filter((item) => item.triggerAt < at('2026-10-15T00:00:00'));
  assert.deepEqual(
    items.map((item) => [item.kind, item.triggerAt]),
    [
      ['exam', at('2026-10-13T15:00:00')],
      ['preview', at('2026-10-13T21:00:00')],
      ['exam', at('2026-10-14T08:30:00')],
    ],
  );
});

test('每晚预告：临近零点的过了零点仍补投，内容还是当天', async () => {
  const { scan } = await previewFixture('preview-midnight');
  const now = '2026-10-20T00:00:10';
  const trigger = at('2026-10-19T23:59:00');
  const hit = async (since?: string) =>
    (await scan(now, '23:59', since === undefined ? {} : { since })).filter((item) => item.triggerAt === trigger);
  const [item] = await hit('2026-10-19T23:58:50');
  assert.equal(item?.title, '明天（周二）的安排');
  assert.deepEqual(await hit('2026-10-19T23:59:00'), [], '上一轮恰在到点时刻扫描过');
  assert.deepEqual(await hit(), [], '不补投时只看还没到点的');
});
