import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  addDays,
  builtinHolidays,
  builtinWorkdays,
  createCourse,
  createEvent,
  createReschedule,
  createSchedule,
  createSemester,
  deleteEvent,
  dayOfWeek,
  formatDate,
  readSettings,
  setReminders,
  saveEventSteps,
  setEventDone,
  validatedStorage,
  weekOfDate,
  weekStart,
  weeksToMask,
  writeSettings,
  type CourseRow,
  type CourseScheduleRow,
  type EventRow,
  type Occurrence,
  type SemesterRow,
  type Storage,
  type TimeSlotRow,
} from '@dawn-tick/core';
import { countReads } from '@dawn-tick/core/testing';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import {
  buildGrid,
  buildTimelineData,
  loadAppData,
  loadCourseDetail,
  loadHolidays,
  lessonShown,
  loadSemesterContext,
  weekDateOf,
  windowDatesFrom,
} from '../src/data.ts';
import { countForSemester } from '../src/delete-counts.ts';
import { writeDayKind } from '../src/screens/cards/day-kind.ts';
import { eventRowOf } from './kit/app-data.ts';
import { beforeEach } from 'node:test';
import { freezeDate } from './kit/clock.ts';

// 依赖“今天”与“下一节课”的断言统一用固定时刻，避免跨午夜、跨周与时段抖动
beforeEach((t) => freezeDate(t));

const USER_ID = 'u1';
const TIME_ZONE = 'Asia/Shanghai';

async function open(name: string): Promise<Storage> {
  return validatedStorage(await openIndexedDbStorage(name));
}

test('首次启动：没有学期时返回空数据', async () => {
  const storage = await open('flow-empty');
  const data = await loadAppData(storage, DEFAULT_SETTINGS);
  assert.equal(data.semester, null);
  assert.deepEqual(data.todayLessons, []);
  assert.equal(data.nextLesson, undefined);
});

test('新建学期并加课后，周视图与今日视图都能看到', async () => {
  const storage = await open('flow-full');
  const today = formatDate(Date.now(), TIME_ZONE);
  const start = weekStart(today);
  const dow = dayOfWeek(today);
  const week = weekOfDate(today, start);

  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '测试学期',
    startDate: start,
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });
  const course = await createCourse(storage, {
    semesterId: String(semester['id']),
    name: '高等数学',
    shortName: '高数',
    location: '教三-201',
    color: '#4F8DFD',
  });
  await createSchedule(storage, {
    courseId: String(course['id']),
    dayOfWeek: dow,
    periodStart: 1,
    periodEnd: 2,
    weeks: [week],
  });

  // 窗口要包含今天（周末也算），显式关掉跳过周末
  const data = await loadAppData(storage, { ...DEFAULT_SETTINGS, hideWeekends: false });
  assert.notEqual(data.semester, null);
  assert.equal(data.week, week);
  assert.equal(data.todayOfWeek, dow);

  // 网格按日期键：窗口从今天开始，今天的这一格必须能看到刚建的课
  const cells = data.grid.get(`${today}:1`) ?? [];
  assert.equal(cells.length, 1);
  assert.equal(cells[0]?.name, '高数');
  assert.equal(cells[0]?.room, '教三-201');

  assert.equal(data.todayLessons.length, 1);
  assert.equal(data.todayLessons[0]?.courseName, '高等数学');
  assert.ok(
    data.nextLesson === undefined || data.nextLesson.startAt > Date.now(),
    '下一节课要么不存在，要么在将来',
  );
});

test('设置可持久化并影响加载结果', async () => {
  const storage = await open('flow-settings');
  const saved = await writeSettings(storage, { viewDays: 7, theme: 'dark', themePreset: 'mono' });
  assert.equal(saved.viewDays, 7);
  assert.equal((await readSettings(storage)).themePreset, 'mono');

  await writeSettings(storage, { autoTimeZone: true });
  assert.equal((await readSettings(storage)).autoTimeZone, true);
});

test('lessonShown：非本周与停课各按开关隐藏', () => {
  const cases: Array<[inWeek: boolean, cancelled: boolean, showOtherWeeks: boolean, showCancelled: boolean, shown: boolean]> = [
    [true, false, false, false, true],
    [true, false, true, false, true],
    [true, false, false, true, true],
    [true, false, true, true, true],
    [false, false, false, false, false],
    [false, false, true, false, true],
    [false, false, false, true, false],
    [false, false, true, true, true],
    [true, true, false, false, false],
    [true, true, true, false, false],
    [true, true, false, true, true],
    [true, true, true, true, true],
    [false, true, false, false, false],
    [false, true, true, false, false],
    [false, true, false, true, false],
    [false, true, true, true, true],
  ];
  for (const [inWeek, cancelled, showOtherWeeks, showCancelled, shown] of cases) {
    assert.equal(
      lessonShown({ inWeek, cancelled }, { showOtherWeeks, showCancelled }),
      shown,
      `inWeek=${inWeek} cancelled=${cancelled} showOtherWeeks=${showOtherWeeks} showCancelled=${showCancelled}`,
    );
  }
  // 默认设置：非本周课照常淡色显示，停课不显示
  assert.equal(lessonShown({ inWeek: false, cancelled: false }, DEFAULT_SETTINGS), true);
  assert.equal(lessonShown({ inWeek: true, cancelled: true }, DEFAULT_SETTINGS), false);
});

