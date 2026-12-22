import test from 'node:test';
import assert from 'node:assert/strict';
import {
  miniEmptyText,
  previewDateFor,
  shouldShowTomorrow,
  tomorrowPreviewLessons,
} from '../src/mini/tomorrow.ts';

test('预告日期：默认明天，不显示周末时顺延到下一个工作日', () => {
  // 2026-10-16 周五、10-17 周六、10-18 周日、10-19 周一
  assert.equal(previewDateFor('2026-10-15', false), '2026-10-16');
  assert.equal(previewDateFor('2026-10-15', true), '2026-10-16');
  assert.equal(previewDateFor('2026-10-16', true), '2026-10-19');
  assert.equal(previewDateFor('2026-10-17', true), '2026-10-19');
  assert.equal(previewDateFor('2026-10-16', false), '2026-10-17');
});

test('预告日期：明天是补课的周末时不顺延', () => {
  const makeupDays = new Map([['2026-10-10', 4]]);
  assert.equal(previewDateFor('2026-10-09', true, makeupDays), '2026-10-10');
  assert.equal(previewDateFor('2026-10-10', true, makeupDays), '2026-10-12');
  assert.equal(previewDateFor('2026-10-16', true, makeupDays), '2026-10-19');
  assert.equal(previewDateFor('2026-10-10', false, makeupDays), '2026-10-11');
});

test('预告判定：开关、课数与今天的课都上完才显示', () => {
  const base = { enabled: true, todayEnds: [100, 200], tomorrowCount: 1, now: 300 };
  assert.equal(shouldShowTomorrow(base), true);
  assert.equal(shouldShowTomorrow({ ...base, enabled: false }), false);
  assert.equal(shouldShowTomorrow({ ...base, tomorrowCount: 0 }), false);
  assert.equal(shouldShowTomorrow({ ...base, now: 150 }), false);
  assert.equal(tomorrowPreviewLessons([1, 2, 3, 4, 5]).length, 4);
});

test('悬浮窗空态：预告日没课说「明天也没有课」，否则说「今天没有课」', () => {
  assert.equal(miniEmptyText(true), '明天也没有课');
  assert.equal(miniEmptyText(false), '今天没有课');
});
