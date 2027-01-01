import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { updateTaskCopy } from '../src/copy/update-task.ts';
import { setAndroidAbiForTests } from '../src/lib/android-abi.ts';
import { createHash } from 'node:crypto';
import type { UpdateManifest } from '../src/update.ts';
import {
  INITIAL_UPDATE_STATE,
  digestMatches,
  formatDownloadProgress,
  installerFileName,
  isUpdateBusy,
  parseChecksums,
  parseSha256,
  planUpdateDownload,
  portableFileName,
  reduceUpdateState,
  prepareUpdateDownload,
  runUpdateDownload as runWithDefaults,
  sha256Hex,
  type RunUpdateDownloadOptions,
  type UpdateDownloadHost,
  type UpdateDownloadState,
} from '../src/lib/update-download.ts';
import { createUpdateHost, joinPath } from '../src/lib/update-install.ts';
import { LINE_LIST_URL, resetLineList, setDownloadChoice } from '../src/lib/download-line-store.ts';
import { AUTO_CHOICE, type DownloadChoice } from '../src/lib/download-lines.ts';
import { resetLineSpeeds } from '../src/lib/line-speed.ts';
import { LINES_JSON, lineListOf, lineServer, partial, sampleBytes, settle, skipRetryWaits, status, whole, type Responder } from './kit/lines.ts';

const LINE_LIST = lineListOf();

beforeEach(() => {
  resetLineList();
  resetLineSpeeds();
});

/** 固定用测试清单与自动线路，不向官网要清单。 */
function runUpdateDownload(options: RunUpdateDownloadOptions): Promise<UpdateDownloadState> {
  return runWithDefaults({ choice: AUTO_CHOICE, lineList: LINE_LIST, ...options });
}

const CHECKSUMS_URL = 'https://example.com/download/SHA256SUMS.txt';

/** 发布清单：资产名与发布流程一致（`DawnTick-<版本>-<渠道>-…`）。 */
function manifestWith(assets: NonNullable<UpdateManifest['assets']>, checksumsUrl = CHECKSUMS_URL): UpdateManifest {
  return { channel: 'release', version: '0.5.0', assets, checksumsUrl };
}

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function digestOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 流式响应：把字节切成多块，模拟真实下载的进度回调。 */
function streamResponse(chunks: Uint8Array[], total?: number): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  const headers = new Headers(total === undefined ? {} : { 'content-length': String(total) });
  return { ok: true, status: 200, headers, body: stream } as unknown as Response;
}

interface HostCalls {
  writes: Array<{ name: string; bytes: Uint8Array }>;
  installs: string[];
  checksumUrls: string[];
}

function fakeHost(options: { checksum?: string | null; needsPermission?: boolean } = {}): {
  host: UpdateDownloadHost;
  calls: HostCalls;
} {
  const calls: HostCalls = { writes: [], installs: [], checksumUrls: [] };
  const host: UpdateDownloadHost = {
    readChecksum: async (url) => {
      calls.checksumUrls.push(url);
      return options.checksum ?? null;
    },
    write: async (name, bytes) => {
      calls.writes.push({ name, bytes });
      return `C:\\data\\${name}`;
    },
    install: async (path) => {
      calls.installs.push(path);
      return { needsPermission: options.needsPermission === true };
    },
  };
  return { host, calls };
}

const WINDOWS_ASSET = {
  url: 'https://example.com/download/DawnTick-0.5.0-release-windows-x64-setup.exe',
  name: 'DawnTick-0.5.0-release-windows-x64-setup.exe',
  size: 12,
};
const WINDOWS_PORTABLE_ASSET = {
  url: 'https://example.com/download/DawnTick-0.5.0-release-windows-x64-portable.zip',
  name: 'DawnTick-0.5.0-release-windows-x64-portable.zip',
  size: 14,
};
const ANDROID_ASSET = {
  url: 'https://example.com/download/DawnTick-0.5.0-release-android.apk',
  name: 'DawnTick-0.5.0-release-android.apk',
};

// —— 渠道 → 资产选择 ——

test('桌面取 Windows 安装包，Android 取 APK，Web 只提示刷新', () => {
  const manifest = manifestWith({
    windows: WINDOWS_ASSET,
    android: { ...ANDROID_ASSET, size: 9 },
    web: { url: 'https://example.com/download/DawnTick-0.5.0-release-web.zip' },
  });

  const windows = planUpdateDownload(manifest, 'windows');
  assert.equal(windows.kind, 'download');
  if (windows.kind !== 'download') return;
  assert.equal(windows.target.kind, 'installer');
  assert.equal(windows.target.url, WINDOWS_ASSET.url);
  assert.equal(windows.target.fileName, 'DawnTick-update.exe', '固定落盘名，重复下载覆盖旧包');
  assert.equal(windows.target.checksumsUrl, CHECKSUMS_URL);
  assert.equal(windows.target.assetName, WINDOWS_ASSET.name);

  const android = planUpdateDownload(manifest, 'android');
  assert.equal(android.kind, 'download');
  if (android.kind !== 'download') return;
  assert.equal(android.target.fileName, 'DawnTick-update.apk');

  assert.deepEqual(planUpdateDownload(manifest, 'web'), { kind: 'refresh' });
});

