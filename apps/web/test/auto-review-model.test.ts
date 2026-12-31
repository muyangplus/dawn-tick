import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoReviewId,
  deleteEvents,
  exportBackup,
  importBackup,
  manualReviewId,
  setEventDone,
  updateEvent,
  type EventRow,
  type Occurrence,
  type Storage,
} from '@dawn-tick/core';
import { createStorage, seedStorage, semesterRow } from '@dawn-tick/core/testing';
import {
  addDismissed,
  adjustAutoReviews,
  applyAdjustment,
  planAutoReviews,
  readDismissed,
  writeAutoReviews,
  type AutoReviewPlan,
  type ReviewAdjustment,
} from '../src/screens/todo-form/auto-review-model.ts';
import { appDataOf, eventRowOf, occurrenceOf } from './kit/app-data.ts';

const TIME_ZONE = 'Asia/Shanghai';
const CONTEXT = { userId: 'u1', semesterId: 'sem-1', timeZone: TIME_ZONE };
const NONE: ReviewAdjustment = { updates: [], removals: [] };

/** 上海墙钟 → UTC 毫秒，不依赖本机时区。 */
function shanghai(day: number, hour: number, minute = 0): number {
  return Date.UTC(2026, 9, day, hour - 8, minute);
}

const day = (value: number): string => `2026-10-${String(value).padStart(2, '0')}`;

/** 2026-10-13 中午：当天晚上还能排 */
const NOW = shanghai(13, 12);
const LATER = NOW + 60_000;

/** 十月某天上午九点的考试。 */
function exam(id: string, date: number, overrides: Partial<EventRow> = {}): EventRow {
  return eventRowOf({ id, type: 'exam', title: id, on_date: day(date), start_at: shanghai(date, 9), ...overrides });
}

/** 有起止钟点的日程。 */
function block(id: string, date: number, from: number, to: number): EventRow {
  return eventRowOf({ id, type: 'temp', title: id, on_date: day(date), start_at: shanghai(date, from), end_at: shanghai(date, to) });
}

function dataOf(rows: readonly EventRow[], lessons: readonly Occurrence[] = []) {
  const live = rows.filter((row) => row.deleted_at === null && row.semester_id === 'sem-1');
  return appDataOf({
    timeZone: TIME_ZONE,
    semester: semesterRow(),
    exams: live.filter((row) => row.type === 'exam' && row.start_at !== null),
    todos: live.filter((row) => row.type !== 'exam' || row.start_at === null),
    lessonsByDate: new Map(lessons.map((item) => [item.date, [item]])),
  });
}

function plan(rows: readonly EventRow[], now = NOW, dismissed: string[] = []): AutoReviewPlan[] {
  return planAutoReviews(dataOf(rows), rows, now, new Set(dismissed));
}

const planned = (rows: readonly EventRow[]): string[] => plan(rows).map((item) => item.exam.id);

async function withEvents(...rows: EventRow[]): Promise<Storage> {
  const storage = createStorage();
  await seedStorage(storage);
  await storage.collection<EventRow>('events').putMany(rows);
  return storage;
}

async function readRows(storage: Storage): Promise<EventRow[]> {
  return storage.collection<EventRow>('events').getAll();
}

/** 现存的复习：`日期 开始时间`，按开始时间排序。 */
async function slots(storage: Storage): Promise<string[]> {
  return (await readRows(storage))
    .filter((row) => row.deleted_at === null && row.id.startsWith('review_'))
    .sort((left, right) => (left.start_at ?? 0) - (right.start_at ?? 0))
    .map((row) => `${row.on_date} ${row.start_time}`);
}

/** 考试都已自动排好的库。 */
async function scheduled(...rows: EventRow[]): Promise<Storage> {
  const storage = await withEvents(...rows);
  await writeAutoReviews(storage, plan(rows), CONTEXT, NOW);
  return storage;
}

async function adjustmentOf(storage: Storage, now = LATER): Promise<ReviewAdjustment> {
  const rows = await readRows(storage);
  return adjustAutoReviews(dataOf(rows), rows, now);
}

