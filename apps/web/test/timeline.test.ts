import test from 'node:test';
import assert from 'node:assert/strict';
import {
  currentPeriod,
  minutesOfDay,
  nowRatio,
  slotRangeRatio,
  timelineBounds,
} from '../src/lib/timeline.ts';
import { formatCountdown, formatDayCountdown, formatRemaining, formatShortCountdown } from '../src/lib/format.ts';
import { buildTimeline, splitTimeline } from '../src/screens/cards/timeline.ts';
import type { AppData } from '../src/data.ts';
import { appDataOf, eventRowOf } from './kit/app-data.ts';
import { dateWallClockToEpoch, expandRepeats, weeksToMask, type EventRow, type ManagedCourse, type Occurrence, type SemesterRow, type TimeSlotRow } from '@dawn-tick/core';
import { semesterRow } from '@dawn-tick/core/testing';

const LESSON: Occurrence = {
  date: '2026-10-13',
  semesterId: 'sem-1',
  scheduleId: 'sch-1',
  courseId: 'c-1',
  courseName: '高等数学',
  shortName: '高数',
  color: '#4F8DFD',
  periodStart: 1,
  periodEnd: 2,
  startAt: Date.UTC(2026, 9, 13, 0, 0, 0),
  endAt: Date.UTC(2026, 9, 13, 1, 40, 0),
  room: '教三-201',
  cancelled: false,
};

const CANCEL_EVENT = {
  id: 'e-cancel',
  type: 'reschedule',
  title: '停课：高等数学',
  on_date: '2026-10-13',
  action: 'cancel',
  done: 0,
  start_at: null,
  end_at: null,
  new_date: null,
  new_period_start: null,
  new_period_end: null,
  new_room: null,
  location: null,
} as unknown as EventRow;

function makeData(overrides: Partial<AppData> = {}): AppData {
  return appDataOf({
    timeZone: 'Asia/Shanghai',
    today: '2026-10-13',
    todayOfWeek: 2,
    week: 6,
    viewWeek: 6,
    weekStartDate: '2026-10-12',
    hasLessons: true,
    courses: [],
    lessonsByDate: new Map([['2026-10-13', [LESSON]]]),
    holidayLabels: new Map(),
    workdayDates: [],
    makeupDays: new Map(),
    undecidedWorkdays: [],
    semester: null,
    semesters: [],
    slots: [],
    grid: new Map(),
    todayLessons: [LESSON],
    todoSort: 'start',
    // 这里的停课用例都在验证条目怎么显示，默认打开；关掉时的行为另有用例
    showCancelled: true,
    currentLesson: undefined,
    nextLesson: undefined,
    exams: [],
    todos: [],
    labs: [],
    countdowns: [],
    reschedules: [],
    ...overrides,
  });
}

const SLOTS = [
  { periodNo: 1, startTime: '08:00', endTime: '08:45' },
  { periodNo: 2, startTime: '08:55', endTime: '09:40' },
  { periodNo: 3, startTime: '10:00', endTime: '10:45' },
];

test('时间解析与范围', () => {
  assert.equal(minutesOfDay('08:00'), 480);
  assert.equal(minutesOfDay('8:05'), 485);
  assert.throws(() => minutesOfDay('八点'), /时间格式不对/);
  assert.deepEqual(timelineBounds(SLOTS), { start: 480, end: 645 });
  assert.equal(timelineBounds([]), null);
});

test('当前时间比例', () => {
  assert.equal(nowRatio([], 500), null);
  assert.equal(nowRatio(SLOTS, 400), null);
  assert.equal(nowRatio(SLOTS, 700), null);
  assert.equal(nowRatio(SLOTS, 480), 0);
  assert.equal(nowRatio(SLOTS, 645), 1);
  const mid = nowRatio(SLOTS, 562.5);
  assert.ok(mid !== null && Math.abs(mid - 0.5) < 1e-9);
});

