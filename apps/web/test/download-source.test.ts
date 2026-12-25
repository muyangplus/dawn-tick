import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSETS_REPO,
  DOWNLOAD_SOURCES,
  DOWNLOAD_SOURCE_LABEL,
  GITHUB,
  SITE_DOWNLOADS,
  assetsFileUrl,
  assetsSignedVersionUrl,
  assetsVersionUrl,
  presetContentsUrl,
  presetSnapshotUrl,
  presetVersionUrl,
  releaseApiUrl,
  releaseFileUrl,
  releasesApiUrl,
  sourceForFeed,
} from '../src/lib/download-source.ts';
import {
  describeProbe,
  describeSourceLine,
  manualResolution,
  resetDownloadSourceCache,
  resolveDownloadSource,
} from '../src/lib/download-selection.ts';
import {
  PROBE_ASSET_BYTES,
  PROBE_TIMEOUT_MS,
  SITE_PROBE_BYTES,
  pickProbeFile,
  probeAssetChunk,
  probeSource,
} from '../src/lib/download-probe.ts';
import { createSigningKey } from './kit/signing.ts';

const key = createSigningKey();
const PUBLIC_KEYS = [key.publicKey];
const SITE_VERSION = assetsSignedVersionUrl('site', 'release');
const GITHUB_VERSION = assetsVersionUrl('github', 'release');
const PORTABLE = 'DawnTick-0.6.5-release-windows-x64-portable.zip';
const SITE_PORTABLE = assetsFileUrl('site', 'release', PORTABLE);
const GITHUB_PORTABLE = assetsFileUrl('github', 'release', PORTABLE);

