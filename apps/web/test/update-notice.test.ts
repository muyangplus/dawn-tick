import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { QuietHours } from '@dawn-tick/core';
import { bindUpdatePromptStorage, closeUpdatePrompt, updatePromptSnapshot } from '../src/components/update-prompt.ts';
import { announceUpdate } from '../src/lib/update-notice.ts';
import { toast } from '../src/lib/toast.ts';
import { updateBadgeVersion } from '../src/lib/update-badge.ts';
import { dismissUpdateTask, restoreUpdateTask } from '../src/lib/update-task.ts';
import { metaStorage, stagedRecord, updateStatus } from './kit/update.ts';

const QUIET: QuietHours = {
  enabled: true,
  mode: 'defer',
  rules: [{ days: [1, 2, 3, 4, 5, 6, 7], start: '23:00', end: '07:00' }],
};
const SETTINGS = { quietHours: QUIET, timeZone: 'Asia/Shanghai' };
const NOON = Date.parse('2026-10-18T12:00:00+08:00');
const MIDNIGHT = Date.parse('2026-10-18T00:30:00+08:00');

const background = async () => true;
const foreground = async () => false;

const scope = globalThis as { Notification?: unknown };
const originalNotification = scope.Notification;
let sent: Array<{ title: string; body: string | undefined }> = [];

function fakeNotification(onCreate: () => void = () => {}): void {
  scope.Notification = class {
    static permission = 'granted';
    constructor(title: string, options?: { body?: string }) {
      onCreate();
      sent.push({ title, body: options?.body });
    }
  };
}

beforeEach(() => {
  sent = [];
  fakeNotification();
  dismissUpdateTask();
  closeUpdatePrompt();
  bindUpdatePromptStorage(metaStorage().storage);
  bindUpdatePromptStorage(null);
});

afterEach(() => {
  dismissUpdateTask();
  if (originalNotification === undefined) delete scope.Notification;
  else scope.Notification = originalNotification;
});

test('窗口在前台：只有轻提示，不发系统通知，不打开弹窗', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  const before = toast.getHistory().length;
  await announceUpdate(updateStatus('1.1.0'), SETTINGS, foreground);
  assert.equal(toast.getHistory().length, before + 1);
  assert.deepEqual(sent, []);
  assert.equal(updateBadgeVersion(), '1.1.0');
  assert.equal(updatePromptSnapshot(), null);
});

test('窗口在后台：发系统通知，不发轻提示', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  const before = toast.getHistory().length;
  await announceUpdate(updateStatus('1.1.0'), SETTINGS, background);
  assert.equal(sent.length, 1);
  assert.match(sent[0]?.body ?? '', /1\.1\.0/);
  assert.equal(toast.getHistory().length, before);
  assert.equal(updateBadgeVersion(), '1.1.0');
});

test('后台且在勿扰时段：只留圆点', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: MIDNIGHT });
  await announceUpdate(updateStatus('1.1.0'), SETTINGS, background);
  assert.deepEqual(sent, []);
  assert.equal(updateBadgeVersion(), '1.1.0');
});

test('勿扰关闭或换时区后不在时段内：照常通知', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: MIDNIGHT });
  await announceUpdate(updateStatus('1.1.0'), { ...SETTINGS, quietHours: { ...QUIET, enabled: false } }, background);
  await announceUpdate(updateStatus('1.1.0'), { ...SETTINGS, timeZone: 'America/New_York' }, background);
  assert.equal(sent.length, 2);
});

test('已下载好的版本：通知里写明已下载', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  restoreUpdateTask(stagedRecord('1.1.0'));
  await announceUpdate(updateStatus('1.1.0'), SETTINGS, background);
  await announceUpdate(updateStatus('1.2.0'), SETTINGS, background);
  assert.match(sent[0]?.body ?? '', /已下载/);
  assert.doesNotMatch(sent[1]?.body ?? '', /已下载/);
});

test('通知或窗口状态出错：不抛出，圆点仍在', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  let attempts = 0;
  fakeNotification(() => {
    attempts += 1;
    throw new Error('blocked');
  });
  await announceUpdate(updateStatus('1.1.0'), SETTINGS, background);
  assert.equal(attempts, 1);
  assert.equal(updateBadgeVersion(), '1.1.0');

  await announceUpdate(updateStatus('1.2.0'), SETTINGS, async () => Promise.reject(new Error('no window')));
  assert.equal(updateBadgeVersion(), '1.2.0');
});
