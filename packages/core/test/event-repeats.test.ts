import test from 'node:test';
import assert from 'node:assert/strict';
import {
  doneAfterRepeatChange,
  doneColumns,
  doneMaskOf,
  expandRepeats,
  firstRepeatDate,
  isDoneOn,
  isDateRepeat,
  isRepeating,
  repeatDateAt,
  repeatOn,
} from '../src/event-repeats.ts';
import { createEvent, restoreRemoved, setEventDone, setEventSkipped, setReminders, updateEvent, type RemovedRow } from '../src/mutations.ts';
import { expandEventDates } from '../src/event-dates.ts';
import { ValidationError } from '../src/validation.ts';
import { dateWallClockToEpoch, formatDate, formatTime } from '../src/time.ts';
import type { Storage } from '../src/storage.ts';
import type { EventRow } from '../src/types.ts';
import { weeksToMask } from '../src/weeks.ts';
import { SEMESTER_ID, TIME_ZONE, USER_ID, createStorage, eventRow, seedStorage, semesterRow } from './kit/index.ts';

/** 第 1 周从 2026-09-07（周一）起。 */
const semester = semesterRow({ total_weeks: 10 });
const at = (date: string, time: string, zone = TIME_ZONE): number => dateWallClockToEpoch(date, time, zone);
const mask = (...weeks: number[]): number => weeksToMask(weeks);

/** 每周四 20:00 交的作业，第 1、2、4 周。 */
function weekly(overrides: Partial<EventRow> = {}): EventRow {
  return eventRow('hw', 'homework', {
    on_date: '2026-09-10',
    start_at: at('2026-09-10', '20:00'),
    due_at: at('2026-09-10', '20:00'),
    weeks_mask: mask(1, 2, 4),
    as_day_of_week: 4,
    done_mask: 0,
    ...overrides,
  });
}

test('是否重复：位图为空、为 0 或缺列都不算', () => {
  assert.equal(isRepeating({ weeks_mask: 1 }), true);
  assert.equal(isRepeating({ weeks_mask: 0 }), false);
  assert.equal(isRepeating({ weeks_mask: null }), false);
  assert.equal(isRepeating({} as Pick<EventRow, 'weeks_mask'>), false);
});

test('旧数据只有 done：为 1 是全部周次完成，为 0 且缺 done_mask 是都没完成', () => {
  const legacy = { done: 1, weeks_mask: mask(1, 2, 4) };
  assert.equal(doneMaskOf(legacy), mask(1, 2, 4));
  assert.equal(isDoneOn(legacy, '2026-10-01', semester), true);
  assert.equal(doneMaskOf({ ...legacy, done: 0 }), 0);
  assert.equal(isDoneOn({ ...legacy, done: 0 }, '2026-10-01', semester), false);
});

test('某一天是否完成：按所在周看；不重复或没有学期时看整条', () => {
  const row = weekly({ done_mask: mask(2) });
  assert.deepEqual(
    ['2026-09-10', '2026-09-17', '2026-10-01'].map((date) => isDoneOn(row, date, semester)),
    [false, true, false],
  );
  assert.equal(isDoneOn(row, '2026-09-17', null), false);
  assert.equal(isDoneOn(eventRow('a', 'homework', { done: 1 }), '2030-01-01', semester), true);
  assert.equal(isDoneOn(weekly({ done_mask: mask(1) }), '2026-08-31', semester), false, '开学前');
});

test('完成列：全部周次完成才记 done，多出来的周次丢掉，第 30 周不溢出', () => {
  assert.deepEqual(doneColumns(mask(1, 2), mask(1)), { done: 0, done_mask: mask(1) });
  assert.deepEqual(doneColumns(mask(1, 2), mask(1, 2, 3)), { done: 1, done_mask: mask(1, 2) });
  assert.deepEqual(doneColumns(mask(1, 30), mask(30)), { done: 0, done_mask: mask(30) });
  assert.deepEqual(doneColumns(mask(30), mask(30)), { done: 1, done_mask: mask(30) });
});