test('loadAppData 把「显示停课课程」带进 AppData', async () => {
  const storage = await open('flow-show-cancelled');
  await createSemester(storage, {
    userId: USER_ID,
    name: '测试学期',
    startDate: weekStart(formatDate(Date.now(), TIME_ZONE)),
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });
  assert.equal((await loadAppData(storage, DEFAULT_SETTINGS)).showCancelled, false);
  assert.equal((await loadAppData(storage, { ...DEFAULT_SETTINGS, showCancelled: true })).showCancelled, true);
});

test('软删除的课程不再出现在周视图', async () => {
  const storage = await open('flow-delete');
  const today = formatDate(Date.now(), TIME_ZONE);
  const start = weekStart(today);
  const dow = dayOfWeek(today);

  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '测试学期',
    startDate: start,
    timeZone: TIME_ZONE,
  });
  const course = await createCourse(storage, { semesterId: String(semester['id']), name: '大学物理' });
  await createSchedule(storage, {
    courseId: String(course['id']),
    dayOfWeek: dow,
    periodStart: 3,
    periodEnd: 4,
    weeks: [weekOfDate(today, start)],
  });

  assert.equal((await loadAppData(storage, DEFAULT_SETTINGS)).todayLessons.length, 1);

  const { deleteCourse } = await import('@dawn-tick/core');
  await deleteCourse(storage, String(course['id']));
  assert.equal((await loadAppData(storage, DEFAULT_SETTINGS)).todayLessons.length, 0);
});

test('窗口起点：今天为第一天，关掉后从本周周一开头', async () => {
  const storage = await open('flow-window-start');
  const today = formatDate(Date.now(), TIME_ZONE);
  await createSemester(storage, {
    userId: USER_ID,
    name: '窗口学期',
    startDate: weekStart(today),
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });

  // 这条只测「今天为第一天 / 关掉后从周一开始」：显式关掉跳过周末，避免周末运行时起点被顺延
  const showWeekends = { ...DEFAULT_SETTINGS, hideWeekends: false };
  assert.equal((await loadAppData(storage, showWeekends)).windowStart, today);
  const fromMonday = await loadAppData(storage, { ...showWeekends, weekStartsToday: false });
  assert.equal(fromMonday.windowStart, weekStart(today));
  assert.equal(fromMonday.windowDates[0], weekStart(today));
});

test('不显示周末：列数按天数、日期里没有周六日', async () => {
  const storage = await open('flow-window-weekend');
  const today = formatDate(Date.now(), TIME_ZONE);
  await createSemester(storage, {
    userId: USER_ID,
    name: '周末学期',
    startDate: weekStart(today),
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });

  const data = await loadAppData(storage, { ...DEFAULT_SETTINGS, viewDays: 5, hideWeekends: true });
  assert.equal(data.windowDates.length, 5);
  assert.equal(
    data.windowDates.every((date) => dayOfWeek(date) <= 5),
    true,
    `出现了周末：${data.windowDates.join(',')}`,
  );
  assert.equal(data.windowStart, data.windowDates[0]);
});

test('默认窗口起点的纯函数：默认跳过周末，关掉后周末原样保留', async () => {
  const { defaultWindowStart, resolveWindowStart } = await import('../src/data.ts');
  const saturday = '2026-10-17';
  const sunday = '2026-10-18';
  // I-05 起默认「不显示周末」：起点落在周末时顺延到下一个工作日
  assert.equal(defaultWindowStart(saturday, DEFAULT_SETTINGS, undefined), '2026-10-19');
  assert.equal(
    defaultWindowStart(saturday, { ...DEFAULT_SETTINGS, hideWeekends: true }, undefined),
    '2026-10-19',
  );
  assert.equal(
    defaultWindowStart(saturday, { ...DEFAULT_SETTINGS, weekStartsToday: false }, undefined),
    '2026-10-12',
  );
  assert.equal(defaultWindowStart(sunday, { ...DEFAULT_SETTINGS, hideWeekends: true }, undefined), '2026-10-19');
  assert.equal(resolveWindowStart('2026-10-16', { ...DEFAULT_SETTINGS, hideWeekends: true }, undefined), '2026-10-16');
  // 关掉后周末保持原样，周末列才能出现
  assert.equal(defaultWindowStart(saturday, { ...DEFAULT_SETTINGS, hideWeekends: false }, undefined), saturday);
  assert.equal(resolveWindowStart(sunday, { ...DEFAULT_SETTINGS, hideWeekends: false }), sunday);
});

// ————————————————— 拆出来的四个纯函数 —————————————————

/** 只给纯函数用的学期行：其余字段它们不读 */
function semesterRow(startDate: string, totalWeeks = 20): SemesterRow {
  return {
    id: 'sem-1',
    user_id: USER_ID,
    name: '纯函数学期',
    start_date: startDate,
    total_weeks: totalWeeks,
    time_zone: TIME_ZONE,
    is_active: 1,
  } as unknown as SemesterRow;
}

