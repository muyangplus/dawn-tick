import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '@dawn-tick/core';
import { setAndroidAbiForTests } from '../src/lib/android-abi.ts';
import { runAutoUpdate, type AutoUpdateInput } from '../src/lib/auto-update.ts';
import { IGNORED_UPDATE_VERSION_META_KEY, STAGED_UPDATE_META_KEY } from '../src/lib/meta-keys.ts';
import {
  cancelUpdateTask,
  dismissUpdateTask,
  restoreUpdateTask,
  startBackgroundUpdate,
  subscribeUpdateTask,
  updateTaskSnapshot,
} from '../src/lib/update-task.ts';
import { metaStorage, stagedRecord, stalledFetch, updateHost, updateManifest, updateStatus } from './kit/update.ts';
import type { UpdateStatus } from '../src/update.ts';

beforeEach(() => dismissUpdateTask());
afterEach(() => dismissUpdateTask());

interface RunOptions extends Partial<AutoUpdateInput> {
  status?: UpdateStatus;
  meta?: Record<string, string>;
}

/** 默认：Windows 安装版、开关开、查到 1.1.0。 */
async function run({ status = updateStatus('1.1.0'), meta, ...patch }: RunOptions = {}) {
  const { storage, rows } = metaStorage(meta);
  const fake = updateHost();
  const announced: Array<string | null> = [];
  let checks = 0;
  const outcome = await runAutoUpdate({
    storage,
    settings: DEFAULT_SETTINGS,
    announce: (next) => announced.push(next.latest),
    check: async () => {
      checks += 1;
      return status;
    },
    platform: 'windows',
    installKind: async () => 'installed',
    networkAllows: async () => true,
    host: fake.host,
    currentVersion: '1.0.0',
    ...patch,
  });
  return { outcome, announced, checks, rows, calls: fake.calls };
}

const SWITCH_OFF = { ...DEFAULT_SETTINGS, autoDownloadUpdate: false };

test('Windows 安装版：自动下载后提示，不自动安装', async () => {
  const { outcome, announced, calls } = await run();
  assert.equal(outcome, 'ready');
  assert.deepEqual(announced, ['1.1.0']);
  assert.deepEqual(calls.writes, ['DawnTick-update.exe']);
  assert.deepEqual(calls.installs, []);
  assert.equal(updateTaskSnapshot().status, 'ready');
  assert.equal(updateTaskSnapshot().installed, false);
});

test('安卓连着 Wi-Fi：自动下载后提示，不自动安装', async () => {
  const { outcome, announced, calls } = await run({ platform: 'android' });
  assert.equal(outcome, 'ready');
  assert.deepEqual(announced, ['1.1.0']);
  assert.deepEqual(calls.writes, ['DawnTick-update.apk']);
  assert.deepEqual(calls.installs, []);
});

test('安卓没有 Wi-Fi：只提示，等下次', async () => {
  const { outcome, announced, calls } = await run({ platform: 'android', networkAllows: async () => false });
  assert.equal(outcome, 'waiting-wifi');
  assert.deepEqual(announced, ['1.1.0']);
  assert.deepEqual(calls.fetches, []);
});

const ANNOUNCE_ONLY: Array<[name: string, patch: RunOptions]> = [
  ['便携版', { installKind: async () => 'portable' }],
  ['Web', { platform: 'web' }],
  ['Windows 开关关闭', { settings: SWITCH_OFF }],
  ['Android 开关关闭', { platform: 'android', settings: SWITCH_OFF }],
  ['清单没有安装包', { status: updateStatus('1.1.0', { manifest: { channel: 'dev', version: '1.1.0', assets: {} } }) }],
];
for (const [name, patch] of ANNOUNCE_ONLY) {
  test(`${name}：只提示不下载`, async () => {
    const { outcome, announced, calls } = await run(patch);
    assert.equal(outcome, 'available');
    assert.deepEqual(announced, ['1.1.0']);
    assert.deepEqual(calls.fetches, []);
    assert.equal(updateTaskSnapshot().status, 'idle');
  });
}

test('32 位安卓遇到没有 32 位包的版本：只提示不下载', async () => {
  const { android: _android, ...assets } = updateManifest('1.1.0').assets ?? {};
  try {
    setAndroidAbiForTests('armeabi-v7a');
    const { outcome, announced, calls } = await run({
      platform: 'android',
      status: updateStatus('1.1.0', { manifest: { ...updateManifest('1.1.0'), assets } }),
    });
    assert.equal(outcome, 'available');
    assert.deepEqual(announced, ['1.1.0']);
    assert.deepEqual(calls.fetches, []);
    assert.equal(updateTaskSnapshot().status, 'idle', '不留下失败任务');
  } finally {
    setAndroidAbiForTests(null);
  }
});

test('没有新版本：不提示', async () => {
  const { outcome, announced } = await run({ status: updateStatus('1.0.0', { available: false }) });
  assert.equal(outcome, 'current');
  assert.deepEqual(announced, []);
});

test('检查失败：返回 failed，不提示', async () => {
  const { outcome, announced } = await run({
    status: updateStatus('1.1.0', { available: false, error: 'offline', latest: null, manifest: null }),
  });
  assert.equal(outcome, 'failed');
  assert.deepEqual(announced, []);
});