test('节次区间比例', () => {
  const first = slotRangeRatio(SLOTS, '08:00', '08:45');
  assert.ok(first !== null);
  assert.equal(first.top, 0);
  assert.ok(Math.abs(first.height - 45 / 165) < 1e-9);
  const last = slotRangeRatio(SLOTS, '10:00', '10:45');
  assert.ok(last !== null && Math.abs(last.top + last.height - 1) < 1e-9);
  assert.equal(slotRangeRatio([], '08:00', '08:45'), null);
});

test('当前节次', () => {
  assert.equal(currentPeriod(SLOTS, 480), 1);
  assert.equal(currentPeriod(SLOTS, 500), 1);
  assert.equal(currentPeriod(SLOTS, 530), null);
  assert.equal(currentPeriod(SLOTS, 470), null);
  assert.equal(currentPeriod(SLOTS, 600), 3);
});

test('倒计时格式', () => {
  assert.equal(formatCountdown(-1), '即将开始');
  assert.equal(formatCountdown(65_000), '01:05');
  assert.equal(formatCountdown(3_665_000), '1:01:05');
  assert.equal(formatShortCountdown(90_000), '1 分钟');
  assert.equal(formatShortCountdown(3_600_000), '1 小时');
  assert.equal(formatShortCountdown(5_400_000), '1 小时 30 分');
  assert.equal(formatDayCountdown(1_000_000 + 86_400_000 * 2, 1_000_000, 'Asia/Shanghai'), '2 天');
  assert.equal(formatDayCountdown(500, 1_000_000, 'Asia/Shanghai'), '今天');
});

test('剩余时间格式', () => {
  const base = 1_000_000;
  assert.equal(formatRemaining(base + 65_000, base), '01:05');
  assert.equal(formatRemaining(base + 3_665_000, base), '1:01:05');
  assert.equal(formatRemaining(base, base), '00:00');
  assert.equal(formatRemaining(base - 5_000, base), '00:00');
});

test('待办排序：按类型时作业排在日程前，按开始时间时以时间先后为准', () => {
  const todo = (id: string, type: EventRow['type'], title: string, startAt: number): EventRow =>
    ({
      id,
      type,
      title,
      on_date: '2026-10-13',
      start_at: startAt,
      due_at: null,
      end_at: null,
      done: 0,
      countdown: 0,
      manual_done: 0,
      subject: null,
      location: null,
      note: null,
      period_start: null,
      period_end: null,
      weeks_mask: null,
      start_time: null,
      end_time: null,
      show_in_timetable: 0,
      nature: null,
      as_day_of_week: null,
    }) as unknown as EventRow;
  const at = (hour: number): number => Date.UTC(2026, 9, 13, hour, 0, 0);
  const todos = [todo('t-1', 'temp', '组会', at(1)), todo('t-2', 'homework', '交作业', at(6))];
  const byStart = buildTimeline(makeData({ todos }), '2026-10-13', at(0));
  const byType = buildTimeline(makeData({ todos, todoSort: 'type' }), '2026-10-13', at(0));
  const titles = (items: ReturnType<typeof buildTimeline>): string[] =>
    items.filter((item) => item.kind === 'todo').map((item) => item.title);
  assert.deepEqual(titles(byStart), ['组会', '交作业']);
  assert.deepEqual(titles(byType), ['交作业', '组会']);
});

test('时间线：进行中的课带 running 标记，到点后进已完成', () => {
  const data = makeData();
  const during = buildTimeline(data, '2026-10-13', Date.UTC(2026, 9, 13, 0, 30, 0));
  assert.equal(during.length, 1);
  assert.equal(during[0]?.running, true);
  assert.equal(during[0]?.completed, false);
  assert.equal(splitTimeline(during).main.length, 1);

  const after = buildTimeline(data, '2026-10-13', Date.UTC(2026, 9, 13, 2, 0, 0));
  assert.equal(after[0]?.running, false);
  assert.equal(after[0]?.completed, true);
  assert.equal(splitTimeline(after).completed.length, 1);
});