test('落到某一周：日期与各时刻一起移动，id 与周次不变', () => {
  const row = weekly({ end_at: at('2026-09-11', '01:00'), done_mask: mask(4) });
  const moved = repeatOn(row, '2026-10-01', semester, TIME_ZONE);
  assert.deepEqual(
    [moved.id, moved.weeks_mask, moved.on_date, moved.done],
    ['hw', row.weeks_mask, '2026-10-01', 1],
  );
  assert.equal(moved.start_at, at('2026-10-01', '20:00'));
  assert.equal(moved.due_at, at('2026-10-01', '20:00'));
  assert.equal(moved.end_at, at('2026-10-02', '01:00'), '跨天的结束时刻仍在次日');
  assert.equal(repeatOn(weekly({ start_at: null }), '2026-10-01', semester, TIME_ZONE).start_at, null);
});

test('跨夏令时：每周仍是同一钟点', () => {
  const zone = 'America/New_York';
  const row = weekly({
    on_date: '2026-10-29',
    start_at: at('2026-10-29', '20:00', zone),
    due_at: at('2026-10-29', '20:00', zone),
    weeks_mask: mask(8, 9),
  });
  const rows = expandRepeats([row], semester, zone);
  assert.deepEqual(rows.map((item) => [formatDate(item.due_at!, zone), formatTime(item.due_at!, zone)]), [
    ['2026-10-29', '20:00'],
    ['2026-11-05', '20:00'],
  ]);
  assert.equal(rows[1]!.due_at! - rows[0]!.due_at!, (7 * 24 + 1) * 3_600_000);
});

test('展开：重复的逐周一行，其余原样返回', () => {
  const once = eventRow('once', 'homework', { on_date: '2026-09-10' });
  const rows = expandRepeats([once, weekly({ done_mask: mask(1) })], semester, TIME_ZONE);
  assert.equal(rows[0], once);
  assert.deepEqual(rows.slice(1).map((row) => [row.id, row.on_date, row.done]), [
    ['hw', '2026-09-10', 1],
    ['hw', '2026-09-17', 0],
    ['hw', '2026-10-01', 0],
  ]);
});

test('第一次的日期：取最小周次的那个星期几，超出学期或空位图为 null', () => {
  assert.equal(firstRepeatDate(mask(3, 5), 7, semester), '2026-09-27');
  assert.equal(firstRepeatDate(mask(1), 1, semesterRow({ start_date: '2026-09-09' })), '2026-09-07', '学期从周三开始');
  assert.equal(firstRepeatDate(0, 1, semester), null);
  assert.equal(firstRepeatDate(mask(11), 1, semester), null);
});

test('改周次后的完成状态：留下的周保留，新加的周未完成，去掉没完成的周后整条完成', () => {
  const before = weekly({ done_mask: mask(1, 2) });
  const change = (row: EventRow, ...weeks: number[]) =>
    doneAfterRepeatChange(row, { weeksMask: mask(...weeks), onDate: row.on_date }, semester);
  assert.deepEqual(change(before, 2, 4, 5), { done: 0, done_mask: mask(2) });
  assert.deepEqual(change(before, 1, 2), { done: 1, done_mask: mask(1, 2) });
  const legacy = weekly({ done: 1, done_mask: 0 });
  assert.deepEqual(change(legacy, 1, 2, 4, 5), { done: 0, done_mask: mask(1, 2, 4) });
});

