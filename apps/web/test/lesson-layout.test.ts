import test from 'node:test';
import assert from 'node:assert/strict';
import { overlapLanes, swipeDirection } from '../src/screens/timetable/lesson-layout.ts';

const ROW = 60;
/** 第 start–end 节的卡片：与课表一致，上下各留 2px */
const box = (start: number, end: number) => ({ top: (start - 1) * ROW + 2, height: (end - start + 1) * ROW - 4 });

test('C1 首尾相接重叠的三节课只分两栏，第三节回到第一栏', () => {
  assert.deepEqual(overlapLanes([box(1, 2), box(2, 3), box(3, 4)]), [
    { lane: 0, lanes: 2 },
    { lane: 1, lanes: 2 },
    { lane: 0, lanes: 2 },
  ]);
});

test('C1 同一时段的卡片互不遮挡，前后相邻的占满整列', () => {
  assert.deepEqual(overlapLanes([box(1, 2), box(1, 2), box(1, 2)]).map((item) => item.lane), [0, 1, 2]);
  assert.deepEqual(overlapLanes([box(1, 2), box(3, 4)]), [{ lane: 0, lanes: 1 }, { lane: 0, lanes: 1 }]);
  assert.deepEqual(overlapLanes([{ top: 0, height: 60 }, { top: 60, height: 60 }]), [{ lane: 0, lanes: 1 }, { lane: 0, lanes: 1 }]);
  assert.deepEqual(overlapLanes([]), []);
});

test('C1 结果按入参顺序返回，与卡片先后无关', () => {
  assert.deepEqual(overlapLanes([box(3, 4), box(1, 1), box(3, 3)]), [
    { lane: 0, lanes: 2 },
    { lane: 0, lanes: 1 },
    { lane: 1, lanes: 2 },
  ]);
});

test('C2 横向为主且够远才翻页，斜着滚动不翻', () => {
  const from = { x: 200, y: 200 };
  const move = (dx: number, dy: number) => swipeDirection(from, { x: from.x + dx, y: from.y + dy });
  assert.equal(move(80, 300), null);
  assert.equal(move(59, 0), null);
  assert.equal(move(-130, -20), 'next');
  assert.equal(move(130, 20), 'prev');
});
