import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_SETTINGS,
  MemoryStorage,
  createCourse,
  createSchedule,
  createSemester,
  expandRepeats,
  validatedStorage,
  weeksToMask,
  type EventRow,
  type SemesterRow,
} from '@dawn-tick/core';
import { semesterRow } from '@dawn-tick/core/testing';
import {
  WIDGET_SNAPSHOT_KEY,
  WIDGET_TODO_LIMIT,
  WIDGET_TRANSPARENT_ALPHA,
  buildWidgetColors,
  buildWidgetSnapshot,
  buildWidgetSurface,
  withAlpha,
  writeWidgetSnapshot,
  type WidgetTodo,
} from '../src/widget-snapshot.ts';
import { PRESETS } from '../src/design/tokens.ts';
import { loadAppData, type LessonCell } from '../src/data.ts';
import { appDataOf, eventRowOf, lessonCellOf, occurrenceOf } from './kit/app-data.ts';
import { freezeDate } from './kit/clock.ts';

const appData = appDataOf;

const lesson = occurrenceOf({
  scheduleId: 's-1',
  courseId: 'c-1',
  courseName: '高等数学',
  room: '教三-201',
  color: '#4F8DFD',
  date: '2026-09-21',
  periodStart: 1,
  periodEnd: 2,
  startAt: 1790000000000,
  endAt: 1790003600000,
  cancelled: false,
});

const cell = lessonCellOf({
  scheduleId: 's-1',
  courseId: 'c-1',
  name: '高数',
  teacher: '张老师',
  room: '教三-201',
  color: '#4F8DFD',
  dayOfWeek: 1,
  periodStart: 1,
  periodEnd: 2,
  startTime: '08:00',
  endTime: '09:40',
  inWeek: true,
  holiday: false,
  cancelled: false,
});

test('无课时的快照', () => {
  const snapshot = buildWidgetSnapshot(appData(), DEFAULT_SETTINGS, 42);
  assert.equal(snapshot.updatedAt, 42);
  assert.equal(snapshot.week, 3);
  assert.equal(snapshot.timeZone, 'Asia/Shanghai');
  assert.equal(snapshot.background, 'light');
  assert.equal(snapshot.current, null);
  assert.equal(snapshot.next, null);
  assert.deepEqual(snapshot.today, []);
  assert.deepEqual(snapshot.grid, []);
  assert.deepEqual(snapshot.exams, []);
});

test('正在上课时快照给出 current 与剩余时间', () => {
  const snapshot = buildWidgetSnapshot(
    appData({ currentLesson: lesson, nextLesson: { ...lesson, courseName: '大学物理' } }),
    DEFAULT_SETTINGS,
    9,
  );
  assert.equal(snapshot.current?.title, '高等数学');
  assert.equal(snapshot.current?.endsAt, lesson.endAt);
  assert.equal(snapshot.next?.title, '大学物理');
});

test('有课时快照包含下一节、今日列表与周网格', () => {
  const data = appData({
    todayLessons: [lesson, { ...lesson, scheduleId: 's-2', courseName: '大学物理', room: null }],
    nextLesson: lesson,
    grid: new Map([['1:1', [cell]]]),
  });
  const snapshot = buildWidgetSnapshot(data, { ...DEFAULT_SETTINGS, widgetBackground: 'transparent' }, 7);

  assert.equal(snapshot.next?.title, '高等数学');
  assert.equal(snapshot.next?.room, '教三-201');
  assert.equal(snapshot.next?.startsAt, lesson.startAt);
  assert.equal(snapshot.today.length, 2);
  assert.equal(snapshot.today[1]?.room, null);
  assert.equal(snapshot.background, 'transparent');
  assert.equal(snapshot.grid.length, 1);
  assert.equal(snapshot.grid[0]?.title, '高数');
  assert.equal(snapshot.grid[0]?.periodEnd, 2);
  assert.equal(snapshot.grid[0]?.cancelled, false);
});

test('考试写入快照', () => {
  const data = appData({
    exams: [
      eventRowOf({ id: 'e-1', type: 'exam', title: '高等数学期末', on_date: '2027-01-05', start_at: 1790000000000, location: '教三-201', subject: '高等数学' }),
    ],
  });
  const snapshot = buildWidgetSnapshot(data, DEFAULT_SETTINGS, 1);
  assert.equal(snapshot.exams.length, 1);
  assert.equal(snapshot.exams[0]?.title, '高等数学期末');
  assert.equal(snapshot.exams[0]?.date, '2027-01-05');
  assert.deepEqual(Object.keys(snapshot.exams[0] ?? {}).sort(), ['date', 'hideAt', 'startAt', 'title']);
  // 无结束时间：开考即消失
  assert.equal(snapshot.exams[0]?.hideAt, 1790000000000);
});

