import test from 'node:test';
import assert from 'node:assert/strict';
import { failOnce, overlapKept, retryThen } from '../src/copy/common.ts';
import { exportIcsCopy } from '../src/copy/export-ics.ts';
import { importFlowCopy } from '../src/copy/import-flow.ts';
import { lanSyncCopy } from '../src/copy/sync-lan.ts';

test('重试无效时的退路：默认「请重试」，可换第一步', () => {
  assert.equal(retryThen('重启应用'), '请重试；仍失败请重启应用');
  assert.equal(retryThen('重启应用', '请稍后重试'), '请稍后重试；仍失败请重启应用');
});

test('原因里已有「请…」时不再追加下一步', () => {
  const next = '请核对对方地址与配对码';
  for (const reason of [
    '请至少勾选一个同步范围',
    '配对已过期，请重新配对',
    '配对请求超时：请确认两端在同一 Wi-Fi',
    '端口可能已变化。请重新扫码',
    '连接中断；请重试',
  ]) {
    assert.equal(failOnce('配对', reason, next), `配对失败：${reason}。`);
  }
});

test('原因没有下一步时追加，「请求」不算', () => {
  const next = '请核对对方地址与配对码';
  assert.equal(failOnce('配对', '对方拒绝连接', next), `配对失败：对方拒绝连接。${next}`);
  assert.equal(failOnce('配对', '请求超时', next), `配对失败：请求超时。${next}`);
  assert.equal(failOnce('配对', lanSyncCopy.pairBodyNotJson, next), `配对失败：${lanSyncCopy.pairBodyNotJson}。${next}`);
  for (const reason of ['', '  ', null, undefined]) {
    assert.equal(failOnce('配对', reason, next), `配对失败。${next}`);
  }
});

test('课程重叠提示带课名与节次', () => {
  assert.equal(overlapKept('高等数学', '第 1–2 节'), '与「高等数学」第 1–2 节重叠，两门课都已保留');
});

test('导入按钮带勾选条数，一条没选时只写「导入」', () => {
  assert.equal(importFlowCopy.confirm(3), '导入 3 条');
  assert.equal(importFlowCopy.confirm(0), '导入');
});

test('ICS 里的临时事件写作「日程」', () => {
  assert.equal(exportIcsCopy.eventType['temp'], '日程');
});