/** 调整一次，并确认再算没有变化；返回撤销动作。 */
async function adjust(storage: Storage, now = LATER): Promise<{ adjustment: ReviewAdjustment; undo: () => Promise<void> }> {
  const adjustment = await adjustmentOf(storage, now);
  const undo = await applyAdjustment(storage, adjustment, now);
  assert.deepEqual(await adjustmentOf(storage, now), NONE, '再算一次没有变化');
  return { adjustment, undo };
}

const evenings = (...dates: number[]): string[] => dates.map((date) => `${day(date)} 19:00`);

test('只排当前学期、有日期、没完成、明天到 14 天内的考试，近的在前', () => {
  const rows = [
    exam('last', 27),
    exam('tomorrow', 14),
    exam('today', 13),
    exam('past', 12),
    exam('far', 28),
    exam('done', 20, { done: 1 }),
    exam('deleted', 20, { deleted_at: 1 }),
    exam('other-semester', 20, { semester_id: 'sem-2' }),
    exam('undated', 20, { on_date: null, start_at: null }),
    exam('untitled', 20, { title: ' ' }),
    eventRowOf({ id: 'homework', type: 'homework', title: '作业', on_date: day(20) }),
    exam('date-only', 18, { start_at: null }),
    exam('start-only', 19, { on_date: null }),
  ];
  assert.deepEqual(planned(rows), ['tomorrow', 'date-only', 'start-only', 'last']);
  assert.deepEqual(planAutoReviews(appDataOf(), rows, NOW), [], '没有学期时不排');
});

test('「今天」按数据的时区算', () => {
  const rows = [exam('x', 14, { start_at: null })];
  const midnight = shanghai(14, 0, 30);
  assert.deepEqual(plan(rows, midnight), [], '上海已是考试当天');
  const newYork = { ...dataOf(rows), timeZone: 'America/New_York' };
  assert.equal(planAutoReviews(newYork, rows, midnight).length, 1);
});

test('每场最多 6 次、每次 90 分钟、每天一次，优先晚上', () => {
  const sessions = plan([exam('x', 27)])[0]?.sessions ?? [];
  assert.equal(sessions.length, 6);
  assert.equal(new Set(sessions.map((item) => item.date)).size, 6);
  for (const item of sessions) {
    assert.deepEqual([item.startTime, item.endTime], ['19:00', '20:30']);
    assert.ok(item.date >= day(13) && item.date < day(27));
  }
  assert.deepEqual(plan([exam('x', 16)])[0]?.sessions.map((item) => item.date), [day(13), day(14), day(15)]);
});

test('避开课与已有安排', () => {
  const rows = [exam('x', 16), block('meeting', 14, 19, 21)];
  const lesson = occurrenceOf({ date: day(15), startAt: shanghai(15, 18), endAt: shanghai(15, 20) });
  const sessions = planAutoReviews(dataOf(rows, [lesson]), rows, NOW)[0]?.sessions ?? [];
  assert.deepEqual(sessions, [
    { date: day(13), startTime: '19:00', endTime: '20:30' },
    { date: day(14), startTime: '17:00', endTime: '18:30' },
    { date: day(15), startTime: '20:30', endTime: '22:00' },
  ]);
});

test('几场考试合计每天最多两次，时间不重叠；排不下的考试不出现', () => {
  const plans = plan([exam('a', 16), exam('b', 16), exam('c', 16)]);
  assert.deepEqual(plans.map((item) => item.exam.id), ['a', 'b']);
  assert.deepEqual(plans[0]?.sessions.map((item) => `${item.date} ${item.startTime}`), evenings(13, 14, 15));
  assert.deepEqual(plans[1]?.sessions.map((item) => item.startTime), ['17:00', '17:00', '17:00']);
});

test('库里已有的复习也算进每天两次，包括改过、完成与手动写入的', () => {
  const review = (id: string, title: string, overrides: Partial<EventRow> = {}): EventRow =>
    ({ ...block(id, 14, 8, 9), title, start_time: '08:00', end_time: '09:00', ...overrides });
  const rows = [
    exam('x', 15),
    review(autoReviewId('other', 1), '改过名', { updated_at: 2, done: 1 }),
    review('legacy', '复习：别的考试'),
  ];
  assert.deepEqual(plan(rows)[0]?.sessions.map((item) => item.date), [day(13)]);
});

