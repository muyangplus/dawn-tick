import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPendingRestart,
  clearPendingRestartSource,
  pendingRestartSources,
  registerPendingRestart,
  subscribePendingRestart,
} from '../src/pending-restart.ts';

test('待重启按来源去重计数，重启后清空', () => {
  clearPendingRestart();
  let notified = 0;
  const unsubscribe = subscribePendingRestart(() => {
    notified += 1;
  });
  registerPendingRestart('wal');
  registerPendingRestart('wal');
  registerPendingRestart('storage-path');
  assert.deepEqual(pendingRestartSources(), ['wal', 'storage-path']);
  assert.equal(notified, 2);
  clearPendingRestart();
  assert.equal(pendingRestartSources().length, 0);
  assert.equal(notified, 3);
  // 清空后再登记同一来源仍然生效
  registerPendingRestart('wal');
  assert.deepEqual(pendingRestartSources(), ['wal']);
  clearPendingRestart();
  unsubscribe();
});

test('改回原样时只撤销这一项，其余来源还在', (t) => {
  t.after(clearPendingRestart);
  clearPendingRestart();
  registerPendingRestart('storage-path');
  registerPendingRestart('wal');
  let notified = 0;
  t.after(subscribePendingRestart(() => { notified += 1; }));
  clearPendingRestartSource('storage-path');
  assert.deepEqual(pendingRestartSources(), ['wal']);
  clearPendingRestartSource('storage-path');
  assert.equal(notified, 1, '没登记的来源不触发重渲染');
});
