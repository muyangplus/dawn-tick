import test from 'node:test';
import assert from 'node:assert/strict';
import { courseRow, scheduleRow, semesterRow, weekRange } from '@dawn-tick/core/testing';
import { addDays, weekOfDate, type CourseScheduleRow, type EventRow, type SemesterRow, type TimeSlotRow } from '@dawn-tick/core';
import { buildGrid } from '../src/data.ts';
import { eventRowOf } from './kit/app-data.ts';

const DATE = '2026-10-13';
const SLOTS = [
  ['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
  ['14:00', '14:45'], ['14:55', '15:40'], ['16:00', '16:45'], ['16:55', '17:40'],
].map(([start_time, end_time], index) => ({ period_no: index + 1, start_time, end_time }) as TimeSlotRow);

function cellOf(event: EventRow) {
  const { grid } = buildGrid({
    semester: semesterRow({ id: 'sem-1', start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow,
    slots: SLOTS,
    courses: [],
    schedules: [],
    events: [event],
    windowDates: [DATE],
    weekOfDay: [6],
    holidays: { holidayDates: new Set(), makeupDays: new Map() },
    timeZone: 'Asia/Shanghai',
  });
  return [...grid.values()].flat().find((cell) => cell.eventId === event.id);
}

const lab = eventRowOf({
  id: 'e-lab',
  type: 'lab',
  title: '物理实验',
  on_date: DATE,
  // 旧版表单把默认的 09:00 一起存了下来
  start_at: Date.UTC(2026, 9, 13, 1),
  period_start: 7,
  period_end: 8,
  show_in_timetable: 1,
});

test('C14 按节次上的实验占满节次格，不按存下来的 09:00 定位', () => {
  const cell = cellOf(lab);
  assert.ok(cell !== undefined);
  assert.deepEqual([cell.periodStart, cell.periodEnd, cell.customStart, cell.customEnd], [7, 8, null, null]);
  assert.deepEqual([cell.startTime, cell.endTime], ['16:00', '17:40']);
});

test('C14 填了自定义时间的实验仍按真实时间定位', () => {
  const cell = cellOf({ ...lab, start_time: '16:10', end_time: '18:00' });
  assert.deepEqual([cell?.customStart, cell?.customEnd], ['16:10', '18:00']);
});

/** 2026-10-05（第 5 周周一）起一周的主课：周四高数、周六选修、单周周四英语。 */
function weekGridOf(makeupDays: ReadonlyMap<string, number>, holidayDates: readonly string[] = []) {
  const windowDates = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11'];
  const { grid } = buildGrid({
    semester: semesterRow() as unknown as SemesterRow,
    slots: SLOTS,
    courses: [courseRow('c-math', '高等数学'), courseRow('c-art', '艺术鉴赏'), courseRow('c-even', '大学英语')],
    schedules: [
      scheduleRow('s-math', 'c-math', weekRange(1, 20), { day_of_week: 4 }),
      scheduleRow('s-art', 'c-art', weekRange(1, 20), { day_of_week: 6 }),
      scheduleRow('s-even', 'c-even', weekRange(2, 20, 2), { day_of_week: 4, period_start: 3, period_end: 4 }),
    ],
    events: [],
    windowDates,
    weekOfDay: windowDates.map(() => 5),
    holidays: { holidayDates: new Set(holidayDates), makeupDays: new Map(makeupDays) },
    timeZone: 'Asia/Shanghai',
  });
  return [...grid.entries()]
    .flatMap(([key, cells]) => cells.map((cell) => [key, cell.scheduleId, cell.dayOfWeek, cell.inWeek] as const))
    .sort((left, right) => `${left[0]}${left[1]}`.localeCompare(`${right[0]}${right[1]}`));
}

test('补课日按顶替的星期排课：原本周六的课不出现，非本周的课也跟着顶替的星期', () => {
  assert.deepEqual(weekGridOf(new Map()), [
    ['2026-10-08:1', 's-math', 4, true],
    ['2026-10-08:3', 's-even', 4, false],
    ['2026-10-10:1', 's-art', 6, true],
  ]);
  // 格子记的是所在列的星期，不是顶替的星期
  assert.deepEqual(weekGridOf(new Map([['2026-10-10', 4]])), [
    ['2026-10-08:1', 's-math', 4, true],
    ['2026-10-08:3', 's-even', 4, false],
    ['2026-10-10:1', 's-math', 6, true],
    ['2026-10-10:3', 's-even', 6, false],
  ]);
});

test('补课日顶替的星期没有课时当天为空', () => {
  assert.deepEqual(
    weekGridOf(new Map([['2026-10-10', 2]])).filter(([key]) => key.startsWith('2026-10-10')),
    [],
  );
});

test('按日期重复的日程逐日期铺格：跳过的与截止之后的不铺，每周与每月只落在当天', () => {
  const windowDates = ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18'];
  const cellsOf = (overrides: Partial<EventRow>) => {
    const event = eventRowOf({
      id: 'run', type: 'temp', title: '晨跑', on_date: '2026-10-05', start_at: Date.UTC(2026, 9, 5, 2), show_in_timetable: 1,
      repeat_freq: 'day', repeat_until: '2026-10-16', ...overrides,
    });
    const { grid } = buildGrid({
      semester: semesterRow() as unknown as SemesterRow,
      slots: SLOTS,
      courses: [],
      schedules: [],
      events: [event],
      windowDates,
      weekOfDay: windowDates.map(() => 6),
      holidays: { holidayDates: new Set(), makeupDays: new Map() },
      timeZone: 'Asia/Shanghai',
    });
    return [...grid.entries()].flatMap(([key, cells]) => cells.map((cell) => [key, cell.dayOfWeek])).sort();
  };
  assert.deepEqual(cellsOf({ skip_dates: '2026-10-14' }), [
    ['2026-10-12:3', 1], ['2026-10-13:3', 2], ['2026-10-15:3', 4], ['2026-10-16:3', 5],
  ]);
  assert.deepEqual(cellsOf({ repeat_freq: 'week' }), [['2026-10-12:3', 1]]);
  assert.deepEqual(cellsOf({ repeat_freq: 'month', on_date: '2026-09-17', repeat_until: '2026-12-17' }), [['2026-10-17:3', 6]]);
  assert.deepEqual(cellsOf({ on_date: '2026-10-14', repeat_until: '2026-10-15' }), [['2026-10-14:3', 3], ['2026-10-15:3', 4]], '首次之前不铺');
  assert.deepEqual(cellsOf({ show_in_timetable: 0 }), []);
});

const TERM = semesterRow({ start_date: '2026-09-07', total_weeks: 20 });

/** 第 `week` 周星期 `day` 的日期 */
const dateIn = (week: number, day = 1): string => addDays(TERM.start_date, (week - 1) * 7 + day - 1);

/** 从 `start` 起连看 `days` 天，列出「周次-星期 排课 上课 / 非本周」。 */
function lessonsFrom(schedules: CourseScheduleRow[], start: string, days = 7): string[] {
  const windowDates = Array.from({ length: days }, (_, index) => addDays(start, index));
  const { grid } = buildGrid({
    semester: TERM,
    slots: SLOTS,
    courses: [courseRow('c-math', '高等数学')],
    schedules,
    events: [],
    windowDates,
    weekOfDay: windowDates.map((date) => weekOfDate(date, TERM.start_date)),
    holidays: { holidayDates: new Set(), makeupDays: new Map() },
    timeZone: 'Asia/Shanghai',
  });
  return [...grid.values()]
    .flat()
    .sort((left, right) => left.date.localeCompare(right.date) || left.periodStart - right.periodStart)
    .map((cell) => `${weekOfDate(cell.date, TERM.start_date)}-${cell.dayOfWeek} ${cell.scheduleId} ${cell.inWeek ? '上课' : '非本周'}`);
}

test('第 14 周结课：第 14 周照常上课，第 15 周起不出现', () => {
  const schedules = [scheduleRow('s-math', 'c-math', weekRange(1, 14))];
  assert.deepEqual(lessonsFrom(schedules, dateIn(14)), ['14-1 s-math 上课']);
  assert.deepEqual(lessonsFrom(schedules, dateIn(15)), []);
  assert.deepEqual(lessonsFrom(schedules, dateIn(20)), []);
});

test('开课前显示非本周', () => {
  const schedules = [scheduleRow('s-math', 'c-math', weekRange(5, 14))];
  assert.deepEqual(lessonsFrom(schedules, dateIn(1)), ['1-1 s-math 非本周']);
  assert.deepEqual(lessonsFrom(schedules, dateIn(4)), ['4-1 s-math 非本周']);
  assert.deepEqual(lessonsFrom(schedules, dateIn(5)), ['5-1 s-math 上课']);
});

test('单双周：两次课之间显示非本周，最后一次之后不显示', () => {
  const odd = [scheduleRow('s-odd', 'c-math', weekRange(1, 13, 2))];
  assert.deepEqual(lessonsFrom(odd, dateIn(12)), ['12-1 s-odd 非本周']);
  assert.deepEqual(lessonsFrom(odd, dateIn(13)), ['13-1 s-odd 上课']);
  assert.deepEqual(lessonsFrom(odd, dateIn(14)), []);
  const even = [scheduleRow('s-even', 'c-math', weekRange(2, 14, 2))];
  assert.deepEqual(lessonsFrom(even, dateIn(13)), ['13-1 s-even 非本周']);
  assert.deepEqual(lessonsFrom(even, dateIn(14)), ['14-1 s-even 上课']);
  assert.deepEqual(lessonsFrom(even, dateIn(15)), []);
});

test('窗口跨两周：只有结课前的几列有课', () => {
  const daily = [1, 2, 3, 4, 5, 6, 7].map((day) => scheduleRow(`s-${day}`, 'c-math', weekRange(1, 14), { day_of_week: day }));
  assert.deepEqual(lessonsFrom(daily, dateIn(14, 5)), ['14-5 s-5 上课', '14-6 s-6 上课', '14-7 s-7 上课']);
  // 只在第 12、14 周上：第 13 周的几列还是非本周
  const sparse = daily.map((row) => scheduleRow(row.id, 'c-math', [12, 14], { day_of_week: row.day_of_week }));
  assert.deepEqual(lessonsFrom(sparse, dateIn(13, 6), 10), [
    '13-6 s-6 非本周', '13-7 s-7 非本周',
    ...[1, 2, 3, 4, 5, 6, 7].map((day) => `14-${day} s-${day} 上课`),
  ]);
});

test('同一门课的两个时段各自结课：只有结课的时段消失', () => {
  const schedules = [
    scheduleRow('s-short', 'c-math', weekRange(1, 14)),
    scheduleRow('s-long', 'c-math', weekRange(2, 18, 2), { day_of_week: 3, period_start: 3, period_end: 4 }),
  ];
  assert.deepEqual(lessonsFrom(schedules, dateIn(14)), ['14-1 s-short 上课', '14-3 s-long 上课']);
  assert.deepEqual(lessonsFrom(schedules, dateIn(15)), ['15-3 s-long 非本周']);
  assert.deepEqual(lessonsFrom(schedules, dateIn(16)), ['16-3 s-long 上课']);
});
