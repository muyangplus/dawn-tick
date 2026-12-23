import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteEvent,
  deleteEvents,
  moveEvents,
  restoreRemoved,
  saveEventSteps,
  setEventDone,
  setEventsDone,
  setReminders,
  type RemovedRow,
} from '../src/mutations.ts';
import type { Storage } from '../src/storage.ts';
import { dateWallClockToEpoch, formatDate, formatTime } from '../src/time.ts';
import type { EventRow } from '../src/types.ts';
import { ValidationError, validatedStorage } from '../src/validation.ts';
import { weeksToMask } from '../src/weeks.ts';
import { NOW, SEMESTER_ID, TIME_ZONE, USER_ID, createStorage, eventRow, seedStorage } from './kit/index.ts';

type Row = Record<string, unknown>;

const LATER = NOW + 1000;
const NEW_YORK = 'America/New_York';
const at = (now: number) => ({ now: () => now });
const clock = (date: string, time: string, zone = TIME_ZONE): number => dateWallClockToEpoch(date, time, zone);
const mask = (...weeks: number[]): number => weeksToMask(weeks);

/** 每周四 20:00 交的作业，第 1、2、4 周；第 1 周从 2026-09-07（周一）起。 */
function weekly(id: string, overrides: Partial<EventRow> = {}): EventRow {
  return eventRow(id, 'homework', {
    on_date: '2026-09-10',
    start_at: clock('2026-09-10', '20:00'),
    due_at: clock('2026-09-10', '20:00'),
    weeks_mask: mask(1, 2, 4),
    as_day_of_week: 4,
    done_mask: 0,
    ...overrides,
  });
}

/** 每天 07:00 到 07:30 的日程，2026-09-10 到 09-13，跳过 12 日。 */
function daily(id: string, overrides: Partial<EventRow> = {}): EventRow {
  return eventRow(id, 'todo', {
    on_date: '2026-09-10',
    start_at: clock('2026-09-10', '07:00'),
    end_at: clock('2026-09-10', '07:30'),
    repeat_freq: 'day',
    repeat_until: '2026-09-13',
    done_dates: '',
    skip_dates: '2026-09-12',
    ...overrides,
  });
}

async function withEvents(...rows: EventRow[]): Promise<Storage> {
  const storage = createStorage();
  await seedStorage(storage);
  await storage.collection<EventRow>('events').putMany(rows.map((row) => ({ done_mask: 0, ...row })));
  return storage;
}

async function read(storage: Storage, id: string): Promise<EventRow> {
  const row = await storage.collection<EventRow>('events').get(id);
  assert.ok(row, `${id} 应当在库里`);
  return row;
}

/** 事件与提醒两张表的全部行，按 id 排序。 */
async function dump(storage: Storage): Promise<Row[]> {
  const rows = [
    ...(await storage.collection<Row>('events').getAll()),
    ...(await storage.collection<Row>('reminders').getAll()),
  ];
  return rows.map((row) => ({ ...row })).sort((left, right) => (String(left['id']) < String(right['id']) ? -1 : 1));
}

const bookkeeping = (row: EventRow): unknown[] => [row.updated_at, row.rev, row.dirty];
const localTime = (epoch: number | null, zone: string): string | null =>
  epoch === null ? null : `${formatDate(epoch, zone)} ${formatTime(epoch, zone)}`;

test('一起完成：普通条目整条完成，重复条目只记选中的那一周', async () => {
  const storage = await withEvents(eventRow('a', 'todo'), eventRow('b', 'exam'), weekly('hw'), eventRow('other', 'todo'));
  const count = await setEventsDone(
    storage,
    [{ id: 'a', date: null }, { id: 'b', date: '2026-09-10' }, { id: 'hw', date: '2026-09-17' }],
    true,
    at(LATER),
  );
  assert.equal(count, 3);
  assert.deepEqual([(await read(storage, 'a')).done, (await read(storage, 'b')).done], [1, 1]);
  const hw = await read(storage, 'hw');
  assert.deepEqual([hw.done, hw.done_mask], [0, mask(2)]);
  assert.equal((await read(storage, 'other')).done, 0);
});

