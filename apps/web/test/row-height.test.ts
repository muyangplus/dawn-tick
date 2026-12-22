import test from 'node:test';
import assert from 'node:assert/strict';
import { ROW_HEIGHT_MAX, ROW_HEIGHT_MIN, rowHeightLimits, nextRowHeight, rowHeightFor } from '../src/lib/row-height.ts';

test('没有可量内容时不动行高', () => {
  assert.equal(rowHeightFor([]), null);
  assert.equal(rowHeightFor([{ span: 0, contentHeight: 100 }]), null);
  assert.equal(rowHeightFor([{ span: 2, contentHeight: 0 }]), null);
  assert.equal(nextRowHeight(72, []), 72);
});

test('按卡片内容与节次数折算行高', () => {
  // 两节连堂、内容 120px：(120+4)/2 = 62 → 按 4px 取整 64
  assert.equal(rowHeightFor([{ span: 2, contentHeight: 120 }]), 64);
  // 单节内容 51px：55 → 夹到下限
  assert.equal(rowHeightFor([{ span: 1, contentHeight: 51 }]), ROW_HEIGHT_MIN);
  // 单节内容远超上限：夹到上限
  assert.equal(rowHeightFor([{ span: 1, contentHeight: 500 }]), ROW_HEIGHT_MAX);
  // 取所有卡片里要求最高的那一条
  assert.equal(
    rowHeightFor([
      { span: 1, contentHeight: 60 },
      { span: 2, contentHeight: 200 },
    ]),
    ROW_HEIGHT_MAX,
  );
});

test('挤不下立即加高，收回要留余量', () => {
  const tight = [{ span: 1, contentHeight: 120 }];
  const loose = [{ span: 1, contentHeight: 40 }];
  // 内容需要 96（上限），比当前高就立刻加
  assert.equal(nextRowHeight(56, tight), ROW_HEIGHT_MAX);
  assert.equal(nextRowHeight(72, tight), ROW_HEIGHT_MAX);
  // 内容只要 56，当前 60：差 4 不够收回余量，保持
  assert.equal(nextRowHeight(60, loose), 60);
  // 当前 72，目标 56：差 16 超过余量，收回
  assert.equal(nextRowHeight(72, loose), ROW_HEIGHT_MIN);
  // 当前已是下限，目标也是下限：不动
  assert.equal(nextRowHeight(ROW_HEIGHT_MIN, loose), ROW_HEIGHT_MIN);
});

test('行高范围随字号放大，按 4px 向上取整', () => {
  assert.deepEqual(rowHeightLimits(1), { min: ROW_HEIGHT_MIN, max: ROW_HEIGHT_MAX });
  assert.deepEqual(rowHeightLimits(1.125), { min: 64, max: 124 });
  assert.deepEqual(rowHeightLimits(1.25), { min: 72, max: 152 });
});

test('传入范围后内容可以超过默认上限，仍夹在新范围内', () => {
  const limits = rowHeightLimits(1.25);
  // 100 + 4 = 104：默认夹到 96，放大后按内容给
  assert.equal(rowHeightFor([{ span: 1, contentHeight: 100 }]), ROW_HEIGHT_MAX);
  assert.equal(rowHeightFor([{ span: 1, contentHeight: 100 }], limits), 104);
  assert.equal(rowHeightFor([{ span: 1, contentHeight: 500 }], limits), limits.max);
  assert.equal(rowHeightFor([{ span: 1, contentHeight: 20 }], limits), limits.min);
  assert.equal(rowHeightFor([], limits), null);
});

test('换字号后当前行高收进新范围，没有课时也一样', () => {
  const large = rowHeightLimits(1.25);
  const tall = [{ span: 1, contentHeight: 500 }];
  assert.equal(nextRowHeight(ROW_HEIGHT_MAX, tall, large), large.max);
  assert.equal(nextRowHeight(large.max, tall), ROW_HEIGHT_MAX);
  assert.equal(nextRowHeight(ROW_HEIGHT_MIN, [], large), large.min);
  // 收回不足余量时也不能停在旧范围
  assert.equal(nextRowHeight(100, [{ span: 1, contentHeight: 90 }]), ROW_HEIGHT_MAX);
});
