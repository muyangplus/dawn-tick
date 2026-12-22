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
  assert.equal(countTodos({ todos, semester, week: 6 }), 4);
  assert.equal(countTodos({ todos, semester, week: 3 }), 1);
});
