import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCourse,
  createEvent,
  createSemester,
  isStepRow,
  weeksToMask,
  type CreateEventInput,
  type EventRow,
  type Storage,
} from '@dawn-tick/core';
import { createStorage, semesterRow, timeSlotRow } from '@dawn-tick/core/testing';
import {
  busyRangesOf,
  defaultReviewOptions,
  generateSessions,
  reviewEventInput,
  sessionProblem,
  writeReviewSessions,
} from '../src/screens/todo-form/review-plan-model.ts';
import { appDataOf, eventRowOf, occurrenceOf } from './kit/app-data.ts';

const TIME_ZONE = 'Asia/Shanghai';

/** 上海墙钟 → UTC 毫秒，不依赖本机时区。 */
function shanghai(day: number, hour: number, minute = 0): number {
  return Date.UTC(2026, 9, day, hour - 8, minute);
}

test('复习默认值：每天一次、每次 90 分钟、晚上，最多 6 次', () => {
  const base = { minutes: 90, maxPerDay: 1, prefer: 'evening' };
  assert.deepEqual(defaultReviewOptions('2026-10-13', '2026-11-13'), { count: 6, ...base });
  assert.deepEqual(defaultReviewOptions('2026-10-13', '2026-10-16'), { count: 3, ...base });
  assert.deepEqual(defaultReviewOptions('2026-10-13', '2026-10-13'), { count: 1, ...base });
});

test('占用：课、考试与有起止时间的未完成条目，按学期时区归到当天', () => {
  const busy = busyRangesOf(
    appDataOf({
      timeZone: TIME_ZONE,
      lessonsByDate: new Map([['2026-10-13', [occurrenceOf({ startAt: shanghai(13, 8), endAt: shanghai(13, 9, 40) })]]]),
      exams: [
        eventRowOf({ id: 'x-1', type: 'exam', start_at: shanghai(14, 9) }),
        eventRowOf({ id: 'x-2', type: 'exam', start_at: shanghai(14, 14), end_at: shanghai(14, 15) }),
        eventRowOf({ id: 'x-3', type: 'exam', start_at: shanghai(14, 19), done: 1 }),
      ],
      todos: [
        eventRowOf({ id: 't-1', type: 'temp', start_at: shanghai(15, 0, 30), end_at: shanghai(15, 1) }),
        eventRowOf({ id: 't-2', type: 'temp', start_at: shanghai(15, 10) }),
        eventRowOf({ id: 't-3', type: 'temp', start_at: shanghai(15, 11), end_at: shanghai(15, 12), done: 1 }),
      ],
    }),
  );
  assert.deepEqual(Object.fromEntries(busy), {
    '2026-10-13': [{ startTime: '08:00', endTime: '09:40' }],
    // 没写结束时间的考试按两小时
    '2026-10-14': [{ startTime: '09:00', endTime: '11:00' }, { startTime: '14:00', endTime: '15:00' }],
    '2026-10-15': [{ startTime: '00:30', endTime: '01:00' }],
  });
});

test('占用：跨零点的安排占到当天结束', () => {
  const busy = busyRangesOf(appDataOf({ exams: [eventRowOf({ type: 'exam', start_at: shanghai(14, 23) })] }));
  assert.deepEqual(busy.get('2026-10-14'), [{ startTime: '23:00', endTime: '23:59' }]);
});

test('占用：实验按周重复，自定义时间优先于节次；上课表的日程不重复计', () => {
  const data = appDataOf({
    semester: semesterRow(),
    slots: [timeSlotRow(1, '08:00', '08:45'), timeSlotRow(2, '08:55', '09:40')],
    labs: [
      eventRowOf({ id: 'l-1', type: 'lab', on_date: '2026-09-08', period_start: 1, period_end: 2, weeks_mask: weeksToMask([1, 3]), as_day_of_week: 2 }),
      eventRowOf({ id: 'l-2', type: 'lab', on_date: '2026-09-10', period_start: 1, start_time: '14:00', end_time: '16:00' }),
      eventRowOf({ id: 'l-3', type: 'lab', on_date: '2026-09-11', period_start: 9 }),
      eventRowOf({ id: 't-1', type: 'todo', on_date: '2026-09-12', start_time: '14:00', end_time: '16:00' }),
    ],
  });
  assert.deepEqual(Object.fromEntries(busyRangesOf(data)), {
    '2026-09-08': [{ startTime: '08:00', endTime: '09:40' }],
    '2026-09-22': [{ startTime: '08:00', endTime: '09:40' }],
    '2026-09-10': [{ startTime: '14:00', endTime: '16:00' }],
  });
});

test('生成时「今天」与此刻按学期时区，不看本机时区', () => {
  const options = defaultReviewOptions('2026-10-13', '2026-10-14');
  const evening = generateSessions(options, '2026-10-14', new Map(), shanghai(13, 18), TIME_ZONE);
  assert.deepEqual(evening, [{ date: '2026-10-13', startTime: '19:00', endTime: '20:30' }]);
  assert.deepEqual(generateSessions(options, '2026-10-14', new Map(), shanghai(13, 22), TIME_ZONE), []);
  // 上海已是考试当天，纽约还是前一天中午
  const now = shanghai(14, 0, 30);
  assert.deepEqual(generateSessions(options, '2026-10-14', new Map(), now, TIME_ZONE), []);
  assert.equal(generateSessions(options, '2026-10-14', new Map(), now, 'America/New_York').length, 1);
});