test('loadSemesterContext：窗口起点、周次与列数都是纯计算', () => {
  const semester = semesterRow('2026-03-02');
  // 默认：今天为第一天，5 天窗口，今天落在第 1 周（这里显式关掉跳过周末，专测连续 5 天）
  const today = loadSemesterContext({
    semester,
    today: '2026-03-04',
    settings: { ...DEFAULT_SETTINGS, hideWeekends: false },
  });
  assert.equal(today.windowStart, '2026-03-04');
  assert.deepEqual(today.windowDates, ['2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08']);
  assert.deepEqual(today.weekOfDay, [1, 1, 1, 1, 1]);
  assert.equal(today.currentWeek, 1);
  assert.equal(today.viewWeek, 1);
  assert.equal(today.weekStartDate, '2026-03-02');
  assert.equal(today.windowSpansWeeks, false);

  // 本周周一开头：5 天正好一周，不跨周
  const monday = loadSemesterContext({
    semester,
    today: '2026-03-04',
    settings: { ...DEFAULT_SETTINGS, weekStartsToday: false },
  });
  assert.equal(monday.windowStart, '2026-03-02');
  assert.deepEqual(monday.windowDates, ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']);

  // 指定周次：窗口落在那一周的周一，周次跟着走
  const byWeek = loadSemesterContext({
    semester,
    today: '2026-03-04',
    settings: DEFAULT_SETTINGS,
    options: { viewWeek: 3 },
  });
  assert.equal(byWeek.windowStart, weekDateOf(semester, 3, 1));
  assert.equal(byWeek.viewWeek, 3);
  assert.deepEqual(byWeek.weekOfDay, [3, 3, 3, 3, 3]);

  // 跨周窗口：7 天从周三开始时覆盖两周（不跳过周末才能连续 7 天）
  const spanning = loadSemesterContext({
    semester,
    today: '2026-03-04',
    settings: { ...DEFAULT_SETTINGS, viewDays: 7, hideWeekends: false },
  });
  assert.equal(spanning.windowSpansWeeks, true);
  assert.deepEqual(spanning.weekOfDay, [1, 1, 1, 1, 1, 2, 2]);
  assert.equal(spanning.viewWeek, 1);

  // 不显示周末：列数仍是设置的天数，但日期里没有周六日
  const weekdayOnly = loadSemesterContext({
    semester,
    today: '2026-03-02',
    settings: { ...DEFAULT_SETTINGS, hideWeekends: true },
  });
  assert.equal(weekdayOnly.windowDates.length, 5);
  assert.equal(
    weekdayOnly.windowDates.every((date) => dayOfWeek(date) <= 5),
    true,
    `出现了周末：${weekdayOnly.windowDates.join(',')}`,
  );

  // 显式起点夹进学期：早于学期停在边界，晚于学期停在最后一个窗口起点
  assert.equal(
    loadSemesterContext({ semester, today: '2026-03-04', settings: DEFAULT_SETTINGS, options: { windowStart: '2026-01-01' } })
      .windowStart,
    '2026-03-02',
  );
  assert.equal(
    loadSemesterContext({ semester, today: '2026-03-04', settings: DEFAULT_SETTINGS, options: { windowStart: '2027-01-01' } })
      .windowStart,
    '2026-07-13',
  );
});

test('loadHolidays：内置节假日、手工假日与调休上班日合并', () => {
  const builtin = builtinHolidays()[0];
  assert.ok(builtin !== undefined);
  const empty = loadHolidays([]);
  assert.equal(empty.holidayLabels.has(builtin), true);
  assert.equal(empty.holidayDates.has(builtin), true);
  assert.equal(empty.workdays.includes(builtin), false);

  const holiday = {
    type: 'holiday',
    title: '校庆',
    on_date: '2026-05-18',
    deleted_at: null,
    semester_id: 'sem-1',
  } as unknown as EventRow;
  const workday = {
    type: 'workday',
    title: '非假日',
    on_date: builtin,
    deleted_at: null,
    semester_id: 'sem-1',
  } as unknown as EventRow;
  const merged = loadHolidays([holiday, workday]);
  assert.equal(merged.holidayLabels.get('2026-05-18'), '校庆');
  assert.equal(merged.holidayDates.has('2026-05-18'), true);
  // 手工「非假日」扣掉内置假日，同时进调休上班日
  assert.equal(merged.holidayLabels.has(builtin), false);
  assert.equal(merged.holidayDates.has(builtin), false);
  assert.equal(merged.workdays.includes(builtin), true);
  // 调休上班日按升序
  assert.deepEqual(merged.workdays, [...merged.workdays].sort());
});

test('loadHolidays：补课日盖过内置假日，记过判定的调休上班日不再列出', () => {
  const empty = loadHolidays([]);
  assert.deepEqual([...empty.makeupDays], []);
  assert.deepEqual(empty.undecidedWorkdays, builtinWorkdays());

  const undecidedAfter = (type: EventRow['type'], date: string): string[] =>
    loadHolidays([eventRowOf({ type, on_date: date, as_day_of_week: type === 'makeup' ? 4 : null })]).undecidedWorkdays;
  for (const type of ['holiday', 'workday', 'makeup'] as const) {
    assert.deepEqual(undecidedAfter(type, '2026-10-10'), empty.undecidedWorkdays.filter((date) => date !== '2026-10-10'), type);
  }
  // 当天的待办不算判定；别的日子的判定不影响
  assert.deepEqual(undecidedAfter('todo', '2026-10-10'), empty.undecidedWorkdays);
  assert.deepEqual(undecidedAfter('makeup', '2026-10-11'), empty.undecidedWorkdays);

  // 国庆假期里补课：当天不再算假日
  const covered = loadHolidays([eventRowOf({ type: 'makeup', on_date: '2026-10-06', as_day_of_week: 4 })]);
  assert.deepEqual([...covered.makeupDays], [['2026-10-06', 4]]);
  assert.equal(covered.holidayDates.has('2026-10-06'), false);
  assert.equal(covered.holidayLabels.has('2026-10-06'), false);
  assert.equal(covered.holidayDates.has('2026-10-05'), true);
});

test('windowDatesFrom：隐藏周末时补课日另占一列，工作日列数不变', () => {
  const makeupDays = new Set(['2026-10-10', '2026-10-18']);
  const from = (start: string, days: number, hideWeekends = true): string[] =>
    windowDatesFrom(start, { days, hideWeekends, makeupDays });
  // 窗口中间的补课日
  assert.deepEqual(from('2026-10-08', 5), [
    '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-12', '2026-10-13', '2026-10-14',
  ]);
  // 紧跟在最后一个工作日后面的周六、周日
  assert.deepEqual(from('2026-10-09', 1), ['2026-10-09', '2026-10-10']);
  assert.deepEqual(from('2026-10-16', 1), ['2026-10-16', '2026-10-18']);
  // 从补课日开始
  assert.deepEqual(from('2026-10-10', 1), ['2026-10-10', '2026-10-12']);
  // 最后一个工作日不在周五时不会带上后面的补课日
  assert.deepEqual(from('2026-10-07', 2), ['2026-10-07', '2026-10-08']);
  // 不隐藏周末：连续取满天数，不多一列
  assert.deepEqual(from('2026-10-08', 5, false), [
    '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12',
  ]);
  // 没有补课日
  assert.deepEqual(windowDatesFrom('2026-10-09', { days: 2, hideWeekends: true }), ['2026-10-09', '2026-10-12']);
});

test('loadSemesterContext：今天是补课的周六时窗口从今天开始', () => {
  const context = loadSemesterContext({
    semester: semesterRow('2026-09-07'),
    today: '2026-10-10',
    settings: { ...DEFAULT_SETTINGS, viewDays: 5, hideWeekends: true },
    makeupDays: new Map([['2026-10-10', 4]]),
  });
  assert.equal(context.windowStart, '2026-10-10');
  assert.deepEqual(context.windowDates, [
    '2026-10-10', '2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16',
  ]);
  assert.deepEqual(context.weekOfDay, [5, 6, 6, 6, 6, 6]);
});

test('写入补课后课表与时间线都有补的课，删除后恢复', async (t) => {
  t.mock.timers.setTime(Date.UTC(2026, 9, 8, 1, 0, 0));
  const storage = await open('flow-makeup');
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '补课学期',
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });
  const semesterId = String(semester['id']);
  for (const [name, dow] of [['高等数学', 4], ['艺术鉴赏', 6]] as const) {
    const course = await createCourse(storage, { semesterId, name });
    await createSchedule(storage, {
      courseId: String(course['id']),
      dayOfWeek: dow,
      periodStart: 1,
      periodEnd: 2,
      weeks: [5],
    });
  }
  const date = '2026-10-10';
  const settings = { ...DEFAULT_SETTINGS, viewDays: 5, hideWeekends: true };
  const view = async () => {
    const data = await loadAppData(storage, settings, { windowStart: '2026-10-05' });
    return {
      undecided: data.undecidedWorkdays.includes(date),
      makeup: data.makeupDays.get(date),
      columns: data.windowDates.length,
      lessons: (data.lessonsByDate.get(date) ?? []).map((item) => item.courseName),
      grid: (data.grid.get(`${date}:1`) ?? []).map((item) => item.name),
    };
  };
  const before = { undecided: true, makeup: undefined, columns: 5, lessons: ['艺术鉴赏'], grid: [] };
  assert.deepEqual(await view(), before);

  await writeDayKind(storage, { semesterId, dates: [date], type: 'makeup', title: '按周四的课表补课', asDayOfWeek: 4 });
  assert.deepEqual(await view(), {
    undecided: false,
    makeup: 4,
    columns: 6,
    lessons: ['高等数学'],
    grid: ['高等数学'],
  });

  const record = (await storage.collection<EventRow>('events').getAll()).find((row) => row.on_date === date);
  assert.ok(record !== undefined);
  await deleteEvent(storage, record.id);
  assert.deepEqual(await view(), before);
});