test('排过的不再排：删光、改过都算；手动安排过的也不排', async () => {
  const storage = await scheduled(exam('x', 16));
  assert.deepEqual(await slots(storage), evenings(13, 14, 15));
  assert.deepEqual(planned(await readRows(storage)), []);
  await updateEvent(storage, autoReviewId('x', 1), { title: '自己改的' });
  await deleteEvents(storage, [1, 2, 3].map((index) => autoReviewId('x', index)));
  assert.deepEqual(planned(await readRows(storage)), []);

  assert.deepEqual(planned([exam('y', 16), eventRowOf({ id: manualReviewId('y', 'a'), title: '随便', on_date: day(14) })]), []);
});

test('旧版写入的「复习：标题」还在时不排，删掉后可以排', () => {
  const legacy = eventRowOf({ id: 'old', type: 'temp', title: '复习：高数', on_date: day(14) });
  assert.deepEqual(planned([exam('x', 16, { title: '高数' }), legacy]), []);
  assert.deepEqual(planned([exam('x', 16, { title: '高数' }), { ...legacy, deleted_at: 1 }]), ['x']);
  assert.deepEqual(planned([exam('x', 16, { title: '线代' }), legacy]), ['x']);
});

test('同名的两场考试各排各的：先排过一场不影响另一场', async () => {
  const storage = await scheduled(exam('a', 16, { title: '期末考试', subject: 'c-1' }));
  await storage.collection<EventRow>('events').put(exam('b', 20, { title: '期末考试', subject: 'c-2' }));
  assert.deepEqual(planned(await readRows(storage)), ['b']);
});

test('点过「不用」的不再排，记住的不重复且只留最近 50 场', async () => {
  const storage = createStorage();
  assert.deepEqual(await readDismissed(storage), []);
  await addDismissed(storage, ['a', 'b']);
  await addDismissed(storage, ['b', 'c']);
  assert.deepEqual(await readDismissed(storage), ['a', 'b', 'c']);
  assert.deepEqual(plan([exam('a', 16), exam('d', 16)], NOW, [...(await readDismissed(storage))]).map((item) => item.exam.id), ['d']);
  await addDismissed(storage, Array.from({ length: 50 }, (_, index) => `n-${index}`));
  const kept = await readDismissed(storage);
  assert.deepEqual([kept.length, kept[0], kept.at(-1)], [50, 'n-0', 'n-49']);
});

test('写入：id 固定、沿用课程、上课表；重复写入不成双，删掉的不写回', async () => {
  const rows = [exam('x', 16, { title: '高数', subject: 'c-1' })];
  const storage = await withEvents(...rows);
  const plans = plan(rows);
  const ids = await writeAutoReviews(storage, plans, CONTEXT, NOW);
  assert.deepEqual(ids, [1, 2, 3].map((index) => autoReviewId('x', index)));
  const row = (await readRows(storage)).find((item) => item.id === ids[1]);
  assert.deepEqual(
    [row?.type, row?.title, row?.subject, row?.on_date, row?.start_at, row?.end_at, row?.due_at, row?.show_in_timetable],
    ['todo', '复习：高数', 'c-1', day(14), shanghai(14, 19), shanghai(14, 20, 30), shanghai(14, 20, 30), 1],
  );
  assert.deepEqual([row?.created_at, row?.updated_at], [NOW, NOW]);

  await deleteEvents(storage, [autoReviewId('x', 1)]);
  assert.deepEqual(await writeAutoReviews(storage, plans, CONTEXT, LATER), []);
  assert.deepEqual(await slots(storage), evenings(14, 15));
});

test('两台设备各排一次，合并后不成双，也没有要调整的', async () => {
  const phone = await scheduled(exam('x', 20));
  const laptop = await withEvents(exam('x', 20));
  await writeAutoReviews(laptop, plan(await readRows(laptop), LATER), CONTEXT, LATER);
  const before = await slots(phone);
  await importBackup(phone, await exportBackup(laptop), { mode: 'merge' });
  assert.deepEqual(await slots(phone), before);
  assert.deepEqual(await adjustmentOf(phone, LATER), NONE);
});

test('写入时已经开始的时段跳过', async () => {
  const rows = [exam('x', 16)];
  const storage = await withEvents(...rows);
  await writeAutoReviews(storage, plan(rows), CONTEXT, shanghai(13, 19));
  assert.deepEqual(await slots(storage), evenings(14, 15));
});