test('考试快照 hideAt：有结束时间按结束时间', () => {
  const data = appData({
    exams: [eventRowOf({ id: 'e-1', type: 'exam', title: '期末', on_date: '2027-01-05', start_at: 1790000000000, end_at: 1790007200000 })],
  });
  assert.equal(buildWidgetSnapshot(data, DEFAULT_SETTINGS, 1).exams[0]?.hideAt, 1790007200000);
});

test('考试快照 hideAt：只有日期的按快照时区过完当天', () => {
  const data = appData({
    exams: [eventRowOf({ id: 'e-1', type: 'exam', title: '期末', on_date: '2027-01-05' })],
  });
  const exam = buildWidgetSnapshot(data, DEFAULT_SETTINGS, 1).exams[0];
  assert.equal(exam?.startAt, 0);
  assert.equal(exam?.hideAt, Date.parse('2027-01-06T00:00:00+08:00'));
});

test('考试快照 hideAt：勾选完成取完成次日与结束时刻中较早者', () => {
  const data = appData({
    exams: [
      eventRowOf({
        id: 'e-1',
        type: 'exam',
        title: '期末',
        on_date: '2027-01-05',
        start_at: Date.parse('2027-01-05T09:00:00+08:00'),
        done: 1,
        updated_at: Date.parse('2026-12-20T15:00:00+08:00'),
      }),
    ],
  });
  assert.equal(buildWidgetSnapshot(data, DEFAULT_SETTINGS, 1).exams[0]?.hideAt, Date.parse('2026-12-21T00:00:00+08:00'));
});

test('考试快照 hideAt：没有任何时间且未完成时为 0（一直显示）', () => {
  const data = appData({
    exams: [eventRowOf({ id: 'e-1', type: 'exam', title: '待定' })],
  });
  assert.equal(buildWidgetSnapshot(data, DEFAULT_SETTINGS, 1).exams[0]?.hideAt, 0);
});

test('快照可被 JSON 序列化并原样还原', () => {
  const data = appData({ todayLessons: [lesson], nextLesson: lesson, grid: new Map([['1:1', [cell]]]) });
  const snapshot = buildWidgetSnapshot(data, DEFAULT_SETTINGS, 1);
  const restored = JSON.parse(JSON.stringify(snapshot)) as typeof snapshot;
  assert.deepEqual(restored, snapshot);
});

test('不显示周末时一周概览的快照不含周六日课程', () => {
  const saturday: LessonCell = { ...cell, scheduleId: 's-6', dayOfWeek: 6, date: '2026-09-26' };
  const sunday: LessonCell = { ...cell, scheduleId: 's-7', dayOfWeek: 7, date: '2026-09-27' };
  const data = appData({
    grid: new Map([
      ['2026-09-21:1', [cell]],
      ['2026-09-26:1', [saturday]],
      ['2026-09-27:1', [sunday]],
    ]),
  });

  const hidden = buildWidgetSnapshot(data, { ...DEFAULT_SETTINGS, hideWeekends: true }, 1);
  assert.deepEqual([...new Set(hidden.grid.map((item) => item.dayOfWeek))].sort(), [1]);

  // 关掉「不显示周末」后周末课程照常进快照（默认值已改为开，这里显式关掉）
  const shown = buildWidgetSnapshot(data, { ...DEFAULT_SETTINGS, hideWeekends: false }, 1);
  assert.equal(shown.grid.length, 3);
});