function response(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

/** version.json v2：只放便携包，探测用它做 256KB 测速。 */
function versionJson(channel: 'dev' | 'beta' | 'release', version = '0.6.5'): Record<string, unknown> {
  return {
    schema: 2,
    channel,
    version,
    tag: `v${version}`,
    commit: 'abcdef1',
    releasedAt: 1_760_000_000_000,
    notes: `渠道 ${channel} · 提交 abcdef1`,
    files: {
      windowsSetup: {
        name: `DawnTick-${version}-${channel}-windows-x64-setup.exe`,
        size: 100,
        sha256: 'a'.repeat(64),
      },
      windowsPortable: { name: `DawnTick-${version}-${channel}-windows-x64-portable.zip`, size: 90, sha256: 'b'.repeat(64) },
    },
    checksums: 'SHA256SUMS.txt',
  };
}

const sleep = async (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

interface StubOptions {
  /** 每条请求的耗时（毫秒） */
  delay?: (url: string) => number;
  /** 返回 Response；抛错表示不可达；`'hang'` 表示永不返回 */
  respond: (url: string) => Response | 'throw' | 'hang';
}

/** 记录请求并按地址给不同延迟：用来构造可比较的探测耗时。 */
function stubFetch(options: StubOptions): { fetchImpl: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const impl = async (input: unknown): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    await sleep(options.delay?.(url) ?? 0);
    const result = options.respond(url);
    if (result === 'throw') throw new Error('offline');
    if (result === 'hang') return new Promise<Response>(() => {});
    return result;
  };
  return { fetchImpl: impl as unknown as typeof fetch, calls };
}

/** 两个源都能取到清单与便携包，官网的清单带签名。 */
function healthyResponses(url: string): Response | 'throw' {
  if (url === SITE_VERSION) return response(key.sign(versionJson('release')));
  if (url === GITHUB_VERSION) return response(versionJson('release'));
  if (url === SITE_PORTABLE || url === GITHUB_PORTABLE) return streamResponse(512 * 1024);
  return response({}, false, 404);
}

test('地址表：官网与 GitHub 的发布、预设地址', () => {
  assert.deepEqual([...DOWNLOAD_SOURCES], ['site', 'github']);
  assert.equal(SITE_DOWNLOADS, 'https://www.muyangplus.top/dl/dawn-tick');
  assert.equal(GITHUB.repo, 'muyangplus/dawn-tick');
  assert.equal(GITHUB.presets, 'muyangplus/dawn-tick-presets');
  assert.equal(ASSETS_REPO, 'muyangplus/dawn-tick-assets');
  assert.equal(releasesApiUrl(), 'https://api.github.com/repos/muyangplus/dawn-tick/releases?per_page=30');
  assert.equal(releaseApiUrl('dev'), 'https://api.github.com/repos/muyangplus/dawn-tick/releases/tags/dev-latest');
  assert.equal(releaseApiUrl('release'), 'https://api.github.com/repos/muyangplus/dawn-tick/releases/latest');
  assert.equal(releaseApiUrl('beta'), releasesApiUrl());
  assert.equal(
    releaseFileUrl('v0.7.0-beta.1', 'a b.zip'),
    'https://github.com/muyangplus/dawn-tick/releases/download/v0.7.0-beta.1/a%20b.zip',
  );

  assert.equal(presetVersionUrl('github'), 'https://raw.githubusercontent.com/muyangplus/dawn-tick-presets/main/version.json');
  assert.equal(presetVersionUrl('site'), 'https://www.muyangplus.top/dl/dawn-tick/presets/version.json');
  assert.equal(
    presetSnapshotUrl('site', '0.2.0'),
    'https://www.muyangplus.top/dl/dawn-tick/presets/snapshot/presets-0.2.0.json',
  );
  assert.equal(
    presetContentsUrl('version.json'),
    'https://api.github.com/repos/muyangplus/dawn-tick-presets/contents/version.json',
  );
});

test('sourceForFeed：开发版只有 GitHub，其余渠道按选择', () => {
  assert.equal(sourceForFeed('site', 'dev'), 'github');
  assert.equal(sourceForFeed('github', 'dev'), 'github');
  for (const feed of ['beta', 'release'] as const) {
    assert.equal(sourceForFeed('site', feed), 'site');
    assert.equal(sourceForFeed('github', feed), 'github');
  }
});

test('assets 地址拼接：渠道分支 + raw 基地址，文件名按 URL 编码', () => {
  assert.equal(
    assetsVersionUrl('github', 'beta'),
    'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/beta/version.json',
  );
  assert.equal(
    assetsSignedVersionUrl('site', 'release'),
    'https://www.muyangplus.top/dl/dawn-tick/release/version.signed.json',
  );
  assert.equal(
    assetsFileUrl('site', 'beta', 'DawnTick-0.6.6-beta-android.apk'),
    'https://www.muyangplus.top/dl/dawn-tick/beta/DawnTick-0.6.6-beta-android.apk',
  );
  assert.equal(
    assetsFileUrl('github', 'release', 'SHA256SUMS.txt'),
    'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/release/SHA256SUMS.txt',
  );
  assert.throws(() => assetsFileUrl('github', 'release', '  '), /文件名为空/);
  // 三个渠道各一条分支：dev→dev、beta→beta、release→release
  for (const feed of ['dev', 'beta', 'release'] as const) {
    assert.match(assetsVersionUrl('github', feed), new RegExp(`/dawn-tick-assets/${feed}/version\\.json$`));
  }
});

const isSite = (url: string): boolean => url.startsWith(`${SITE_DOWNLOADS}/`);

test('自动检测：官网可用就用官网，比 GitHub 慢也一样', async () => {
  resetDownloadSourceCache();
  // 延迟差拉大，避免并行测试文件时定时器抖动影响「谁更快」
  const stub = stubFetch({ delay: (url) => (isSite(url) ? 80 : 0), respond: healthyResponses });
  const resolved = await resolveDownloadSource('auto', stub.fetchImpl, { publicKeys: PUBLIC_KEYS });
  assert.equal(resolved.source, 'site');
  assert.equal(resolved.reason, 'preferred');
  assert.deepEqual(resolved.probes.map((probe) => [probe.source, probe.ok]), [['site', true], ['github', true]]);
  const [site, github] = resolved.probes;
  assert.ok(site!.latencyMs > github!.latencyMs, `官网 ${site!.latencyMs}ms / GitHub ${github!.latencyMs}ms`);
  assert.equal(site!.kind, 'asset');
});

test('自动检测：GitHub 不可达时仍是官网', async () => {
  resetDownloadSourceCache();
  const stub = stubFetch({ respond: (url) => (isSite(url) ? healthyResponses(url) : 'throw') });
  const resolved = await resolveDownloadSource('auto', stub.fetchImpl, { publicKeys: PUBLIC_KEYS });
  assert.equal(resolved.source, 'site');
  assert.equal(resolved.probes.find((probe) => probe.source === 'github')?.ok, false);
});

test('自动检测：官网取不到清单、验签不过或下载不了时选 GitHub', async () => {
  const other = createSigningKey();
  const cases: Array<[name: string, respond: (url: string) => Response | 'throw' | 'hang']> = [
    ['断网', () => 'throw'],
    ['超时', () => 'hang'],
    ['404', () => response({}, false, 404)],
    ['429', () => response({}, false, 429)],
    ['签名不符', (url) => (url === SITE_VERSION ? response(other.sign(versionJson('release'))) : healthyResponses(url))],
    ['没有签名', (url) => (url === SITE_VERSION ? response(versionJson('release')) : healthyResponses(url))],
    ['安装包 429', (url) => (url === SITE_PORTABLE ? response({}, false, 429) : healthyResponses(url))],
  ];
  for (const [name, respond] of cases) {
    resetDownloadSourceCache();
    const stub = stubFetch({ respond: (url) => (isSite(url) ? respond(url) : healthyResponses(url)) });
    const resolved = await resolveDownloadSource('auto', stub.fetchImpl, { publicKeys: PUBLIC_KEYS, timeoutMs: 300 });
    assert.equal(resolved.source, 'github', name);
    assert.equal(resolved.reason, 'fallback', name);
    const site = resolved.probes.find((probe) => probe.source === 'site');
    assert.equal(site?.ok, false, name);
    assert.equal(site?.degraded, false, name);
    assert.equal(stub.calls.includes(assetsVersionUrl('site', 'release')), false, `${name}：不读没有签名的清单`);
  }
});

test('开发版不请求官网：自动检测与手动选官网都用 GitHub', async () => {
  resetDownloadSourceCache();
  const devVersion = assetsVersionUrl('github', 'dev');
  const stub = stubFetch({
    respond: (url) => {
      if (url === devVersion) return response(versionJson('dev'));
      return url.endsWith('-portable.zip') ? streamResponse(512 * 1024) : response({}, false, 404);
    },
  });
  const auto = await resolveDownloadSource('auto', stub.fetchImpl, { feed: 'dev', publicKeys: PUBLIC_KEYS });
  assert.equal(auto.source, 'github');
  assert.deepEqual(auto.probes.map((probe) => probe.source), ['github']);
  assert.ok(stub.calls.includes(devVersion));
  assert.equal(stub.calls.some(isSite), false, stub.calls.join('\n'));

  const manual = await resolveDownloadSource('site', stub.fetchImpl, { feed: 'dev' });
  assert.equal(manual.source, 'github');
  assert.equal(manual.preference, 'site');
  assert.equal(describeSourceLine(manual), '手动：GitHub');
  resetDownloadSourceCache();
});

test('两边都不可达时回退 GitHub', async () => {
  resetDownloadSourceCache();
  const down = stubFetch({ respond: () => 'throw' });
  const resolved = await resolveDownloadSource('auto', down.fetchImpl);
  assert.equal(resolved.source, 'github');
  assert.equal(resolved.reason, 'default-github');
  assert.deepEqual(
    resolved.probes.map((probe) => probe.ok),
    [false, false],
  );
});

test('探测超时按不可达处理，不会一直等', async () => {
  resetDownloadSourceCache();
  const hang = stubFetch({ respond: () => 'hang' });
  const single = await probeSource('github', hang.fetchImpl, { timeoutMs: 20 });
  assert.equal(single.ok, false);
  assert.equal(single.error, '探测超时');
  assert.ok(single.latencyMs >= 20);

  const resolved = await resolveDownloadSource('auto', hang.fetchImpl, { timeoutMs: 20 });
  assert.equal(resolved.source, 'github');
  assert.equal(resolved.reason, 'default-github');
  assert.ok(PROBE_TIMEOUT_MS >= 1000, '默认超时留够慢网络的时间');
});

test('GitHub 取不到清单时退化成仓库可达并标记 degraded，官网不退化', async () => {
  const repoFile = 'https://raw.githubusercontent.com/muyangplus/dawn-tick/main/package.json';
  const stub = stubFetch({
    respond: (url) => (url === repoFile ? response({ name: 'dawn-tick' }) : response({}, false, 404)),
  });
  const github = await probeSource('github', stub.fetchImpl);
  assert.equal(github.ok, true);
  assert.equal(github.degraded, true);
  assert.equal(github.kind, 'reachability');
  assert.ok(stub.calls.includes(repoFile));

  stub.calls.length = 0;
  const site = await probeSource('site', stub.fetchImpl, { publicKeys: PUBLIC_KEYS });
  assert.equal(site.ok, false);
  assert.deepEqual(stub.calls, [SITE_VERSION]);
});

test('自动探测结果按会话缓存 10 分钟，fresh 强制刷新', async () => {
  resetDownloadSourceCache();
  let clock = 0;
  const stub = stubFetch({ respond: healthyResponses });
  const first = await resolveDownloadSource('auto', stub.fetchImpl, { now: () => clock });
  assert.equal(first.cached, false);
  const requestsAfterFirst = stub.calls.length;
  assert.ok(requestsAfterFirst > 0);

  clock = 60_000;
  const second = await resolveDownloadSource('auto', stub.fetchImpl, { now: () => clock });
  assert.equal(second.cached, true);
  assert.equal(stub.calls.length, requestsAfterFirst, '10 分钟内不再发请求');

  const fresh = await resolveDownloadSource('auto', stub.fetchImpl, { now: () => clock, fresh: true });
  assert.equal(fresh.cached, false);
  assert.ok(stub.calls.length > requestsAfterFirst, '重新检测会重新探测');

  const afterExpiry = await resolveDownloadSource('auto', stub.fetchImpl, { now: () => clock });
  assert.equal(afterExpiry.cached, true);
  clock = 60_000 + 10 * 60_000;
  const expired = await resolveDownloadSource('auto', stub.fetchImpl, { now: () => clock });
  assert.equal(expired.cached, false, '超过 10 分钟缓存失效');
});

test('手动指定优先于探测：不发明细请求', async () => {
  resetDownloadSourceCache();
  const never = stubFetch({ respond: () => 'throw' });
  const site = await resolveDownloadSource('site', never.fetchImpl);
  assert.equal(site.source, 'site');
  assert.equal(site.reason, 'manual');
  assert.deepEqual(site.probes, []);
  assert.equal(never.calls.length, 0);

  const github = await resolveDownloadSource('github', never.fetchImpl);
  assert.equal(github.source, 'github');
  assert.equal(never.calls.length, 0);
});

test('状态行文案：自动列出两个源的耗时，没取到清单时给出说明', () => {
  const probes = [
    { source: 'site' as const, ok: true, latencyMs: 480, degraded: false, error: null, url: 'x', kind: 'asset' as const, bytes: SITE_PROBE_BYTES },
    { source: 'github' as const, ok: true, latencyMs: 120, degraded: false, error: null, url: 'y', kind: 'asset' as const, bytes: PROBE_ASSET_BYTES },
  ];
  assert.equal(
    describeSourceLine({ preference: 'auto', source: 'site', reason: 'preferred', probes, cached: false }),
    '自动：官网（480ms / 32KB） · GitHub（120ms / 256KB）',
  );
  assert.equal(describeProbe(probes[1]!), 'GitHub（120ms / 256KB）');
  assert.equal(
    describeSourceLine({
      preference: 'auto',
      source: 'github',
      reason: 'fallback',
      probes: [
        { source: 'site', ok: false, latencyMs: 2500, degraded: false, error: '探测超时', url: 'x' },
        { source: 'github', ok: true, latencyMs: 90, degraded: true, error: null, url: 'y' },
      ],
      cached: false,
    }),
    '自动：GitHub（90ms，未取到清单） · 官网（不可用）。没有取到更新清单，检查更新时再试',
  );
  assert.equal(describeSourceLine(manualResolution('github', [])), '手动：GitHub');
  assert.equal(
    describeSourceLine(manualResolution('site', [probes[0]!])),
    '手动：官网（探测：官网（480ms / 32KB））',
  );
  assert.equal(describeSourceLine(null), '正在探测下载源…');
  assert.equal(DOWNLOAD_SOURCE_LABEL.site, '官网');
});

// —— 256KB 资产分块探测（version.json 太小，改用真实便携包） ——

function streamResponse(totalBytes: number, chunkBytes = 32 * 1024): Response {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const size = Math.min(chunkBytes, totalBytes - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size));
    },
  });
  return { ok: true, status: 200, body } as unknown as Response;
}

