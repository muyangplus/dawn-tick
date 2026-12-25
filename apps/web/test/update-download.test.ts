import test from 'node:test';
import assert from 'node:assert/strict';
import { updateTaskCopy } from '../src/copy/update-task.ts';
import { setAndroidAbiForTests } from '../src/lib/android-abi.ts';
import { createHash } from 'node:crypto';
import type { UpdateManifest } from '../src/update.ts';
import {
  INITIAL_UPDATE_STATE,
  digestMatches,
  downloadBytes,
  formatDownloadProgress,
  installerFileName,
  isUpdateBusy,
  parseChecksums,
  parseSha256,
  planUpdateDownload,
  portableFileName,
  reduceUpdateState,
  runUpdateDownload,
  sha256Hex,
  type UpdateDownloadHost,
  type UpdateDownloadState,
} from '../src/lib/update-download.ts';
import { createUpdateHost, joinPath } from '../src/lib/update-install.ts';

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
    manifestWith({ windows: WINDOWS_ASSET, windowsPortable: WINDOWS_PORTABLE_ASSET }),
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
    manifestWith({ windowsPortable: WINDOWS_PORTABLE_ASSET }),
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
  const bytes = bytesOf('tampered');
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

test('网络失败给可读原因，状态可重试（failed → start）', async () => {
  const { host } = fakeHost();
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

test('流式下载中取消：已接收的数据不再继续，抛出可读取消原因', async () => {
  const controller = new AbortController();
  const first = bytesOf('partial');
  const stream = new ReadableStream<Uint8Array>({
    start(streamController) {
      streamController.enqueue(first);
      // 取消时关流：正卡在 read() 上的下载立刻结束
      controller.signal.addEventListener('abort', () => streamController.close(), { once: true });
    },
  });
  const response = { ok: true, status: 200, headers: new Headers(), body: stream } as unknown as Response;

  const pending = downloadBytes({
    url: 'https://example.com/a.bin',
    signal: controller.signal,
    fetchImpl: async () => response,
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();

  await assert.rejects(pending, /已取消下载/);
});

// —— GitHub 镜像：先走镜像，不可信时整包改从原始地址下载 ——

const GOOD = bytesOf('hello update');
const BAD = bytesOf('evil  update');
const MIRRORED_ASSET = {
  ...WINDOWS_ASSET,
  mirrorUrl: `https://mirror.example.com/${WINDOWS_ASSET.url}`,
  sha256: digestOf(GOOD),
};

/** 分别给镜像与原始地址指定应答，并记录请求顺序。 */
function mirrorFetch(
  mirror: (init: RequestInit | undefined) => Response | Promise<Response>,
  origin: (init: RequestInit | undefined) => Response | Promise<Response>,
): { fetchImpl: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    return url === MIRRORED_ASSET.mirrorUrl ? mirror(init) : origin(init);
  }) as unknown as typeof fetch;
  return { fetchImpl, urls };
}

test('镜像下载校验通过时不请求原始地址', async () => {
  const { host, calls } = fakeHost();
  const { fetchImpl, urls } = mirrorFetch(() => streamResponse([GOOD]), () => assert.fail('不应请求原始地址'));
  const final = await runUpdateDownload({
    plan: planUpdateDownload(manifestWith({ windows: MIRRORED_ASSET }), 'windows'),
    host,
    fetchImpl,
  });
  assert.equal(final.phase, 'done');
  assert.deepEqual(urls, [MIRRORED_ASSET.mirrorUrl]);
  assert.deepEqual(calls.writes.map((item) => item.bytes), [GOOD]);
});

test('镜像包校验不符或下载失败时从原始地址重下，只写入正确内容', async () => {
  const cases: Array<[name: string, mirror: () => Response | Promise<Response>]> = [
    ['内容被改', () => streamResponse([BAD])],
    ['内容不全', () => streamResponse([GOOD.slice(0, 6)])],
    ['返回网页', () => streamResponse([bytesOf('<html></html>')])],
    ['HTTP 错误', () => new Response(null, { status: 502 })],
    ['断网', () => Promise.reject(new Error('offline'))],
  ];
  for (const [name, mirror] of cases) {
    const { host, calls } = fakeHost();
    const { fetchImpl, urls } = mirrorFetch(mirror, () => streamResponse([GOOD]));
    const states: UpdateDownloadState[] = [];
    const final = await runUpdateDownload({
      plan: planUpdateDownload(manifestWith({ windows: MIRRORED_ASSET }), 'windows'),
      host,
      fetchImpl,
      onState: (state) => states.push(state),
    });
    assert.equal(final.phase, 'done', name);
    assert.deepEqual(urls, [MIRRORED_ASSET.mirrorUrl, MIRRORED_ASSET.url], name);
    assert.deepEqual(calls.writes.map((item) => item.bytes), [GOOD], name);
    assert.equal(calls.installs.length, 1, name);
    assert.equal(states.some((state) => state.phase === 'failed'), false, name);
    const restarts = states.filter((state) => state.phase === 'downloading' && state.received === 0);
    assert.equal(restarts.length, 2, `${name}：改直连时进度清零`);
  }
});

test('分片下载时镜像只坏一片，也从原始地址重下整个文件', async () => {
  const size = 1024 * 1024;
  const content = new Uint8Array(size).fill(7);
  const asset = { ...MIRRORED_ASSET, size, sha256: digestOf(content) };
  const originRanges: Array<[start: number, end: number]> = [];
  const rangeOf = (init: RequestInit | undefined): [number, number] => {
    const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '');
    assert.ok(match !== null, '应当分片请求');
    return [Number(match[1]), Number(match[2])];
  };
  const partial = (bytes: Uint8Array<ArrayBuffer>): Response => new Response(bytes, { status: 206 });
  const { host, calls } = fakeHost();
  const { fetchImpl } = mirrorFetch(
    (init) => {
      const [start, end] = rangeOf(init);
      const part = content.slice(start, end + 1);
      if (start === 0) part[0] = 0;
      return partial(part);
    },
    (init) => {
      const [start, end] = rangeOf(init);
      originRanges.push([start, end]);
      return partial(content.slice(start, end + 1));
    },
  );
  const final = await runUpdateDownload({
    plan: planUpdateDownload(manifestWith({ windows: asset }), 'windows'),
    host,
    fetchImpl,
  });
  assert.equal(final.phase, 'done');
  assert.equal(originRanges.reduce((sum, [start, end]) => sum + end - start + 1, 0), size);
  assert.equal(calls.writes.length, 1);
  assert.equal(digestOf(calls.writes[0]!.bytes), asset.sha256);
});

test('清单没有摘要时先从原始地址取校验文件，再走镜像', async () => {
  const { sha256: _sha256, ...asset } = MIRRORED_ASSET;
  const { host, calls } = fakeHost({ checksum: `${digestOf(GOOD)}  ${WINDOWS_ASSET.name}\n` });
  const { fetchImpl, urls } = mirrorFetch(() => streamResponse([BAD]), () => streamResponse([GOOD]));
  const final = await runUpdateDownload({
    plan: planUpdateDownload(manifestWith({ windows: asset }), 'windows'),
    host,
    fetchImpl,
  });
  assert.equal(final.phase, 'done');
  assert.deepEqual(calls.checksumUrls, [CHECKSUMS_URL]);
  assert.deepEqual(urls, [MIRRORED_ASSET.mirrorUrl, MIRRORED_ASSET.url]);
  assert.deepEqual(calls.writes.map((item) => item.bytes), [GOOD]);
});

test('配置镜像而取不到校验值时不下载', async () => {
  const { sha256: _sha256, ...asset } = MIRRORED_ASSET;
  const plan = planUpdateDownload(manifestWith({ windows: asset }), 'windows');
  const missing = fakeHost({ checksum: null });
  const broken = fakeHost();
  broken.host.readChecksum = async () => {
    throw new Error('校验文件不可达');
  };
  for (const [{ host, calls }, reason] of [
    [missing, updateTaskCopy.noChecksum],
    [broken, '校验文件不可达'],
  ] as const) {
    const { fetchImpl, urls } = mirrorFetch(() => streamResponse([GOOD]), () => streamResponse([GOOD]));
    const final = await runUpdateDownload({ plan, host, fetchImpl });
    assert.equal(final.phase, 'failed');
    assert.ok(final.error?.includes(reason), final.error ?? '(无)');
    assert.deepEqual(urls, []);
    assert.equal(calls.writes.length, 0);
  }
});

test('镜像下载中取消：回到 idle，不再请求原始地址', async () => {
  const controller = new AbortController();
  const { host, calls } = fakeHost();
  const { fetchImpl, urls } = mirrorFetch(
    (init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        setImmediate(() => controller.abort());
      }),
    () => streamResponse([GOOD]),
  );
  const final = await runUpdateDownload({
    plan: planUpdateDownload(manifestWith({ windows: MIRRORED_ASSET }), 'windows'),
    host,
    signal: controller.signal,
    fetchImpl,
  });
  assert.equal(final.phase, 'idle');
  assert.deepEqual(urls, [MIRRORED_ASSET.mirrorUrl]);
  assert.equal(calls.writes.length, 0);
});