test('不显示周末时一周概览仍含补课的周末', () => {
  const grid = new Map([
    ['2026-09-21:1', [cell]],
    ['2026-09-26:1', [{ ...cell, name: '补课', dayOfWeek: 6, date: '2026-09-26' }]],
    ['2026-09-27:1', [{ ...cell, name: '周日课', dayOfWeek: 7, date: '2026-09-27' }]],
  ]);
  const data = appData({ grid, makeupDays: new Map([['2026-09-26', 1]]) });
  const shown = buildWidgetSnapshot(data, { ...DEFAULT_SETTINGS, hideWeekends: true }, 1).grid;
  assert.deepEqual(shown.map((item) => [item.title, item.dayOfWeek]), [['高数', 1], ['补课', 6]]);

  // 下一周按下一周自己的补课日判断
  const nextData = appData({
    grid: new Map([
      ['2026-10-03:1', [{ ...cell, name: '周六课', dayOfWeek: 6, date: '2026-10-03' }]],
      ['2026-10-04:1', [{ ...cell, name: '周日补课', dayOfWeek: 7, date: '2026-10-04' }]],
    ]),
    makeupDays: new Map([['2026-10-04', 2]]),
  });
  const next = buildWidgetSnapshot(appData(), { ...DEFAULT_SETTINGS, hideWeekends: true }, 1, nextData).nextGrid;
  assert.deepEqual(next.map((item) => item.title), ['周日补课']);
});

test('快照携带设计令牌语义色（含卡面底色与强调色）', () => {
  const snapshot = buildWidgetSnapshot(appData(), DEFAULT_SETTINGS, 1);
  assert.deepEqual(snapshot.colors, {
    ink: PRESETS.vivid.light.text,
    muted: PRESETS.vivid.light.muted,
    surface: PRESETS.vivid.light.surface,
    accent: PRESETS.vivid.light.primaryStrong,
    danger: PRESETS.vivid.light.dangerStrong,
  });
});

test('深色底取暗色令牌、浅色底取亮色令牌', () => {
  const dark = buildWidgetSnapshot(appData(), { ...DEFAULT_SETTINGS, widgetBackground: 'dark' }, 1);
  assert.equal(dark.colors?.ink, PRESETS.vivid.dark.text);
  assert.equal(dark.colors?.muted, PRESETS.vivid.dark.muted);
  assert.equal(dark.colors?.surface, PRESETS.vivid.dark.surface);
  assert.equal(dark.colors?.accent, PRESETS.vivid.dark.primaryStrong);

  const light = buildWidgetSnapshot(
    appData(),
    { ...DEFAULT_SETTINGS, widgetBackground: 'light', theme: 'dark' },
    1,
  );
  assert.equal(light.colors?.ink, PRESETS.vivid.light.text);
  assert.equal(light.colors?.surface, PRESETS.vivid.light.surface);
});

test('透明底与主题预设都会影响快照配色', () => {
  const transparent = buildWidgetSnapshot(
    appData(),
    { ...DEFAULT_SETTINGS, widgetBackground: 'transparent', theme: 'dark' },
    1,
  );
  assert.equal(transparent.colors?.ink, PRESETS.vivid.dark.text);
  // 透明底只在预设 surface 上降低不透明度，色相仍随主题
  assert.equal(
    transparent.colors?.surface,
    withAlpha(PRESETS.vivid.dark.surface, WIDGET_TRANSPARENT_ALPHA),
  );

  const mono = buildWidgetSnapshot(appData(), { ...DEFAULT_SETTINGS, themePreset: 'mono' }, 1);
  assert.equal(mono.colors?.ink, PRESETS.mono.light.text);
  assert.equal(mono.colors?.surface, PRESETS.mono.light.surface);
  assert.equal(mono.colors?.accent, PRESETS.mono.light.primaryStrong);
});

test('四套主题预设的卡面与强调色都来自各自令牌', () => {
  for (const preset of ['vivid', 'fresh', 'mono', 'muted'] as const) {
    const colors = buildWidgetColors({ ...DEFAULT_SETTINGS, themePreset: preset });
    const tokens = PRESETS[preset].light;
    assert.equal(colors.surface, tokens.surface, `${preset} surface`);
    assert.equal(colors.ink, tokens.text, `${preset} ink`);
    assert.equal(colors.muted, tokens.muted, `${preset} muted`);
    assert.equal(colors.accent, tokens.primaryStrong, `${preset} accent`);
    assert.equal(colors.danger, tokens.dangerStrong, `${preset} danger`);
  }
});