test('单次与重复互改：单次只算原来那一周，重复改单次取那一天的状态', () => {
  const once = eventRow('a', 'homework', { on_date: '2026-09-17', done: 1 });
  const toWeekly = (row: EventRow, weeksMask: number) =>
    doneAfterRepeatChange(row, { weeksMask, onDate: '2026-09-10' }, semester);
  assert.deepEqual(toWeekly(once, mask(1, 2)), { done: 0, done_mask: mask(2) });
  assert.deepEqual(toWeekly({ ...once, done: 0 }, mask(1, 2)), { done: 0, done_mask: 0 });
  assert.deepEqual(toWeekly({ ...once, on_date: null }, mask(1, 2)), { done: 0, done_mask: 0 });
  assert.deepEqual(toWeekly({ ...once, on_date: '2026-08-01' }, mask(1, 2)), { done: 0, done_mask: 0 }, '原日期在开学前');

  const back = (onDate: string | null) =>
    doneAfterRepeatChange(weekly({ done_mask: mask(1) }), { weeksMask: null, onDate }, semester);
  assert.deepEqual(back('2026-09-10'), { done: 1, done_mask: 0 });
  assert.deepEqual(back('2026-09-17'), { done: 0, done_mask: 0 });
  assert.deepEqual(back(null), { done: 1, done_mask: 0 }, '没给日期时用原日期');
});

// ---- 写库 ----

async function withEvent(row: EventRow): Promise<Storage> {
  const storage = createStorage();
  await seedStorage(storage);
  await storage.collection<EventRow>('events').put(row);
  return storage;
}

async function stateOf(storage: Storage, id = 'hw'): Promise<[done: number, doneMask: number | undefined]> {
  const row = await storage.collection<EventRow>('events').get(id);
  assert.ok(row !== undefined);
  return [row.done, row.done_mask];
}

test('按周勾选：只改这一周，全部勾完才算整条完成，取消一周后恢复未完成', async () => {
  const storage = await withEvent(weekly());
  await setEventDone(storage, 'hw', true, '2026-09-17');
  assert.deepEqual(await stateOf(storage), [0, mask(2)]);
  await setEventDone(storage, 'hw', true, '2026-09-17');
  assert.deepEqual(await stateOf(storage), [0, mask(2)], '重复勾选不变');
  await setEventDone(storage, 'hw', true, '2026-09-10');
  await setEventDone(storage, 'hw', true, '2026-10-01');
  assert.deepEqual(await stateOf(storage), [1, mask(1, 2, 4)]);
  await setEventDone(storage, 'hw', false, '2026-09-10');
  assert.deepEqual(await stateOf(storage), [0, mask(2, 4)]);
});

test('旧数据整条完成：取消一周后其余周次仍完成', async () => {
  const { done_mask: _omitted, ...legacy } = weekly({ done: 1 });
  const storage = await withEvent(legacy);
  await setEventDone(storage, 'hw', false, '2026-09-17');
  assert.deepEqual(await stateOf(storage), [0, mask(1, 4)]);
});

test('重复条目没给日期、日期不在重复周次、条目不存在时拒绝，原行不变', async () => {
  const storage = await withEvent(weekly({ done_mask: mask(1) }));
  await assert.rejects(setEventDone(storage, 'hw', true), /要指明是哪一天/);
  await assert.rejects(setEventDone(storage, 'hw', true, '2026-09-24'), /不在重复周次内/);
  await assert.rejects(setEventDone(storage, 'none', true, '2026-09-10'), /不存在/);
  assert.deepEqual(await stateOf(storage), [0, mask(1)]);
});

test('不重复的条目直接改整条，不需要日期', async () => {
  const storage = await withEvent(eventRow('hw', 'homework', { on_date: '2026-09-10' }));
  await setEventDone(storage, 'hw', true);
  assert.equal((await stateOf(storage))[0], 1);
  await setEventDone(storage, 'hw', false, '2026-09-10');
  assert.equal((await stateOf(storage))[0], 0);
});

test('没有学期的重复条目：整条一起勾选', async () => {
  const storage = await withEvent(weekly({ semester_id: null }));
  await setEventDone(storage, 'hw', true, '2026-09-10');
  assert.deepEqual(await stateOf(storage), [1, mask(1, 2, 4)]);
  await setEventDone(storage, 'hw', false, '2026-09-10');
  assert.deepEqual(await stateOf(storage), [0, 0]);
});

test('新建重复作业：周次写入，各周都未完成', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const row = await createEvent(storage, {
    userId: USER_ID, semesterId: SEMESTER_ID, type: 'homework', title: '周报', onDate: '2026-09-10', weeksMask: mask(1, 2), asDayOfWeek: 4,
  });
  assert.deepEqual([row['weeks_mask'], row['done'], row['done_mask']], [mask(1, 2), 0, 0]);
});

