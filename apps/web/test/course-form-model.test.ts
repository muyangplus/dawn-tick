import test from 'node:test';
import assert from 'node:assert/strict';
import { createSemester, validatedStorage, type CourseRow, type Storage } from '@dawn-tick/core';
import { createStorage } from '@dawn-tick/core/testing';
import { colorChoices, createCourseWithSchedules, initialColor } from '../src/screens/course-form-model.ts';

const PALETTE = ['#4F8DFD', '#E9695C'];

test('C3 不在色板里的原色单独列出并保持选中', () => {
  assert.deepEqual(colorChoices(PALETTE, '#123456'), [...PALETTE, '#123456']);
  assert.equal(initialColor(PALETTE, '#123456', '#000000'), '#123456');
});

test('C3 大小写不同算同一种颜色，新建取第一个', () => {
  assert.deepEqual(colorChoices(PALETTE, '#4f8dfd'), PALETTE);
  assert.equal(initialColor(PALETTE, '#e9695c', '#000000'), '#E9695C');
  assert.deepEqual(colorChoices(PALETTE, null), PALETTE);
  assert.equal(initialColor(PALETTE, null, '#000000'), '#4F8DFD');
  assert.equal(initialColor([], null, '#000000'), '#000000');
});

/** 排课表第一次写入失败，之后恢复。 */
function failSchedulesOnce(storage: Storage): Storage {
  let broken = true;
  const wrap = Object.create(storage) as Storage;
  wrap.collection = ((name: Parameters<Storage['collection']>[0]) => {
    const inner = storage.collection(name);
    if (name !== 'course_schedules') return inner;
    const guard = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
      if (broken) {
        broken = false;
        throw new Error('写入失败');
      }
      return run(...args);
    };
    const copy = Object.create(inner) as typeof inner;
    copy.put = guard(inner.put.bind(inner));
    copy.putMany = guard(inner.putMany.bind(inner));
    return copy;
  }) as Storage['collection'];
  return wrap;
}

test('C4 新建课程时排课写失败，重试后只有一门课', async () => {
  const storage = validatedStorage(createStorage());
  const semester = await createSemester(storage, {
    userId: 'u1',
    name: '测试学期',
    startDate: '2026-03-02',
    totalWeeks: 16,
    timeZone: 'Asia/Shanghai',
  });
  const flaky = failSchedulesOnce(storage);
  const course = { semesterId: String(semester['id']), name: '高等数学' };
  const schedules = [{ dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: [1, 2, 3] }];
  await assert.rejects(createCourseWithSchedules(flaky, course, schedules, 16), { message: '写入失败' });
  const id = await createCourseWithSchedules(flaky, course, schedules, 16);

  const live = (await storage.collection<CourseRow>('courses').getAll()).filter((row) => row.deleted_at === null);
  assert.deepEqual(live.map((row) => row.id), [id]);
  const rows = (await storage.collection<{ course_id: string; deleted_at: number | null }>('course_schedules').getAll())
    .filter((row) => row.deleted_at === null);
  assert.deepEqual(rows.map((row) => row.course_id), [id]);
});
