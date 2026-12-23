import test from 'node:test';
import assert from 'node:assert/strict';
import type { SemesterRow } from '@dawn-tick/core';
import { semesterRow, weekRange } from '@dawn-tick/core/testing';
import type { AppData } from '../src/data.ts';
import { makeupPromptOf } from '../src/lib/makeup-prompt.ts';

type Source = Parameters<typeof makeupPromptOf>[0];

// 学期自 2026-09-07（周一）起 20 周：2026-09-20 在第 2 周，2026-10-10 在第 5 周
const SEMESTER: SemesterRow = semesterRow();
const WORKDAYS = ['2026-09-20', '2026-10-10'];

/** 一门课，排课按 [星期, 周次] 给出。 */
function courseOf(id: string, slots: ReadonlyArray<readonly [dayOfWeek: number, weeks: number[]]>): AppData['courses'][number] {
  return {
    id,
    name: id,
    shortName: null,
    teacher: null,
    location: null,
    color: '#4F8DFD',
    credits: null,
    note: null,
    schedules: slots.map(([dayOfWeek, weeks], index) => ({
      id: `${id}-${index}`,
      dayOfWeek,
      periodStart: 1,
      periodEnd: 2,
      weeks,
      room: null,
      startTime: null,
      endTime: null,
    })),
  };
}

const MATH = courseOf('高等数学', [[1, weekRange(1, 20)]]);

function promptOf(overrides: Partial<Source> = {}) {
  return makeupPromptOf({
    today: '2026-10-08',
    semester: SEMESTER,
    courses: [MATH],
    undecidedWorkdays: WORKDAYS,
    ...overrides,
  });
}

test('补课提示：今天起 7 天内的调休上班日才提示，当天也算', () => {
  assert.equal(promptOf({ today: '2026-10-02' }), null);
  assert.equal(promptOf({ today: '2026-10-03' })?.date, '2026-10-10');
  assert.equal(promptOf({ today: '2026-10-10' })?.date, '2026-10-10');
  assert.equal(promptOf({ today: '2026-10-11' }), null);
  assert.equal(promptOf({ today: '2026-09-14' })?.date, '2026-09-20');
  assert.equal(promptOf()?.reason, '国庆节调休上班');
});

test('补课提示：同在 7 天内时先提示较近的一天，决定后换下一天', () => {
  const today = '2026-10-08';
  assert.equal(promptOf({ today, undecidedWorkdays: ['2026-10-10', '2026-10-11'] })?.date, '2026-10-10');
  assert.equal(promptOf({ today, undecidedWorkdays: ['2026-10-11'] })?.date, '2026-10-11');
  assert.equal(promptOf({ today, undecidedWorkdays: [] }), null);
});

test('补课提示：学期外的日期与没有学期时不提示', () => {
  assert.equal(promptOf({ semester: null }), null);
  // 10-12 才开学
  assert.equal(promptOf({ semester: semesterRow({ start_date: '2026-10-12' }) }), null);
  // 4 周的学期 10-04 结束；5 周的学期 10-11 结束，10-10 还在学期内
  assert.equal(promptOf({ semester: semesterRow({ total_weeks: 4 }) }), null);
  assert.equal(promptOf({ semester: semesterRow({ total_weeks: 5 }) })?.date, '2026-10-10');
});

test('补课提示：当周没有课时不提示', () => {
  assert.equal(promptOf({ courses: [] }), null);
  assert.equal(promptOf({ courses: [courseOf('短课', [[1, [1, 2, 3, 4, 6]]])] }), null);
});

test('补课提示：周一到周五始终可选，周末有课才列出，节数按当周周次算', () => {
  const courses = [
    MATH,
    courseOf('大学英语', [[1, weekRange(1, 19, 2)], [4, weekRange(2, 20, 2)]]),
    courseOf('艺术鉴赏', [[6, [5]], [7, [2]]]),
  ];
  // 第 5 周（单周）：周一两节、周六一节，周日的课在第 2 周
  assert.deepEqual(promptOf({ courses })?.options, [
    { dayOfWeek: 1, lessons: 2 },
    { dayOfWeek: 2, lessons: 0 },
    { dayOfWeek: 3, lessons: 0 },
    { dayOfWeek: 4, lessons: 0 },
    { dayOfWeek: 5, lessons: 0 },
    { dayOfWeek: 6, lessons: 1 },
  ]);
  // 第 2 周（双周）
  assert.deepEqual(promptOf({ courses, today: '2026-09-18' })?.options, [
    { dayOfWeek: 1, lessons: 1 },
    { dayOfWeek: 2, lessons: 0 },
    { dayOfWeek: 3, lessons: 0 },
    { dayOfWeek: 4, lessons: 1 },
    { dayOfWeek: 5, lessons: 0 },
    { dayOfWeek: 7, lessons: 1 },
  ]);
});