test('便携版取便携 zip，安装版取安装包，两条分支互不串包', () => {
  const manifest = manifestWith({
    windows: WINDOWS_ASSET,
    windowsPortable: WINDOWS_PORTABLE_ASSET,
  });

  const installed = planUpdateDownload(manifest, 'windows', 'installed');
  assert.equal(installed.kind, 'download');
  if (installed.kind === 'download') {
    assert.equal(installed.target.kind, 'installer');
    assert.equal(installed.target.url, WINDOWS_ASSET.url, '安装版不能被便携包挤掉');
    assert.equal(installed.target.fileName, 'DawnTick-update.exe');
  }

  const portable = planUpdateDownload(manifest, 'windows', 'portable');
  assert.equal(portable.kind, 'download');
  if (portable.kind === 'download') {
    assert.equal(portable.target.kind, 'portable');
    assert.equal(portable.target.url, WINDOWS_PORTABLE_ASSET.url, '便携版下 zip');
    assert.equal(portable.target.fileName, 'DawnTick-update.zip', '便携包固定落盘名');
    assert.equal(portable.target.assetName, WINDOWS_PORTABLE_ASSET.name, '校验按 zip 的原始文件名匹配');
    assert.equal(portable.target.checksumsUrl, CHECKSUMS_URL);
  }

  // 只有 zip 的老清单（assets.windows 就是 zip）也能走便携分支
  const onlyZip = planUpdateDownload(
    manifestWith({ windows: WINDOWS_PORTABLE_ASSET }),
    'windows',
    'portable',
  );
  assert.equal(onlyZip.kind, 'download');
  if (onlyZip.kind === 'download') {
    assert.equal(onlyZip.target.url, WINDOWS_PORTABLE_ASSET.url);
    assert.equal(onlyZip.target.fileName, 'DawnTick-update.zip');
  }

  // 便携版不把安装包当 zip
  const onlySetup = planUpdateDownload(manifestWith({ windows: WINDOWS_ASSET }), 'windows', 'portable');
  assert.equal(onlySetup.kind, 'unavailable');
  if (onlySetup.kind === 'unavailable') assert.match(onlySetup.reason, /便携包不是 zip/);

  // 没有便携资产时给可读原因
  const noPortable = planUpdateDownload(manifestWith({}), 'windows', 'portable');
  assert.equal(noPortable.kind, 'unavailable');
  if (noPortable.kind === 'unavailable') assert.match(noPortable.reason, /没有提供 Windows 便携包/);

  // Android/Web 完全不受 installKind 影响
  const android = planUpdateDownload(manifestWith({ android: ANDROID_ASSET }), 'android', 'portable');
  assert.equal(android.kind, 'download');
  if (android.kind === 'download') assert.equal(android.target.kind, 'installer');
  assert.deepEqual(planUpdateDownload(manifest, 'web', 'portable'), { kind: 'refresh' });
});

test('缺 Android 包：32 位设备标记为不再支持，其它缺包情况不标记', () => {
  const empty = manifestWith({ windows: { url: 'https://example.com/app.zip' } });
  try {
    setAndroidAbiForTests('armeabi-v7a');
    const v7 = planUpdateDownload(empty, 'android');
    assert.equal(v7.kind, 'unavailable');
    if (v7.kind === 'unavailable') {
      assert.equal(v7.unsupported, true);
      assert.match(v7.reason, /不再支持 32 位手机/);
    }
    assert.equal(planUpdateDownload(manifestWith({ android: ANDROID_ASSET }), 'android').kind, 'download');
    const notApk = planUpdateDownload(manifestWith({ android: { url: 'https://example.com/app.zip' } }), 'android');
    assert.deepEqual(notApk, { kind: 'unavailable', reason: updateTaskCopy.androidNotApk });
    assert.equal('unsupported' in planUpdateDownload(empty, 'windows'), false);

    setAndroidAbiForTests('arm64-v8a');
    assert.deepEqual(planUpdateDownload(empty, 'android'), {
      kind: 'unavailable',
      reason: updateTaskCopy.noAndroidPackage,
    });
  } finally {
    setAndroidAbiForTests(null);
  }
});

test('桌面 host 提供便携版出口，Android 不提供', () => {
  const stubFetch = async () => new Response('unused');
  const windows = createUpdateHost('windows', stubFetch);
  assert.equal(typeof windows.installPortable, 'function');
  assert.equal(typeof windows.exitForUpdate, 'function');
  assert.equal(typeof windows.install, 'function');

  const android = createUpdateHost('android', stubFetch);
  assert.equal(android.installPortable, undefined, 'Android 没有便携版替换');
  assert.equal(android.exitForUpdate, undefined);
});