test('同一重复条目选多周：各周都记上，只算改动一行，选满后整条完成', async () => {
  const storage = await withEvents(weekly('hw'));
  const pick = (date: string) => ({ id: 'hw', date });
  assert.equal(await setEventsDone(storage, [pick('2026-09-10'), pick('2026-10-01')], true, at(LATER)), 1);
  const partial = await read(storage, 'hw');
  assert.deepEqual([partial.done, partial.done_mask, partial.rev], [0, mask(1, 4), 1]);

  assert.equal(await setEventsDone(storage, [pick('2026-09-17')], true, at(LATER)), 1);
  const full = await read(storage, 'hw');
  assert.deepEqual([full.done, full.done_mask], [1, mask(1, 2, 4)]);
});

test('取消完成：重复条目只清选中的几周，旧数据只有 done 的也一样', async () => {
  const storage = await withEvents(
    eventRow('a', 'todo', { done: 1 }),
    weekly('hw', { done: 1, done_mask: mask(1, 2, 4) }),
    weekly('legacy', { done: 1, done_mask: 0 }),
  );
  await setEventsDone(
    storage,
    [
      { id: 'a', date: null },
      { id: 'hw', date: '2026-09-10' },
      { id: 'hw', date: '2026-09-17' },
      { id: 'legacy', date: '2026-10-01' },
    ],
    false,
    at(LATER),
  );
  assert.equal((await read(storage, 'a')).done, 0);
  const hw = await read(storage, 'hw');
  assert.deepEqual([hw.done, hw.done_mask], [0, mask(4)]);
  const legacy = await read(storage, 'legacy');
  assert.deepEqual([legacy.done, legacy.done_mask], [0, mask(1, 2)]);
});

test('批量完成与逐条完成的结果一致，没有学期的重复条目整条完成', async () => {
  const rows = (): EventRow[] => [eventRow('a', 'todo'), weekly('hw'), weekly('free', { semester_id: null })];
  const picks = [
    { id: 'a', date: null },
    { id: 'hw', date: '2026-09-17' },
    { id: 'free', date: '2026-09-17' },
  ];
  const batch = await withEvents(...rows());
  await setEventsDone(batch, picks, true, at(LATER));
  const single = await withEvents(...rows());
  for (const pick of picks) await setEventDone(single, pick.id, true, pick.date, at(LATER));
  assert.deepEqual(await dump(batch), await dump(single));
  assert.equal((await read(batch, 'free')).done, 1);
});

test('已删或不存在的条目跳过，空列表不写', async () => {
  const storage = await withEvents(
    eventRow('live', 'todo', { on_date: '2026-09-10' }),
    eventRow('gone', 'todo', { on_date: '2026-09-10', deleted_at: NOW }),
  );
  const gone = await read(storage, 'gone');
  const ids = ['live', 'gone', 'missing'];
  assert.equal(await setEventsDone(storage, ids.map((id) => ({ id, date: null })), true, at(LATER)), 1);
  assert.equal(await moveEvents(storage, ids, { days: 1 }, TIME_ZONE, at(LATER)), 1);
  assert.deepEqual(await read(storage, 'gone'), gone);

  const before = await dump(storage);
  assert.equal(await setEventsDone(storage, [], true, at(LATER)), 0);
  assert.equal(await moveEvents(storage, [], { days: 1 }, TIME_ZONE, at(LATER)), 0);
  await deleteEvents(storage, ['gone', 'missing'], at(LATER));
  await deleteEvents(storage, [], at(LATER));
  assert.deepEqual(await dump(storage), before);
});

test('改期：待办、作业、考试各自的时间列一起移动，钟点不变，空的仍为空', async () => {
  const rows = [
    eventRow('todo', 'todo', {
      on_date: '2026-09-30',
      start_at: clock('2026-09-30', '23:00'),
      end_at: clock('2026-10-01', '01:00'),
    }),
    eventRow('homework', 'homework', { on_date: '2026-09-30', due_at: clock('2026-09-30', '23:59') }),
    eventRow('exam', 'exam', {
      start_at: clock('2026-09-30', '00:10'),
      end_at: clock('2026-09-30', '02:00'),
      seat_no: '12',
    }),
  ];
  const times = async (storage: Storage): Promise<unknown[][]> =>
    Promise.all(
      rows.map(async ({ id }) => {
        const row = await read(storage, id);
        return [row.on_date, ...[row.start_at, row.end_at, row.due_at].map((epoch) => localTime(epoch, TIME_ZONE))];
      }),
    );
  const ids = rows.map((row) => row.id);

  const postponed = await withEvents(...rows);
  assert.equal(await moveEvents(postponed, ids, { days: 1 }, TIME_ZONE, at(LATER)), 3);
  assert.deepEqual(await times(postponed), [
    ['2026-10-01', '2026-10-01 23:00', '2026-10-02 01:00', null],
    ['2026-10-01', null, null, '2026-10-01 23:59'],
    ['2026-10-01', '2026-10-01 00:10', '2026-10-01 02:00', null],
  ]);
  assert.equal((await read(postponed, 'exam')).seat_no, '12');

  const together = await withEvents(...rows);
  assert.equal(await moveEvents(together, ids, { date: '2026-09-20' }, TIME_ZONE, at(LATER)), 3);
  assert.deepEqual(await times(together), [
    ['2026-09-20', '2026-09-20 23:00', '2026-09-21 01:00', null],
    ['2026-09-20', null, null, '2026-09-20 23:59'],
    ['2026-09-20', '2026-09-20 00:10', '2026-09-20 02:00', null],
  ]);
});