test('修改条目：周次没变或没给时不动完成状态，变了才换算', async () => {
  const storage = await withEvent(weekly({ done_mask: mask(1, 2) }));
  await updateEvent(storage, 'hw', { title: '改名' });
  await updateEvent(storage, 'hw', { title: '再改', weeks_mask: mask(1, 2, 4) });
  assert.deepEqual(await stateOf(storage), [0, mask(1, 2)]);
  await updateEvent(storage, 'hw', { weeks_mask: mask(2, 5) });
  assert.deepEqual(await stateOf(storage), [0, mask(2)]);
  await updateEvent(storage, 'hw', { weeks_mask: null, on_date: '2026-09-17' });
  assert.deepEqual(await stateOf(storage), [1, 0]);
  await updateEvent(storage, 'hw', { weeks_mask: mask(1, 2, 3), on_date: '2026-09-10' });
  assert.deepEqual(await stateOf(storage), [0, mask(2)], '单次改重复只保留原来那一周');
});

// ---- 按日期重复 ----

/** 每天 07:30 的日程，2026-09-10 到 09-13，不属于任何学期。 */
function daily(overrides: Partial<EventRow> = {}): EventRow {
  return eventRow('run', 'temp', {
    semester_id: null,
    on_date: '2026-09-10',
    start_at: at('2026-09-10', '07:30'),
    repeat_freq: 'day',
    repeat_until: '2026-09-13',
    done_dates: '',
    skip_dates: '',
    ...overrides,
  });
}

/** 完成与跳过的四列。 */
async function dateState(storage: Storage, id = 'run'): Promise<[done: number, doneDates: string | undefined, skipDates: string | undefined]> {
  const row = await storage.collection<EventRow>('events').get(id);
  assert.ok(row !== undefined);
  return [row.done, row.done_dates, row.skip_dates];
}

test('是否按日期重复：缺列的旧数据不算', () => {
  assert.deepEqual([isDateRepeat(daily()), isRepeating(daily())], [true, true]);
  assert.deepEqual([isDateRepeat({ repeat_freq: null }), isDateRepeat({}), isDateRepeat(weekly())], [false, false, false]);
});

test('按日期重复的展开：没有学期也逐日期一行，时刻与完成状态取当天', () => {
  const rows = expandRepeats([daily({ done_dates: '2026-09-12', skip_dates: '2026-09-11', end_at: at('2026-09-10', '08:00') })], null, TIME_ZONE);
  assert.deepEqual(rows.map((row) => [row.id, row.on_date, row.start_at, row.end_at, row.done]), [
    ['run', '2026-09-10', at('2026-09-10', '07:30'), at('2026-09-10', '08:00'), 0],
    ['run', '2026-09-12', at('2026-09-12', '07:30'), at('2026-09-12', '08:00'), 1],
    ['run', '2026-09-13', at('2026-09-13', '07:30'), at('2026-09-13', '08:00'), 0],
  ]);
  const hw = weekly({ semester_id: null });
  assert.deepEqual(expandRepeats([hw], null, TIME_ZONE), [hw], '按周次重复的没有学期时原样返回');
});