test('缺资产或不是安装包时给可读原因', () => {
  const missing = planUpdateDownload(manifestWith({}), 'windows');
  assert.equal(missing.kind, 'unavailable');
  if (missing.kind === 'unavailable') assert.match(missing.reason, /没有提供 Windows 安装包/);

  const portable = planUpdateDownload(
    manifestWith({ windows: { url: 'https://example.com/download/DawnTick-0.5.0-release-windows-x64-portable.zip' } }),
    'windows',
  );
  assert.equal(portable.kind, 'unavailable');
  if (portable.kind === 'unavailable') assert.match(portable.reason, /不是安装包/);

  const noWeb = planUpdateDownload(null, 'android');
  assert.equal(noWeb.kind, 'unavailable');

  assert.equal(installerFileName('windows', 'https://x/DawnTick-0.5.0-release-windows-x64-setup.exe'), 'DawnTick-update.exe');
  assert.equal(installerFileName('windows', 'https://x/setup.MSI'), 'DawnTick-update.msi');
  assert.equal(installerFileName('android', 'https://x/app.apk?download=1'), 'DawnTick-update.apk');
  assert.equal(installerFileName('android', 'https://x/app.zip'), null);

  assert.equal(
    portableFileName('https://x/DawnTick-0.5.0-release-windows-x64-portable.zip'),
    'DawnTick-update.zip',
  );
  assert.equal(portableFileName('https://x/pkg.zip?download=1'), 'DawnTick-update.zip');
  assert.equal(portableFileName('https://x/DawnTick-0.5.0-release-windows-x64-setup.exe'), null);
  assert.equal(portableFileName('https://x/pkg.zip.sha256'), null);
});

// —— SHA-256 校验 ——

test('sha256 解析与比对：支持裸摘要与 `摘要  文件名`', async () => {
  const bytes = bytesOf('dawn-tick');
  const digest = digestOf(bytes);
  assert.equal(parseSha256(digest), digest);
  assert.equal(parseSha256(`${digest.toUpperCase()}  DawnTick-setup.exe\n`), digest);
  assert.equal(parseSha256('not-a-digest'), null);
  assert.equal(await sha256Hex(bytes), digest);
  assert.equal(digestMatches(digest.toUpperCase(), digest), true);
  assert.equal(digestMatches('0'.repeat(64), digest), false);
});

test('parseChecksums：按文件名取摘要，跳过注释与空行', () => {
  const a = 'a'.repeat(64);
  const b = 'b'.repeat(64);
  const table = parseChecksums(
    `# 由发布流程生成\n\n${a}  DawnTick-0.5.0-release-windows-x64-setup.exe\n${b} *DawnTick-0.5.0-release-android.apk\n`,
  );
  assert.equal(table['dawntick-0.5.0-release-windows-x64-setup.exe'], a);
  assert.equal(table['dawntick-0.5.0-release-android.apk'], b);
  assert.deepEqual(parseChecksums(''), {});
  assert.deepEqual(parseChecksums('not a checksum line'), {});
});

test('下载成功：流式进度 → 校验 → 写盘 → 启动安装器', async () => {
  const content = 'hello update';
  const bytes = bytesOf(content);
  const checksum = `${digestOf(bytes)}  ${WINDOWS_ASSET.name}\n`;
  const { host, calls } = fakeHost({ checksum });
  const states: UpdateDownloadState[] = [];
  const plan = planUpdateDownload(manifestWith({ windows: WINDOWS_ASSET }), 'windows');

  const final = await runUpdateDownload({
    plan,
    host: { ...host, fetchImpl: async () => streamResponse([bytesOf('hello '), bytesOf('update')], bytes.length) },
    onState: (state) => states.push(state),
  });

  assert.equal(final.phase, 'done');
  assert.equal(final.message, updateTaskCopy.installerLaunched);
  assert.equal(final.path, 'C:\\data\\DawnTick-update.exe');
  assert.equal(states[0]?.phase, 'downloading');
  assert.ok(states.some((state) => state.phase === 'verifying'), '经过校验阶段');
  assert.ok(states.some((state) => state.phase === 'installing'), '经过写盘阶段');
  assert.equal(states.at(-1)?.phase, 'done');
  assert.equal(states.find((state) => state.progress === 1)?.total, bytes.length, '进度用 content-length');
  assert.deepEqual(calls.writes.map((item) => item.name), ['DawnTick-update.exe']);
  assert.equal(new TextDecoder().decode(calls.writes[0]?.bytes), content);
  assert.deepEqual(calls.checksumUrls, [CHECKSUMS_URL]);
  assert.deepEqual(calls.installs, ['C:\\data\\DawnTick-update.exe']);
});