test('buildGrid：主课次、停课、调课落点、非本周与实验各就各位', async () => {
  const storage = await open('pure-grid');
  const semester = (await createSemester(storage, {
    userId: USER_ID,
    name: '网格学期',
    startDate: '2026-03-02',
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  })) as unknown as SemesterRow;
  const math = await createCourse(storage, {
    semesterId: semester.id,
    name: '高等数学',
    shortName: '高数',
    location: '教三-201',
  });
  const english = await createCourse(storage, { semesterId: semester.id, name: '大学英语', shortName: '英语' });
  const monday = weekDateOf(semester, 1, 1);
  // 高数只排第 1、3 周：第 2 周那一列就是非本周课
  await createSchedule(storage, {
    courseId: String(math['id']),
    dayOfWeek: 1,
    periodStart: 1,
    periodEnd: 2,
    weeks: [1, 3],
  });
  // 英语每周二 1–2 节：用来验证停课与调课
  const englishSchedule = await createSchedule(storage, {
    courseId: String(english['id']),
    dayOfWeek: 2,
    periodStart: 1,
    periodEnd: 2,
    weeks: Array.from({ length: 20 }, (_, index) => index + 1),
  });
  const englishScheduleId = String(englishSchedule['id']);
  const cancelRecord = await createReschedule(storage, {
    userId: USER_ID,
    semesterId: semester.id,
    refScheduleId: englishScheduleId,
    onDate: weekDateOf(semester, 3, 2),
    action: 'cancel',
  });
  const moveRecord = await createReschedule(storage, {
    userId: USER_ID,
    semesterId: semester.id,
    refScheduleId: englishScheduleId,
    onDate: weekDateOf(semester, 4, 2),
    action: 'move',
    newDate: weekDateOf(semester, 4, 4),
    newPeriodStart: 3,
    newPeriodEnd: 4,
  });
  // 一条实验：直接给节次与日期，进网格且带 eventId
  await createEvent(storage, {
    userId: USER_ID,
    semesterId: semester.id,
    type: 'lab',
    title: '物理实验',
    onDate: monday,
    periodStart: 5,
    periodEnd: 6,
    showInTimetable: true,
  });

  const rows = {
    courses: await storage.collection<CourseRow>('courses').getAll(),
    schedules: await storage.collection<CourseScheduleRow>('course_schedules').getAll(),
    events: await storage.collection<EventRow>('events').getAll(),
  };
  const slots = await storage
    .collection<TimeSlotRow>('time_slots')
    .getAll();
  const events = rows.events.filter((row) => row.deleted_at === null && row.semester_id === semester.id);
  const holidays = loadHolidays(events);
  const gridOf = (windowDates: string[], weekOfDay: number[]): ReturnType<typeof buildGrid> =>
    buildGrid({
      semester,
      slots,
      courses: rows.courses,
      schedules: rows.schedules,
      events: rows.events,
      windowDates,
      weekOfDay,
      holidays,
      timeZone: TIME_ZONE,
    });

  // 第 1 周周一：主课次落到 1 节，带课程短名与教室
  const week1 = gridOf([monday], [1]);
  const cell = week1.grid.get(`${monday}:1`)?.find((item) => item.courseId === String(math['id']));
  assert.ok(cell !== undefined);
  assert.equal(cell.name, '高数');
  assert.equal(cell.room, '教三-201');
  assert.equal(cell.inWeek, true);
  assert.equal(cell.holiday, false);
  assert.equal(cell.cancelled, false);
  assert.equal('adjustId' in cell, false, '没调整过的课次不带 adjustId');
  // 实验格：按节次落到 5、带 eventId 与实验角标
  const labCell = week1.grid.get(`${monday}:5`)?.find((item) => item.eventId !== undefined);
  assert.ok(labCell !== undefined);
  assert.equal(labCell.lab, true);
  assert.equal(labCell.eventLabel, '实验');
  assert.equal(week1.labs.length, 1);

  // 第 2 周：高数这一周不上，进网格但标为非本周（inWeek = false）
  const week2Date = weekDateOf(semester, 2, 1);
  const week2 = gridOf([week2Date], [2]);
  assert.equal(week2.grid.get(`${week2Date}:1`)?.find((item) => item.courseId === String(math['id']))?.inWeek, false);

  // 第 3 周：英语那节课停课
  const week3Date = weekDateOf(semester, 3, 2);
  const week3 = gridOf([week3Date], [3]);
  const cancelledCell = week3.grid.get(`${week3Date}:1`)?.find((item) => item.scheduleId === englishScheduleId);
  assert.equal(cancelledCell?.cancelled, true);
  assert.equal(cancelledCell?.adjustId, String(cancelRecord['id']), '停课格带停课记录 id');
  // 其他周的英语不受这条停课影响
  const week5Date = weekDateOf(semester, 5, 2);
  const week5Cell = gridOf([week5Date], [5]).grid.get(`${week5Date}:1`)?.find((item) => item.scheduleId === englishScheduleId);
  assert.equal(week5Cell?.cancelled, false);
  assert.equal(week5Cell?.adjustId, undefined);

  // 第 4 周：原位置标「已调课」，落点格标「调课」
  const week4Tuesday = weekDateOf(semester, 4, 2);
  const week4Thursday = weekDateOf(semester, 4, 4);
  const week4 = gridOf([week4Tuesday, week4Thursday], [4, 4]);
  const movedOut = week4.grid.get(`${week4Tuesday}:1`)?.find((item) => item.scheduleId === englishScheduleId);
  assert.equal(movedOut?.movedOut, true);
  assert.equal(movedOut?.adjustId, String(moveRecord['id']), '调走的原位置带调课记录 id');
  const movedIn = week4.grid.get(`${week4Thursday}:3`)?.find((item) => item.movedIn === true);
  assert.ok(movedIn !== undefined);
  assert.equal(movedIn.periodEnd, 4);
  assert.equal(movedIn.adjustId, String(moveRecord['id']), '落点格带同一条调课记录 id');
});

