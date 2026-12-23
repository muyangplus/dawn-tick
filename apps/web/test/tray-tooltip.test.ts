import test from 'node:test';
import assert from 'node:assert/strict';
import type { Occurrence } from '@dawn-tick/core';
import type { AppData } from '../src/data.ts';
import { logEntries } from '../src/log.ts';
import { buildTrayTooltip, syncTrayTooltip } from '../src/tray-tooltip.ts';
import { appDataOf, occurrenceOf } from './kit/app-data.ts';
import { installDesktop } from './kit/mcp.ts';
import { installCapacitorPlatform } from './kit/platform.ts';

/** 2026-09-21 周一。 */
const TODAY = '2026-09-21';
const semester = { id: 'sem-1' } as NonNullable<AppData['semester']>;

const lesson = (date: string, start: string, end: string, patch: Partial<Occurrence> = {}): Occurrence =>
  occurrenceOf({ date, startAt: Date.parse(`${date}T${start}:00+08:00`), endAt: Date.parse(`${date}T${end}:00+08:00`), ...patch });

const tooltip = (patch: Partial<AppData>): string | null => buildTrayTooltip(appDataOf({ semester, today: TODAY, ...patch }));

test('没有学期时为 null，有学期没有后续课时写明', () => {
  assert.equal(tooltip({ semester: null, nextLesson: lesson(TODAY, '08:00', '09:40') }), null);
  assert.equal(tooltip({}), '暂无后续课程');
});

test('下一节写日期、起止时刻、课名与教室，没有教室时不留分隔点', () => {
  assert.equal(tooltip({ nextLesson: lesson(TODAY, '08:00', '09:40') }), '下一节：今天 08:00–09:40 高等数学 · 教三-201');
  for (const room of [null, '']) {
    assert.equal(tooltip({ nextLesson: lesson(TODAY, '08:00', '09:40', { room }) }), '下一节：今天 08:00–09:40 高等数学');
  }
});

test('日期写法：今天、明天、一周内写周几，更远写日期', () => {
  for (const [date, label] of [
    ['2026-09-22', '明天'],
    ['2026-09-23', '周三'],
    ['2026-09-27', '周日'],
    ['2026-09-28', '9月28日'],
    ['2026-10-08', '10月8日'],
  ] as const) {
    assert.equal(tooltip({ nextLesson: lesson(date, '08:00', '09:40', { room: null }) }), `下一节：${label} 08:00–09:40 高等数学`, date);
  }
});

test('正在上课时占第一行，下一节另起一行', () => {
  const currentLesson = lesson(TODAY, '08:00', '09:40');
  assert.equal(
    tooltip({ currentLesson, nextLesson: lesson(TODAY, '10:00', '11:40', { courseName: '大学物理', room: null }) }),
    '正在上课：高等数学，09:40 下课\n下一节：今天 10:00–11:40 大学物理',
  );
  assert.equal(tooltip({ currentLesson }), '正在上课：高等数学，09:40 下课\n暂无后续课程');
});

test('时刻按显示时区写', () => {
  // 上海 08:00 = 东京 09:00
  const patch = { timeZone: 'Asia/Tokyo', currentLesson: lesson(TODAY, '08:00', '09:40'), nextLesson: lesson(TODAY, '10:00', '11:40') };
  assert.equal(tooltip(patch), '正在上课：高等数学，10:40 下课\n下一节：今天 11:00–12:40 高等数学 · 教三-201');
});

test('桌面端把提示交给 set_tray_tooltip，没有学期时交 null', async () => {
  const calls: unknown[] = [];
  const restore = installDesktop((command, args) => {
    calls.push([command, args]);
  });
  try {
    assert.equal(await syncTrayTooltip('暂无后续课程'), true);
    assert.equal(await syncTrayTooltip(null), true);
  } finally {
    restore();
  }
  assert.deepEqual(calls, [
    ['set_tray_tooltip', { text: '暂无后续课程' }],
    ['set_tray_tooltip', { text: null }],
  ]);
});

test('网页与安卓什么都不做，算成功', async () => {
  assert.equal(await syncTrayTooltip('x'), true);
  const restore = installCapacitorPlatform();
  try {
    assert.equal(await syncTrayTooltip('x'), true);
  } finally {
    restore();
  }
});

test('更新失败返回 false 并记一条警告', async () => {
  const restore = installDesktop(() => {
    throw new Error('托盘不可用');
  });
  try {
    assert.equal(await syncTrayTooltip('x'), false);
  } finally {
    restore();
  }
  assert.deepEqual(
    logEntries().filter((entry) => entry.level === 'warn').map((entry) => entry.message),
    ['托盘提示更新失败'],
  );
});
