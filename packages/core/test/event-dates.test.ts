import test from 'node:test';
import assert from 'node:assert/strict';
import { REPEAT_MAX_DAYS, dateList, dateListText, expandEventDates, ruleDates } from '../src/event-dates.ts';
import { addDays } from '../src/time.ts';
import type { RepeatFreq } from '../src/types.ts';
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

// ---- 按日期重复 ----

const rule = (from: string | null, freq: RepeatFreq | null, until: string | null, skip = '') =>
  ({ on_date: from, repeat_freq: freq, repeat_until: until, skip_dates: skip });

test('按日期重复：每天、每周从首次日期起，截止当天含在内', () => {
  assert.deepEqual(ruleDates(rule('2026-12-30', 'day', '2027-01-02')), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(ruleDates(rule('2026-09-10', 'week', '2026-09-24')), ['2026-09-10', '2026-09-17', '2026-09-24']);
  assert.deepEqual(ruleDates(rule('2026-09-10', 'week', '2026-09-23')), ['2026-09-10', '2026-09-17'], '截止早一天就少一次');
  assert.deepEqual(ruleDates(rule('2026-09-10', 'day', '2026-09-10')), ['2026-09-10'], '截止就是首次');
});

test('按日期重复：每月取首次的那一天，没有这一天的月份跳过', () => {
  assert.deepEqual(ruleDates(rule('2026-10-15', 'month', '2027-01-15')), ['2026-10-15', '2026-11-15', '2026-12-15', '2027-01-15']);
  assert.deepEqual(ruleDates(rule('2026-08-31', 'month', '2027-01-31')), ['2026-08-31', '2026-10-31', '2026-12-31', '2027-01-31']);
  assert.deepEqual(ruleDates(rule('2027-12-29', 'month', '2028-03-29')), ['2027-12-29', '2028-01-29', '2028-02-29', '2028-03-29'], '闰年有 2 月 29 日');
  assert.deepEqual(ruleDates(rule('2026-12-29', 'month', '2027-03-29')), ['2026-12-29', '2027-01-29', '2027-03-29'], '平年没有');
});

test('按日期重复：最长两年，更晚的截止日期不再展开', () => {
  const last = addDays('2026-09-10', REPEAT_MAX_DAYS);
  const daily = ruleDates(rule('2026-09-10', 'day', '2040-01-01')) ?? [];
  assert.deepEqual([daily.length, daily.at(-1)], [REPEAT_MAX_DAYS + 1, last]);
  assert.deepEqual(ruleDates(rule('2026-09-10', 'day', last))?.at(-1), last);
  const monthly = ruleDates(rule('2026-09-10', 'month', '2040-01-01')) ?? [];
  assert.deepEqual([monthly.length, monthly.at(-1)], [25, '2028-09-10']);
});

test('按日期重复：跳过的去掉，不在规则里的跳过日期不影响', () => {
  assert.deepEqual(ruleDates(rule('2026-09-10', 'day', '2026-09-13', '2026-09-11,2026-09-13,2026-10-01')), ['2026-09-10', '2026-09-12']);
  assert.deepEqual(ruleDates(rule('2026-09-10', 'month', '2026-11-10', '2026-10-10')), ['2026-09-10', '2026-11-10']);
  assert.deepEqual(ruleDates(rule('2026-09-10', 'day', '2026-09-10', '2026-09-10')), []);
});

test('按日期重复：没有规则、首次或截止时返回 null，缺列的旧数据也一样', () => {
  assert.equal(ruleDates(rule('2026-09-10', null, null)), null);
  assert.equal(ruleDates(rule(null, 'day', '2026-09-12')), null);
  assert.equal(ruleDates(rule('2026-09-10', 'day', null)), null);
  assert.equal(ruleDates({ on_date: '2026-09-10' }), null);
});

test('按日期重复的展开不看学期：没有学期或超出学期都照排', () => {
  const daily = { ...rule('2026-08-01', 'day', '2026-08-02'), weeks_mask: null };
  assert.deepEqual(expandEventDates(daily, null), ['2026-08-01', '2026-08-02']);
  assert.deepEqual(expandEventDates(daily, semester), ['2026-08-01', '2026-08-02']);
});

test('日期清单：空值为空数组，写回时去重并升序', () => {
  assert.deepEqual([dateList(null), dateList(undefined), dateList('')], [[], [], []]);
  assert.deepEqual(dateList('2026-09-10,2026-09-12'), ['2026-09-10', '2026-09-12']);
  assert.equal(dateListText(['2026-09-12', '2026-09-10', '2026-09-12']), '2026-09-10,2026-09-12');
  assert.equal(dateListText([]), '');
});