test('镜像与原始地址的内容都不符时失败，不写盘', async () => {
  const { host, calls } = fakeHost();
  const { fetchImpl, urls } = mirrorFetch(() => streamResponse([BAD]), () => streamResponse([BAD]));
  const final = await runUpdateDownload({
    plan: planUpdateDownload(manifestWith({ windows: MIRRORED_ASSET }), 'windows'),
    host,
    fetchImpl,
  });
  assert.equal(final.phase, 'failed');
  assert.match(String(final.error), /校验/);
  assert.deepEqual(urls, [MIRRORED_ASSET.mirrorUrl, MIRRORED_ASSET.url]);
  assert.equal(calls.writes.length, 0);
  assert.equal(calls.installs.length, 0);
});

// —— 官网：先走官网，失败或校验不符时换镜像，再换 GitHub ——

const SITE_ASSET = { ...MIRRORED_ASSET, siteUrl: `https://www.muyangplus.top/dl/dawn-tick/release/${WINDOWS_ASSET.name}` };
const CHUNKED_SIZE = 1024 * 1024;
const CHUNKED = new Uint8Array(CHUNKED_SIZE).map((_byte, index) => index % 251);
const CHUNKED_ASSET = { ...SITE_ASSET, size: CHUNKED_SIZE, sha256: digestOf(CHUNKED) };