test('pickProbeFile：优先便携 zip，其次 apk / web / 安装程序', () => {
  const files = {
    windowsSetup: { name: 'setup.exe', size: 1, sha256: 'a'.repeat(64) },
    android: { name: 'app.apk', size: 1, sha256: 'b'.repeat(64) },
    windowsPortable: { name: 'portable.zip', size: 1, sha256: 'c'.repeat(64) },
    web: { name: 'web.zip', size: 1, sha256: 'd'.repeat(64) },
  };
  assert.equal(pickProbeFile(files)?.name, 'portable.zip');
  assert.equal(pickProbeFile({ android: files.android })?.name, 'app.apk');
  assert.equal(pickProbeFile({ web: files.web })?.name, 'web.zip');
  assert.equal(pickProbeFile({ windowsSetup: files.windowsSetup })?.name, 'setup.exe');
  assert.equal(pickProbeFile({}), null);
});

test('probeAssetChunk：读满 256KB 即停止并计时', async () => {
  const clock = { value: 0 };
  const result = await probeAssetChunk('https://example.com/portable.zip', (async () => {
    clock.value += 120;
    return streamResponse(1024 * 1024);
  }) as unknown as typeof fetch, {
    now: () => clock.value,
    maxBytes: 256 * 1024,
    timeoutMs: 2000,
  });
  assert.equal(result.ok, true);
  assert.equal(result.bytes, 256 * 1024);
  assert.ok(result.latencyMs >= 120);
});

