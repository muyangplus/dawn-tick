import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { STAGED_UPDATE_META_KEY } from '../src/lib/meta-keys.ts';
import {
  discardStagedUpdate,
  isStagedWithdrawn,
  persistStagedUpdates,
  readStagedUpdate,
  restoreStagedUpdate,
  type RestoreStagedInput,
} from '../src/lib/update-staged.ts';
import {
  cancelUpdateTask,
  dismissUpdateTask,
  installUpdateTask,
  restoreUpdateTask,
  startBackgroundUpdate,
  updateTaskSnapshot,
  type RestoredUpdate,
} from '../src/lib/update-task.ts';
import {
  bindUpdatePromptStorage,
  closeUpdatePrompt,
  currentIgnoredVersion,
  ignorePromptedVersion,
  requestUpdatePrompt,
} from '../src/components/update-prompt.ts';
import { readIgnoredVersion } from '../src/lib/update-preferences.ts';
import {
  PAYLOAD_SHA256,
  metaStorage,
  stagedRecord,
  stalledFetch,
  updateHost,
  updateManifest,
  updateStatus,
} from './kit/update.ts';

const WINDOWS = { platform: 'windows', installKind: 'installed', source: 'site' } as const;

beforeEach(() => dismissUpdateTask());
afterEach(() => dismissUpdateTask());

function stagedStorage(record: unknown) {
  return metaStorage({ [STAGED_UPDATE_META_KEY]: JSON.stringify(record) });
}

/** 以“可恢复”为基准，每个用例只改一处。 */
async function restore(record: RestoredUpdate, patch: Partial<RestoreStagedInput> = {}) {
  const { storage, rows } = stagedStorage(record);
  const { host, calls } = updateHost();
  const restored = await restoreStagedUpdate({
    storage,
    platform: 'windows',
    feed: 'dev',
    currentVersion: '1.0.0',
    ignoredVersion: null,
    host,
    ...patch,
  });
  return { restored, rows, calls };
}

function assertDropped({ restored, rows, calls }: Awaited<ReturnType<typeof restore>>, label?: string): void {
  assert.equal(restored, false, label);
  assert.equal(rows.get(STAGED_UPDATE_META_KEY), '', label);
  assert.equal(calls.clears, 1, label);
  assert.equal(updateTaskSnapshot().status, 'idle', label);
}

test('下载就绪后记下安装包，重启后恢复为可安装', async () => {
  const { storage, rows } = metaStorage();
  const { host, calls } = updateHost();
  const stop = persistStagedUpdates(storage);
  try {
    await startBackgroundUpdate(updateManifest('1.1.0'), { ...WINDOWS, host });
  } finally {
    stop();
  }
  const record = await readStagedUpdate(storage);
  assert.equal(record?.manifest.version, '1.1.0');
  assert.equal(record?.source, 'site');
  assert.equal(record?.sha256, PAYLOAD_SHA256);

  dismissUpdateTask();
  assert.notEqual(rows.get(STAGED_UPDATE_META_KEY), '', '停止订阅后清界面不影响记录');
  const restored = await restoreStagedUpdate({
    storage,
    platform: 'windows',
    feed: 'dev',
    currentVersion: '1.0.0',
    ignoredVersion: null,
    host,
  });
  assert.equal(restored, true);
  assert.deepEqual(calls.checks, [['staged/DawnTick-update.exe', PAYLOAD_SHA256]]);
  assert.equal(calls.clears, 0);
  const task = updateTaskSnapshot();
  assert.equal(task.status, 'ready');
  assert.equal(task.version, '1.1.0');
  assert.equal(task.source, 'site');
  assert.equal(task.installed, false);
  assert.deepEqual(calls.installs, [], '恢复不等于安装');
});

test('旧记录里的来源 gitee 按未知处理，安装包仍可恢复', async () => {
  const { source: _source, ...record } = stagedRecord('1.1.0');
  const { storage } = metaStorage({ [STAGED_UPDATE_META_KEY]: JSON.stringify({ ...record, source: 'gitee' }) });
  const staged = await readStagedUpdate(storage);
  assert.equal(staged?.manifest.version, '1.1.0');
  assert.equal(staged?.source, null);
});

test('Web 的就绪状态与失败的下载不写记录', async () => {
  const { storage, rows } = metaStorage();
  const stop = persistStagedUpdates(storage);
  try {
    await startBackgroundUpdate(updateManifest('1.1.0'), { platform: 'web' });
    const { host } = updateHost({ fetchImpl: async () => Promise.reject(new Error('offline')) });
    await startBackgroundUpdate(updateManifest('1.1.0'), { ...WINDOWS, host });
    assert.equal(updateTaskSnapshot().status, 'failed');
  } finally {
    stop();
  }
  assert.equal(rows.has(STAGED_UPDATE_META_KEY), false);
});