type RouteName = '官网' | '镜像' | 'GitHub';
type Responder = (init: RequestInit | undefined) => Response | Promise<Response>;

/** 按线路应答，记录每条请求走的线路与 Range。 */
function routeFetch(routes: Partial<Record<RouteName, Responder>>): {
  fetchImpl: typeof fetch;
  requests: Array<{ route: RouteName; range: string | null }>;
  order: () => RouteName[];
} {
  const requests: Array<{ route: RouteName; range: string | null }> = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const route: RouteName = url === SITE_ASSET.siteUrl ? '官网' : url === SITE_ASSET.mirrorUrl ? '镜像' : 'GitHub';
    if (route === 'GitHub') assert.equal(url, SITE_ASSET.url);
    requests.push({ route, range: new Headers(init?.headers).get('range') });
    const respond = routes[route];
    if (respond === undefined) assert.fail(`不应请求${route}`);
    return respond(init);
  }) as unknown as typeof fetch;
  return { fetchImpl, requests, order: () => [...new Set(requests.map((item) => item.route))] };
}

/** 按 Range 给出 CHUNKED 的一段。 */
function partOf(init: RequestInit | undefined): Response {
  const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '');
  assert.ok(match !== null, '应当分片请求');
  return new Response(CHUNKED.slice(Number(match[1]), Number(match[2]) + 1), { status: 206 });
}

function runSiteDownload(
  fetchImpl: typeof fetch,
  host: UpdateDownloadHost,
  extra: { asset?: typeof SITE_ASSET; signal?: AbortSignal; onState?: (state: UpdateDownloadState) => void } = {},
): Promise<UpdateDownloadState> {
  const { asset = SITE_ASSET, ...rest } = extra;
  return runUpdateDownload({ plan: planUpdateDownload(manifestWith({ windows: asset }), 'windows'), host, fetchImpl, ...rest });
}

test('官网下载校验通过时不请求镜像和 GitHub', async () => {
  const { host, calls } = fakeHost();
  const { fetchImpl, order } = routeFetch({ 官网: () => streamResponse([GOOD]) });
  assert.equal((await runSiteDownload(fetchImpl, host)).phase, 'done');
  assert.deepEqual(order(), ['官网']);
  assert.deepEqual(calls.writes.map((item) => item.bytes), [GOOD]);
});

test('官网校验不符换镜像，镜像也不符换 GitHub，每次进度从头开始', async () => {
  const { host, calls } = fakeHost();
  const { fetchImpl, requests } = routeFetch({
    官网: () => streamResponse([BAD]),
    镜像: () => streamResponse([BAD]),
    GitHub: () => streamResponse([GOOD]),
  });
  const states: UpdateDownloadState[] = [];
  const final = await runSiteDownload(fetchImpl, host, { onState: (state) => states.push(state) });
  assert.equal(final.phase, 'done');
  assert.deepEqual(requests.map((item) => item.route), ['官网', '镜像', 'GitHub']);
  assert.deepEqual(calls.writes.map((item) => item.bytes), [GOOD]);
  assert.equal(states.filter((state) => state.phase === 'downloading' && state.received === 0).length, 3);
  assert.equal(states.some((state) => state.phase === 'failed'), false);
});