test('刚排好时没有要调整的', async () => {
  const storage = await scheduled(exam('a', 16), exam('b', 27), exam('c', 20));
  assert.deepEqual(await adjustmentOf(storage), NONE);
  assert.deepEqual(adjustAutoReviews(appDataOf(), await readRows(storage), LATER), NONE, '没有学期时不动');
});

test('撞上新安排：只挪那一次，挪到当天别的空档，之后仍算没动过', async () => {
  const storage = await scheduled(exam('x', 16));
  await storage.collection<EventRow>('events').put(block('meeting', 14, 19, 20));
  const { adjustment } = await adjust(storage);
  assert.deepEqual(adjustment.updates.map((item) => [item.id, item.moved]), [[autoReviewId('x', 2), true]]);
  // 离 19:00 最近的空档：20:30 起
  assert.deepEqual(await slots(storage), [`${day(13)} 19:00`, `${day(14)} 20:30`, `${day(15)} 19:00`]);

  await storage.collection<EventRow>('events').put(block('party', 14, 20, 22));
  await adjust(storage, LATER + 1);
  assert.deepEqual(await slots(storage), [`${day(13)} 19:00`, `${day(14)} 17:00`, `${day(15)} 19:00`]);
});

test('撞上新安排又没有别的空档时留在原处', async () => {
  const storage = await scheduled(exam('x', 14));
  await storage.collection<EventRow>('events').put(block('busy', 13, 12, 22));
  assert.deepEqual((await adjust(storage)).adjustment, NONE);
  assert.deepEqual(await slots(storage), evenings(13));
});

test('考试提前：落在考试当天及以后的挪到考前，挪不下的删掉', async () => {
  const storage = await scheduled(exam('x', 27));
  assert.equal((await slots(storage)).length, 6);
  await updateEvent(storage, 'x', { on_date: day(17), start_at: shanghai(17, 9) });
  const { adjustment, undo } = await adjust(storage);
  // 考前只有四天，每天最多一次
  assert.deepEqual(await slots(storage), evenings(13, 14, 15, 16));
  assert.equal(adjustment.removals.length, 2);

  await undo();
  assert.equal((await slots(storage)).length, 6, '撤销后恢复');
  assert.deepEqual((await adjustmentOf(storage)).removals, [], '恢复的不再删');
});

test('考试推迟：最后一次离考试超过 3 天才重新分布', async () => {
  const storage = await scheduled(exam('x', 16));
  await updateEvent(storage, 'x', { on_date: day(18), start_at: shanghai(18, 9) });
  assert.deepEqual((await adjust(storage)).adjustment, NONE, '相差 3 天');

  await updateEvent(storage, 'x', { on_date: day(22), start_at: shanghai(22, 9) });
  const { adjustment } = await adjust(storage);
  assert.deepEqual(adjustment.removals, []);
  assert.deepEqual(await slots(storage), evenings(15, 18, 21));
});

test('考试推迟但后面没有空档：保持原样', async () => {
  const storage = await scheduled(exam('x', 15));
  const before = await slots(storage);
  await storage.collection<EventRow>('events').putMany([15, 16, 17, 18, 19].map((date) => block(`busy-${date}`, date, 8, 22)));
  await updateEvent(storage, 'x', { on_date: day(20), start_at: shanghai(20, 9) });
  assert.deepEqual((await adjust(storage)).adjustment, NONE);
  assert.deepEqual(await slots(storage), before);
});

test('考试改名、换课程：复习跟着变，时间不动', async () => {
  const storage = await scheduled(exam('x', 16, { title: '高数' }));
  const before = await slots(storage);
  const read = async () =>
    (await readRows(storage))
      .filter((row) => row.id.startsWith('review_'))
      .map((row) => [row.type, row.title, row.subject, row.due_at === row.end_at]);

  await updateEvent(storage, 'x', { title: '高数期末', subject: 'c-1' });
  const { adjustment } = await adjust(storage);
  assert.ok(adjustment.updates.every((item) => !item.moved));
  assert.deepEqual(await read(), Array(3).fill(['todo', '复习：高数期末', 'c-1', true]));

  await updateEvent(storage, 'x', { subject: null });
  await adjust(storage, LATER + 1);
  assert.deepEqual(await read(), Array(3).fill(['temp', '复习：高数期末', null, false]));
  assert.deepEqual(await slots(storage), before);
});