test('时间线：停课记录默认已完成，不计入未完成安排', () => {
  const data = makeData({ reschedules: [CANCEL_EVENT] });
  const items = buildTimeline(data, '2026-10-13', Date.UTC(2026, 9, 13, 0, 30, 0));
  const cancel = items.find((item) => item.key === 'adjust-e-cancel');
  assert.ok(cancel !== undefined);
  // 没关联排课：时间列写「停课」，副标题留空
  assert.equal(cancel.statusText, '停课');
  assert.equal(cancel.detail, '');
  assert.equal(cancel.done, true);
  assert.equal(cancel.completed, true);
  assert.equal(cancel.checkable, false);
  const { main, completed } = splitTimeline(items);
  assert.equal(completed.filter((item) => item.key === 'adjust-e-cancel').length, 1);
  assert.equal(main.filter((item) => item.key === 'adjust-e-cancel').length, 0);
});

/** 作息表：第 3、4 节 10:00–11:40 */
const SLOT_ROWS = [
  { period_no: 3, start_time: '10:00', end_time: '10:45' },
  { period_no: 4, start_time: '10:55', end_time: '11:40' },
] as unknown as TimeSlotRow[];

function courseWith(schedule: Partial<ManagedCourse['schedules'][number]>): ManagedCourse {
  return {
    id: 'c-2',
    name: '大学物理',
    shortName: null,
    teacher: null,
    location: null,
    color: '#4F8DFD',
    credits: null,
    note: null,
    schedules: [
      {
        id: 'sch-phy',
        dayOfWeek: 2,
        periodStart: 3,
        periodEnd: 4,
        weeks: [6],
        room: null,
        startTime: null,
        endTime: null,
        ...schedule,
      },
    ],
  };
}

const PHYSICS_CANCEL = { ...CANCEL_EVENT, id: 'e-phy', title: '停课：大学物理', ref_schedule_id: 'sch-phy' } as EventRow;

test('时间线：停课条目副标题是原节次与作息表时间，按原开始时间排序', () => {
  const data = makeData({ courses: [courseWith({})], slots: SLOT_ROWS, reschedules: [PHYSICS_CANCEL] });
  const items = buildTimeline(data, '2026-10-13', Date.UTC(2026, 9, 13, 0, 30, 0));
  const cancel = items.find((item) => item.key === 'adjust-e-phy');
  assert.ok(cancel !== undefined);
  assert.equal(cancel.statusText, '停课');
  assert.equal(cancel.detail, '第 3–4 节 10:00–11:40');
  assert.equal(cancel.minute, 600);
  assert.equal(cancel.completed, true);
});

test('时间线：停课条目的时间以排课自定义时间为准', () => {
  const data = makeData({
    courses: [courseWith({ startTime: '13:30', endTime: '15:05' })],
    slots: SLOT_ROWS,
    reschedules: [PHYSICS_CANCEL],
  });
  const cancel = buildTimeline(data, '2026-10-13', Date.UTC(2026, 9, 13, 0, 30, 0)).find((item) => item.key === 'adjust-e-phy');
  assert.equal(cancel?.detail, '第 3–4 节 13:30–15:05');
  assert.equal(cancel?.minute, 13 * 60 + 30);
});

test('时间线：停课排课没有作息时间时只写节次', () => {
  const data = makeData({ courses: [courseWith({ periodStart: 7, periodEnd: 7 })], slots: SLOT_ROWS, reschedules: [PHYSICS_CANCEL] });
  const cancel = buildTimeline(data, '2026-10-13', Date.UTC(2026, 9, 13, 0, 30, 0)).find((item) => item.key === 'adjust-e-phy');
  assert.equal(cancel?.detail, '第 7 节');
});

test('时间线：找不到停课对应的排课时副标题留空', () => {
  const orphan = { ...PHYSICS_CANCEL, ref_schedule_id: 'sch-gone' } as EventRow;
  const data = makeData({ courses: [courseWith({})], slots: SLOT_ROWS, reschedules: [orphan] });
  const cancel = buildTimeline(data, '2026-10-13', Date.UTC(2026, 9, 13, 0, 30, 0)).find((item) => item.key === 'adjust-e-phy');
  assert.equal(cancel?.detail, '');
  assert.equal(cancel?.statusText, '停课');
});