test('没有镜像时官网失败直接换 GitHub；三条线路都不符时失败且不写盘', async () => {
  const { mirrorUrl: _mirrorUrl, ...noMirror } = SITE_ASSET;
  const direct = routeFetch({ 官网: () => streamResponse([BAD]), GitHub: () => streamResponse([GOOD]) });
  const plan = planUpdateDownload(manifestWith({ windows: noMirror }), 'windows');
  const recovered = await runUpdateDownload({ plan, host: fakeHost().host, fetchImpl: direct.fetchImpl });
  assert.equal(recovered.phase, 'done');
  assert.deepEqual(direct.order(), ['官网', 'GitHub']);

  const bad = (): Response => streamResponse([BAD]);
  const { host, calls } = fakeHost();
  const failed = await runSiteDownload(routeFetch({ 官网: bad, 镜像: bad, GitHub: bad }).fetchImpl, host);
  assert.equal(failed.phase, 'failed');
  assert.match(String(failed.error), /校验/);
  assert.equal(calls.writes.length, 0);
});

test('官网 4 片一起开始，不先用第一片探测', async () => {
  const { host, calls } = fakeHost();
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { fetchImpl, requests } = routeFetch({
    官网: async (init) => {
      if (requests.length === 4) release();
      // 少于 4 片同时在途时这里不会放行
      await gate;
      return partOf(init);
    },
  });
  assert.equal((await runSiteDownload(fetchImpl, host, { asset: CHUNKED_ASSET })).phase, 'done');
  assert.equal(requests.length, 4);
  assert.equal(new Set(requests.map((item) => item.range)).size, 4);
  assert.equal(digestOf(calls.writes[0]!.bytes), CHUNKED_ASSET.sha256);
});

test('官网返回 429 或中途断开时不重试官网，中止其余分片后换线路', async () => {
  const broken = (): Response =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(1024));
        },
        pull(controller) {
          controller.error(new Error('connection reset'));
        },
      }),
      { status: 206 },
    );
  for (const [name, fail] of [
    ['429', () => new Response(null, { status: 429 })],
    ['中途断开', broken],
  ] as const) {
    const { host, calls } = fakeHost();
    let aborted = 0;
    const { fetchImpl, requests, order } = routeFetch({
      官网: (init) => {
        if (new Headers(init?.headers).get('range')?.startsWith('bytes=0-') === true) return fail();
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted += 1;
            reject(new Error('aborted'));
          }, { once: true });
        });
      },
      镜像: partOf,
    });
    const final = await runSiteDownload(fetchImpl, host, { asset: CHUNKED_ASSET });
    assert.equal(final.phase, 'done', name);
    assert.deepEqual(order(), ['官网', '镜像'], name);
    assert.equal(requests.filter((item) => item.route === '官网').length, 4, `${name}：每片只请求一次`);
    assert.equal(aborted, 3, `${name}：其余三片都中止`);
    assert.equal(digestOf(calls.writes[0]!.bytes), CHUNKED_ASSET.sha256, name);
  }
});

test('官网下载中取消：回到 idle，不再换线路', async () => {
  const controller = new AbortController();
  const { host, calls } = fakeHost();
  const { fetchImpl, order } = routeFetch({
    官网: (init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        setImmediate(() => controller.abort());
      }),
  });
  const final = await runSiteDownload(fetchImpl, host, { asset: CHUNKED_ASSET, signal: controller.signal });
  assert.equal(final.phase, 'idle');
  assert.deepEqual(order(), ['官网']);
  assert.equal(calls.writes.length, 0);
});

test('官网下载前必须先有校验值', async () => {
  const { sha256: _sha256, ...asset } = SITE_ASSET;
  const { host } = fakeHost({ checksum: null });
  const { fetchImpl, requests } = routeFetch({});
  const final = await runUpdateDownload({
    plan: planUpdateDownload(manifestWith({ windows: asset }), 'windows'),
    host,
    fetchImpl,
  });
  assert.equal(final.phase, 'failed');
  assert.ok(final.error?.includes(updateTaskCopy.noChecksum), final.error ?? '(无)');
  assert.deepEqual(requests, []);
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