test('考试没了：没动过的复习删掉', async () => {
  const storage = await scheduled(exam('x', 16));
  // 从别的设备同步来的删除：只有考试那一行
  await storage.collection<EventRow>('events').put(exam('x', 16, { deleted_at: LATER, updated_at: LATER }));
  assert.equal((await adjust(storage)).adjustment.removals.length, 3);
  assert.deepEqual(await slots(storage), []);
});

test('考试勾选完成后复习原样保留', async () => {
  const storage = await scheduled(exam('x', 16));
  await setEventDone(storage, 'x', true);
  await storage.collection<EventRow>('events').put(block('meeting', 14, 19, 20));
  assert.deepEqual(await adjustmentOf(storage), NONE);
  assert.deepEqual(await slots(storage), evenings(13, 14, 15));
});

test('改过、完成、已开始与手动写入的都不动', async () => {
  const storage = await scheduled(exam('x', 17));
  const manual = manualReviewId('x', 'a');
  await updateEvent(storage, autoReviewId('x', 2), { note: '第三章' });
  await setEventDone(storage, autoReviewId('x', 3), true);
  await storage.collection<EventRow>('events').put({ ...block(manual, 16, 8, 9), start_time: '08:00', end_time: '09:00' });
  const before = await slots(storage);
  await storage.collection<EventRow>('events').putMany([13, 14, 15].map((date) => block(`busy-${date}`, date, 18, 22)));
  await updateEvent(storage, 'x', { title: '改名' });
  // 13 日那次 19:00 已经开始，只剩第 4 次能动
  const { adjustment } = await adjust(storage, shanghai(13, 19, 5));
  assert.deepEqual(adjustment.updates.map((item) => [item.id, item.moved]), [[autoReviewId('x', 4), false]]);
  assert.deepEqual(await slots(storage), before);
});

test('撤销调整：回到原来的时间，之后不再挪动', async () => {
  const storage = await scheduled(exam('x', 16));
  await storage.collection<EventRow>('events').put(block('meeting', 14, 19, 20));
  const { undo } = await adjust(storage);
  assert.notDeepEqual(await slots(storage), evenings(13, 14, 15));
  await undo();
  assert.deepEqual(await slots(storage), evenings(13, 14, 15));
  assert.deepEqual(await adjustmentOf(storage), NONE);
});

test('用户把靠后的复习提前：考试没推迟，其余的不重新分布', async () => {
  const storage = await scheduled(exam('x', 27));
  const rows = (await readRows(storage)).filter((row) => row.id.startsWith('review_'));
  for (const [row, date] of [[rows.at(-1), 14], [rows.at(-2), 16]] as const) {
    await updateEvent(storage, String(row?.id), {
      on_date: day(date),
      start_at: shanghai(date, 8),
      end_at: shanghai(date, 9),
      start_time: '08:00',
      end_time: '09:00',
    });
  }
  assert.deepEqual(await adjustmentOf(storage), NONE);
});

test('几场考试一起调整后仍每天最多两次、同一场每天一次', async () => {
  const storage = await scheduled(exam('a', 27), exam('b', 26), exam('c', 25));
  await updateEvent(storage, 'a', { on_date: day(19), start_at: shanghai(19, 9) });
  await updateEvent(storage, 'b', { on_date: day(20), start_at: shanghai(20, 9) });
  await adjust(storage);
  const live = (await readRows(storage)).filter((row) => row.deleted_at === null && row.id.startsWith('review_'));
  for (const date of new Set(live.map((row) => row.on_date))) {
    const list = live.filter((row) => row.on_date === date);
    assert.ok(list.length <= 2, `${date} 有 ${list.length} 次`);
    assert.equal(new Set(list.map((row) => row.title)).size, list.length, `${date} 同一场排了多次`);
  }
  for (const row of live) {
    if (row.title === '复习：a') assert.ok(String(row.on_date) < day(19));
    if (row.title === '复习：b') assert.ok(String(row.on_date) < day(20));
  }
});
