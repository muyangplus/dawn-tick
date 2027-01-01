import test from 'node:test';
import assert from 'node:assert/strict';
import type { EventRow } from '@dawn-tick/core';
import { loadHolidays } from '../src/data/context.ts';
import { holidayCountdown } from '../src/lib/holiday-countdown.ts';
import { eventRowOf } from './kit/app-data.ts';

// 内置表：元旦 2027-01-01–03，春节 2027-02-05–13，端午节只有 2027-06-09，最后一段是国庆节 2027-10-01–07

const holiday = (date: string, title: string): EventRow => eventRowOf({ id: `h-${date}`, type: 'holiday', title, on_date: date });
const workday = (date: string): EventRow => eventRowOf({ id: `w-${date}`, type: 'workday', title: '非假日', on_date: date });
const countdownOn = (today: string, ...events: EventRow[]) => holidayCountdown(loadHolidays(events).holidayLabels, today);

test('假期倒计时：放假前一天数到第一天', () => {
  assert.deepEqual(countdownOn('2026-12-31'), { current: null, next: { name: '元旦', days: 1 } });
});

test('假期倒计时：放假期间每天都倒数下一个假期，不再倒数正在放的', () => {
  assert.deepEqual(countdownOn('2027-01-01'), { current: '元旦', next: { name: '春节', days: 35 } });
  assert.deepEqual(countdownOn('2027-01-02'), { current: '元旦', next: { name: '春节', days: 34 } });
  assert.deepEqual(countdownOn('2027-01-03'), { current: '元旦', next: { name: '春节', days: 33 } });
  assert.deepEqual(countdownOn('2027-01-04'), { current: null, next: { name: '春节', days: 32 } });
});

test('假期倒计时：跨年的一段从 12 月 31 日数起', () => {
  const eve = holiday('2026-12-31', '元旦');
  assert.deepEqual(countdownOn('2026-12-30', eve), { current: null, next: { name: '元旦', days: 1 } });
  assert.deepEqual(countdownOn('2026-12-31', eve), { current: '元旦', next: { name: '春节', days: 36 } });
  assert.deepEqual(countdownOn('2027-01-01', eve), { current: '元旦', next: { name: '春节', days: 35 } });
});

test('假期倒计时：不同名的相邻假期各算一段', () => {
  const sports = [holiday('2027-01-04', '校运会'), holiday('2027-01-05', '校运会')];
  assert.deepEqual(countdownOn('2026-12-31', ...sports).next, { name: '元旦', days: 1 });
  assert.deepEqual(countdownOn('2027-01-03', ...sports), { current: '元旦', next: { name: '校运会', days: 1 } });
  assert.deepEqual(countdownOn('2027-01-04', ...sports), { current: '校运会', next: { name: '春节', days: 32 } });
});

test('假期倒计时：同名但不相连的手工假日各算一段', () => {
  const days = [holiday('2027-01-11', '校庆'), holiday('2027-01-13', '校庆')];
  assert.deepEqual(countdownOn('2027-01-11', ...days), { current: '校庆', next: { name: '校庆', days: 2 } });
});

test('假期倒计时：内置假期中间一天设为非假日，不拆成两段', () => {
  const middle = workday('2027-01-02');
  assert.deepEqual(countdownOn('2027-01-01', middle), { current: '元旦', next: { name: '春节', days: 35 } });
  assert.deepEqual(countdownOn('2027-01-02', middle), { current: null, next: { name: '春节', days: 34 } });
  assert.deepEqual(countdownOn('2027-01-03', middle), { current: '元旦', next: { name: '春节', days: 33 } });
});

test('假期倒计时：内置假期第一天设为非假日，数到实际放假的第一天', () => {
  const first = workday('2027-01-01');
  assert.deepEqual(countdownOn('2026-12-31', first), { current: null, next: { name: '元旦', days: 2 } });
  assert.deepEqual(countdownOn('2027-01-01', first), { current: null, next: { name: '元旦', days: 1 } });
  assert.deepEqual(countdownOn('2027-01-02', first), { current: '元旦', next: { name: '春节', days: 34 } });
});

test('假期倒计时：只放一天的假期', () => {
  assert.deepEqual(countdownOn('2027-06-08'), { current: null, next: { name: '端午节', days: 1 } });
  assert.deepEqual(countdownOn('2027-06-09'), { current: '端午节', next: { name: '中秋节', days: 98 } });
});

test('假期倒计时：后面没有假期时不倒数', () => {
  assert.deepEqual(countdownOn('2027-10-01'), { current: '国庆节', next: null });
  assert.deepEqual(countdownOn('2027-10-08'), { current: null, next: null });
  assert.deepEqual(holidayCountdown(new Map(), '2027-01-01'), { current: null, next: null });
});

test('假期倒计时：结果与放假日的先后次序无关', () => {
  const reversed = new Map([...loadHolidays([]).holidayLabels].reverse());
  assert.deepEqual(holidayCountdown(reversed, '2027-01-01'), { current: '元旦', next: { name: '春节', days: 35 } });
});
