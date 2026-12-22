import test from 'node:test';
import assert from 'node:assert/strict';
import { expandEventDates } from '../src/event-dates.ts';
import { weeksToMask } from '../src/weeks.ts';
import { semesterRow } from './kit/index.ts';

const semester = semesterRow({ total_weeks: 10 });

function event(onDate: string | null, weeks: number[] | null) {
  return { on_date: onDate, weeks_mask: weeks === null ? null : weeksToMask(weeks) };
}

test('按周次展开到各周的同一天', () => {
  assert.deepEqual(expandEventDates(event('2026-09-10', [1, 2, 4]), semester), ['2026-09-10', '2026-09-17', '2026-10-01']);
  assert.deepEqual(expandEventDates(event('2026-09-13', [1, 2]), semester), ['2026-09-13', '2026-09-20'], '周日仍属同一周');
});

test('开学日不是周一时按所在周算第 1 周', () => {
  const midweek = semesterRow({ start_date: '2026-09-09' });
  assert.deepEqual(expandEventDates(event('2026-09-10', [1, 2]), midweek), ['2026-09-10', '2026-09-17']);
});

test('没有周次、位图为 0、没有学期时只有当天', () => {
  assert.deepEqual(expandEventDates(event('2026-09-10', null), semester), ['2026-09-10']);
  assert.deepEqual(expandEventDates(event('2026-09-10', []), semester), ['2026-09-10']);
  assert.deepEqual(expandEventDates(event('2026-09-10', [1, 2]), null), ['2026-09-10']);
  assert.deepEqual(expandEventDates(event(null, [1, 2]), semester), []);
});

test('超出学期的周次不展开', () => {
  assert.deepEqual(expandEventDates(event('2026-09-10', [1, 11]), semester), ['2026-09-10']);
});