test('时间线：非停课的调整不带 statusText', () => {
  const move = {
    ...CANCEL_EVENT,
    id: 'e-move',
    action: 'move',
    new_date: '2026-10-15',
    new_period_start: 5,
    new_period_end: 6,
  } as EventRow;
  const item = buildTimeline(makeData({ reschedules: [move] }), '2026-10-13', 0).find((entry) => entry.key === 'adjust-e-move');
  assert.equal(item?.statusText, null);
  assert.equal(item?.detail, '改至 2026-10-15 第 5–6 节');
});

test('时间线：「显示停课课程」关闭时不列停课条目，其他调整照常', () => {
  const move = {
    ...CANCEL_EVENT,
    id: 'e-move',
    on_date: '2026-10-13',
    action: 'move',
    new_date: '2026-10-13',
    new_period_start: 5,
    new_period_end: 6,
  } as EventRow;
  const now = Date.UTC(2026, 9, 13, 0, 30, 0);
  const hidden = buildTimeline(
    makeData({ showCancelled: false, courses: [courseWith({})], slots: SLOT_ROWS, reschedules: [CANCEL_EVENT, PHYSICS_CANCEL, move] }),
    '2026-10-13',
    now,
  );
  assert.equal(hidden.some((item) => item.key === 'adjust-e-cancel' || item.key === 'adjust-e-phy'), false);
  assert.ok(hidden.some((item) => item.key === 'adjust-e-move'), '改期不受停课开关影响');
  assert.ok(hidden.some((item) => item.kind === 'lesson'), '照常上的课仍在');
  assert.equal(splitTimeline(hidden).completed.some((item) => item.statusText === '停课'), false);

  const shown = buildTimeline(
    makeData({ showCancelled: true, courses: [courseWith({})], slots: SLOT_ROWS, reschedules: [CANCEL_EVENT, PHYSICS_CANCEL, move] }),
    '2026-10-13',
    now,
  );
  assert.ok(shown.some((item) => item.key === 'adjust-e-cancel'));
  assert.ok(shown.some((item) => item.key === 'adjust-e-phy'));
  assert.ok(shown.some((item) => item.key === 'adjust-e-move'));
});

test('时间线：AppData 默认不列停课条目', () => {
  const data = appDataOf({ today: '2026-10-13', reschedules: [CANCEL_EVENT] });
  assert.equal(data.showCancelled, false);
  assert.equal(buildTimeline(data, '2026-10-13', Date.UTC(2026, 9, 13, 0, 30, 0)).length, 0);
});