test('buildTimelineData：按日期归档并给出正在上 / 下一节', () => {
  const now = Date.parse('2026-03-02T10:00:00+08:00');
  const base = {
    semesterId: 'sem-1',
    scheduleId: 'sch-1',
    courseId: 'course-1',
    courseName: '高等数学',
    shortName: '高数',
    color: '#4F8DFD',
    periodStart: 1,
    periodEnd: 2,
    startAt: Date.parse('2026-03-02T08:00:00+08:00'),
    endAt: Date.parse('2026-03-02T09:40:00+08:00'),
    room: null,
    cancelled: false,
  };
  const today: Occurrence = { ...base, date: '2026-03-02' };
  const running: Occurrence = {
    ...base,
    date: '2026-03-02',
    scheduleId: 'sch-2',
    startAt: Date.parse('2026-03-02T09:50:00+08:00'),
    endAt: Date.parse('2026-03-02T11:30:00+08:00'),
  };
  const tomorrow: Occurrence = {
    ...base,
    date: '2026-03-03',
    scheduleId: 'sch-3',
    startAt: Date.parse('2026-03-03T08:00:00+08:00'),
    endAt: Date.parse('2026-03-03T09:40:00+08:00'),
  };
  const cancelled: Occurrence = { ...base, date: '2026-03-02', scheduleId: 'sch-4', cancelled: true };

  const data = buildTimelineData({ occurrences: [today, running, tomorrow, cancelled], today: '2026-03-02', now });
  // 停课的课次不进时间线
  assert.deepEqual((data.lessonsByDate.get('2026-03-02') ?? []).map((item) => item.scheduleId), ['sch-1', 'sch-2']);
  assert.equal(data.todayLessons.length, 2);
  assert.equal(data.tomorrowLessons.length, 1);
  assert.equal(data.currentLesson?.scheduleId, 'sch-2');
  assert.equal(data.nextLesson?.scheduleId, 'sch-3');

  const empty = buildTimelineData({ occurrences: [], today: '2026-03-02', now });
  assert.equal(empty.todayLessons.length, 0);
  assert.equal(empty.currentLesson, undefined);
  assert.equal(empty.nextLesson, undefined);
});