test('probeAssetChunk：请求超时给出可读原因', async () => {
  const fetchImpl = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
  const result = await probeAssetChunk('https://example.com/slow.zip', fetchImpl, { timeoutMs: 20 });
  assert.equal(result.ok, false);
  assert.equal(result.error, '探测超时');
});

test('probeSource：官网读已签名清单后只取 32KB，GitHub 取 256KB', async () => {
  const stub = stubFetch({ respond: healthyResponses });
  const site = await probeSource('site', stub.fetchImpl, { publicKeys: PUBLIC_KEYS });
  assert.equal(site.ok, true);
  assert.equal(site.kind, 'asset');
  assert.equal(site.bytes, SITE_PROBE_BYTES);
  assert.equal(SITE_PROBE_BYTES, 32 * 1024);
  assert.deepEqual(stub.calls, [SITE_VERSION, SITE_PORTABLE], '先清单、再真实资产');

  const github = await probeSource('github', stub.fetchImpl);
  assert.equal(github.bytes, 256 * 1024);
});

// —— GitHub 镜像：直连与镜像并发探测 ——

const MIRROR = 'https://mirror.example.com';

/** 去掉镜像前缀后按直连地址应答，便于只让其中一路失败。 */
function viaMirror(url: string): string | null {
  return url.startsWith(`${MIRROR}/`) ? url.slice(MIRROR.length + 1) : null;
}

