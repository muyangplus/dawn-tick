import test from 'node:test';
import assert from 'node:assert/strict';
import { semesterRow } from '@dawn-tick/core/testing';
import type { EventRow, SemesterRow, TimeSlotRow } from '@dawn-tick/core';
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
    holidays: { holidayLabels: new Map(), holidayDates: new Set(), workdays: [] },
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
