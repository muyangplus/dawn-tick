import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  announcePendingUpdate,
  bindUpdatePromptStorage,
  closeUpdatePrompt,
  ignorePromptedVersion,
  pendingUpdateStatus,
  requestUpdatePrompt,
  unignoreUpdateVersion,
  updatePromptSnapshot,
} from '../src/components/update-prompt.ts';
import { openPendingUpdate, subscribeUpdateBadge, updateBadgeVersion } from '../src/lib/update-badge.ts';
import { readIgnoredVersion } from '../src/lib/update-preferences.ts';
import {
  dismissUpdateTask,
  installUpdateTask,
  restoreUpdateTask,
  startBackgroundUpdate,
} from '../src/lib/update-task.ts';
import { metaStorage, stagedRecord, updateHost, updateManifest, updateStatus } from './kit/update.ts';

/** 解绑会清掉待更新版本与忽略记录；没绑定过时解绑是空操作，所以先绑一次。 */
function reset(): void {
  dismissUpdateTask();
  closeUpdatePrompt();
  bindUpdatePromptStorage(metaStorage().storage);
  bindUpdatePromptStorage(null);
}

beforeEach(reset);
after(reset);

test('没有待更新版本：无圆点，打不开弹窗', () => {
  assert.equal(updateBadgeVersion(), null);
  assert.equal(openPendingUpdate(), false);
  assert.equal(updatePromptSnapshot(), null);
});

test('记下待更新版本不打开弹窗', () => {
  announcePendingUpdate(updateStatus('1.1.0'));
  assert.equal(pendingUpdateStatus()?.latest, '1.1.0');
  assert.equal(updateBadgeVersion(), '1.1.0');
  assert.equal(updatePromptSnapshot(), null);
});

test('从圆点打开弹窗，关掉后圆点还在', () => {
  announcePendingUpdate(updateStatus('1.1.0'));
  assert.equal(openPendingUpdate(), true);
  assert.equal(updatePromptSnapshot()?.status.latest, '1.1.0');
  closeUpdatePrompt();
  assert.equal(updatePromptSnapshot(), null);
  assert.equal(updateBadgeVersion(), '1.1.0');
});

test('手动检查打开的弹窗关掉后也留圆点', () => {
  requestUpdatePrompt(updateStatus('1.1.0'));
  closeUpdatePrompt();
  assert.equal(updateBadgeVersion(), '1.1.0');
});

test('忽略后圆点消失，取消忽略后恢复', async () => {
  const { storage } = metaStorage();
  bindUpdatePromptStorage(storage);
  requestUpdatePrompt(updateStatus('1.1.0'));
  await ignorePromptedVersion();
  assert.equal(await readIgnoredVersion(storage), '1.1.0');
  assert.equal(updateBadgeVersion(), null);
  assert.equal(openPendingUpdate(), false);

  await unignoreUpdateVersion();
  assert.equal(updateBadgeVersion(), '1.1.0');
});

test('忽略旧版本后发现更新的版本：重新出现圆点', async () => {
  requestUpdatePrompt(updateStatus('1.1.0'));
  await ignorePromptedVersion();
  announcePendingUpdate(updateStatus('1.2.0'));
  assert.equal(updateBadgeVersion(), '1.2.0');
});

test('恢复的安装包：没检查过也有圆点，能打开弹窗', () => {
  restoreUpdateTask(stagedRecord('1.1.0', { source: 'gitee' }));
  assert.equal(pendingUpdateStatus(), null);
  assert.equal(updateBadgeVersion(), '1.1.0');
  assert.equal(openPendingUpdate(), true);
  const status = updatePromptSnapshot()?.status;
  assert.equal(status?.manifest?.version, '1.1.0');
  assert.equal(status?.source, 'gitee');
});

test('Web 的就绪任务没有圆点', async () => {
  await startBackgroundUpdate(updateManifest('1.1.0'), { platform: 'web' });
  assert.equal(updateBadgeVersion(), null);
});

test('已交给安装程序的任务没有圆点', async () => {
  const { host, calls } = updateHost();
  await startBackgroundUpdate(updateManifest('1.1.0'), { platform: 'windows', installKind: 'installed', host });
  assert.equal(updateBadgeVersion(), '1.1.0');
  await installUpdateTask();
  assert.equal(calls.installs.length, 1);
  assert.equal(updateBadgeVersion(), null);
});

test('订阅：检查结果与下载任务变化都通知，退订后不再通知', () => {
  const seen: Array<string | null> = [];
  const stop = subscribeUpdateBadge(() => seen.push(updateBadgeVersion()));
  restoreUpdateTask(stagedRecord('1.1.0'));
  announcePendingUpdate(updateStatus('1.2.0'));
  stop();
  announcePendingUpdate(updateStatus('1.3.0'));
  assert.deepEqual(seen, ['1.1.0', '1.2.0']);
});