test('配置镜像时用镜像的探测结果，即使直连更快', async () => {
  const stub = stubFetch({
    delay: (url) => (viaMirror(url) === null ? 0 : 30),
    respond: (url) => healthyResponses(viaMirror(url) ?? url),
  });
  const probe = await probeSource('github', stub.fetchImpl, { mirror: MIRROR });
  assert.equal(probe.ok, true);
  assert.equal(probe.mirrored, true);
  assert.equal(probe.kind, 'asset');
  assert.equal(probe.url, `${MIRROR}/${GITHUB_PORTABLE}`);
  assert.deepEqual(
    [...stub.calls].sort(),
    [GITHUB_VERSION, GITHUB_PORTABLE, `${MIRROR}/${GITHUB_VERSION}`, `${MIRROR}/${GITHUB_PORTABLE}`].sort(),
  );
  assert.match(describeProbe(probe), /^GitHub 镜像（/);
});

test('镜像取不到产物时用直连结果，不拿镜像试仓库可达性', async () => {
  for (const failure of ['清单', '产物'] as const) {
    const stub = stubFetch({
      respond: (url) => {
        const target = viaMirror(url);
        if (target === null) return url.endsWith('/package.json') ? response({}) : healthyResponses(url);
        return failure === '产物' && target === GITHUB_VERSION ? healthyResponses(target) : 'throw';
      },
    });
    const probe = await probeSource('github', stub.fetchImpl, { mirror: MIRROR });
    assert.equal(probe.ok, true, failure);
    assert.notEqual(probe.mirrored, true, failure);
    assert.equal(probe.url, GITHUB_PORTABLE, failure);
    assert.match(describeProbe(probe), /^GitHub（/);
    assert.equal(stub.calls.filter((url) => viaMirror(url) !== null).length, failure === '产物' ? 2 : 1, failure);
  }
});