test('改期：实验只换日期，节次与自定义时间不变', async () => {
  const storage = await withEvents(
    eventRow('lab', 'lab', { on_date: '2026-09-10', period_start: 3, period_end: 4, start_time: '10:00', end_time: '11:30' }),
  );
  await moveEvents(storage, ['lab'], { days: 7 }, TIME_ZONE, at(LATER));
  const lab = await read(storage, 'lab');
  assert.deepEqual(
    [lab.on_date, lab.period_start, lab.period_end, lab.start_time, lab.end_time, lab.start_at],
    ['2026-09-17', 3, 4, '10:00', '11:30', null],
  );
});

test('改期跨夏令时：当地钟点不变', async () => {
  const row = (id: string, date: string): EventRow =>
    eventRow(id, 'homework', {
      on_date: date,
      start_at: clock(date, '20:00', NEW_YORK),
      due_at: clock(date, '20:00', NEW_YORK),
    });
  // 2026-11-01 回拨，2026-03-08 拨快
  const autumn = row('autumn', '2026-10-29');
  const spring = row('spring', '2026-03-05');
  const storage = await withEvents(autumn, spring);
  await moveEvents(storage, ['autumn', 'spring'], { days: 7 }, NEW_YORK, at(LATER));
  const moved = [await read(storage, 'autumn'), await read(storage, 'spring')];
  assert.deepEqual(moved.map((item) => localTime(item.due_at, NEW_YORK)), ['2026-11-05 20:00', '2026-03-12 20:00']);
  assert.deepEqual(moved.map((item) => item.start_at), moved.map((item) => item.due_at));
  const hours = (after: EventRow, before: EventRow): number => (after.due_at! - before.due_at!) / 3_600_000;
  assert.deepEqual([hours(moved[0]!, autumn), hours(moved[1]!, spring)], [7 * 24 + 1, 7 * 24 - 1]);
});

test('改期按给定时区判断原来在哪一天', async () => {
  // 上海 9 月 11 日 08:00 是纽约 9 月 10 日 20:00
  const row = eventRow('exam', 'exam', { start_at: clock('2026-09-11', '08:00') });
  const storage = await withEvents(row);
  assert.equal(await moveEvents(storage, ['exam'], { date: '2026-09-11' }, TIME_ZONE, at(LATER)), 0);
  assert.equal(await moveEvents(storage, ['exam'], { date: '2026-09-11' }, NEW_YORK, at(LATER)), 1);
  assert.equal(localTime((await read(storage, 'exam')).start_at, NEW_YORK), '2026-09-11 20:00');
});

test('改期：每周重复的条目不动', async () => {
  const storage = await withEvents(
    weekly('hw'),
    eventRow('lab', 'lab', { on_date: '2026-09-10', period_start: 1, weeks_mask: mask(1, 2), as_day_of_week: 4 }),
    eventRow('a', 'todo', { on_date: '2026-09-10' }),
  );
  const before = [await read(storage, 'hw'), await read(storage, 'lab')];
  assert.equal(await moveEvents(storage, ['hw', 'lab', 'a'], { date: '2026-09-20' }, TIME_ZONE, at(LATER)), 1);
  assert.equal(await moveEvents(storage, ['hw', 'lab'], { days: 7 }, TIME_ZONE, at(LATER)), 0);
  assert.deepEqual([await read(storage, 'hw'), await read(storage, 'lab')], before);
  assert.equal((await read(storage, 'a')).on_date, '2026-09-20');
});