test('已忽略的版本：不提示也不下载；更新的版本照常', async () => {
  const meta = { [IGNORED_UPDATE_VERSION_META_KEY]: JSON.stringify('1.1.0') };
  const ignored = await run({ meta });
  assert.equal(ignored.outcome, 'current');
  assert.deepEqual(ignored.announced, []);
  assert.deepEqual(ignored.calls.fetches, []);

  const newer = await run({ meta, status: updateStatus('1.2.0') });
  assert.equal(newer.outcome, 'ready');
  assert.deepEqual(newer.announced, ['1.2.0']);
});

test('正在下载：不检查', async () => {
  const { host } = updateHost({ fetchImpl: stalledFetch });
  const pending = startBackgroundUpdate(updateManifest('1.1.0'), { platform: 'windows', installKind: 'installed', host });
  const { outcome, checks } = await run();
  assert.equal(outcome, 'busy');
  assert.equal(checks, 0);
  cancelUpdateTask();
  await pending;
});

test('检查途中用户开始下载：让给用户的下载', async () => {
  const { host } = updateHost({ fetchImpl: stalledFetch });
  let pending: Promise<unknown> = Promise.resolve();
  const { outcome, announced, calls } = await run({
    check: async () => {
      pending = startBackgroundUpdate(updateManifest('1.1.0'), { platform: 'windows', installKind: 'installed', host });
      return updateStatus('1.1.0');
    },
  });
  assert.equal(outcome, 'busy');
  assert.deepEqual(announced, []);
  assert.deepEqual(calls.fetches, []);
  assert.equal(updateTaskSnapshot().status, 'downloading');
  cancelUpdateTask();
  await pending;
});

test('最新版已就绪：提示，不重复下载', async () => {
  restoreUpdateTask(stagedRecord('1.1.0'));
  const { outcome, announced, calls } = await run();
  assert.equal(outcome, 'ready');
  assert.deepEqual(announced, ['1.1.0']);
  assert.deepEqual(calls.fetches, []);
});

test('有比已就绪更新的版本：下载新的', async () => {
  restoreUpdateTask(stagedRecord('1.1.0'));
  const { outcome, announced, calls } = await run({ status: updateStatus('1.2.0') });
  assert.equal(outcome, 'ready');
  assert.deepEqual(announced, ['1.2.0']);
  assert.equal(calls.writes.length, 1);
  assert.equal(updateTaskSnapshot().version, '1.2.0');
});

test('新版本下载失败：之前下载好的旧版本仍可安装', async () => {
  const record = stagedRecord('1.1.0');
  restoreUpdateTask(record);
  const { host, calls } = updateHost({ fetchImpl: async () => Promise.reject(new Error('offline')) });
  const { outcome } = await run({
    status: updateStatus('1.2.0'),
    host,
    meta: { [STAGED_UPDATE_META_KEY]: JSON.stringify(record) },
  });
  assert.equal(outcome, 'failed');
  assert.deepEqual(calls.checks, [[record.path, record.sha256]]);
  assert.equal(updateTaskSnapshot().status, 'ready');
  assert.equal(updateTaskSnapshot().version, '1.1.0');
});

test('下载失败且没有旧安装包：提示新版本', async () => {
  const { host } = updateHost({ fetchImpl: async () => Promise.reject(new Error('offline')) });
  const { outcome, announced } = await run({ host });
  assert.equal(outcome, 'failed');
  assert.deepEqual(announced, ['1.1.0']);
});

test('用户取消自动下载：不提示', async () => {
  const { host } = updateHost({ fetchImpl: stalledFetch });
  const stop = subscribeUpdateTask(() => {
    if (updateTaskSnapshot().status === 'downloading') setImmediate(cancelUpdateTask);
  });
  try {
    const { outcome, announced } = await run({ host });
    assert.equal(outcome, 'current');
    assert.deepEqual(announced, []);
    assert.equal(updateTaskSnapshot().status, 'cancelled');
  } finally {
    stop();
  }
});

test('已就绪的版本被撤回：删除，不提示', async () => {
  const record = stagedRecord('1.1.0');
  restoreUpdateTask(record);
  const { outcome, announced, rows, calls } = await run({
    status: updateStatus('1.0.0', { available: false }),
    meta: { [STAGED_UPDATE_META_KEY]: JSON.stringify(record) },
  });
  assert.equal(outcome, 'current');
  assert.deepEqual(announced, []);
  assert.equal(rows.get(STAGED_UPDATE_META_KEY), '');
  assert.equal(calls.clears, 1);
  assert.equal(updateTaskSnapshot().status, 'idle');
});

test('镜像或另一个源给出旧版本：保留已就绪的安装包', async () => {
  for (const patch of [{ mirrored: true }, { source: 'site' }] as const) {
    restoreUpdateTask(stagedRecord('1.1.0'));
    const { outcome, calls } = await run({ status: updateStatus('1.0.0', { available: false, ...patch }) });
    assert.equal(outcome, 'ready');
    assert.equal(calls.clears, 0);
    assert.equal(updateTaskSnapshot().status, 'ready');
    dismissUpdateTask();
  }
});
