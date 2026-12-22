import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_HOLIDAYS,
  BUILTIN_PRESET_VERSION,
  DEFAULT_SETTINGS,
  MemoryStorage,
  builtinHolidayName,
  effectiveHolidays,
  setPresetOverride,
  type Storage,
} from '@dawn-tick/core';
import { runPresetAutoUpdate, type PresetAutoUpdateInput } from '../src/lib/preset-auto-update.ts';
import { PRESET_CONTENT_META_KEY, PRESET_SNAPSHOT_META_KEY } from '../src/lib/meta-keys.ts';
import {
  applyCachedPreset,
  presetSourcesFor,
  readCachedSnapshot,
  storeDownloadedSnapshot,
  type PresetSnapshot,
} from '../src/preset-update.ts';
import { HOLIDAYS_2028, INVALID_HOLIDAYS, presetSnapshot } from './kit/preset.ts';

beforeEach(() => {
  setPresetOverride(null);
});

afterEach(() => {
  setPresetOverride(null);
});

type Source = 'github' | 'gitee';

/** 预设源只有 raw 地址可用，其余 404；`remote` 为 null 时断网。 */
function presetFetch(remote: { version: string; snapshot?: PresetSnapshot } | null, source: Source = 'github') {
  const calls: string[] = [];
  const routes = new Map<string | undefined, unknown>();
  if (remote !== null) {
    const { version, snapshot } = remote;
    routes.set(presetSourcesFor('version', { source })[0]?.url, { version, schemaVersion: 1 });
    if (snapshot !== undefined) routes.set(presetSourcesFor('snapshot', { source }, version)[0]?.url, snapshot);
  }
  const fetchImpl: typeof fetch = async (input) => {
    calls.push(String(input));
    if (remote === null) throw new TypeError('fetch failed');
    const body = routes.get(String(input));
    return body === undefined ? new Response('', { status: 404 }) : Response.json(body);
  };
  return { fetchImpl, calls };
}

function run(storage: Storage, fetchImpl: typeof fetch, patch: Partial<PresetAutoUpdateInput> = {}) {
  return runPresetAutoUpdate({
    storage,
    settings: DEFAULT_SETTINGS,
    resolveSource: async () => ({ source: 'github' }),
    fetchImpl,
    ...patch,
  });
}

/** 已缓存 1.1.0（含 2028 年）的存储，附带缓存原文。 */
async function cachedStorage() {
  const storage = new MemoryStorage();
  await storeDownloadedSnapshot(storage, presetSnapshot('1.1.0', [HOLIDAYS_2028]));
  return { storage, before: await cacheOf(storage) };
}

async function cacheOf(storage: Storage) {
  return [await storage.readMeta(PRESET_SNAPSHOT_META_KEY), await storage.readMeta(PRESET_CONTENT_META_KEY)];
}

test('预设已是最新：只取版本清单，不写缓存', async () => {
  const storage = new MemoryStorage();
  const { fetchImpl, calls } = presetFetch({ version: BUILTIN_PRESET_VERSION });
  assert.equal(await run(storage, fetchImpl), 'current');
  assert.equal(calls.length, 1);
  assert.deepEqual(await cacheOf(storage), [undefined, undefined]);
});

test('有新版：下载并存储，本次不替换，下次启动套用，再查即为最新', async () => {
  const storage = new MemoryStorage();
  const { fetchImpl, calls } = presetFetch({
    version: '1.1.0',
    snapshot: presetSnapshot('1.1.0', [HOLIDAYS_2028]),
  });
  assert.equal(await run(storage, fetchImpl), 'current');
  assert.equal((await readCachedSnapshot(storage))?.version, '1.1.0');
  assert.equal(effectiveHolidays(), BUILTIN_HOLIDAYS);

  assert.equal((await applyCachedPreset(storage)).applied, true);
  assert.equal(builtinHolidayName('2027-12-31'), '元旦');

  calls.length = 0;
  assert.equal(await run(storage, fetchImpl), 'current');
  assert.equal(calls.length, 1, '已缓存的版本不重复下载');
});

test('网络失败：返回 failed，原缓存不变', async () => {
  const { storage, before } = await cachedStorage();
  assert.equal(await run(storage, presetFetch(null).fetchImpl), 'failed');
  assert.equal(await run(storage, presetFetch({ version: '1.2.0' }).fetchImpl), 'failed', '快照取不到');
  assert.deepEqual(await cacheOf(storage), before);
});

test('快照哈希不符或正文非法：返回 failed，原缓存不变', async () => {
  const { storage, before } = await cachedStorage();
  const good = presetSnapshot('1.2.0', [HOLIDAYS_2028]);
  const badTimetables = presetSnapshot('1.2.0', [HOLIDAYS_2028], { timetables: [{ id: 'default' }] });
  const cases: Array<[string, PresetSnapshot]> = [
    ['哈希不符', { ...good, generatedAt: '2030-01-01T00:00:00.000Z' }],
    ['放假安排非法', presetSnapshot('1.2.0', INVALID_HOLIDAYS)],
    ['作息非法', badTimetables],
  ];
  for (const [title, snapshot] of cases) {
    const { fetchImpl, calls } = presetFetch({ version: '1.2.0', snapshot });
    assert.equal(await run(storage, fetchImpl), 'failed', title);
    assert.equal(calls.length, 2, title);
    assert.deepEqual(await cacheOf(storage), before, title);
  }
});

test('下载源由 resolveSource 决定，解析抛错按失败算', async () => {
  const storage = new MemoryStorage();
  const remote = { version: '1.1.0', snapshot: presetSnapshot('1.1.0', [HOLIDAYS_2028]) };
  const { fetchImpl, calls } = presetFetch(remote, 'gitee');
  const seen: string[] = [];
  const outcome = await run(storage, fetchImpl, {
    settings: { ...DEFAULT_SETTINGS, downloadSource: 'gitee' },
    resolveSource: async (settings) => {
      seen.push(settings.downloadSource);
      return { source: 'gitee' };
    },
  });
  assert.equal(outcome, 'current');
  assert.deepEqual(seen, ['gitee']);
  assert.ok(calls.length === 2 && calls.every((url) => url.startsWith('https://gitee.com/')), calls.join('\n'));
  assert.equal((await readCachedSnapshot(storage))?.version, '1.1.0');

  const failing = async () => {
    throw new Error('探测失败');
  };
  assert.equal(await run(storage, fetchImpl, { resolveSource: failing }), 'failed');
});

test('首选源不可用且允许回退：改从另一个源下载', async () => {
  const storage = new MemoryStorage();
  const { fetchImpl } = presetFetch({ version: '1.1.0', snapshot: presetSnapshot('1.1.0', [HOLIDAYS_2028]) }, 'gitee');
  assert.equal(await run(storage, fetchImpl), 'failed');
  const resolveSource = async () => ({ source: 'github', fallback: true }) as const;
  assert.equal(await run(storage, fetchImpl, { resolveSource }), 'current');
  assert.equal((await readCachedSnapshot(storage))?.version, '1.1.0');
});
