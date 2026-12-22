import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCourse,
  createEvent,
  createReschedule,
  createSchedule,
  createSemester,
  expand,
  expandInputOf,
  listManagedCourses,
  loadSemesterSnapshot,
  validatedStorage,
  type EventRow,
  type Occurrence,
  type Storage,
} from '@dawn-tick/core';
import { createStorage } from '@dawn-tick/core/testing';
import { writeDayKind } from '../src/screens/cards/day-kind.ts';
import { cancelLessons, moveLessons } from '../src/screens/cards/day-lessons.ts';

// 学期自 2026-03-02（周一）起 16 周；高数每周一 1–2 节
const MON = '2026-03-09';
const TUE = '2026-03-10';
const WED = '2026-03-11';

async function seed(): Promise<{ storage: Storage; semesterId: string; scheduleId: string }> {
  const storage = validatedStorage(createStorage());
  const semester = await createSemester(storage, {
    userId: 'u1',
    name: '测试学期',
    startDate: '2026-03-02',
    totalWeeks: 16,
    timeZone: 'Asia/Shanghai',
  });
  const semesterId = String(semester['id']);
  const course = await createCourse(storage, { semesterId, name: '高等数学' });
  const schedule = await createSchedule(storage, {
    courseId: String(course['id']),
    dayOfWeek: 1,
    periodStart: 1,
    periodEnd: 2,
    weeks: Array.from({ length: 16 }, (_, index) => index + 1),
  });
  return { storage, semesterId, scheduleId: String(schedule['id']) };
}

async function liveEvents(storage: Storage): Promise<EventRow[]> {
  return (await storage.collection<EventRow>('events').getAll()).filter((row) => row.deleted_at === null);
}

/** 第 2 周实际要上的课：用真实的展开结果，不自己造课次。 */
async function lessonsOf(storage: Storage, semesterId: string): Promise<Occurrence[]> {
  const snapshot = await loadSemesterSnapshot(storage, semesterId);
  assert.ok(snapshot !== undefined);
  return expand(expandInputOf(snapshot, MON, '2026-03-15')).filter((item) => !item.cancelled);
}

async function contextOf(storage: Storage, semesterId: string) {
  return {
    semesterId,
    reschedules: (await liveEvents(storage)).filter((row) => row.type === 'reschedule'),
    courses: await listManagedCourses(storage, semesterId),
  };
}

async function moveToTuesday(storage: Storage, semesterId: string, scheduleId: string, room: string | null = null): Promise<void> {
  await createReschedule(storage, {
    userId: 'u1',
    semesterId,
    refScheduleId: scheduleId,
    onDate: MON,
    action: 'move',
    title: '调课：高等数学',
    newDate: TUE,
    newPeriodStart: 1,
    newPeriodEnd: 2,
    newRoom: room,
  });
}

test('C5 整天停课：调来的课记在原日期上，当周不再有这节课', async () => {
  const { storage, semesterId, scheduleId } = await seed();
  await moveToTuesday(storage, semesterId, scheduleId);
  const lessons = await lessonsOf(storage, semesterId);
  assert.deepEqual(lessons.map((item) => item.date), [TUE]);
  await cancelLessons(storage, lessons, await contextOf(storage, semesterId));
  assert.deepEqual((await liveEvents(storage)).map((row) => [row.action, row.on_date]), [['cancel', MON]]);
  assert.deepEqual(await lessonsOf(storage, semesterId), []);
});

test('C5 整天顺延：调来的课改成新落点，教室不丢，不会多出一节', async () => {
  const { storage, semesterId, scheduleId } = await seed();
  await moveToTuesday(storage, semesterId, scheduleId, '教一-101');
  await moveLessons(storage, await lessonsOf(storage, semesterId), WED, await contextOf(storage, semesterId));
  const lessons = await lessonsOf(storage, semesterId);
  assert.deepEqual(lessons.map((item) => [item.date, item.periodStart, item.room]), [[WED, 1, '教一-101']]);
  assert.equal((await liveEvents(storage)).length, 1);
});