test('按日期重复的展开：每一次都与 repeatOn 逐条算出的一致', () => {
  const { done_dates: _done, skip_dates: _skip, ...legacy } = daily();
  // [说明, 条目, 各次的完成状态]
  const cases: Array<[label: string, row: EventRow, done: number[]]> = [
    ['都没完成', daily(), [0, 0, 0, 0]],
    ['完成两次', daily({ done_dates: '2026-09-10,2026-09-13' }), [1, 0, 0, 1]],
    ['跳过一次', daily({ done_dates: '2026-09-12', skip_dates: '2026-09-11' }), [0, 1, 0]],
    ['跳过的那次也记着完成', daily({ done_dates: '2026-09-11,2026-09-12', skip_dates: '2026-09-11' }), [0, 1, 0]],
    ['完成日期不在重复日期里', daily({ done_dates: '2026-09-09,2026-10-01' }), [0, 0, 0, 0]],
    ['整条完成', daily({ done: 1 }), [1, 1, 1, 1]],
    ['整条完成且有跳过与完成日期', daily({ done: 1, done_dates: '2026-09-10', skip_dates: '2026-09-12' }), [1, 1, 1]],
    ['旧数据缺完成与跳过列', legacy, [0, 0, 0, 0]],
    ['每周', daily({ repeat_freq: 'week', repeat_until: '2026-10-01', done_dates: '2026-09-17', skip_dates: '2026-09-24' }), [0, 1, 0]],
    ['每月', daily({ repeat_freq: 'month', repeat_until: '2026-12-10', done_dates: '2026-10-10,2026-12-10', skip_dates: '2026-11-10' }), [0, 1, 1]],
  ];
  for (const zone of [TIME_ZONE, 'America/New_York']) {
    for (const scope of [semester, null]) {
      for (const [label, row, done] of cases) {
        const rows = expandRepeats([row], scope, zone);
        assert.deepEqual(rows.map((item) => item.done), done, label);
        assert.deepEqual(rows, expandEventDates(row, scope).map((date) => repeatOn(row, date, scope, zone)), label);
      }
      const all = cases.map(([, row]) => row);
      assert.deepEqual(expandRepeats(all, scope, zone), all.flatMap((row) => expandRepeats([row], scope, zone)), '一起展开时互不影响');
    }
  }
});

test('按日期重复：done 为 1 时每一次都算完成', () => {
  assert.equal(isDoneOn(daily({ done: 1 }), '2026-09-12', null), true);
  assert.equal(isDoneOn(daily({ done_dates: '2026-09-12' }), '2026-09-12', null), true);
  assert.equal(isDoneOn(daily({ done_dates: '2026-09-12' }), '2026-09-13', null), false);
});

test('由时刻找是哪一次：显示时区与创建时差一天也对得上', () => {
  const row = daily();
  const first = at('2026-09-10', '07:30');
  assert.equal(repeatDateAt(row, first, null, TIME_ZONE), '2026-09-10');
  // 上海 07:30 在纽约是前一天 19:30，展开后各次的 on_date 仍是原来的日期
  const zone = 'America/New_York';
  const rows = expandRepeats([row], null, zone);
  assert.equal(formatDate(rows[1]!.start_at!, zone), '2026-09-10');
  assert.deepEqual(rows.map((item) => repeatDateAt(row, item.start_at!, null, zone)), ['2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13']);
  // 反过来：纽约 20:00 在上海是次日 08:00
  const evening = daily({ start_at: at('2026-09-10', '20:00', zone) });
  const shown = expandRepeats([evening], null, TIME_ZONE);
  assert.deepEqual(shown.map((item) => repeatDateAt(evening, item.start_at!, null, TIME_ZONE)), ['2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13']);
  assert.equal(repeatDateAt(row, first + 60_000, null, TIME_ZONE), '2026-09-10', '对不上时用时刻当天');
});

test('新建重复日程：规则写入，完成与跳过为空；缺一项或截止过早时拒绝', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const input = { userId: USER_ID, type: 'temp', title: '晨跑', onDate: '2026-09-10' } as const;
  const row = await createEvent(storage, { ...input, repeatFreq: 'day', repeatUntil: '2026-09-13', priority: 1 });
  assert.deepEqual(
    [row['repeat_freq'], row['repeat_until'], row['done'], row['done_dates'], row['skip_dates'], row['priority']],
    ['day', '2026-09-13', 0, '', '', 1],
  );
  await assert.rejects(createEvent(storage, { ...input, repeatFreq: 'day' }), ValidationError);
  await assert.rejects(createEvent(storage, { ...input, repeatFreq: 'day', repeatUntil: '2026-09-09' }), ValidationError);
  assert.equal((await storage.collection('events').getAll()).length, 1);
});

