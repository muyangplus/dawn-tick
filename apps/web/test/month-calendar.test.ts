import test from 'node:test';
import assert from 'node:assert/strict';
import { dateWallClockToEpoch, dayOfWeek, expandRepeats, weeksToMask, type EventRow, type SemesterRow } from '@dawn-tick/core';
import { semesterRow } from '@dawn-tick/core/testing';
import { monthDays, monthOf, shiftMonth, type MonthDay } from '../src/lib/month-calendar.ts';
import type { AppData } from '../src/data.ts';
import { appDataOf, eventRowOf } from './kit/app-data.ts';

const ZONE = 'Asia/Shanghai';
const MONTH = '2026-10';

const at = (date: string, time: string): number => dateWallClockToEpoch(date, time, ZONE);

function dayOf(overrides: Partial<AppData>, date: string, month = MONTH): MonthDay {
  const day = monthDays(appDataOf(overrides), month).find((item) => item.date === date);
  assert.ok(day !== undefined, `${month} 的日历格里没有 ${date}`);
  return day;
}

/** 有条目的日期 → 标题，用来同时断言「出现在这天」与「别的日期没有」 */
function titlesByDate(overrides: Partial<AppData>, month = MONTH): Record<string, string[]> {
  const listed = monthDays(appDataOf(overrides), month).filter((day) => day.items.length > 0);
  return Object.fromEntries(listed.map((day) => [day.date, day.items.map((item) => item.title)]));
}

test('翻月：同年、跨年与一次翻多个月', () => {
  assert.equal(monthOf('2026-10-18'), '2026-10');
  assert.equal(shiftMonth('2026-10', 1), '2026-11');
  assert.equal(shiftMonth('2026-10', -1), '2026-09');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
  assert.equal(shiftMonth('2026-10', 15), '2028-01');
  assert.equal(shiftMonth('2026-10', -22), '2024-12');
  assert.equal(shiftMonth('2026-10', 0), '2026-10');
});

test('日历格：周一开头，用前后月的日期补齐整周', () => {
  // 2026-08-01 是周六、08-31 是周一，要占 6 行
  const days = monthDays(appDataOf(), '2026-08');
  assert.equal(days.length, 42);
  assert.equal(days[0]?.date, '2026-07-27');
  assert.equal(days.at(-1)?.date, '2026-09-06');
  assert.deepEqual(days.map((day) => dayOfWeek(day.date)), Array.from({ length: 42 }, (_, index) => (index % 7) + 1));
  assert.equal(new Set(days.map((day) => day.date)).size, 42);
  const inside = days.filter((day) => day.inMonth).map((day) => day.date);
  assert.deepEqual([inside.length, inside[0], inside.at(-1)], [31, '2026-08-01', '2026-08-31']);
});

test('日历格：月末刚好是周日时不多出一行', () => {
  const may = monthDays(appDataOf(), '2026-05');
  assert.deepEqual([may.length, may[0]?.date, may.at(-1)?.date], [35, '2026-04-27', '2026-05-31']);
  // 周一开头、周日结尾的 2 月正好 4 行，没有别的月份的日期
  const february = monthDays(appDataOf(), '2027-02');
  assert.deepEqual([february.length, february[0]?.date, february.at(-1)?.date], [28, '2027-02-01', '2027-02-28']);
  assert.ok(february.every((day) => day.inMonth));
});

test('日历格：12 月补到次年 1 月', () => {
  const days = monthDays(appDataOf(), '2026-12');
  assert.deepEqual([days.length, days[0]?.date, days.at(-1)?.date], [35, '2026-11-30', '2027-01-03']);
  assert.deepEqual(days.filter((day) => !day.inMonth).map((day) => day.date), ['2026-11-30', '2027-01-01', '2027-01-02', '2027-01-03']);
});

test('考试：有开考时间的与只有日期的都列出', () => {
  const timed = eventRowOf({ id: 'x-1', type: 'exam', title: '高数期中', start_at: at('2026-10-20', '09:00'), end_at: at('2026-10-20', '11:00') });
  const dated = eventRowOf({ id: 'x-2', type: 'exam', title: '英语期中', on_date: '2026-10-22' });
  const data = { exams: [timed], todos: [dated] };
  assert.deepEqual(titlesByDate(data), { '2026-10-20': ['高数期中'], '2026-10-22': ['英语期中'] });
  assert.deepEqual(['2026-10-20', '2026-10-22'].map((date) => dayOf(data, date).items[0]?.kind), ['exam', 'exam']);
});

test('作业按截止日，日程按开始日', () => {
  const span = { start_at: at('2026-10-12', '08:00'), due_at: at('2026-10-15', '22:00') };
  const todos = [
    eventRowOf({ id: 'h', type: 'homework', title: '习题', ...span }),
    eventRowOf({ id: 't', type: 'todo', title: '大作品', ...span }),
    eventRowOf({ id: 'p', type: 'temp', title: '临时安排', start_at: at('2026-10-14', '10:00') }),
    eventRowOf({ id: 'd', type: 'todo', title: '只有截止', due_at: at('2026-10-16', '10:00') }),
  ];
  assert.deepEqual(titlesByDate({ todos }), {
    '2026-10-12': ['大作品'],
    '2026-10-14': ['临时安排'],
    '2026-10-15': ['习题'],
    '2026-10-16': ['只有截止'],
  });
  assert.equal(dayOf({ todos }, '2026-10-15').items[0]?.kind, 'homework');
  assert.equal(dayOf({ todos }, '2026-10-12').items[0]?.kind, 'plan');
  assert.equal(dayOf({ todos }, '2026-10-14').items[0]?.kind, 'plan');
});