test('翻页复用学期快照：库没写过不再整表读，写过之后重新读', async () => {
  const { storage: counting, reads } = countReads(await openIndexedDbStorage('flow-flip'));
  const storage = validatedStorage(counting);

  const today = formatDate(Date.now(), TIME_ZONE);
  const start = weekStart(today);
  const semester = await createSemester(storage, { userId: USER_ID, name: '测试学期', startDate: start, totalWeeks: 20, timeZone: TIME_ZONE });
  const course = await createCourse(storage, { semesterId: String(semester['id']), name: '高等数学' });
  await createSchedule(storage, {
    courseId: String(course['id']),
    dayOfWeek: dayOfWeek(today),
    periodStart: 1,
    periodEnd: 2,
    weeks: [weekOfDate(today, start)],
  });

  const settings = { ...DEFAULT_SETTINGS, hideWeekends: false };
  /** 学期列表每次都读，不在复用范围内 */
  const bodyReads = (): string[] => reads.filter((name) => name !== 'semesters');
  await loadAppData(storage, settings);
  await storage.writeMeta('log_entries', '[]');
  reads.length = 0;
  const flipped = await loadAppData(storage, settings, { windowStart: addDays(today, 7), reuseSnapshot: true });
  assert.deepEqual(bodyReads(), [], '翻页不再读课程、排课、节次与事件表');
  assert.equal(flipped.windowStart, addDays(today, 7));

  await createCourse(storage, { semesterId: String(semester['id']), name: '大学物理' });
  reads.length = 0;
  const fresh = await loadAppData(storage, settings, { windowStart: today, reuseSnapshot: true });
  assert.ok(bodyReads().length > 0, '写过之后重新读');
  assert.ok(fresh.courses.some((item) => item.name === '大学物理'));
});

/** 一个学期：周二的高数（全部周）、周三的物理（第 7 周）、每周重复的作业、考试与调课。 */
async function openForFlip(name: string) {
  const { storage: counting, reads } = countReads(await openIndexedDbStorage(name));
  const storage = validatedStorage(counting);
  const semester = await createSemester(storage, { userId: USER_ID, name: '测试学期', startDate: '2026-09-07', totalWeeks: 20, timeZone: TIME_ZONE });
  const semesterId = String(semester['id']);
  const own = { userId: USER_ID, semesterId };
  const math = await createCourse(storage, { semesterId, name: '高等数学' });
  const physics = await createCourse(storage, { semesterId, name: '大学物理' });
  const weeks = Array.from({ length: 20 }, (_, index) => index + 1);
  const tuesday = await createSchedule(storage, { courseId: String(math['id']), dayOfWeek: 2, periodStart: 1, periodEnd: 2, weeks });
  await createSchedule(storage, { courseId: String(physics['id']), dayOfWeek: 3, periodStart: 3, periodEnd: 4, weeks: [7] });
  const due = Date.UTC(2026, 9, 15, 12, 0);
  await createEvent(storage, {
    ...own, type: 'homework', title: '周报', onDate: '2026-10-15', startAt: due, dueAt: due,
    weeksMask: weeksToMask([6, 7, 9, 10]), asDayOfWeek: 4, countdown: true,
  });
  await createEvent(storage, { ...own, type: 'exam', title: '期中', startAt: Date.UTC(2026, 10, 10, 1, 0), countdown: true });
  await createEvent(storage, { ...own, type: 'holiday', title: '校庆', onDate: '2026-10-16' });
  await createReschedule(storage, { ...own, refScheduleId: String(tuesday['id']), onDate: '2026-10-20', action: 'cancel' });
  /** 学期列表每次都读，不在复用范围内 */
  const bodyReads = (): string[] => reads.filter((store) => store !== 'semesters');
  return { storage, semesterId, own, reads, bodyReads };
}