test('便携版下载：写 zip、按 zip 名校验，准备替换脚本而不启动安装器', async () => {
  const content = 'portable update payload';
  const bytes = bytesOf(content);
  const checksum = `${digestOf(bytes)}  ${WINDOWS_PORTABLE_ASSET.name}\n`;
  const { host, calls } = fakeHost({ checksum });
  const portables: string[] = [];
  const portableHost: UpdateDownloadHost = {
    ...host,
    installPortable: async (path) => {
      portables.push(path);
      return 'C:\\Temp\\dawn-tick-update-abc.cmd';
    },
  };
  const plan = planUpdateDownload(
    manifestWith({ windows: WINDOWS_ASSET, windowsPortable: { ...WINDOWS_PORTABLE_ASSET, size: bytes.length } }),
    'windows',
    'portable',
  );
  const states: UpdateDownloadState[] = [];

  const final = await runUpdateDownload({
    plan,
    host: portableHost,
    fetchImpl: async () => streamResponse([bytes], bytes.length),
    onState: (state) => states.push(state),
  });

  assert.equal(final.phase, 'done');
  assert.equal(final.message, updateTaskCopy.portableApplying);
  assert.deepEqual(calls.writes.map((item) => item.name), ['DawnTick-update.zip']);
  assert.deepEqual(portables, ['C:\\data\\DawnTick-update.zip']);
  assert.deepEqual(calls.installs, [], '便携版不调用系统安装器');
  assert.ok(states.some((state) => state.phase === 'installing'));
});

test('便携版缺 installPortable 时失败原因可读，不静默跳过安装', async () => {
  const bytes = bytesOf('zip');
  const { host, calls } = fakeHost({ checksum: `${digestOf(bytes)}  ${WINDOWS_PORTABLE_ASSET.name}\n` });
  const plan = planUpdateDownload(
    manifestWith({ windowsPortable: { ...WINDOWS_PORTABLE_ASSET, size: bytes.length } }),
    'windows',
    'portable',
  );

  const final = await runUpdateDownload({ plan, host, fetchImpl: async () => streamResponse([bytes]) });

  assert.equal(final.phase, 'failed');
  assert.match(String(final.error), /不支持便携版自动替换/);
  assert.deepEqual(calls.installs, []);
});

test('没有 content-length 时用清单里的 size 显示进度', async () => {
  const content = '123456789012';
  const bytes = bytesOf(content);
  assert.equal(bytes.length, WINDOWS_ASSET.size);
  const { host } = fakeHost({ checksum: `${digestOf(bytes)}  ${WINDOWS_ASSET.name}\n` });
  const plan = planUpdateDownload(manifestWith({ windows: WINDOWS_ASSET }), 'windows');
  const states: UpdateDownloadState[] = [];

  const final = await runUpdateDownload({
    plan,
    host,
    fetchImpl: async () => streamResponse([bytesOf(content.slice(0, 6)), bytesOf(content.slice(6))]),
    onState: (state) => states.push(state),
  });

  assert.equal(final.phase, 'done');
  const progress = states.filter((state) => state.phase === 'downloading' && state.received > 0).at(-1);
  assert.equal(progress?.total, WINDOWS_ASSET.size);
  assert.equal(progress?.progress, 1);
});

test('校验失败：不写盘、不安装，原因可读', async () => {
  const bytes = bytesOf('tampered pkg');
  const { host, calls } = fakeHost({ checksum: `${'0'.repeat(64)}  ${WINDOWS_ASSET.name}\n` });
  const plan = planUpdateDownload(manifestWith({ windows: WINDOWS_ASSET }), 'windows');

  const final = await runUpdateDownload({ plan, host, fetchImpl: async () => streamResponse([bytes]) });

  assert.equal(final.phase, 'failed');
  assert.match(String(final.error), /校验失败/);
  assert.equal(calls.writes.length, 0);
  assert.equal(calls.installs.length, 0);
});

test('没有校验文件时不安装（fail closed）', async () => {
  const bytes = bytesOf('unsigned');
  const { host, calls } = fakeHost({ checksum: null });
  const plan = planUpdateDownload(manifestWith({ windows: WINDOWS_ASSET }), 'windows');

  const final = await runUpdateDownload({ plan, host, fetchImpl: async () => streamResponse([bytes]) });

  assert.equal(final.phase, 'failed');
  assert.match(String(final.error), /没有提供校验文件/);
  assert.equal(calls.writes.length, 0);
  assert.equal(calls.installs.length, 0);
});

test('清单直接带 sha256 时不再拉取 SHA256SUMS.txt', async () => {
  const bytes = bytesOf('inline digest');
  const digest = digestOf(bytes);
  const { host, calls } = fakeHost();
  const plan = planUpdateDownload(
    manifestWith({ windows: { url: WINDOWS_ASSET.url, sha256: digest } }),
    'windows',
  );

  const final = await runUpdateDownload({ plan, host, fetchImpl: async () => streamResponse([bytes]) });

  assert.equal(final.phase, 'done');
  assert.deepEqual(calls.checksumUrls, []);
});

test('网络失败给可读原因，状态可重试（failed → start）', async (t) => {
  skipRetryWaits(t);
  const { host } = fakeHost({ checksum: `${'0'.repeat(64)}  ${WINDOWS_ASSET.name}\n` });
  const plan = planUpdateDownload(manifestWith({ windows: WINDOWS_ASSET }), 'windows');
  const final = await runUpdateDownload({
    plan,
    host,
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });

  assert.equal(final.phase, 'failed');
  assert.equal(final.error, 'offline');
  const retried = reduceUpdateState(final, { type: 'start' });
  assert.equal(retried.phase, 'downloading');
  assert.equal(retried.error, null);
});