test('改期：没有日期的条目推迟时跳过，改到某一天时排上日期', async () => {
  const storage = await withEvents(eventRow('undated', 'todo'));
  assert.equal(await moveEvents(storage, ['undated'], { days: 7 }, TIME_ZONE, at(LATER)), 0);
  assert.equal((await read(storage, 'undated')).on_date, null);
  assert.equal(await moveEvents(storage, ['undated'], { date: '2026-09-20' }, TIME_ZONE, at(LATER)), 1);
  const row = await read(storage, 'undated');
  assert.deepEqual([row.on_date, row.start_at, row.end_at, row.due_at], ['2026-09-20', null, null, null]);
});

test('按日期重复：一起完成其中几次只记这几天，补齐后整条完成', async () => {
  const storage = await withEvents(
    daily('day'),
    daily('month', { on_date: '2026-08-31', repeat_freq: 'month', repeat_until: '2026-12-31', skip_dates: '' }),
    eventRow('a', 'todo'),
  );
  const pick = (id: string, date: string) => ({ id, date });
  const picks = [pick('day', '2026-09-13'), { id: 'a', date: null }, pick('month', '2026-10-31'), pick('day', '2026-09-10')];
  assert.equal(await setEventsDone(storage, picks, true, at(LATER)), 3);
  const partial = await read(storage, 'day');
  assert.deepEqual([partial.done, partial.done_dates, partial.skip_dates], [0, '2026-09-10,2026-09-13', '2026-09-12']);
  assert.deepEqual(bookkeeping(partial), [LATER, 1, 1]);
  const month = await read(storage, 'month');
  assert.deepEqual([month.done, month.done_dates], [0, '2026-10-31']);
  assert.equal((await read(storage, 'a')).done, 1);

  // 跳过的 12 日不用完成
  assert.equal(await setEventsDone(storage, [pick('day', '2026-09-11')], true, at(LATER + 1)), 1);
  const full = await read(storage, 'day');
  assert.deepEqual([full.done, full.done_dates], [1, '2026-09-10,2026-09-11,2026-09-13']);
});

test('按日期重复：取消完成只清选中的几次，只有 done 的行其余各次仍算完成', async () => {
  const storage = await withEvents(
    daily('partial', { done_dates: '2026-09-10,2026-09-11' }),
    daily('full', { done: 1, done_dates: '2026-09-10,2026-09-11,2026-09-13' }),
    daily('flag', { done: 1, done_dates: '' }),
  );
  const picks = [
    { id: 'partial', date: '2026-09-10' },
    { id: 'full', date: '2026-09-11' },
    { id: 'full', date: '2026-09-13' },
    { id: 'flag', date: '2026-09-10' },
  ];
  assert.equal(await setEventsDone(storage, picks, false, at(LATER)), 3);
  const columns = await Promise.all(
    ['partial', 'full', 'flag'].map(async (id) => {
      const row = await read(storage, id);
      return [row.done, row.done_dates, row.rev];
    }),
  );
  assert.deepEqual(columns, [
    [0, '2026-09-11', 1],
    [0, '2026-09-10', 1],
    [0, '2026-09-11,2026-09-13', 1],
  ]);
});

test('按日期重复：批量完成与逐条完成的结果一致', async () => {
  const picks = [
    { id: 'day', date: '2026-09-11' },
    { id: 'free', date: '2026-09-13' },
  ];
  const rows = (): EventRow[] => [daily('day'), daily('free', { semester_id: null })];
  const batch = await withEvents(...rows());
  await setEventsDone(batch, picks, true, at(LATER));
  const single = await withEvents(...rows());
  for (const pick of picks) await setEventDone(single, pick.id, true, pick.date, at(LATER));
  assert.deepEqual(await dump(batch), await dump(single));
  assert.deepEqual([(await read(batch, 'free')).done, (await read(batch, 'free')).done_dates], [0, '2026-09-13']);
});