test('C12 每周重复的实验在每个上课日都列出，其余日子不列', () => {
  // 学期自 2026-09-07（周一）起；实验首次在第 3 周周二，第 3、4、6 周上
  const lab = eventRowOf({
    id: 'e-lab',
    type: 'lab',
    title: '物理实验',
    on_date: '2026-09-22',
    period_start: 1,
    period_end: 2,
    weeks_mask: weeksToMask([3, 4, 6]),
    as_day_of_week: 2,
    show_in_timetable: 1,
  });
  const data = makeData({
    labs: [lab],
    lessonsByDate: new Map(),
    semester: semesterRow({ id: 'sem-1', start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow,
  });
  const listed = (date: string): number => buildTimeline(data, date, NOW_NOON).filter((item) => item.kind === 'lab').length;
  assert.deepEqual(['2026-09-22', '2026-09-29', '2026-10-13'].map(listed), [1, 1, 1]);
  assert.deepEqual(['2026-10-06', '2026-10-14', '2026-10-20'].map(listed), [0, 0, 0]);
});

const NOW_NOON = Date.UTC(2026, 9, 13, 4);

test('C13 只有一个时刻的关联待办：过点仍未完成，时间显示在开始位置', () => {
  const at = Date.UTC(2026, 9, 13, 1);
  const todo = eventRowOf({ id: 'e-todo', type: 'todo', title: '交报告', subject: 'c-1', on_date: '2026-10-13', start_at: at, due_at: at });
  const item = buildTimeline(makeData({ todos: [todo] }), '2026-10-13', NOW_NOON).find((entry) => entry.key === 'todo-e-todo');
  assert.ok(item !== undefined);
  assert.equal(item.startText, '09:00');
  assert.equal(item.endText, null);
  assert.equal(item.autoDone, false);
  assert.equal(item.completed, false);

  const ranged = { ...todo, id: 'e-range', due_at: at + 3_600_000, end_at: at + 3_600_000 };
  const past = buildTimeline(makeData({ todos: [ranged] }), '2026-10-13', NOW_NOON).find((entry) => entry.key === 'todo-e-range');
  assert.equal(past?.autoDone, true, '有结束时间的到点仍自动完成');
});

test('时间线：有步骤的作业显示完成进度，全部勾完不自动完成作业', () => {
  const homework = eventRowOf({ id: 'hw', type: 'homework', title: '课程论文', on_date: '2026-10-13', manual_done: 1 });
  const step = (id: string, done: 0 | 1): EventRow => eventRowOf({ id, parent_id: 'hw', title: id, done });
  const rowOf = (steps: EventRow[]) =>
    buildTimeline(
      makeData({ todos: [homework], steps: new Map(steps.length === 0 ? [] : [['hw', steps]]) }),
      '2026-10-13',
      Date.UTC(2026, 9, 13, 0, 0, 0),
    ).find((item) => item.key === 'todo-hw');
  assert.equal(rowOf([step('a', 1), step('b', 0), step('c', 0)])?.detail, '步骤 1 / 3');
  assert.equal(rowOf([])?.detail, '');
  const all = rowOf([step('a', 1), step('b', 1)]);
  assert.deepEqual([all?.detail, all?.done, all?.completed], ['步骤 2 / 2', false, false]);
});

test('时间线：重复的作业与实验每周各自完成，行上带的是当天那一次', () => {
  const semester = semesterRow({ id: 'sem-1', start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow;
  const due = dateWallClockToEpoch('2026-09-22', '20:00', 'Asia/Shanghai');
  const repeat = { on_date: '2026-09-22', weeks_mask: weeksToMask([3, 4, 6]), as_day_of_week: 2, done_mask: weeksToMask([4]) };
  const homework = eventRowOf({ id: 'hw', type: 'homework', title: '周报', manual_done: 1, start_at: due, due_at: due, ...repeat });
  const lab = eventRowOf({ id: 'lab', type: 'lab', title: '实验', period_start: 3, period_end: 4, show_in_timetable: 1, ...repeat });
  const data = makeData({ lessonsByDate: new Map(), semester, labs: [lab], todos: expandRepeats([homework], semester, 'Asia/Shanghai') });
  const rows = (date: string) =>
    buildTimeline(data, date, NOW_NOON).map((item) => [item.event?.id, item.event?.on_date, item.done, item.checkable]);
  assert.deepEqual(rows('2026-09-22'), [['lab', '2026-09-22', false, true], ['hw', '2026-09-22', false, true]]);
  assert.deepEqual(rows('2026-09-29'), [['lab', '2026-09-29', true, true], ['hw', '2026-09-29', true, true]]);
  assert.deepEqual(rows('2026-10-06'), []);
  assert.deepEqual(rows('2026-10-13'), [['lab', '2026-10-13', false, true], ['hw', '2026-10-13', false, true]]);
  const late = buildTimeline(data, '2026-10-13', NOW_NOON).find((item) => item.event?.id === 'hw');
  assert.equal(late?.endText, '20:00');
});

/** 2026-10-13 当天的几条，优先级与时间先后不一致。 */
function prioritized(): EventRow[] {
  const at = (hour: number): number => dateWallClockToEpoch('2026-10-13', `${hour}:00`, 'Asia/Shanghai');
  const row = (id: string, hour: number, priority: number | null, type: EventRow['type'] = 'temp'): EventRow =>
    eventRowOf({ id, title: id, type, on_date: '2026-10-13', start_at: at(hour), priority });
  return [row('未标', 13, null), row('低', 14, 3), row('高晚', 18, 1, 'homework'), row('中', 15, 2), row('高早', 16, 1)];
}

test('待办排序：按优先级时高、中、低、未标，同级按时间；其他排序不看优先级', () => {
  const titles = (todoSort: AppData['todoSort']): string[] =>
    buildTimeline(makeData({ lessonsByDate: new Map(), todos: prioritized(), todoSort }), '2026-10-13', NOW_NOON).map((item) => item.title);
  assert.deepEqual(titles('priority'), ['高早', '高晚', '中', '低', '未标']);
  assert.deepEqual(titles('start'), ['未标', '低', '中', '高早', '高晚']);
});

test('时间线：带出优先级，没标或不认识的为 null；实验也带', () => {
  const lab = eventRowOf({ id: 'lab', type: 'lab', title: '实验', on_date: '2026-10-13', period_start: 1, priority: 2 });
  const odd = eventRowOf({ id: 'odd', title: '异常', on_date: '2026-10-13', priority: 7 });
  const items = buildTimeline(makeData({ lessonsByDate: new Map(), todos: [...prioritized(), odd], labs: [lab] }), '2026-10-13', NOW_NOON);
  const of = (title: string) => items.find((item) => item.title === title)?.priority;
  assert.deepEqual(['高早', '中', '低', '未标', '异常', '实验'].map(of), [1, 2, 3, null, null, 2]);
});

test('时间线：按日期重复的日程每次各列一条，写明重复方式，各自完成', () => {
  const run = eventRowOf({
    id: 'run', type: 'temp', title: '晨跑', on_date: '2026-10-12', start_at: dateWallClockToEpoch('2026-10-12', '20:00', 'Asia/Shanghai'),
    repeat_freq: 'day', repeat_until: '2026-10-15', done_dates: '2026-10-12', skip_dates: '2026-10-14',
  });
  const data = makeData({ lessonsByDate: new Map(), todos: expandRepeats([run], null, 'Asia/Shanghai') });
  const rows = (date: string) => buildTimeline(data, date, NOW_NOON).map((item) => [item.event?.on_date, item.startText, item.done]);
  assert.deepEqual(rows('2026-10-12'), [['2026-10-12', '20:00', true]]);
  assert.deepEqual(rows('2026-10-13'), [['2026-10-13', '20:00', false]]);
  assert.deepEqual(rows('2026-10-14'), [], '跳过的不列');
  assert.deepEqual(rows('2026-10-15'), [['2026-10-15', '20:00', false]]);
  const detail = (freq: 'day' | 'week' | 'month' | null) =>
    buildTimeline(makeData({ lessonsByDate: new Map(), todos: [{ ...run, repeat_freq: freq }] }), '2026-10-12', NOW_NOON)[0]?.detail;
  assert.deepEqual([detail('day'), detail('week'), detail('month'), detail(null)], ['每天', '每周', '每月', '']);
});

test('时间线：带开考时间的考试列在当天，别的日期没有', () => {
  const start = dateWallClockToEpoch('2026-10-15', '09:00', 'Asia/Shanghai');
  const end = dateWallClockToEpoch('2026-10-15', '11:00', 'Asia/Shanghai');
  const exam = eventRowOf({ id: 'e-exam', type: 'exam', title: '高数期中', on_date: '2026-10-15', start_at: start, end_at: end });
  // 没存日期的考试按开考时刻归到当天
  const undated = { ...exam, id: 'e-undated', title: '英语期中', on_date: null };
  const data = makeData({ exams: [exam, undated], lessonsByDate: new Map() });
  const rows = (date: string) =>
    buildTimeline(data, date, NOW_NOON).map((item) => [item.key, item.kind, item.startText, item.endText, item.completed]);
  assert.deepEqual(rows('2026-10-15'), [
    ['todo-e-exam', 'exam', '09:00', '11:00', false],
    ['todo-e-undated', 'exam', '09:00', '11:00', false],
  ]);
  assert.deepEqual(['2026-10-13', '2026-10-14', '2026-10-16'].map((date) => rows(date).length), [0, 0, 0]);
});