test('版本不高于当前：删除记录与安装包', async () => {
  assertDropped(await restore(stagedRecord('1.0.0')), '相同');
  assertDropped(await restore(stagedRecord('0.9.0')), '更低');
});

test('渠道不符时删除；测试版渠道也收正式版', async () => {
  const of = (channel: 'dev' | 'beta' | 'release') =>
    stagedRecord('1.1.0', { manifest: updateManifest('1.1.0', channel) });
  assertDropped(await restore(of('beta'), { feed: 'release' }), '测试版 → 正式版渠道');
  assertDropped(await restore(of('dev'), { feed: 'beta' }), '开发版 → 测试版渠道');
  assertDropped(await restore(of('release'), { feed: 'dev' }), '正式版 → 开发版渠道');
  assert.equal((await restore(of('release'), { feed: 'beta' })).restored, true);
  dismissUpdateTask();
  assert.equal((await restore(of('beta'), { feed: 'beta' })).restored, true);
});

test('已忽略或属于其它平台：删除', async () => {
  assertDropped(await restore(stagedRecord('1.1.0'), { ignoredVersion: '1.1.0' }), '已忽略');
  assertDropped(await restore(stagedRecord('1.1.0'), { platform: 'android' }), '其它平台');
  assert.equal((await restore(stagedRecord('1.1.0'), { ignoredVersion: '1.0.5' })).restored, true);
});

test('安装包复核不过或抛错：删除', async () => {
  for (const checkStaged of [async () => false, async () => Promise.reject(new Error('io'))]) {
    const { host, calls } = updateHost({ checkStaged });
    const { restored, rows } = await restore(stagedRecord('1.1.0'), { host });
    assertDropped({ restored, rows, calls });
  }
});

test('记录损坏：按没有处理', async () => {
  const good = stagedRecord('1.1.0');
  const broken: unknown[] = [
    null,
    { ...good, manifest: {} },
    { ...good, platform: 'web' },
    { ...good, kind: 'other' },
    { ...good, path: '' },
    { ...good, sha256: 'xyz' },
  ];
  for (const value of broken) {
    assert.equal(await readStagedUpdate(stagedStorage(value).storage), null, JSON.stringify(value));
  }
  assert.equal(await readStagedUpdate(metaStorage({ [STAGED_UPDATE_META_KEY]: '{oops' }).storage), null);
  const unknownSource = await readStagedUpdate(stagedStorage({ ...good, source: 'other' }).storage);
  assert.equal(unknownSource?.source, null, '来源未知时仍可安装');
});

test('正在下载时不恢复，也不清理', async () => {
  const { host } = updateHost({ fetchImpl: stalledFetch });
  const pending = startBackgroundUpdate(updateManifest('1.2.0'), { ...WINDOWS, host });
  const { restored, rows, calls } = await restore(stagedRecord('1.1.0'));
  assert.equal(restored, false);
  assert.notEqual(rows.get(STAGED_UPDATE_META_KEY), '');
  assert.equal(calls.clears, 0);
  assert.equal(updateTaskSnapshot().version, '1.2.0');
  cancelUpdateTask();
  await pending;
});

test('复核期间开始新的下载：以新的为准', async () => {
  let pending: Promise<unknown> = Promise.resolve();
  const { host, calls } = updateHost({
    checkStaged: async () => {
      const next = updateHost({ fetchImpl: stalledFetch });
      pending = startBackgroundUpdate(updateManifest('1.2.0'), { ...WINDOWS, host: next.host });
      return true;
    },
  });
  const { restored } = await restore(stagedRecord('1.1.0'), { host });
  assert.equal(restored, false);
  assert.equal(calls.clears, 0);
  assert.equal(updateTaskSnapshot().version, '1.2.0');
  cancelUpdateTask();
  await pending;
});

test('Web 不读记录', async () => {
  const { restored, rows, calls } = await restore(stagedRecord('1.1.0'), { platform: 'web' });
  assert.equal(restored, false);
  assert.notEqual(rows.get(STAGED_UPDATE_META_KEY), '');
  assert.equal(calls.clears, 0);
});

test('删除安装包出错不抛出', async () => {
  const { storage, rows } = stagedStorage(stagedRecord('1.1.0'));
  restoreUpdateTask(stagedRecord('1.1.0'));
  const { host } = updateHost({ clearStaged: async () => Promise.reject(new Error('locked')) });
  await discardStagedUpdate(storage, host);
  assert.equal(rows.get(STAGED_UPDATE_META_KEY), '');
  assert.equal(updateTaskSnapshot().status, 'idle');
});