test('on_date 优先于各个时刻', () => {
  const times = { on_date: '2026-10-08', start_at: at('2026-10-12', '08:00'), due_at: at('2026-10-15', '22:00') };
  const exams = [eventRowOf({ id: 'x', type: 'exam', title: '考试', ...times })];
  const todos = [
    eventRowOf({ id: 'h', type: 'homework', title: '作业', ...times }),
    eventRowOf({ id: 't', type: 'todo', title: '日程', ...times }),
  ];
  assert.deepEqual(titlesByDate({ exams, todos }), { '2026-10-08': ['考试', '作业', '日程'] });
});

test('时刻按 data.timeZone 换算日期', () => {
  // 上海 10-13 00:30，纽约还是 10-12 中午
  const instant = Date.UTC(2026, 9, 12, 16, 30);
  const data = {
    exams: [eventRowOf({ id: 'x', type: 'exam', title: '考试', start_at: instant })],
    todos: [eventRowOf({ id: 'h', type: 'homework', title: '作业', due_at: instant })],
  };
  assert.deepEqual(titlesByDate({ ...data, timeZone: ZONE }), { '2026-10-13': ['考试', '作业'] });
  assert.deepEqual(titlesByDate({ ...data, timeZone: 'America/New_York' }), { '2026-10-12': ['考试', '作业'] });
});

test('同一天考试排最前，其次作业、日程，同类保持原顺序', () => {
  const on = (id: string, type: EventRow['type'], title: string): EventRow => eventRowOf({ id, type, title, on_date: '2026-10-21' });
  const data = {
    exams: [eventRowOf({ id: 'x-1', type: 'exam', title: '晚间考试', start_at: at('2026-10-21', '19:00') })],
    todos: [on('t-1', 'todo', '日程一'), on('h-1', 'homework', '作业一'), on('t-2', 'temp', '日程二'), on('x-2', 'exam', '无时间考试'), on('h-2', 'homework', '作业二')],
  };
  const { items } = dayOf(data, '2026-10-21');
  assert.deepEqual(items.map((item) => item.title), ['晚间考试', '无时间考试', '作业一', '作业二', '日程一', '日程二']);
  assert.deepEqual(items.map((item) => item.kind), ['exam', 'exam', 'homework', 'homework', 'plan', 'plan']);
});

test('放假、调休上班与补课标记只落在对应日期', () => {
  const data = {
    holidayLabels: new Map([['2026-10-01', '国庆节']]),
    workdayDates: ['2026-10-10', '2026-10-17'],
    makeupDays: new Map([['2026-10-10', 3]]) as AppData['makeupDays'],
  };
  const marks = monthDays(appDataOf(data), MONTH)
    .filter((day) => day.holiday !== null || day.workday || day.makeup !== null)
    .map((day) => [day.date, day.holiday, day.workday, day.makeup]);
  assert.deepEqual(marks, [
    ['2026-10-01', '国庆节', false, null],
    ['2026-10-10', null, true, 3],
    ['2026-10-17', null, true, null],
  ]);
});

test('前后月的补齐日期同样带条目与放假标记', () => {
  const data = {
    todos: [eventRowOf({ id: 't', title: '月底安排', on_date: '2026-09-30' })],
    holidayLabels: new Map([['2026-09-30', '校庆']]),
  };
  const day = dayOf(data, '2026-09-30');
  assert.deepEqual([day.inMonth, day.holiday, day.items.map((item) => item.title)], [false, '校庆', ['月底安排']]);
});

test('完成状态跟随条目，重复的作业每周各算一次', () => {
  const semester = semesterRow({ id: 'sem-1', start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow;
  const due = at('2026-10-06', '20:00');
  const weekly = eventRowOf({
    id: 'hw',
    type: 'homework',
    title: '周报',
    on_date: '2026-10-06',
    start_at: due,
    due_at: due,
    weeks_mask: weeksToMask([5, 6, 8]),
    as_day_of_week: 2,
    done_mask: weeksToMask([6]),
  });
  const data = {
    exams: [eventRowOf({ id: 'x', type: 'exam', title: '考试', start_at: at('2026-10-09', '09:00'), done: 1 })],
    todos: expandRepeats([weekly], semester, ZONE),
  };
  const listed = monthDays(appDataOf(data), MONTH).flatMap((day) => day.items.map((item) => ({ date: day.date, ...item })));
  assert.deepEqual(listed.map((item) => [item.date, item.title, item.done]), [
    ['2026-10-06', '周报', false],
    ['2026-10-09', '考试', true],
    ['2026-10-13', '周报', true],
    ['2026-10-27', '周报', false],
  ]);
  assert.equal(new Set(listed.map((item) => item.key)).size, listed.length, '各次的 key 不重复');
});

test('没有日期也没有时刻的条目不出现', () => {
  const todos = [eventRowOf({ id: 't', title: '随手记' }), eventRowOf({ id: 'h', type: 'homework', title: '没定截止' })];
  assert.deepEqual(titlesByDate({ todos }), {});
});