test('没有资产时不下载，直接给失败原因', async () => {
  const { host, calls } = fakeHost();
  const final = await runUpdateDownload({
    plan: planUpdateDownload(manifestWith({}), 'windows'),
    host,
  });
  assert.equal(final.phase, 'failed');
  assert.match(String(final.error), /没有提供 Windows 安装包/);
  assert.equal(calls.writes.length, 0);
});

test('Android 未授权「安装未知应用」：保留路径并提示授权后重试', async () => {
  const bytes = bytesOf('apk');
  const { host, calls } = fakeHost({ checksum: `${digestOf(bytes)}  ${ANDROID_ASSET.name}\n`, needsPermission: true });
  const plan = planUpdateDownload(
    manifestWith({ android: ANDROID_ASSET }),
    'android',
  );

  const final = await runUpdateDownload({
    plan,
    host: { ...host, write: async () => 'file:///data/user/0/com.dawntick.app/cache/DawnTick-update.apk' },
    fetchImpl: async () => streamResponse([bytes]),
  });

  assert.equal(final.phase, 'failed');
  assert.equal(final.needsPermission, true);
  assert.match(String(final.error), /已跳转系统设置/);
  assert.equal(final.path, 'file:///data/user/0/com.dawntick.app/cache/DawnTick-update.apk');
  assert.equal(calls.installs.length, 1);
});

test('Web 渠道不下载：直接给出「刷新页面后生效」', async () => {
  const { host, calls } = fakeHost();
  const final = await runUpdateDownload({ plan: planUpdateDownload(manifestWith({}), 'web'), host });
  assert.equal(final.phase, 'done');
  assert.match(String(final.message), /刷新页面/);
  assert.equal(calls.writes.length, 0);
});

// —— 取消 ——