test('透明底 surface 补 alpha，产出 Android 可解析的 #AARRGGBB', () => {
  assert.equal(buildWidgetSurface('light', '#FFFFFF'), '#FFFFFF');
  assert.equal(buildWidgetSurface('dark', '#1E1A26'), '#1E1A26');
  assert.equal(buildWidgetSurface('transparent', '#FFFFFF'), '#8CFFFFFF');
  assert.match(buildWidgetSurface('transparent', '#1E1A26'), /^#8C1E1A26$/);
  assert.equal(withAlpha('#FF6B4A', 1), '#FFFF6B4A');
  assert.equal(withAlpha('#FF6B4A', 0), '#00FF6B4A');
});

/**
 * Kotlin 无法在 Node 侧编译，这里对渲染器的取色顺序做静态断言：
 * 快照色优先、旧快照只有 danger 时按同一槽位回退、整组缺失时回退内置常量。
 */
test('Kotlin 渲染器优先快照色，缺失 colors 时回退常量', () => {
  const renderer = readFileSync(
    new URL(
      '../../mobile/android/app/src/main/java/com/dawntick/app/widget/WidgetRenderer.kt',
      import.meta.url,
    ),
    'utf8',
  );
  const store = readFileSync(
    new URL(
      '../../mobile/android/app/src/main/java/com/dawntick/app/widget/WidgetStore.kt',
      import.meta.url,
    ),
    'utf8',
  );

  // 快照字段齐全：正文/次要/强调/卡面都从快照读
  assert.match(renderer, /parseColor\(colors\?\.ink\) \?: fallback\.ink/);
  assert.match(renderer, /parseColor\(colors\?\.muted\) \?: fallback\.muted/);
  assert.match(renderer, /parseColor\(colors\?\.accent\) \?: parseColor\(colors\?\.danger\) \?: fallback\.accent/);
  assert.match(renderer, /val surface = parseColor\(colors\?\.surface\) \?: fallback\.surface/);
  assert.match(renderer, /views\.setInt\(R\.id\.widget_surface, "setBackgroundColor", surface\)/);
  // RemoteViews 没有 setBackgroundResource：旧快照也走 setBackgroundColor + 回退色
  assert.ok(!/views\.setBackgroundResource\(/.test(renderer), 'RemoteViews 不支持 setBackgroundResource');
  // 回退常量仍在
  for (const constant of [
    'INK_LIGHT',
    'MUTED_LIGHT',
    'ACCENT_LIGHT',
    'INK_DARK',
    'MUTED_DARK',
    'ACCENT_DARK',
    'SURFACE_LIGHT',
    'SURFACE_DARK',
  ]) {
    assert.ok(renderer.includes(constant), `缺少回退常量 ${constant}`);
  }
  // Kotlin 读取端与 TS 契约同名
  for (const key of ['ink', 'muted', 'surface', 'accent', 'danger']) {
    assert.match(store, new RegExp(`optString\\("${key}"\\)`), `WidgetStore 未读取 ${key}`);
  }
});

test('A13 一周概览只含本周实际要上的课：别周虚线课、已调走的原位置与窗口外日期都不进', () => {
  const data = appData({
    today: '2026-09-23',
    grid: new Map([
      ['2026-09-21:1', [cell]],
      ['2026-09-22:1', [{ ...cell, scheduleId: 's-ghost', dayOfWeek: 2, date: '2026-09-22', inWeek: false }]],
      ['2026-09-24:1', [{ ...cell, scheduleId: 's-moved', dayOfWeek: 4, date: '2026-09-24', movedOut: true }]],
      ['2026-09-29:1', [{ ...cell, scheduleId: 's-next', dayOfWeek: 2, date: '2026-09-29' }]],
    ]),
  });
  const snapshot = buildWidgetSnapshot(data, DEFAULT_SETTINGS, 1);
  assert.deepEqual(
    snapshot.grid.map((item) => item.dayOfWeek),
    [1],
  );
});

test('D1 快照带从今天起连续 7 天，没课的日子也在，课按时间排', () => {
  // 2026-09-26 是第 3 周的周六；跨月跨周都要接上
  const late = occurrenceOf({ scheduleId: 's-late', courseName: '晚课', date: '2026-09-28', startAt: 3000, endAt: 4000 });
  const early = occurrenceOf({ scheduleId: 's-early', courseName: '早课', date: '2026-09-28', startAt: 1000, endAt: 2000 });
  const data = appData({
    today: '2026-09-26',
    semester: semesterRow({ start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow,
    lessonsByDate: new Map([['2026-09-28', [late, early]], ['2026-10-03', [early]]]),
  });
  const { days } = buildWidgetSnapshot(data, DEFAULT_SETTINGS, 42);
  assert.deepEqual(
    days.map((day) => [day.date, day.week, day.lessons.map((item) => item.title)]),
    [
      ['2026-09-26', 3, []],
      ['2026-09-27', 3, []],
      ['2026-09-28', 4, ['早课', '晚课']],
      ['2026-09-29', 4, []],
      ['2026-09-30', 4, []],
      ['2026-10-01', 4, []],
      ['2026-10-02', 4, []],
    ],
  );
});

test('D1 开学前按第 1 周，没有学期时沿用当前周', () => {
  const semester = semesterRow({ start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow;
  const before = buildWidgetSnapshot(appData({ today: '2026-08-30', semester }), DEFAULT_SETTINGS, 42);
  assert.ok(before.days.every((day) => day.week === 1));
  const none = buildWidgetSnapshot(appData({ week: 5 }), DEFAULT_SETTINGS, 42);
  assert.equal(none.days.length, 7);
  assert.ok(none.days.every((day) => day.week === 5 && day.lessons.length === 0));
});

test('快照带本周周一与下一周周次', () => {
  const semester = semesterRow({ start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow;
  const sunday = buildWidgetSnapshot(appData({ today: '2026-09-27', semester }), DEFAULT_SETTINGS, 1);
  assert.deepEqual([sunday.weekStart, sunday.nextWeek], ['2026-09-21', 4]);
  const monday = buildWidgetSnapshot(appData({ today: '2026-09-28', week: 4, semester }), DEFAULT_SETTINGS, 1);
  assert.deepEqual([monday.weekStart, monday.nextWeek], ['2026-09-28', 5]);
  const before = buildWidgetSnapshot(appData({ today: '2026-08-20', week: 1, semester }), DEFAULT_SETTINGS, 1);
  assert.equal(before.nextWeek, 1, '开学前按第 1 周');
});

test('下一周的课取自第 4 个参数，按日期筛选，与本周互不混入', () => {
  const next: LessonCell = { ...cell, name: '下周课', dayOfWeek: 2, date: '2026-09-29' };
  const data = appData({ today: '2026-09-23', grid: new Map([['2026-09-21:1', [cell]]]) });
  const nextData = appData({
    today: '2026-09-23',
    grid: new Map([
      ['2026-09-27:1', [{ ...cell, name: '本周日', dayOfWeek: 7, date: '2026-09-27' }]],
      ['2026-09-29:1', [next]],
      ['2026-10-05:1', [{ ...cell, name: '再下周', date: '2026-10-05' }]],
    ]),
  });
  const settings = { ...DEFAULT_SETTINGS, hideWeekends: false };
  const snapshot = buildWidgetSnapshot(data, settings, 1, nextData);
  assert.deepEqual(snapshot.grid.map((item) => item.title), ['高数']);
  assert.deepEqual(snapshot.nextGrid, [
    { title: '下周课', room: '教三-201', color: '#4F8DFD', dayOfWeek: 2, periodStart: 1, periodEnd: 2, cancelled: false },
  ]);
});

test('下一周同样去掉别周虚线课、已调走的课与隐藏的周末，停课保留标记', () => {
  const nextData = appData({
    grid: new Map([
      ['2026-09-28:1', [{ ...cell, name: '停课', date: '2026-09-28', cancelled: true }]],
      ['2026-09-29:1', [{ ...cell, name: '虚线', dayOfWeek: 2, date: '2026-09-29', inWeek: false }]],
      ['2026-09-30:1', [{ ...cell, name: '调走', dayOfWeek: 3, date: '2026-09-30', movedOut: true }]],
      ['2026-10-03:1', [{ ...cell, name: '周六', dayOfWeek: 6, date: '2026-10-03' }]],
      ['2026-10-04:1', [{ ...cell, name: '周日', dayOfWeek: 7, date: '2026-10-04' }]],
    ]),
  });
  const titles = (hideWeekends: boolean): Array<[string, boolean]> =>
    buildWidgetSnapshot(appData(), { ...DEFAULT_SETTINGS, hideWeekends }, 1, nextData).nextGrid.map((item) => [
      item.title,
      item.cancelled,
    ]);
  assert.deepEqual(titles(true), [['停课', true]]);
  assert.deepEqual(titles(false), [['停课', true], ['周六', false], ['周日', false]]);
});

test('写入的快照按真实课表分出本周与下一周，学期最后一周之后为空', async (t) => {
  freezeDate(t);
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, {
    userId: 'u1',
    name: '测试学期',
    startDate: '2026-09-07',
    totalWeeks: 4,
    timeZone: 'Asia/Shanghai',
  });
  for (const [name, weeks] of [['第三周课', [3]], ['第四周课', [4]]] as const) {
    const course = await createCourse(storage, { semesterId: String(semester['id']), name });
    await createSchedule(storage, {
      courseId: String(course['id']),
      dayOfWeek: 2,
      periodStart: 1,
      periodEnd: 2,
      weeks: [...weeks],
    });
  }
  const written = async (now: string, monday: string, nextMonday: string): Promise<[string[], number, string[]]> => {
    t.mock.timers.setTime(Date.parse(now));
    const settings = { ...DEFAULT_SETTINGS, viewDays: 7 };
    const data = await loadAppData(storage, settings, { windowStart: monday });
    const next = await loadAppData(storage, settings, { windowStart: nextMonday, reuseSnapshot: true });
    await writeWidgetSnapshot(storage, data, settings, next);
    const snapshot = JSON.parse((await storage.readMeta(WIDGET_SNAPSHOT_KEY)) ?? '{}') as ReturnType<typeof buildWidgetSnapshot>;
    return [snapshot.grid.map((item) => item.title), snapshot.nextWeek, snapshot.nextGrid.map((item) => item.title)];
  };
  assert.deepEqual(await written('2026-09-23T12:00:00+08:00', '2026-09-21', '2026-09-28'), [['第三周课'], 4, ['第四周课']]);
  assert.deepEqual(await written('2026-09-30T12:00:00+08:00', '2026-09-28', '2026-10-05'), [['第四周课'], 5, []]);
});

/* ---------- 待办小组件 ---------- */

/** 2026-10-13（周二）10:30，课表时区 */
const TODO_NOW = Date.parse('2026-10-13T10:30:00+08:00');
const HOUR = 3_600_000;

const todosOf = (rows: EventRow[], now = TODO_NOW, repeats = new Map<string, EventRow>()): WidgetTodo[] =>
  buildWidgetSnapshot(appData({ todos: rows, repeats }), DEFAULT_SETTINGS, now).todos;

const ids = (todos: readonly WidgetTodo[]): string[] => todos.map((item) => item.id);

test('待办快照：没有待办时为空列表', () => {
  assert.deepEqual(todosOf([]), []);
});

test('待办快照：已完成与到点自动完成的不列，过期需手动确认的留着', () => {
  const past = TODO_NOW - HOUR;
  const rows = [
    eventRowOf({ id: 'done', done: 1 }),
    eventRowOf({ id: 'past', type: 'homework', due_at: past }),
    eventRowOf({ id: 'past-manual', type: 'homework', due_at: past, manual_done: 1 }),
    eventRowOf({ id: 'past-manual-done', type: 'homework', due_at: past, manual_done: 1, done: 1 }),
    eventRowOf({ id: 'running', start_at: past, end_at: TODO_NOW + HOUR }),
    eventRowOf({ id: 'future', type: 'homework', due_at: TODO_NOW + 2 * HOUR }),
  ];
  assert.deepEqual(ids(todosOf(rows)), ['past-manual', 'running', 'future']);
});

test('待办快照：截止那一刻起算到点', () => {
  const row = eventRowOf({ id: 'hw', type: 'homework', due_at: TODO_NOW });
  assert.deepEqual(ids(todosOf([row], TODO_NOW - 1)), ['hw']);
  assert.deepEqual(ids(todosOf([row], TODO_NOW)), []);
});

test('待办快照：时刻取开始，没有开始取截止；到点消失与标为已过期二选一', () => {
  const start = TODO_NOW + HOUR;
  const end = TODO_NOW + 2 * HOUR;
  const times = (overrides: Partial<EventRow>): number[] => {
    const [item] = todosOf([eventRowOf({ id: 'x', ...overrides })]);
    assert.ok(item);
    return [item.at, item.overdueAt, item.hideAt];
  };
  assert.deepEqual(times({ start_at: start, end_at: end }), [start, 0, end]);
  assert.deepEqual(times({ start_at: start, end_at: end, manual_done: 1 }), [start, end, 0]);
  // 作业只有截止，开始时刻不当作开始
  assert.deepEqual(times({ type: 'homework', start_at: start, due_at: end }), [end, 0, end]);
  assert.deepEqual(times({ type: 'homework', due_at: end, manual_done: 1 }), [end, end, 0]);
  assert.deepEqual(times({ due_at: end }), [end, 0, end]);
  // 只填一个时刻：到点不消失，也不算过期
  assert.deepEqual(times({ start_at: start, due_at: start }), [start, 0, 0]);
  assert.deepEqual(times({ start_at: start, due_at: start, manual_done: 1 }), [start, 0, 0]);
  assert.deepEqual(times({ on_date: '2026-10-14' }), [0, 0, 0]);
});

test('待办快照：字段取自条目，没有日期为空串，没定时间的考试也在', () => {
  assert.deepEqual(
    todosOf([
      eventRowOf({ id: 'exam', type: 'exam', title: '待定考试', on_date: '2026-10-20' }),
      eventRowOf({ id: 'memo', title: '买书' }),
    ]),
    [
      { id: 'exam', date: '2026-10-20', title: '待定考试', repeats: false, at: 0, overdueAt: 0, hideAt: 0 },
      { id: 'memo', date: '', title: '买书', repeats: false, at: 0, overdueAt: 0, hideAt: 0 },
    ],
  );
});

test('待办快照：按时间升序，只有日期的按课表时区当天零点排，没有时间的在最后且保持原顺序', () => {
  const at = (text: string): number => Date.parse(`${text}+08:00`);
  const rows = [
    eventRowOf({ id: 'none-1' }),
    eventRowOf({ id: 'late', start_at: at('2026-10-15T00:01:00') }),
    eventRowOf({ id: 'day', on_date: '2026-10-15' }),
    eventRowOf({ id: 'none-2' }),
    eventRowOf({ id: 'before', type: 'homework', due_at: at('2026-10-14T23:59:00') }),
    eventRowOf({ id: 'overdue', type: 'homework', due_at: at('2026-10-10T08:00:00'), manual_done: 1 }),
  ];
  assert.deepEqual(ids(todosOf(rows)), ['overdue', 'before', 'day', 'late', 'none-1', 'none-2']);
});

test('待办快照：重复条目过期未完成的都留，未到期的只列最近一次，id 相同而日期不同', () => {
  const due = Date.parse('2026-10-01T20:00:00+08:00');
  const semester = semesterRow({ start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow;
  const weekly = (overrides: Partial<EventRow>): WidgetTodo[] => {
    const row = eventRowOf({
      id: 'hw',
      type: 'homework',
      title: '周报',
      on_date: '2026-10-01',
      due_at: due,
      weeks_mask: weeksToMask([4, 5, 6, 7]),
      as_day_of_week: 4,
      done_mask: 0,
      ...overrides,
    });
    return todosOf(expandRepeats([row], semester, 'Asia/Shanghai'), TODO_NOW, new Map([['hw', row]]));
  };
  const manual = weekly({ manual_done: 1 });
  assert.deepEqual(ids(manual), ['hw', 'hw', 'hw']);
  assert.deepEqual(manual.map((item) => item.date), ['2026-10-01', '2026-10-08', '2026-10-15']);
  assert.ok(manual.every((item) => item.repeats));
  assert.deepEqual(manual.map((item) => item.overdueAt), manual.map((item) => item.at));
  assert.equal(manual[2]?.at, Date.parse('2026-10-15T20:00:00+08:00'));
  // 自动完成的只剩最近一次；这一次勾完后换成下一周
  assert.deepEqual(weekly({}).map((item) => item.date), ['2026-10-15']);
  assert.deepEqual(weekly({ done_mask: weeksToMask([6]) }).map((item) => item.date), ['2026-10-22']);
});

test('待办快照：排序后取前 50 条', () => {
  assert.equal(WIDGET_TODO_LIMIT, 50);
  const rows = Array.from({ length: WIDGET_TODO_LIMIT + 1 }, (_, index) =>
    eventRowOf({ id: `e-${index}`, start_at: TODO_NOW + (WIDGET_TODO_LIMIT + 1 - index) * HOUR }),
  );
  const todos = todosOf(rows);
  assert.equal(todos.length, WIDGET_TODO_LIMIT);
  // 去掉的是时间最晚的 e-0
  assert.equal(todos[0]?.id, `e-${WIDGET_TODO_LIMIT}`);
  assert.equal(todos.at(-1)?.id, 'e-1');
});