test('直连不可达而镜像可用时，GitHub 仍可用', async () => {
  const stub = stubFetch({
    respond: (url) => {
      const target = viaMirror(url);
      return target === null ? 'throw' : healthyResponses(target);
    },
  });
  const probe = await probeSource('github', stub.fetchImpl, { mirror: MIRROR });
  assert.equal(probe.ok, true);
  assert.equal(probe.mirrored, true);
});

test('官网或镜像留空时不请求镜像', async () => {
  const stub = stubFetch({ respond: healthyResponses });
  assert.equal((await probeSource('site', stub.fetchImpl, { mirror: MIRROR, publicKeys: PUBLIC_KEYS })).mirrored, undefined);
  assert.equal((await probeSource('github', stub.fetchImpl, { mirror: '' })).mirrored, undefined);
  assert.equal(stub.calls.some((url) => viaMirror(url) !== null), false);
});

test('探测缓存随镜像地址区分', async () => {
  resetDownloadSourceCache();
  const stub = stubFetch({ respond: (url) => healthyResponses(viaMirror(url) ?? url) });
  const resolve = (mirror?: string): ReturnType<typeof resolveDownloadSource> =>
    resolveDownloadSource('auto', stub.fetchImpl, mirror === undefined ? {} : { mirror });
  assert.equal((await resolve(MIRROR)).cached, false);
  assert.equal((await resolve(MIRROR)).cached, true);
  assert.equal((await resolve('https://other.example.com')).cached, false, '换镜像后重新探测');
  assert.equal((await resolve('')).cached, false, '清空镜像后重新探测');
  assert.equal((await resolve()).cached, true, '缺省与空串相同');
  resetDownloadSourceCache();
});