test('取消下载：中止网络，回到 idle，不写盘不安装', async () => {
  const { host, calls } = fakeHost({ checksum: '0'.repeat(64) });
  const plan = planUpdateDownload(manifestWith({ windows: WINDOWS_ASSET }), 'windows');
  const controller = new AbortController();
  const states: UpdateDownloadState[] = [];

  const pending = runUpdateDownload({
    plan,
    host,
    signal: controller.signal,
    onState: (state) => states.push(state),
    fetchImpl: (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = (init as { signal?: AbortSignal } | undefined)?.signal;
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
  });
  controller.abort();
  const final = await pending;

  assert.equal(final.phase, 'idle');
  assert.equal(final.message, '已取消下载');
  assert.equal(states.at(-1)?.phase, 'idle');
  assert.equal(calls.writes.length, 0);
  assert.equal(calls.installs.length, 0);
});

// —— 线路：校验不符整包重下并换线，选定的线路不替用户换 ——

const GITHUB_URL = `https://github.com/o/r/releases/download/v0.5.0/${WINDOWS_ASSET.name}`;
const SITE_URL = `https://www.muyangplus.top/dl/dawn-tick/release/${WINDOWS_ASSET.name}`;
const ONE_URL = `https://one.example.com/${GITHUB_URL}`;
const TWO_URL = GITHUB_URL.replace('https://github.com/', 'https://two.example.com/gh/');
const NAMES: Record<string, string> = { [SITE_URL]: '官网', [GITHUB_URL]: '直连', [ONE_URL]: '一号', [TWO_URL]: '二号', [LINE_LIST_URL]: '清单' };
/** 小于测速长度：不测速，按清单先后 */
const GOOD = sampleBytes(1000);
const BAD = new Uint8Array(1000);

interface LineRun {
  final: UpdateDownloadState;
  states: UpdateDownloadState[];
  /** `线路 起点`，没带 Range 的只有线路 */
  log: string[];
  calls: HostCalls;
}

async function runLines(
  routes: Record<string, Responder>,
  options: Partial<RunUpdateDownloadOptions> & { content?: Uint8Array; dev?: boolean; run?: typeof runWithDefaults } = {},
): Promise<LineRun> {
  const { content = GOOD, dev = false, run = runUpdateDownload, ...rest } = options;
  const asset = {
    url: GITHUB_URL,
    name: WINDOWS_ASSET.name,
    size: content.length,
    sha256: digestOf(content),
    ...(dev ? {} : { siteUrl: SITE_URL }),
  };
  const { host, calls } = fakeHost();
  const { fetchImpl, requests } = lineServer(routes);
  const states: UpdateDownloadState[] = [];
  const final = await run({
    plan: planUpdateDownload(manifestWith({ windows: asset }), 'windows'),
    host,
    fetchImpl,
    onState: (state) => states.push(state),
    ...rest,
  });
  const log = requests.map(({ url, start }) => `${NAMES[url] ?? url}${start === null ? '' : ` ${start}`}`);
  return { final, states, log, calls };
}

const github = (mirror: string): DownloadChoice => ({ source: 'github', mirror });

test('校验不符时换没用过的线路整包重下，进度清零，只写入正确内容', async () => {
  const { final, states, log, calls } = await runLines({ [SITE_URL]: partial(BAD), [GITHUB_URL]: partial(BAD), [ONE_URL]: partial(GOOD) });
  assert.equal(final.phase, 'done');
  assert.deepEqual(log, ['官网 0', '直连 0', '一号 0']);
  assert.deepEqual(calls.writes.map((item) => item.bytes), [GOOD]);
  assert.equal(calls.installs.length, 1);
  assert.equal(states.filter((state) => state.phase === 'downloading' && state.received === 0).length, 3);
  assert.equal(states.some((state) => state.phase === 'failed'), false);
});

test('拼接的内容不符时，提供过内容的最后一条单独再试一次', async () => {
  const lineList = lineListOf({ ...LINES_JSON, sources: [] });
  const { final, log, calls } = await runLines(
    { [SITE_URL]: partial(BAD, { only: 400, then: 'drop' }), [GITHUB_URL]: partial(GOOD) },
    { lineList },
  );
  assert.equal(final.phase, 'done');
  assert.deepEqual(log, ['官网 0', '直连 400', '直连 0']);
  assert.deepEqual(calls.writes.map((item) => item.bytes), [GOOD]);

  resetLineSpeeds();
  const broken = await runLines(
    { [SITE_URL]: partial(BAD, { only: 400, then: 'drop' }), [GITHUB_URL]: partial(BAD) },
    { lineList },
  );
  assert.equal(broken.final.phase, 'failed');
  assert.match(String(broken.final.error), /校验失败/);
  assert.deepEqual(broken.log, ['官网 0', '直连 400', '直连 0'], '不会无限重下');
});

test('每条线路的内容都不符时失败，不写盘', async () => {
  const bad = partial(BAD);
  const { final, log, calls } = await runLines({ [SITE_URL]: bad, [GITHUB_URL]: bad, [ONE_URL]: bad, [TWO_URL]: bad });
  assert.equal(final.phase, 'failed');
  assert.match(String(final.error), /校验失败/);
  assert.deepEqual(log, ['官网 0', '直连 0', '一号 0', '二号 0']);
  assert.deepEqual([calls.writes.length, calls.installs.length], [0, 0]);
});

test('安装包大于测速长度时先测速，用最快的线路下载', async () => {
  const content = sampleBytes(1024 * 1024);
  const { final, log, calls } = await runLines(
    { [SITE_URL]: status(404), [GITHUB_URL]: status(404), [ONE_URL]: status(404), [TWO_URL]: partial(content) },
    { content },
  );
  assert.equal(final.phase, 'done');
  assert.equal(log.length, 4 * 4 + 4);
  assert.deepEqual(log.slice(-4), [0, 1, 2, 3].map((index) => `二号 ${(index * content.length) / 4}`));
  assert.equal(digestOf(calls.writes[0]!.bytes), digestOf(content));
});

test('选定的线路失败时不换线，提示改回自动；自动时不提示', async () => {
  const reason = '更新来源返回 404';
  for (const [choice, url, name] of [
    [{ source: 'site', mirror: 'auto' }, SITE_URL, '官网 0'],
    [github('direct'), GITHUB_URL, '直连 0'],
    [github('two.example.com'), TWO_URL, '二号 0'],
  ] as const) {
    const { final, log } = await runLines({ [url]: status(404) }, { choice });
    assert.equal(final.error, updateTaskCopy.tryAuto(reason), name);
    assert.deepEqual(log, [name]);
  }
  const custom = `https://mirror.example.com/${GITHUB_URL}`;
  assert.equal((await runLines({ [custom]: partial(GOOD) }, { choice: github('https://mirror.example.com') })).final.phase, 'done');

  resetLineSpeeds();
  const down = status(404);
  const auto = await runLines({ [SITE_URL]: down, [GITHUB_URL]: down, [ONE_URL]: down, [TWO_URL]: down });
  assert.equal(auto.final.phase, 'failed');
  assert.match(String(auto.final.error), /^官网：更新来源返回 404；GitHub：/);
  assert.doesNotMatch(String(auto.final.error), /改回自动/);
});

test('所选镜像已停用时直接报错，不下载', async () => {
  const { final, log } = await runLines({}, { choice: github('gone.example.com') });
  assert.equal(final.phase, 'failed');
  assert.equal(final.error, updateTaskCopy.lineMissing);
  assert.deepEqual(log, []);
});

test('开发版没有官网地址：来源选了官网也从 GitHub 下，失败能换镜像', async () => {
  const { final, log } = await runLines(
    { [GITHUB_URL]: status(404), [ONE_URL]: partial(GOOD) },
    { dev: true, choice: { source: 'site', mirror: 'direct' } },
  );
  assert.equal(final.phase, 'done');
  assert.deepEqual(log, ['直连 0', '一号 0']);
});

test('缺省读应用当前的设置，需要镜像时才向官网要清单', async () => {
  const routes = {
    [LINE_LIST_URL]: () => new Response(JSON.stringify({ ...LINES_JSON, version: 99 })),
    [SITE_URL]: partial(GOOD),
    [TWO_URL]: partial(GOOD),
  };
  setDownloadChoice(github('two.example.com'));
  assert.deepEqual((await runLines(routes, { run: runWithDefaults })).log, ['清单', '二号 0']);
  resetLineList();
  setDownloadChoice({ source: 'site', mirror: 'auto' });
  assert.deepEqual((await runLines(routes, { run: runWithDefaults })).log, ['官网 0']);
});

test('取不到校验值时不下载', async () => {
  const plan = planUpdateDownload(
    manifestWith({ windows: { url: GITHUB_URL, siteUrl: SITE_URL, name: WINDOWS_ASSET.name, size: GOOD.length } }),
    'windows',
  );
  const broken = fakeHost().host;
  broken.readChecksum = async () => { throw new Error('校验文件不可达'); };
  for (const [host, reason] of [[fakeHost({ checksum: null }).host, updateTaskCopy.noChecksum], [broken, '校验文件不可达']] as const) {
    const { final, log, calls } = await runLines({}, { plan, host });
    assert.equal(final.phase, 'failed');
    assert.equal(final.error, reason);
    assert.deepEqual(log, []);
    assert.equal(calls.writes.length, 0);
  }
});

test('下载中或测速中取消：回到 idle，不换线、不写盘', async () => {
  for (const content of [GOOD, sampleBytes(1024 * 1024)]) {
    const controller = new AbortController();
    const respond: Responder = async (request) => {
      controller.abort();
      await settle(2);
      return partial(content as Uint8Array<ArrayBuffer>)(request);
    };
    const { final, log, calls } = await runLines(
      { [SITE_URL]: respond, [GITHUB_URL]: respond, [ONE_URL]: respond, [TWO_URL]: respond },
      { content, signal: controller.signal },
    );
    assert.equal(final.phase, 'idle');
    assert.equal(log.length, content === GOOD ? 1 : 16, '取消后不再发请求');
    assert.equal(calls.writes.length, 0);
  }
});

test('prepareUpdateDownload：校验后写盘但不安装，同样会换线', async () => {
  const { final, log, calls } = await runLines(
    { [SITE_URL]: partial(BAD), [GITHUB_URL]: whole(GOOD), [ONE_URL]: partial(GOOD) },
    { run: (options) => prepareUpdateDownload({ choice: AUTO_CHOICE, lineList: LINE_LIST, ...options }) },
  );
  assert.equal(final.phase, 'done');
  assert.equal(final.message, updateTaskCopy.installerReady);
  assert.equal(final.digest, digestOf(GOOD));
  assert.deepEqual(log, ['官网 0', '直连 0', '一号 0']);
  assert.equal(calls.writes.length, 1);
  assert.equal(calls.installs.length, 0);
});

// —— 状态机 ——

test('状态机只接受合法转移', () => {
  const started = reduceUpdateState(INITIAL_UPDATE_STATE, { type: 'start' });
  assert.equal(started.phase, 'downloading');
  assert.equal(isUpdateBusy(started.phase), true);

  const verifying = reduceUpdateState(started, { type: 'verify' });
  assert.equal(verifying.phase, 'verifying');
  const installing = reduceUpdateState(verifying, { type: 'install' });
  assert.equal(installing.phase, 'installing');
  const done = reduceUpdateState(installing, { type: 'done', message: updateTaskCopy.installerLaunched });
  assert.equal(done.phase, 'done');
  assert.equal(isUpdateBusy(done.phase), false);

  assert.deepEqual(reduceUpdateState(INITIAL_UPDATE_STATE, { type: 'progress', received: 1, total: 2 }), INITIAL_UPDATE_STATE);
  assert.deepEqual(reduceUpdateState(INITIAL_UPDATE_STATE, { type: 'install' }), INITIAL_UPDATE_STATE);
  assert.deepEqual(reduceUpdateState(done, { type: 'fail', error: 'x' }), done, '已完成后不再接受失败');

  const failed = reduceUpdateState(started, { type: 'fail', error: '网络中断' });
  assert.equal(failed.phase, 'failed');
  assert.equal(failed.error, '网络中断');

  const cancelled = reduceUpdateState(verifying, { type: 'cancel' });
  assert.equal(cancelled.phase, 'idle');
  assert.equal(cancelled.message, '已取消下载');

  assert.equal(reduceUpdateState(started, { type: 'check' }).phase, 'downloading', '进行中不再进入 checking');
  assert.equal(reduceUpdateState(INITIAL_UPDATE_STATE, { type: 'check' }).phase, 'checking');
  assert.equal(reduceUpdateState(started, { type: 'reset' }).phase, 'idle');
});

test('状态机 restart：下载或校验中从头开始，其它阶段不变', () => {
  const started = reduceUpdateState(INITIAL_UPDATE_STATE, { type: 'start' });
  const halfway = reduceUpdateState(started, { type: 'progress', received: 6, total: 12 });
  assert.equal(halfway.received, 6);
  const verifying = reduceUpdateState(halfway, { type: 'verify' });
  assert.deepEqual(reduceUpdateState(halfway, { type: 'restart' }), started, '进度清零');
  assert.deepEqual(reduceUpdateState(verifying, { type: 'restart' }), started);

  const installing = reduceUpdateState(verifying, { type: 'install' });
  const failed = reduceUpdateState(started, { type: 'fail', error: 'x' });
  const done = reduceUpdateState(installing, { type: 'done', message: updateTaskCopy.installerLaunched });
  for (const state of [INITIAL_UPDATE_STATE, installing, failed, done]) {
    assert.deepEqual(reduceUpdateState(state, { type: 'restart' }), state, state.phase);
  }
});

test('路径拼接与进度文案', () => {
  assert.equal(joinPath('C:\\Users\\me\\AppData\\Local\\DawnTick', 'a.exe'), 'C:\\Users\\me\\AppData\\Local\\DawnTick\\a.exe');
  assert.equal(joinPath('/data/user/0/app/cache/', 'a.apk'), '/data/user/0/app/cache/a.apk');

  const downloading = { ...INITIAL_UPDATE_STATE, phase: 'downloading' as const, received: 1536, total: 2048, progress: 0.75 };
  assert.equal(formatDownloadProgress(downloading), '已下载 1.5 KB / 2.0 KB（75%）');
  const unknown = { ...INITIAL_UPDATE_STATE, phase: 'downloading' as const, received: 10 };
  assert.equal(formatDownloadProgress(unknown), '已下载 10 B');
  assert.equal(formatDownloadProgress({ ...INITIAL_UPDATE_STATE, phase: 'verifying', message: '正在校验安装包…' }), '正在校验安装包…');
});

// —— 下载地址不带扩展名时，扩展名按发布里的原始文件名判断 ——

const BARE_WINDOWS_ASSET = {
  url: 'https://example.com/download/asset-1',
  name: 'DawnTick-0.5.0-release-windows-x64-setup.exe',
  size: 12,
};
const BARE_PORTABLE_ASSET = {
  url: 'https://example.com/download/asset-2',
  name: 'DawnTick-0.5.0-release-windows-x64-portable.zip',
  size: 14,
};
const BARE_ANDROID_ASSET = {
  url: 'https://example.com/download/asset-3',
  name: 'DawnTick-0.5.0-release-android.apk',
  size: 9,
};

test('下载地址不以 .exe 结尾时按资产名判定安装包', () => {
  const plan = planUpdateDownload(manifestWith({ windows: BARE_WINDOWS_ASSET }), 'windows');
  assert.equal(plan.kind, 'download');
  if (plan.kind !== 'download') return;
  assert.equal(plan.target.url, BARE_WINDOWS_ASSET.url, '下载仍用清单里的绝对地址');
  assert.equal(plan.target.fileName, 'DawnTick-update.exe');
  assert.equal(plan.target.assetName, BARE_WINDOWS_ASSET.name, 'SHA256SUMS.txt 仍按资产原名匹配');

  const portable = planUpdateDownload(
    manifestWith({ windowsPortable: BARE_PORTABLE_ASSET }),
    'windows',
    'portable',
  );
  assert.equal(portable.kind, 'download');
  if (portable.kind === 'download') {
    assert.equal(portable.target.kind, 'portable');
    assert.equal(portable.target.fileName, 'DawnTick-update.zip');
    assert.equal(portable.target.assetName, BARE_PORTABLE_ASSET.name);
  }

  const android = planUpdateDownload(manifestWith({ android: BARE_ANDROID_ASSET }), 'android');
  assert.equal(android.kind, 'download');
  if (android.kind === 'download') assert.equal(android.target.fileName, 'DawnTick-update.apk');
});

test('资产名与扩展名不符时仍按资产名判定，不把 zip 当安装包', () => {
  const notInstaller = planUpdateDownload(
    manifestWith({ windows: { url: 'https://example.com/x/asset-1', name: 'DawnTick-0.5.0-release-windows-x64-portable.zip' } }),
    'windows',
  );
  assert.equal(notInstaller.kind, 'unavailable');
  if (notInstaller.kind === 'unavailable') assert.match(notInstaller.reason, /不是安装包/);

  // 没有 name 时退回地址判扩展名（旧清单/version.json 直连清单）
  assert.equal(installerFileName('windows', 'https://x/DawnTick-0.5.0-release-windows-x64-setup.exe'), 'DawnTick-update.exe');
  assert.equal(installerFileName('windows', 'https://example.com/x/asset-1', BARE_WINDOWS_ASSET.name), 'DawnTick-update.exe');
  assert.equal(portableFileName('https://example.com/x/asset-2', BARE_PORTABLE_ASSET.name), 'DawnTick-update.zip');
  assert.equal(portableFileName('https://example.com/x/asset-2'), null);
});

test('C1 安装包暂存句柄可持久化并原样还原', async () => {
  const { stagedHandle, parseStagedHandle } = await import('../src/lib/update-install.ts');
  const handle = stagedHandle('DawnTick-0.7.0-release-windows-x64-setup.exe', 'a'.repeat(64));
  assert.deepEqual(parseStagedHandle(handle), {
    name: 'DawnTick-0.7.0-release-windows-x64-setup.exe',
    sha256: 'a'.repeat(64),
  });
  assert.equal(parseStagedHandle(String.raw`C:\Users\me\AppData\Local\Temp\setup.exe`), null, '旧的任意路径不再接受');
});