const FLIP_SETTINGS = { ...DEFAULT_SETTINGS, viewDays: 7, hideWeekends: false };

test('翻页复用：与窗口无关的结果沿用同一份，网格随窗口变，内容与重新读取一致', async () => {
  const { storage, reads, bodyReads } = await openForFlip('flow-flip-view');
  const first = await loadAppData(storage, FLIP_SETTINGS, { windowStart: '2026-10-12' });
  reads.length = 0;
  const flipped = await loadAppData(storage, FLIP_SETTINGS, { windowStart: '2026-10-19', reuseSnapshot: true });
  assert.deepEqual(bodyReads(), []);

  const shared = [
    'courses', 'exams', 'todos', 'countdowns', 'reschedules', 'repeats', 'steps',
    'holidayLabels', 'workdayDates', 'makeupDays', 'undecidedWorkdays',
  ] as const;
  for (const key of shared) assert.equal(flipped[key], first[key], key);
  assert.deepEqual(flipped.todos.map((row) => row.on_date), ['2026-10-15', '2026-10-22', '2026-11-05', '2026-11-12']);

  const namesAt = (data: typeof first, key: string) => (data.grid.get(key) ?? []).filter((cell) => cell.inWeek).map((cell) => cell.name);
  assert.deepEqual(namesAt(first, '2026-10-13:1'), ['高等数学']);
  assert.deepEqual(namesAt(flipped, '2026-10-13:1'), []);
  assert.deepEqual(namesAt(first, '2026-10-21:3'), []);
  assert.deepEqual(namesAt(flipped, '2026-10-21:3'), ['大学物理']);

  assert.deepEqual(flipped, await loadAppData(storage, FLIP_SETTINGS, { windowStart: '2026-10-19' }));
  const back = await loadAppData(storage, FLIP_SETTINGS, { windowStart: '2026-10-12', reuseSnapshot: true });
  assert.deepEqual(back, first, '翻回去');
});

test('翻页复用：写入后再载入能看到新条目与新状态', async () => {
  const { storage, own } = await openForFlip('flow-flip-write');
  const windowStart = '2026-10-19';
  const before = await loadAppData(storage, FLIP_SETTINGS, { windowStart });
  const weekly = before.todos.find((row) => row.title === '周报');
  assert.ok(weekly !== undefined);

  await createEvent(storage, { ...own, type: 'homework', title: '新作业', onDate: '2026-10-21', countdown: true });
  const added = await loadAppData(storage, FLIP_SETTINGS, { windowStart, reuseSnapshot: true });
  for (const rows of [added.todos, added.countdowns]) assert.ok(rows.some((row) => row.title === '新作业'));
  assert.ok(!before.todos.some((row) => row.title === '新作业'), '之前的结果不被改动');

  await setEventDone(storage, weekly.id, true, '2026-10-22');
  const done = await loadAppData(storage, FLIP_SETTINGS, { windowStart, reuseSnapshot: true });
  assert.deepEqual(done.todos.filter((row) => row.id === weekly.id).map((row) => row.done), [0, 1, 0, 0]);

  await createEvent(storage, { ...own, type: 'holiday', title: '停课一天', onDate: '2026-10-21' });
  const holiday = await loadAppData(storage, FLIP_SETTINGS, { windowStart });
  assert.equal(holiday.holidayLabels.get('2026-10-21'), '停课一天');
  assert.deepEqual(holiday.lessonsByDate.get('2026-10-21') ?? [], []);
});

test('翻页复用：跨过零点后按新的今天计算', async (t) => {
  const { storage, own, reads, bodyReads } = await openForFlip('flow-flip-midnight');
  const midnight = Date.UTC(2026, 9, 20, 16, 0);
  // 学期后很远的补课：12 月 20 日还在今天 60 天以外，过了零点才进范围
  const semester = await createSemester(storage, { userId: USER_ID, name: '短学期', startDate: '2026-09-07', totalWeeks: 7, timeZone: TIME_ZONE, isActive: true });
  const course = await createCourse(storage, { semesterId: String(semester['id']), name: '高等数学' });
  const lesson = async (day: number): Promise<string> =>
    String((await createSchedule(storage, { courseId: String(course['id']), dayOfWeek: day, periodStart: 1, periodEnd: 2, weeks: [7] }))['id']);
  await lesson(2);
  await lesson(3);
  await createReschedule(storage, {
    ...own, semesterId: String(semester['id']), refScheduleId: await lesson(4), onDate: '2026-10-22', action: 'move',
    newDate: '2026-12-20', newPeriodStart: 1, newPeriodEnd: 2,
  });

  t.mock.timers.setTime(midnight - 10_000);
  const before = await loadAppData(storage, FLIP_SETTINGS);
  assert.equal(before.today, '2026-10-20');
  assert.deepEqual(before.todayLessons.map((item) => item.date), ['2026-10-20']);
  assert.equal(before.lessonsByDate.has('2026-12-20'), false);

  t.mock.timers.setTime(midnight + 10_000);
  reads.length = 0;
  const after = await loadAppData(storage, FLIP_SETTINGS, { reuseSnapshot: true });
  assert.deepEqual(bodyReads(), [], '用的还是同一份快照');
  assert.equal(after.today, '2026-10-21');
  assert.deepEqual(after.todayLessons.map((item) => item.date), ['2026-10-21']);
  assert.deepEqual(after.tomorrowLessons, []);
  assert.equal(after.lessonsByDate.has('2026-12-20'), true);
  assert.deepEqual(after, await loadAppData(storage, FLIP_SETTINGS));
});

