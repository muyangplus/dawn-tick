import test from 'node:test';
import assert from 'node:assert/strict';
import { dateWallClockToEpoch, expandRepeats, weeksToMask, type EventRow } from '@dawn-tick/core';
import { semesterRow } from '@dawn-tick/core/testing';
import { courseEventsOf } from '../src/lib/course-events.ts';
import { appDataOf, eventRowOf } from './kit/app-data.ts';
import { FIXED_NOW } from './kit/clock.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function homework(id: string, overrides: Partial<EventRow> = {}): EventRow {
  return eventRowOf({ id, type: 'homework', title: id, subject: 'c-1', manual_done: 1, ...overrides });
}

function exam(id: string, overrides: Partial<EventRow> = {}): EventRow {
  return eventRowOf({ id, type: 'exam', title: id, subject: 'c-1', ...overrides });
}

function listOf(input: { exams?: EventRow[]; todos?: EventRow[]; timeZone?: string }) {
  return courseEventsOf(appDataOf(input), 'c-1', FIXED_NOW);
}

test('课程详情：只列这门课未完成的作业与考试', () => {
  const at = FIXED_NOW + DAY;
  const items = listOf({
    exams: [exam('期中', { start_at: at }), exam('别的课', { start_at: at, subject: 'c-2' }), exam('没关联', { start_at: at, subject: null })],
    todos: [
      homework('习题', { due_at: at + 1 }),
      homework('已交', { due_at: at, done: 1 }),
      eventRowOf({ id: 'todo', type: 'todo', subject: 'c-1', due_at: at }),
    ],
  });
  assert.deepEqual(items.map((item) => [item.event.id, item.kind]), [['期中', 'exam'], ['习题', 'homework']]);
});

test('课程详情：按时间升序，没有排期的在最后', () => {
  const items = listOf({
    exams: [exam('后天考', { start_at: FIXED_NOW + 2 * DAY })],
    todos: [homework('没排期 2', { created_at: 2 }), homework('没排期 1', { created_at: 1 }), homework('明天交', { due_at: FIXED_NOW + DAY })],
  });
  assert.deepEqual(items.map((item) => item.event.id), ['明天交', '后天考', '没排期 1', '没排期 2']);
  assert.deepEqual([items[2]?.when, items[2]?.countdown, items[2]?.overdue], [null, null, false]);
});

test('课程详情：考试考到结束为止，没有结束时间的到开考为止', () => {
  const ids = (row: EventRow): string[] => listOf({ exams: [row] }).map((item) => item.event.id);
  assert.deepEqual(ids(exam('在考', { start_at: FIXED_NOW - HOUR, end_at: FIXED_NOW + HOUR })), ['在考']);
  assert.deepEqual(ids(exam('刚考完', { start_at: FIXED_NOW - HOUR, end_at: FIXED_NOW })), []);
  assert.deepEqual(ids(exam('已开考', { start_at: FIXED_NOW })), []);
});

test('课程详情：过了截止的作业，要手动确认的保留并标出，否则不列', () => {
  const past = { due_at: FIXED_NOW - HOUR };
  const items = listOf({ todos: [homework('手动', past), homework('自动', { ...past, manual_done: 0 })] });
  assert.deepEqual(items.map((item) => [item.event.id, item.overdue, item.countdown]), [['手动', true, null]]);
});

test('课程详情：作业显示截止时刻而不是开始，时刻按给定时区', () => {
  const row = homework('习题', { start_at: Date.UTC(2026, 9, 14, 11, 0), due_at: Date.UTC(2026, 9, 14, 16, 30) });
  assert.equal(listOf({ todos: [row] })[0]?.when, '2026-10-15 00:30');
  assert.equal(listOf({ todos: [row], timeZone: 'America/New_York' })[0]?.when, '2026-10-14 12:30');
  assert.equal(listOf({ todos: [row] })[0]?.countdown, '2 天');
});

test('只有日期的考试与作业：过完当天不再列出，当天仍在', () => {
  const day = (type: 'exam' | 'homework') => eventRowOf({ id: type, type, subject: 'c-1', on_date: '2026-10-13' });
  const data = appDataOf({ todos: [day('exam'), day('homework')] });
  const at = (date: string, time: string) => dateWallClockToEpoch(date, time, 'Asia/Shanghai');
  assert.equal(courseEventsOf(data, 'c-1', at('2026-10-13', '23:59')).length, 2);
  assert.equal(courseEventsOf(data, 'c-1', at('2026-10-14', '00:00')).length, 0);
});

test('课程详情：重复作业列过期未完成的各次与最近一次，不列后面几周', () => {
  // 每周四 20:00，第 4-8 周；现在是第 6 周周二，第 4 周已完成
  const due = dateWallClockToEpoch('2026-10-01', '20:00', 'Asia/Shanghai');
  const row = homework('周报', {
    on_date: '2026-10-01', start_at: due, due_at: due, weeks_mask: weeksToMask([4, 5, 6, 7, 8]), as_day_of_week: 4, done_mask: weeksToMask([4]),
  });
  const dates = (overrides: Partial<EventRow> = {}) =>
    listOf({ todos: expandRepeats([{ ...row, ...overrides }], semesterRow({ start_date: '2026-09-07' }), 'Asia/Shanghai') })
      .map((item) => [item.event.on_date, item.overdue]);
  assert.deepEqual(dates(), [['2026-10-08', true], ['2026-10-15', false]]);
  assert.deepEqual(dates({ manual_done: 0 }), [['2026-10-15', false]], '自动完成的不列过期');
  assert.deepEqual(dates({ done_mask: weeksToMask([4, 5, 6]) }), [['2026-10-22', false]]);
  assert.deepEqual(dates({ done: 1 }), []);
});