test('按日期勾选：只改这一次，全部勾完整条完成，取消一次后其余仍完成', async () => {
  const storage = await withEvent(daily({ skip_dates: '2026-09-11' }));
  await setEventDone(storage, 'run', true, '2026-09-12');
  await setEventDone(storage, 'run', true, '2026-09-12');
  assert.deepEqual(await dateState(storage), [0, '2026-09-12', '2026-09-11']);
  await setEventDone(storage, 'run', true, '2026-09-10');
  await setEventDone(storage, 'run', true, '2026-09-13');
  assert.deepEqual(await dateState(storage), [1, '2026-09-10,2026-09-12,2026-09-13', '2026-09-11'], '跳过的不用勾');
  await setEventDone(storage, 'run', false, '2026-09-12');
  assert.deepEqual(await dateState(storage), [0, '2026-09-10,2026-09-13', '2026-09-11']);
});

test('按日期勾选：没给日期、不在重复日期里或已跳过时拒绝，原行不变', async () => {
  const storage = await withEvent(daily({ skip_dates: '2026-09-11' }));
  await assert.rejects(setEventDone(storage, 'run', true), /要指明是哪一天/);
  await assert.rejects(setEventDone(storage, 'run', true, '2026-09-14'), /不在重复日期内/);
  await assert.rejects(setEventDone(storage, 'run', true, '2026-09-11'), /不在重复日期内/);
  assert.deepEqual(await dateState(storage), [0, '', '2026-09-11']);
});

test('改规则：仍在重复日期里的完成与跳过保留，其余丢掉', async () => {
  const storage = await withEvent(daily({ repeat_until: '2026-09-24', done_dates: '2026-09-10,2026-09-12', skip_dates: '2026-09-11,2026-09-17' }));
  await updateEvent(storage, 'run', { title: '改名' });
  assert.deepEqual(await dateState(storage), [0, '2026-09-10,2026-09-12', '2026-09-11,2026-09-17'], '没动规则');
  await updateEvent(storage, 'run', { repeat_freq: 'week' });
  assert.deepEqual(await dateState(storage), [0, '2026-09-10', '2026-09-17']);
  await updateEvent(storage, 'run', { repeat_until: '2026-09-17' });
  assert.deepEqual(await dateState(storage), [1, '2026-09-10', '2026-09-17'], '剩下的都已完成');
  await updateEvent(storage, 'run', { repeat_until: '2026-09-24' });
  assert.deepEqual(await dateState(storage), [0, '2026-09-10', '2026-09-17'], '延后截止，新加的未完成');
});

test('改首次日期：每天重复的保留重合的日期，每周重复的换了星期就清空', async () => {
  const storage = await withEvent(daily({ done_dates: '2026-09-10,2026-09-12', skip_dates: '2026-09-11' }));
  await updateEvent(storage, 'run', { on_date: '2026-09-11' });
  assert.deepEqual(await dateState(storage), [0, '2026-09-12', '2026-09-11']);
  await storage.collection<EventRow>('events').put(
    daily({ id: 'club', repeat_freq: 'week', repeat_until: '2026-10-01', done_dates: '2026-09-10', skip_dates: '2026-09-17' }),
  );
  await updateEvent(storage, 'club', { on_date: '2026-09-11' });
  assert.deepEqual(await dateState(storage, 'club'), [0, '', '']);
});

test('改规则后剩下的日期全被跳过时，跳过清空，条目仍可见', async () => {
  const storage = await withEvent(daily({ skip_dates: '2026-09-10,2026-09-11' }));
  await updateEvent(storage, 'run', { repeat_until: '2026-09-11' });
  assert.deepEqual(await dateState(storage), [0, '', '']);
});