test('没变化的不写库：已完成的再完成、未完成的再取消，rev 与更新时间不变', async () => {
  const storage = await withEvents(
    daily('day', { done_dates: '2026-09-10', rev: 2 }),
    daily('full', { done: 1, done_dates: '2026-09-10,2026-09-11,2026-09-13', rev: 4 }),
    weekly('hw', { done_mask: mask(1), rev: 3 }),
    eventRow('a', 'todo', { done: 1, rev: 5 }),
  );
  const before = await dump(storage);
  const same = [
    { id: 'day', date: '2026-09-10' },
    { id: 'full', date: '2026-09-11' },
    { id: 'hw', date: '2026-09-10' },
    { id: 'a', date: null },
  ];
  assert.equal(await setEventsDone(storage, same, true, at(LATER)), 0);
  assert.equal(await setEventsDone(storage, [{ id: 'day', date: '2026-09-11' }, { id: 'hw', date: '2026-09-17' }], false, at(LATER)), 0);
  assert.deepEqual(await dump(storage), before);

  // 混在一起时只写有变化的那条
  assert.equal(await setEventsDone(storage, [...same, { id: 'day', date: '2026-09-11' }], true, at(LATER)), 1);
  assert.deepEqual(bookkeeping(await read(storage, 'day')), [LATER, 3, 1]);
  assert.deepEqual(bookkeeping(await read(storage, 'full')), [NOW, 4, 0]);
});

test('按日期重复：没给日期、日期已跳过或不在规则里时整批不写', async () => {
  const storage = await withEvents(eventRow('a', 'todo'), daily('day'));
  const before = await dump(storage);
  const done = (date: string | null) => setEventsDone(storage, [{ id: 'a', date: null }, { id: 'day', date }], true, at(LATER));
  await assert.rejects(done(null), /哪一天/);
  for (const date of ['2026-09-09', '2026-09-12', '2026-09-14']) await assert.rejects(done(date), /不在重复日期内/, date);
  assert.deepEqual(await dump(storage), before);
});

test('改期：按日期重复的日程跳过，其余照常', async () => {
  const storage = await withEvents(daily('day', { done_dates: '2026-09-10' }), eventRow('a', 'todo', { on_date: '2026-09-10' }));
  const before = await read(storage, 'day');
  assert.equal(await moveEvents(storage, ['day', 'a'], { days: 7 }, TIME_ZONE, at(LATER)), 1);
  assert.equal(await moveEvents(storage, ['day'], { date: '2026-09-20' }, TIME_ZONE, at(LATER)), 0);
  assert.deepEqual(await read(storage, 'day'), before);
  assert.equal((await read(storage, 'a')).on_date, '2026-09-17');
});

test('批量删除：按日期重复的整条删除，撤销后规则、完成与跳过都在', async () => {
  const storage = await withEvents(daily('day', { done_dates: '2026-09-10' }), eventRow('a', 'todo'), daily('keep'));
  const before = await read(storage, 'day');
  const removed: RemovedRow[] = [];
  // 同一条选了几次，只删一次
  await deleteEvents(storage, ['day', 'day', 'a'], { ...at(LATER), removed });
  assert.deepEqual(removed.map((row) => row.id).sort(), ['a', 'day']);
  assert.deepEqual([(await read(storage, 'day')).deleted_at, (await read(storage, 'day')).rev], [LATER, 1]);
  assert.equal((await read(storage, 'keep')).deleted_at, null);

  assert.equal(await restoreRemoved(storage, removed, at(LATER + 1)), 2);
  const { updated_at: _updatedAt, rev: _rev, dirty: _dirty, ...restored } = await read(storage, 'day');
  const { updated_at: _oldUpdatedAt, rev: _oldRev, dirty: _oldDirty, ...original } = before;
  assert.deepEqual({ ...restored }, { ...original });
});

test('写入记账：改到的行更新 updated_at、rev 与 dirty，日期没变和没选中的不动', async () => {
  const storage = await withEvents(
    eventRow('a', 'todo', { on_date: '2026-09-10', rev: 3 }),
    eventRow('same', 'todo', { on_date: '2026-09-20' }),
    eventRow('other', 'todo', { on_date: '2026-09-10' }),
  );
  assert.equal(await moveEvents(storage, ['a', 'same'], { date: '2026-09-20' }, TIME_ZONE, at(LATER)), 1);
  assert.deepEqual(bookkeeping(await read(storage, 'a')), [LATER, 4, 1]);
  assert.deepEqual(bookkeeping(await read(storage, 'same')), [NOW, 0, 0]);
  assert.deepEqual(bookkeeping(await read(storage, 'other')), [NOW, 0, 0]);
  await setEventsDone(storage, [{ id: 'a', date: null }], true, at(LATER + 1));
  assert.deepEqual(bookkeeping(await read(storage, 'a')), [LATER + 1, 5, 1]);
});

