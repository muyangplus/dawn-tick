import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPeriodOption, periodChoices, periodRangePatch } from '../src/lib/period-choices.ts';

const SLOTS = [
  { period_no: 1, start_time: '08:00', end_time: '08:45' },
  { period_no: 2, start_time: '08:55', end_time: '09:40' },
  { period_no: 3, start_time: '10:00', end_time: '10:45' },
  { period_no: 4, start_time: '10:55', end_time: '11:40' },
  { period_no: 5, start_time: '14:00', end_time: '14:45' },
];

test('可选节次：按节次排序，当前值已在表里时不重复，不改动传入的节次表', () => {
  const reversed = [...SLOTS].reverse();
  assert.deepEqual(periodChoices(reversed, '3'), [1, 2, 3, 4, 5]);
  assert.deepEqual(reversed.map((slot) => slot.period_no), [5, 4, 3, 2, 1]);
});

test('可选节次：当前值不在表里时补到对应位置', () => {
  assert.deepEqual(periodChoices(SLOTS, '9'), [1, 2, 3, 4, 5, 9]);
  assert.deepEqual(periodChoices(SLOTS.filter((slot) => slot.period_no !== 3), '3'), [1, 2, 3, 4, 5]);
  assert.deepEqual(periodChoices([], '2'), [2]);
});

test('可选节次：当前值不是正整数时不补', () => {
  for (const current of ['', ' ', '0', '-1', '1.5', '第一节', 'NaN', 'Infinity']) {
    assert.deepEqual(periodChoices(SLOTS, current), [1, 2, 3, 4, 5], current);
  }
});

test('选项文字：起始写开始时间，结束写结束时间，都不是时写整节', () => {
  assert.equal(formatPeriodOption(3, SLOTS, 'start'), '第 3 节 10:00');
  assert.equal(formatPeriodOption(3, SLOTS, 'end'), '第 3 节 10:45');
  assert.equal(formatPeriodOption(3, SLOTS), '第 3 节 10:00–10:45');
});

test('选项文字：没有作息时间的只写节次', () => {
  assert.equal(formatPeriodOption(9, SLOTS), '第 9 节');
  assert.equal(formatPeriodOption(9, SLOTS, 'start'), '第 9 节');
  assert.equal(formatPeriodOption(1, [], 'end'), '第 1 节');
});

test('改起始节：保持节数，前后移动都一样', () => {
  assert.deepEqual(periodRangePatch({ start: '1', end: '2' }, 'start', '3', SLOTS), { start: '3', end: '4' });
  assert.deepEqual(periodRangePatch({ start: '3', end: '5' }, 'start', '1', SLOTS), { start: '1', end: '3' });
  assert.deepEqual(periodRangePatch({ start: '2', end: '2' }, 'start', '4', SLOTS), { start: '4', end: '4' });
});

test('改起始节：超出最后一节时截到最后一节', () => {
  assert.deepEqual(periodRangePatch({ start: '1', end: '3' }, 'start', '4', SLOTS), { start: '4', end: '5' });
  assert.deepEqual(periodRangePatch({ start: '1', end: '3' }, 'start', '5', [...SLOTS].reverse()), { start: '5', end: '5' });
  // 选的是节次表之外补上的那一节
  assert.deepEqual(periodRangePatch({ start: '1', end: '2' }, 'start', '9', SLOTS), { start: '9', end: '9' });
});

test('改结束节：不早于起始时起始不动，早于起始时起始跟着提前', () => {
  assert.deepEqual(periodRangePatch({ start: '2', end: '3' }, 'end', '5', SLOTS), { start: '2', end: '5' });
  assert.deepEqual(periodRangePatch({ start: '2', end: '3' }, 'end', '2', SLOTS), { start: '2', end: '2' });
  assert.deepEqual(periodRangePatch({ start: '4', end: '5' }, 'end', '2', SLOTS), { start: '2', end: '2' });
});

test('按数值比较：两位数的节次不按文字先后', () => {
  const slots = Array.from({ length: 12 }, (_, index) => ({ period_no: index + 1, start_time: '08:00', end_time: '08:45' }));
  assert.deepEqual(periodRangePatch({ start: '9', end: '9' }, 'end', '10', slots), { start: '9', end: '10' });
  assert.deepEqual(periodRangePatch({ start: '10', end: '11' }, 'end', '9', slots), { start: '9', end: '9' });
  assert.deepEqual(periodRangePatch({ start: '9', end: '10' }, 'start', '10', slots), { start: '10', end: '11' });
});

test('改起始节：原值不是数字或起止颠倒时只算一节', () => {
  for (const range of [{ start: '一', end: '3' }, { start: '1', end: '三' }, { start: '一', end: '三' }, { start: '', end: '' }, { start: '5', end: '3' }]) {
    assert.deepEqual(periodRangePatch(range, 'start', '2', SLOTS), { start: '2', end: '2' }, JSON.stringify(range));
  }
});

test('改起始节：原起始留空时也只算一节', () => {
  assert.deepEqual(periodRangePatch({ start: '', end: '2' }, 'start', '2', SLOTS), { start: '2', end: '2' });
});
