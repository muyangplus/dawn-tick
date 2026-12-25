import test from 'node:test';
import assert from 'node:assert/strict';
import { dateWallClockToEpoch, expandRepeats, weeksToMask, type EventRow, type SemesterRow } from '@dawn-tick/core';
import { semesterRow } from '@dawn-tick/core/testing';
import { countTodos, countdownRows, currentRepeats } from '../src/lib/repeats.ts';
import { eventRowOf } from './kit/app-data.ts';
import { FIXED_NOW } from './kit/clock.ts';

const TIME_ZONE = 'Asia/Shanghai';
const semester = semesterRow({ start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow;

/** 每周四 20:00 的作业，第 4-8 周；现在（FIXED_NOW）是第 6 周周二。 */
function weekly(doneWeeks: number[] = [], overrides: Partial<EventRow> = {}): EventRow[] {
  const due = dateWallClockToEpoch('2026-10-01', '20:00', TIME_ZONE);
  const row = eventRowOf({
    id: 'hw',
    type: 'homework',
    on_date: '2026-10-01',
    start_at: due,
    due_at: due,
    weeks_mask: weeksToMask([4, 5, 6, 7, 8]),
    as_day_of_week: 4,
    done_mask: weeksToMask(doneWeeks),
    updated_at: FIXED_NOW,
    ...overrides,
  });
  return expandRepeats([row], semester, TIME_ZONE);
}

const dates = (rows: readonly EventRow[]): Array<string | null> => rows.map((row) => row.on_date);

test('该处理的几次：过期未完成的都留，未到期的只留最近一次未完成', () => {
  assert.deepEqual(dates(currentRepeats(weekly(), FIXED_NOW)), ['2026-10-01', '2026-10-08', '2026-10-15']);
  assert.deepEqual(dates(currentRepeats(weekly([4, 6]), FIXED_NOW)), ['2026-10-08', '2026-10-22']);
  assert.deepEqual(currentRepeats(weekly([], { done: 1 }), FIXED_NOW), []);
});

test('该处理的几次：到期那一刻算过期，不重复的条目原样保留', () => {
  const due = dateWallClockToEpoch('2026-10-15', '20:00', TIME_ZONE);
  assert.deepEqual(dates(currentRepeats(weekly([4, 5]), due - 1)), ['2026-10-15']);
  assert.deepEqual(dates(currentRepeats(weekly([4, 5]), due)), ['2026-10-15', '2026-10-22']);
  const once = [eventRowOf({ id: 'a', done: 1 }), eventRowOf({ id: 'b', due_at: due + 1 })];
  assert.deepEqual(currentRepeats(once, FIXED_NOW), once);
});

test('倒计时：重复条目只占一行，取最近一次未完成', () => {
  assert.deepEqual(dates(countdownRows(weekly(), FIXED_NOW, TIME_ZONE)), ['2026-10-15']);
  const other = eventRowOf({ id: 'exam', type: 'exam', start_at: FIXED_NOW + 1 });
  assert.deepEqual(countdownRows([other, ...weekly()], FIXED_NOW, TIME_ZONE).map((row) => row.id), ['exam', 'hw']);
});

test('倒计时：刚勾完的那一次当天仍显示，次日换成下一次；全部完成次日消失', () => {
  const nextDay = dateWallClockToEpoch('2026-10-14', '00:00', TIME_ZONE);
  const shown = (rows: EventRow[], now: number) => countdownRows(rows, now, TIME_ZONE).map((row) => [row.on_date, row.done]);
  assert.deepEqual(shown(weekly([6]), FIXED_NOW), [['2026-10-15', 1]]);
  assert.deepEqual(shown(weekly([6]), nextDay), [['2026-10-22', 0]]);
  assert.deepEqual(shown(weekly([4, 5, 6, 7, 8]), nextDay), []);
});

test('顶部待办数：重复条目每周算一次，只计到本周', () => {
  const todos = [...weekly([4]), eventRowOf({ id: 'later', on_date: '2026-12-30' })];
  assert.equal(countTodos({ exams: [], todos, semester, week: 6, timeZone: TIME_ZONE }, FIXED_NOW), 4);
  assert.equal(countTodos({ exams: [], todos, semester, week: 3, timeZone: TIME_ZONE }, FIXED_NOW), 1);
});

/** 每天 08:00 的日程，2026-10-10 到 10-16；现在是 10-13 10:30。 */
function daily(overrides: Partial<EventRow> = {}): EventRow[] {
  const row = eventRowOf({
    id: 'run',
    type: 'temp',
    on_date: '2026-10-10',
    start_at: dateWallClockToEpoch('2026-10-10', '08:00', TIME_ZONE),
    repeat_freq: 'day',
    repeat_until: '2026-10-16',
    updated_at: FIXED_NOW,
    ...overrides,
  });
  return expandRepeats([row], null, TIME_ZONE);
}

test('按日期重复：过期的不列，只留最近一次未到期且未完成、未跳过的', () => {
  assert.deepEqual(dates(currentRepeats(daily(), FIXED_NOW)), ['2026-10-14']);
  assert.deepEqual(dates(currentRepeats(daily({ done_dates: '2026-10-14', skip_dates: '2026-10-15' }), FIXED_NOW)), ['2026-10-16']);
  assert.deepEqual(currentRepeats(daily({ repeat_until: '2026-10-13' }), FIXED_NOW), []);
  assert.deepEqual(currentRepeats(daily({ done: 1 }), FIXED_NOW), []);
});

test('按日期重复且要手动确认：过期的只留最近一次未完成，各条互不影响', () => {
  assert.deepEqual(dates(currentRepeats(daily({ manual_done: 1 }), FIXED_NOW)), ['2026-10-13', '2026-10-14']);
  assert.deepEqual(dates(currentRepeats(daily({ manual_done: 1, done_dates: '2026-10-12,2026-10-13' }), FIXED_NOW)), ['2026-10-11', '2026-10-14']);
  const both = [...daily({ manual_done: 1, done_dates: '2026-10-13' }), ...daily({ id: 'read', manual_done: 1 })];
  assert.deepEqual(currentRepeats(both, FIXED_NOW).map((row) => [row.id, row.on_date]), [
    ['run', '2026-10-12'], ['run', '2026-10-14'], ['read', '2026-10-13'], ['read', '2026-10-14'],
  ]);
});

test('顶部待办数：按日期重复的日程整条算一次，不看学期与周次', () => {
  const todos = [...daily(), ...weekly([4]), ...daily({ id: 'read' })];
  assert.equal(countTodos({ exams: [], todos, semester, week: 6, timeZone: TIME_ZONE }, FIXED_NOW), 5);
  assert.equal(countTodos({ exams: [], todos, semester, week: 3, timeZone: TIME_ZONE }, FIXED_NOW), 2);
  assert.equal(countTodos({ exams: [], todos: daily(), semester: null, week: 1, timeZone: TIME_ZONE }, FIXED_NOW), 1);
});

test('顶部待办数：考试只计没考完且没勾选完成的，不看周次', () => {
  const exam = (id: string, overrides: Partial<EventRow>): EventRow => eventRowOf({ id, type: 'exam', ...overrides });
  const count = (exams: EventRow[], todos: EventRow[] = [], now = FIXED_NOW): number =>
    countTodos({ exams, todos, semester, week: 6, timeZone: TIME_ZONE }, now);
  const start = FIXED_NOW + 1000;
  const end = FIXED_NOW + 2000;

  assert.equal(count([exam('a', { start_at: start }), exam('b', { start_at: start, end_at: end })]), 2);
  assert.equal(count([exam('later', { on_date: '2027-01-05', start_at: dateWallClockToEpoch('2027-01-05', '09:00', TIME_ZONE) })]), 1);
  assert.equal(count([exam('done', { start_at: start, done: 1, updated_at: FIXED_NOW })]), 0);

  const timed = [exam('b', { start_at: start, end_at: end, manual_done: 1 })];
  assert.deepEqual([start, end - 1, end].map((now) => count(timed, [], now)), [1, 1, 0]);
  const startOnly = [exam('a', { start_at: start })];
  assert.deepEqual([start - 1, start].map((now) => count(startOnly, [], now)), [1, 0]);

  const over = dateWallClockToEpoch('2026-10-14', '00:00', TIME_ZONE);
  const dateOnly = [exam('day', { on_date: '2026-10-13' })];
  assert.deepEqual([over - 1, over].map((now) => count([], dateOnly, now)), [1, 0]);
  assert.equal(count([], [exam('open', {})]), 1);
  assert.equal(count([], [exam('open', { done: 1 })]), 0);

  assert.equal(count([exam('a', { start_at: start })], weekly([4])), 4);
});