test('批量删除：连带步骤与提醒，没选中的保留，可整批撤销', async () => {
  const storage = await withEvents(
    eventRow('p-1', 'homework', { on_date: '2026-09-10' }),
    eventRow('p-2', 'todo'),
    weekly('hw'),
    eventRow('keep', 'todo'),
  );
  for (const id of ['p-1', 'keep']) {
    await saveEventSteps(
      storage,
      { id, userId: USER_ID, semesterId: SEMESTER_ID },
      [{ id: `${id}-s`, title: '步骤', done: true }],
      at(NOW),
    );
    let next = 0;
    await setReminders(
      storage,
      { userId: USER_ID, targetType: 'event', targetId: id, advances: [10, 60] },
      { now: () => NOW, id: () => `${id}-r-${(next += 1)}` },
    );
  }
  const before = await dump(storage);
  const removed: RemovedRow[] = [];
  // 父条目与它的步骤一起选中时，步骤只删一次
  await deleteEvents(storage, ['p-1', 'p-1-s', 'p-2', 'hw'], { ...at(LATER), removed });

  const gone = ['hw', 'p-1', 'p-1-r-1', 'p-1-r-2', 'p-1-s', 'p-2'];
  assert.deepEqual(removed.map((row) => row.id).sort(), gone);
  const after = await dump(storage);
  assert.deepEqual(after.filter((row) => row['deleted_at'] !== null).map((row) => row['id']), gone);
  for (const row of after) {
    const deleted = gone.includes(String(row['id']));
    assert.deepEqual([row['updated_at'], row['rev']], deleted ? [LATER, 1] : [NOW, 0], String(row['id']));
  }

  assert.equal(await restoreRemoved(storage, removed, at(LATER + 1)), gone.length);
  const content = (rows: Row[]): Row[] =>
    rows.map(({ updated_at: _updatedAt, rev: _rev, dirty: _dirty, ...rest }) => rest);
  assert.deepEqual(content(await dump(storage)), content(before));
});

test('批量删除与逐条删除的结果一致', async () => {
  const rows = (): EventRow[] => [eventRow('a', 'todo'), eventRow('b', 'exam'), eventRow('step', 'todo', { parent_id: 'a' })];
  const batch = await withEvents(...rows());
  await deleteEvents(batch, ['a', 'b'], at(LATER));
  const single = await withEvents(...rows());
  for (const id of ['a', 'b']) await deleteEvent(single, id, at(LATER));
  assert.deepEqual(await dump(batch), await dump(single));
});

for (const [name, wrap] of [
  ['未包校验', (storage: Storage) => storage],
  ['已包校验', validatedStorage],
] as const) {
  test(`有一条不合法时整批不写（存储${name}）`, async () => {
    // 空标题的行绕过校验写进库，排在合法的行后面
    const raw = await withEvents(
      eventRow('a', 'todo', { on_date: '2026-09-10' }),
      weekly('hw'),
      eventRow('z-bad', 'todo', { title: '', on_date: '2026-09-10' }),
    );
    const storage = wrap(raw);
    const before = await dump(raw);
    const done = (id: string, date: string | null) => ({ id, date });
    await assert.rejects(setEventsDone(storage, [done('a', null), done('z-bad', null)], true, at(LATER)), ValidationError);
    await assert.rejects(setEventsDone(storage, [done('a', null), done('hw', '2026-09-24')], true, at(LATER)), /不在重复周次内/);
    await assert.rejects(setEventsDone(storage, [done('a', null), done('hw', null)], true, at(LATER)), /哪一天/);
    await assert.rejects(moveEvents(storage, ['a', 'z-bad'], { days: 1 }, TIME_ZONE, at(LATER)), ValidationError);
    await assert.rejects(moveEvents(storage, ['a'], { date: '9月20日' }, TIME_ZONE, at(LATER)), RangeError);
    assert.deepEqual(await dump(raw), before);
  });
}

test('批量删除：有一条不合法时整批不删', async () => {
  const storage = await withEvents(eventRow('a', 'todo'), eventRow('z-bad', 'todo', { title: '' }));
  const before = await dump(storage);
  const removed: RemovedRow[] = [];
  await assert.rejects(deleteEvents(storage, ['a', 'z-bad'], { ...at(LATER), removed }), ValidationError);
  assert.deepEqual(await dump(storage), before);
  assert.deepEqual(removed, []);
});
