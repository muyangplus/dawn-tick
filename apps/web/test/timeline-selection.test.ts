import test from 'node:test';
import assert from 'node:assert/strict';
import { expandRepeats, weeksToMask, type EventRow, type SemesterRow } from '@dawn-tick/core';
import { semesterRow } from '@dawn-tick/core/testing';
import {
  pickKey,
  selectableEvents,
  summarize,
  toggleAll,
  toggleEvent,
  type TimelineSelection,
} from '../src/screens/cards/timeline-selection.ts';
import { buildTimeline } from '../src/screens/cards/timeline.ts';
import { appDataOf, eventRowOf, occurrenceOf } from './kit/app-data.ts';

const TIME_ZONE = 'Asia/Shanghai';
const DATE = '2026-09-21';
const EMPTY: TimelineSelection = new Map();
const semester = semesterRow({ start_date: '2026-09-07', total_weeks: 20 }) as unknown as SemesterRow;

const once = (id: string, overrides: Partial<EventRow> = {}): EventRow =>
  eventRowOf({ id, title: id, on_date: DATE, ...overrides });

/** 每周一的作业，第 3、4 周，各周一行。 */
function weekly(id: string, doneWeeks: number[] = []): [EventRow, EventRow] {
  const row = eventRowOf({
    id,
    title: id,
    type: 'homework',
    on_date: DATE,
    weeks_mask: weeksToMask([3, 4]),
    as_day_of_week: 1,
    done_mask: weeksToMask(doneWeeks),
  });
  return expandRepeats([row], semester, TIME_ZONE) as [EventRow, EventRow];
}

const select = (...events: EventRow[]): TimelineSelection => events.reduce(toggleEvent, EMPTY);
const keys = (selection: TimelineSelection): string[] => [...selection.keys()];

test('选中项的键：普通条目用 id，改了日期仍是同一项；重复条目每周各一项', () => {
  assert.equal(pickKey(once('a')), pickKey(once('a', { on_date: '2026-09-22' })));
  assert.equal(pickKey(once('a', { on_date: null })), 'a');
  const [first, second] = weekly('hw');
  assert.notEqual(pickKey(first), pickKey(second));
  assert.equal(pickKey(first), pickKey(weekly('hw', [3])[0]), '完成状态不影响');
});

test('可选条目：日程、作业、考试、实验与未排期的都可选，课程和调课记录不可选', () => {
  const data = appDataOf({
    semester,
    lessonsByDate: new Map([[DATE, [occurrenceOf({ date: DATE })]]]),
    todos: [once('todo'), once('homework', { type: 'homework' }), once('exam', { type: 'exam' }), once('undated', { on_date: null })],
    labs: [once('lab', { type: 'lab', period_start: 3, period_end: 4 })],
    reschedules: [once('move', { type: 'reschedule', action: 'move', new_date: '2026-09-22' })],
  });
  const timeline = buildTimeline(data, DATE, 0);
  assert.equal(timeline.length, 7);
  assert.deepEqual(selectableEvents(timeline).map((event) => event.id).sort(), ['exam', 'homework', 'lab', 'todo', 'undated']);
  assert.deepEqual(selectableEvents([]), []);
});

test('点一次选中，再点取消；不改动原来的选中项', () => {
  const [first, second] = weekly('hw');
  const both = select(first, second);
  assert.equal(both.size, 2);
  const left = toggleEvent(both, first);
  assert.deepEqual(keys(left), [pickKey(second)]);
  assert.equal(both.size, 2);
  assert.equal(EMPTY.size, 0);
});

test('全选当天：补上没选的；已全选时只取消当天，别的日期保留', () => {
  const other = once('other', { on_date: '2026-09-22' });
  const [thisWeek, nextWeek] = weekly('hw');
  const day = [once('a'), thisWeek];
  const start = select(other, nextWeek, once('a'));

  const all = toggleAll(start, day);
  assert.deepEqual(keys(all).sort(), ['a', 'other', pickKey(thisWeek), pickKey(nextWeek)].sort());
  assert.deepEqual(keys(toggleAll(all, day)).sort(), ['other', pickKey(nextWeek)].sort());
  assert.equal(start.size, 3);
  assert.deepEqual(keys(toggleAll(start, [])), keys(start), '当天没有条目时不变');
});

test('汇总：每周各算一次，id 与重复条目数去重', () => {
  const [first, second] = weekly('hw');
  const summary = summarize(select(once('a'), first, second, once('undated', { on_date: null })));
  assert.deepEqual(summary, {
    picks: [
      { id: 'a', date: DATE },
      { id: 'hw', date: '2026-09-21' },
      { id: 'hw', date: '2026-09-28' },
      { id: 'undated', date: null },
    ],
    ids: ['a', 'hw', 'undated'],
    repeating: 1,
    allDone: false,
  });
});

test('都已完成才算全部完成：重复条目看选中的那几周，没选时不算', () => {
  const [doneWeek, openWeek] = weekly('hw', [3]);
  const done = once('a', { done: 1 });
  assert.equal(summarize(select(done, doneWeek)).allDone, true);
  assert.equal(summarize(select(done, doneWeek, openWeek)).allDone, false);
  assert.deepEqual(summarize(EMPTY), { picks: [], ids: [], repeating: 0, allDone: false });
});