test('C5 整天顺延挪回原位：调课记录撤掉，恢复原课表', async () => {
  const { storage, semesterId, scheduleId } = await seed();
  await moveToTuesday(storage, semesterId, scheduleId);
  await moveLessons(storage, await lessonsOf(storage, semesterId), MON, await contextOf(storage, semesterId));
  assert.deepEqual(await liveEvents(storage), []);
  assert.deepEqual((await lessonsOf(storage, semesterId)).map((item) => item.date), [MON]);
});

test('C6 连续假期盖过已有判定：每天一条，原假日名保留，重复执行结果一样', async () => {
  const { storage, semesterId } = await seed();
  const base = { userId: 'u1', semesterId } as const;
  await createEvent(storage, { ...base, type: 'holiday', title: '校庆', onDate: MON });
  await createEvent(storage, { ...base, type: 'makeup', title: '补课', onDate: TUE, asDayOfWeek: 5 });
  await createEvent(storage, { ...base, type: 'workday', title: '上课日', onDate: WED });
  await createEvent(storage, { ...base, type: 'todo', title: '交作业', onDate: TUE });
  const dates = [MON, TUE, WED, '2026-03-12'];
  const summary = async (): Promise<unknown[]> =>
    (await liveEvents(storage))
      .filter((row) => row.type !== 'todo')
      .map((row) => [row.on_date, row.type, row.title, row.as_day_of_week])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0])));
  const expected = [
    [MON, 'holiday', '校庆', null],
    [TUE, 'holiday', '放假', null],
    [WED, 'holiday', '放假', null],
    ['2026-03-12', 'holiday', '放假', null],
  ];
  await writeDayKind(storage, { semesterId, dates, type: 'holiday', title: '放假' });
  assert.deepEqual(await summary(), expected);
  await writeDayKind(storage, { semesterId, dates, type: 'holiday', title: '放假' });
  assert.deepEqual(await summary(), expected);
  assert.equal((await liveEvents(storage)).filter((row) => row.type === 'todo').length, 1, '当天的日程不受影响');
});

test('补课：新建、重复写与改写已有判定都只留一条，标题与星期跟着换', async () => {
  const { storage, semesterId } = await seed();
  const base = { userId: 'u1', semesterId } as const;
  const sat = '2026-03-14';
  const makeup = (dates: string[], asDayOfWeek: number, title: string): Promise<void> =>
    writeDayKind(storage, { semesterId, dates, type: 'makeup', title, asDayOfWeek });
  const summary = async (): Promise<unknown[]> =>
    (await liveEvents(storage))
      .map((row) => [row.on_date, row.type, row.title, row.as_day_of_week, row.user_id])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0])));

  await makeup([sat], 1, '按周一的课表补课');
  assert.deepEqual(await summary(), [[sat, 'makeup', '按周一的课表补课', 1, 'u1']]);
  assert.deepEqual((await lessonsOf(storage, semesterId)).map((item) => item.date), [MON, sat]);
  await makeup([sat], 1, '按周一的课表补课');
  assert.deepEqual(await summary(), [[sat, 'makeup', '按周一的课表补课', 1, 'u1']]);
  // 换一天补：标题不沿用旧的
  await makeup([sat], 3, '按周三的课表补课');
  assert.deepEqual(await summary(), [[sat, 'makeup', '按周三的课表补课', 3, 'u1']]);

  await createEvent(storage, { ...base, type: 'holiday', title: '校庆', onDate: TUE });
  await createEvent(storage, { ...base, type: 'workday', title: '上课日', onDate: WED });
  await makeup([TUE, WED], 1, '按周一的课表补课');
  assert.deepEqual(await summary(), [
    [TUE, 'makeup', '按周一的课表补课', 1, 'u1'],
    [WED, 'makeup', '按周一的课表补课', 1, 'u1'],
    [sat, 'makeup', '按周三的课表补课', 3, 'u1'],
  ]);

  // 改成不补课：顶替的星期清空
  await writeDayKind(storage, { semesterId, dates: [sat], type: 'workday', title: '不补课' });
  assert.deepEqual((await summary()).at(-1), [sat, 'workday', '不补课', null, 'u1']);
});