test('单次改重复：原来已完成的只算原来那一天；重复改单次：取新日期那一次', async () => {
  const storage = await withEvent(daily({ repeat_freq: null, repeat_until: null, done: 1 }));
  await updateEvent(storage, 'run', { repeat_freq: 'day', repeat_until: '2026-09-13' });
  assert.deepEqual(await dateState(storage), [0, '2026-09-10', '']);
  await setEventDone(storage, 'run', true, '2026-09-12');
  await setEventSkipped(storage, 'run', '2026-09-13', true);
  await updateEvent(storage, 'run', { repeat_freq: null, repeat_until: null, on_date: '2026-09-12' });
  assert.deepEqual(await dateState(storage), [1, '', '']);
  await updateEvent(storage, 'run', { repeat_freq: 'day', repeat_until: '2026-09-13', on_date: '2026-09-11' });
  assert.deepEqual(await dateState(storage), [0, '2026-09-12', '']);
  await updateEvent(storage, 'run', { repeat_freq: null, repeat_until: null });
  assert.deepEqual(await dateState(storage), [0, '', ''], '首次那天没完成');
});

test('按周重复的作业改成按日期重复的日程：原日期那一周的完成带过来', async () => {
  const storage = await withEvent(weekly({ done_mask: mask(1) }));
  await updateEvent(storage, 'hw', { type: 'temp', weeks_mask: null, as_day_of_week: null, repeat_freq: 'week', repeat_until: '2026-10-01' });
  assert.deepEqual(await dateState(storage, 'hw'), [0, '2026-09-10', '']);
  assert.deepEqual(await stateOf(storage), [0, 0]);
});

test('跳过与恢复：只影响这一次，恢复的按未完成算', async () => {
  const storage = await withEvent(daily({ done_dates: '2026-09-11' }));
  assert.equal(await setEventSkipped(storage, 'run', '2026-09-11', true), true);
  assert.equal(await setEventSkipped(storage, 'run', '2026-09-11', true), true, '重复跳过不变');
  assert.deepEqual(await dateState(storage), [0, '', '2026-09-11']);
  assert.equal(await setEventSkipped(storage, 'run', '2026-09-11', false), true);
  assert.deepEqual(await dateState(storage), [0, '', '']);
});

test('跳过唯一没完成的一次后整条完成，恢复后回到未完成', async () => {
  const storage = await withEvent(daily({ done_dates: '2026-09-10,2026-09-11,2026-09-12' }));
  await setEventSkipped(storage, 'run', '2026-09-13', true);
  assert.deepEqual(await dateState(storage), [1, '2026-09-10,2026-09-11,2026-09-12', '2026-09-13']);
  await setEventSkipped(storage, 'run', '2026-09-13', false);
  assert.deepEqual(await dateState(storage), [0, '2026-09-10,2026-09-11,2026-09-12', '']);
});

test('跳过：不在重复日期里、不按日期重复或条目不存在时拒绝', async () => {
  const storage = await withEvent(daily());
  await storage.collection<EventRow>('events').put(weekly());
  await assert.rejects(setEventSkipped(storage, 'run', '2026-09-14', true), /不在重复日期内/);
  await assert.rejects(setEventSkipped(storage, 'hw', '2026-09-10', true), /不在重复日期内/);
  await assert.rejects(setEventSkipped(storage, 'none', '2026-09-10', true), /不存在/);
  assert.deepEqual(await dateState(storage), [0, '', '']);
});

test('跳过最后剩下的一次：整条连同提醒删除，可用 restoreRemoved 恢复', async () => {
  const storage = await withEvent(daily({ skip_dates: '2026-09-10,2026-09-11,2026-09-12' }));
  await setReminders(storage, { userId: USER_ID, targetType: 'event', targetId: 'run', advances: [30] });
  const removed: RemovedRow[] = [];
  assert.equal(await setEventSkipped(storage, 'run', '2026-09-13', true, { removed }), false);
  assert.deepEqual(removed.map((item) => item.store).sort(), ['events', 'reminders']);
  const deletedAt = async () => (await storage.collection<EventRow>('events').get('run'))?.deleted_at;
  assert.notEqual(await deletedAt(), null);
  assert.equal(await restoreRemoved(storage, removed), 2);
  assert.equal(await deletedAt(), null);
  assert.deepEqual(await dateState(storage), [0, '', '2026-09-10,2026-09-11,2026-09-12']);
});