test('翻页复用：换显示时区后重复条目按新时区展开', async (t) => {
  // 上海 20:00 = 纽约 08:00，两地同一天
  t.mock.timers.setTime(Date.UTC(2026, 9, 13, 12, 0));
  const { storage, reads, bodyReads } = await openForFlip('flow-flip-zone');
  const shanghai = await loadAppData(storage, FLIP_SETTINGS);
  reads.length = 0;
  const settings = { ...FLIP_SETTINGS, timeZone: 'America/New_York' };
  const newYork = await loadAppData(storage, settings, { reuseSnapshot: true });
  assert.deepEqual(bodyReads(), [], '用的还是同一份快照');
  assert.equal(newYork.today, shanghai.today);
  // 纽约 11 月 1 日退出夏令时，当地钟点不变，之后的两次晚一小时
  const shifts = newYork.todos.map((row, index) => (row.due_at ?? 0) - (shanghai.todos[index]?.due_at ?? 0));
  assert.deepEqual(shifts, [0, 0, 3_600_000, 3_600_000]);
  assert.deepEqual(newYork, await loadAppData(storage, settings));
});

test('课程详情带出本课程的全部提醒，不含已删除与别的对象的', async () => {
  const storage = await open('detail-reminders');
  const semester = await createSemester(storage, { userId: USER_ID, name: '测试学期', startDate: '2026-09-07', timeZone: TIME_ZONE });
  const course = await createCourse(storage, { semesterId: String(semester['id']), name: '高等数学' });
  const other = await createCourse(storage, { semesterId: String(semester['id']), name: '大学英语' });
  const target = { userId: USER_ID, targetType: 'course' as const, targetId: String(course['id']) };
  assert.deepEqual((await loadCourseDetail(storage, target.targetId)).reminders, []);
  await setReminders(storage, { ...target, advances: [5, 10, 30] });
  await setReminders(storage, { ...target, advances: [10, 30] });
  await setReminders(storage, { ...target, targetId: String(other['id']), advances: [15] });
  const { reminders } = await loadCourseDetail(storage, target.targetId);
  assert.deepEqual(reminders.map((row) => row.advance_minutes).sort((left, right) => left - right), [10, 30]);
});

test('作业的步骤不进待办列表与删除学期的计数，按作业归到 steps', async () => {
  const storage = await open('flow-steps');
  const semester = await createSemester(storage, { userId: USER_ID, name: '学期', startDate: '2026-09-07', timeZone: TIME_ZONE });
  const semesterId = String(semester['id']);
  const homework = await createEvent(storage, { userId: USER_ID, semesterId, type: 'homework', title: '课程论文', onDate: '2026-10-13' });
  const id = String(homework['id']);
  await saveEventSteps(storage, { id, userId: USER_ID, semesterId }, [
    { id: 's-2', title: '查资料', done: true },
    { id: 's-1', title: '写初稿', done: false },
  ]);
  const data = await loadAppData(storage, DEFAULT_SETTINGS);
  assert.deepEqual(data.todos.map((row) => row.id), [id]);
  assert.deepEqual(data.steps.get(id)?.map((row) => [row.title, row.done]), [['查资料', 1], ['写初稿', 0]]);
  assert.equal((await countForSemester(storage, semesterId)).events, 1);
});

test('重复作业：待办与倒计时逐周一行，repeats 是库里的整条，勾一周不影响其他周', async () => {
  const storage = await open('flow-repeats');
  const semester = await createSemester(storage, { userId: USER_ID, name: '重复学期', startDate: '2026-09-07', totalWeeks: 20, timeZone: TIME_ZONE });
  const semesterId = String(semester['id']);
  const due = Date.UTC(2026, 9, 8, 12, 0);
  const weekly = await createEvent(storage, {
    userId: USER_ID, semesterId, type: 'homework', title: '周报', onDate: '2026-10-08', startAt: due, dueAt: due,
    weeksMask: weeksToMask([5, 6, 7]), asDayOfWeek: 4, countdown: true,
  });
  await createEvent(storage, { userId: USER_ID, semesterId, type: 'homework', title: '单次', onDate: '2026-10-14', startAt: due + 1, dueAt: due + 1 });
  const id = String(weekly['id']);
  await setEventDone(storage, id, true, '2026-10-15');
  const data = await loadAppData(storage, DEFAULT_SETTINGS);
  const expected = [['2026-10-08', 0, due], ['2026-10-15', 1, due + 7 * 86_400_000], ['2026-10-22', 0, due + 14 * 86_400_000]];
  const pick = (rows: EventRow[]) => rows.filter((row) => row.id === id).map((row) => [row.on_date, row.done, row.due_at]);
  assert.deepEqual(pick(data.todos), expected);
  assert.deepEqual(pick(data.countdowns), expected);
  assert.deepEqual(data.todos.map((row) => row.title), ['周报', '单次', '周报', '周报'], '按时间排序');
  assert.deepEqual([...data.repeats.keys()], [id]);
  assert.deepEqual(data.repeats.get(id), await storage.collection<EventRow>('events').get(id));
});