test('逐条检查：不完整、先后颠倒、超出日期不能写入，重叠只提示', () => {
  const context = {
    today: '2026-10-13',
    examDate: '2026-10-16',
    busy: new Map([['2026-10-14', [{ startTime: '18:00', endTime: '19:00' }]]]),
  };
  const only = (date: string, startTime: string, endTime: string) => sessionProblem([{ date, startTime, endTime }], 0, context);
  assert.equal(only('2026-10-14', '19:00', '20:30'), null, '首尾相接不算重叠');
  assert.equal(only('2026-10-14', '18:59', '20:30'), 'overlap');
  assert.equal(only('', '19:00', '20:30'), 'incomplete');
  assert.equal(only('2026-10-14', '', '20:30'), 'incomplete');
  assert.equal(only('2026-10-14', '20:30', '20:30'), 'order');
  assert.equal(only('2026-10-12', '19:00', '20:30'), 'afterExam');
  assert.equal(only('2026-10-13', '19:00', '20:30'), null);
  assert.equal(only('2026-10-15', '19:00', '20:30'), null);
  assert.equal(only('2026-10-16', '07:00', '08:00'), 'afterExam', '考试当天不排');
  assert.equal(sessionProblem([], 0, context), 'incomplete');

  const rows = [
    { date: '2026-10-15', startTime: '19:00', endTime: '20:30' },
    { date: '2026-10-15', startTime: '20:00', endTime: '21:00' },
    { date: '2026-10-15', startTime: '', endTime: '21:00' },
    { date: '2026-10-13', startTime: '19:00', endTime: '20:30' },
  ];
  assert.deepEqual(rows.map((_, index) => sessionProblem(rows, index, context)), ['overlap', 'overlap', 'incomplete', null]);
});

const SESSION = { date: '2026-10-14', startTime: '19:00', endTime: '20:30' };

async function seeded(): Promise<{ storage: Storage; courseId: string; context: { userId: string; semesterId: string; timeZone: string } }> {
  const storage = createStorage();
  const semester = await createSemester(storage, { userId: 'u1', name: '学期', startDate: '2026-09-07', timeZone: TIME_ZONE });
  const semesterId = String(semester['id']);
  const course = await createCourse(storage, { semesterId, name: '高等数学' });
  return { storage, courseId: String(course['id']), context: { userId: 'u1', semesterId, timeZone: TIME_ZONE } };
}

async function liveEvents(storage: Storage): Promise<EventRow[]> {
  return (await storage.collection<EventRow>('events').getAll()).filter((row) => row.deleted_at === null);
}

test('写成日程：有起止时间、上课表、沿用考试的课程', async () => {
  const { storage, courseId, context } = await seeded();
  const exam = { title: '高数期中', date: '2026-10-16', courseId };
  await writeReviewSessions(storage, [reviewEventInput(SESSION, exam, context), reviewEventInput(SESSION, { ...exam, courseId: null }, context)]);
  const rows = await liveEvents(storage);
  const linked = rows.find((row) => row.subject === courseId);
  const plain = rows.find((row) => row.subject === null);
  assert.deepEqual([rows.length, linked?.type, plain?.type], [2, 'todo', 'temp']);
  assert.deepEqual([linked?.due_at, plain?.due_at], [shanghai(14, 20, 30), null]);
  for (const row of rows) {
    assert.equal(row.title, '复习：高数期中');
    assert.deepEqual([row.on_date, row.start_at, row.end_at], ['2026-10-14', shanghai(14, 19), shanghai(14, 20, 30)]);
    assert.deepEqual([row.start_time, row.end_time, row.show_in_timetable, row.countdown], ['19:00', '20:30', 1, 0]);
    assert.equal(isStepRow(row), false);
  }
  assert.deepEqual(await storage.collection('reminders').getAll(), []);
});

test('写入中途失败时撤掉已写的，原有条目不动，重试后不重复', async () => {
  const { storage, courseId, context } = await seeded();
  await createEvent(storage, { userId: 'u1', semesterId: context.semesterId, type: 'exam', title: '高数期中', subject: courseId });
  const inputs: CreateEventInput[] = ['2026-10-13', '2026-10-14', '2026-10-15'].map((date) =>
    reviewEventInput({ ...SESSION, date }, { title: '高数期中', date: '2026-10-16', courseId }, context),
  );
  let puts = 0;
  const collection = storage.collection.bind(storage);
  storage.collection = ((name: Parameters<typeof collection>[0]) => {
    const inner = collection(name);
    if (name !== 'events') return inner;
    const copy = Object.create(inner) as typeof inner;
    copy.put = async (value) => {
      puts += 1;
      if (puts === 3) throw new Error('磁盘已满');
      return inner.put(value);
    };
    return copy;
  }) as typeof storage.collection;
  await assert.rejects(writeReviewSessions(storage, inputs), { message: '磁盘已满' });
  assert.deepEqual((await liveEvents(storage)).map((row) => row.type), ['exam']);
  await writeReviewSessions(storage, inputs);
  const reviews = (await liveEvents(storage)).filter((row) => row.type === 'todo');
  assert.deepEqual(reviews.map((row) => row.on_date).sort(), ['2026-10-13', '2026-10-14', '2026-10-15']);
});