test('撤回判断：只认同一个源直连给出的更低版本', () => {
  const base = {
    staged: { version: '1.1.0', source: 'github' },
    latest: '1.0.5',
    source: 'github',
    mirrored: false,
  } as const;
  assert.equal(isStagedWithdrawn(base), true);
  assert.equal(isStagedWithdrawn({ ...base, mirrored: true }), false, '经镜像');
  assert.equal(isStagedWithdrawn({ ...base, source: 'site' }), false, '另一个源');
  assert.equal(isStagedWithdrawn({ ...base, staged: { version: '1.1.0', source: null } }), false, '来源未知');
  assert.equal(isStagedWithdrawn({ ...base, latest: null }), false, '没有版本号');
  assert.equal(isStagedWithdrawn({ ...base, latest: '1.1.0' }), false, '相同');
  assert.equal(isStagedWithdrawn({ ...base, latest: '1.2.0' }), false, '更高');
});

/** 忽略走真实的桌面出口，这里截住原生命令。 */
async function onDesktop(run: (commands: string[]) => Promise<void>): Promise<void> {
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown; window?: unknown };
  const previousWindow = scope.window;
  const commands: string[] = [];
  scope.__TAURI_INTERNALS__ = {
    invoke: async (command: string) => {
      commands.push(command);
      return null;
    },
  };
  scope.window = globalThis;
  try {
    await run(commands);
  } finally {
    closeUpdatePrompt();
    bindUpdatePromptStorage(null);
    delete scope.__TAURI_INTERNALS__;
    if (previousWindow === undefined) delete scope.window;
    else scope.window = previousWindow;
  }
}

test('忽略已下载好的版本：删除记录与安装包', async () => {
  await onDesktop(async (commands) => {
    const { storage, rows } = stagedStorage(stagedRecord('1.1.0'));
    bindUpdatePromptStorage(storage);
    restoreUpdateTask(stagedRecord('1.1.0'));
    requestUpdatePrompt(updateStatus('1.1.0'));
    await ignorePromptedVersion();
    assert.equal(await readIgnoredVersion(storage), '1.1.0');
    assert.equal(currentIgnoredVersion(), '1.1.0');
    assert.equal(updateTaskSnapshot().status, 'idle');
    assert.equal(rows.get(STAGED_UPDATE_META_KEY), '');
    assert.ok(commands.includes('clear_staged_updates'));
  });
});

test('忽略正在下载的版本：取消下载', async () => {
  await onDesktop(async () => {
    const { storage } = metaStorage();
    bindUpdatePromptStorage(storage);
    const { host, calls } = updateHost({ fetchImpl: stalledFetch });
    const pending = startBackgroundUpdate(updateManifest('1.1.0'), { ...WINDOWS, host });
    requestUpdatePrompt(updateStatus('1.1.0'));
    await ignorePromptedVersion();
    assert.equal((await pending).status, 'cancelled');
    assert.deepEqual(calls.writes, []);
  });
});

test('写盘途中忽略：结束后不变成可安装', async () => {
  await onDesktop(async () => {
    const { storage } = metaStorage();
    bindUpdatePromptStorage(storage);
    let finishWrite: (path: string) => void = () => {};
    let markWriting: () => void = () => {};
    const writing = new Promise<void>((resolve) => (markWriting = resolve));
    const { host } = updateHost({
      write: () =>
        new Promise((resolve) => {
          finishWrite = resolve;
          markWriting();
        }),
    });
    const pending = startBackgroundUpdate(updateManifest('1.1.0'), { ...WINDOWS, host });
    await writing;
    requestUpdatePrompt(updateStatus('1.1.0'));
    await ignorePromptedVersion();
    finishWrite('staged/DawnTick-update.exe');
    assert.notEqual((await pending).status, 'ready');
  });
});

test('忽略另一个版本：不影响已下载的安装包', async () => {
  await onDesktop(async (commands) => {
    const { storage, rows } = stagedStorage(stagedRecord('1.1.0'));
    bindUpdatePromptStorage(storage);
    restoreUpdateTask(stagedRecord('1.1.0'));
    requestUpdatePrompt(updateStatus('1.2.0'));
    await ignorePromptedVersion();
    assert.equal(updateTaskSnapshot().status, 'ready');
    assert.notEqual(rows.get(STAGED_UPDATE_META_KEY), '');
    assert.equal(commands.includes('clear_staged_updates'), false);
  });
});

test('恢复的安装包点击后交给安装程序', async () => {
  await onDesktop(async (commands) => {
    restoreUpdateTask(stagedRecord('1.1.0', { path: `staged:DawnTick-update.exe:${'b'.repeat(64)}` }));
    await installUpdateTask();
    assert.equal(updateTaskSnapshot().installed, true);
    assert.deepEqual(
      commands.filter((name) => name === 'run_installer' || name === 'exit_for_update'),
      ['run_installer', 'exit_for_update'],
    );
  });
});
