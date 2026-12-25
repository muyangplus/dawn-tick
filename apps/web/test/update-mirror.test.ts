import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UPDATE_API_FEEDS,
  UPDATE_FEEDS,
  checkForUpdate,
  withMirrorUrls,
  type CheckUpdateOptions,
  type UpdateChannel,
} from '../src/update.ts';
import { updateTaskCopy } from '../src/copy/update-task.ts';
import { mirroredUrl } from '../src/lib/github-mirror.ts';
import { assetsSignedVersionUrl, assetsVersionUrl } from '../src/lib/download-source.ts';
import { planUpdateDownload } from '../src/lib/update-download.ts';
import { createSigningKey } from './kit/signing.ts';

const MIRROR = 'https://mirror.example.com';
const DIRECT = assetsVersionUrl('github', 'release');
const DIRECT_BETA = assetsVersionUrl('github', 'beta');
const MIRRORED = `${MIRROR}/${assetsSignedVersionUrl('github', 'release')}`;
const MIRRORED_BETA = `${MIRROR}/${assetsSignedVersionUrl('github', 'beta')}`;
const SITE = assetsSignedVersionUrl('site', 'release');

const key = createSigningKey();
const other = createSigningKey();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function version(value: string, channel: UpdateChannel = 'release'): Record<string, unknown> {
  const file = (suffix: string, sha: string): Record<string, unknown> => ({
    name: `DawnTick-${value}-${channel}-${suffix}`,
    size: 12,
    sha256: sha.repeat(64),
  });
  return {
    schema: 2,
    channel,
    version: value,
    tag: `v${value}`,
    files: {
      windowsSetup: file('windows-x64-setup.exe', 'a'),
      windowsPortable: file('windows-x64-portable.zip', 'b'),
      android: file('android-arm64.apk', 'c'),
      web: file('web.zip', 'd'),
    },
    checksums: 'SHA256SUMS.txt',
  };
}

/** 按地址应答并记录请求；没登记的地址回 404。 */
function stub(routes: Record<string, () => Response | Promise<Response>>): { fetchImpl: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl = (async (input: unknown) => {
    const url = String(input);
    calls.push(url);
    return routes[url]?.() ?? json({}, 404);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function check(fetchImpl: typeof fetch, overrides: Partial<CheckUpdateOptions> = {}): ReturnType<typeof checkForUpdate> {
  return checkForUpdate({
    channel: 'release',
    receiveBeta: false,
    currentVersion: '0.1.0',
    mirror: MIRROR,
    publicKeys: [key.publicKey],
    fetchImpl,
    ...overrides,
  });
}

test('镜像地址只作用于 GitHub 的 raw 与网页下载地址', () => {
  assert.equal(mirroredUrl(MIRROR, DIRECT), `${MIRROR}/${DIRECT}`);
  assert.equal(mirroredUrl(MIRROR, 'https://github.com/o/r/releases/download/v1/a.exe'), `${MIRROR}/https://github.com/o/r/releases/download/v1/a.exe`);
  assert.equal(mirroredUrl(MIRROR, UPDATE_API_FEEDS.release), null);
  assert.equal(mirroredUrl(MIRROR, SITE), null);
  assert.equal(mirroredUrl(MIRROR, 'https://github.com.example.com/a'), null);
  assert.equal(mirroredUrl('', DIRECT), null);
  assert.equal(mirroredUrl(undefined, DIRECT), null);
});

test('镜像清单验签通过且有更新时采用，不再请求直连清单', async () => {
  const { fetchImpl, calls } = stub({ [MIRRORED]: () => json(key.sign(version('0.2.0'))) });
  const status = await check(fetchImpl);
  assert.deepEqual(calls, [MIRRORED]);
  assert.equal(status.available, true);
  assert.equal(status.latest, '0.2.0');
  assert.equal(status.source, 'github');
  assert.equal(status.mirrored, true);
  assert.equal(status.error, null);
});

test('镜像清单不可信或取不到时改为直连', async () => {
  const signed = key.sign(version('9.9.9'));
  const cases: Array<[name: string, respond: () => Response | Promise<Response>]> = [
    ['别的密钥签名', () => json(other.sign(version('9.9.9')))],
    ['内容被改', () => json({ ...signed, payload: key.sign(version('9.9.8')).payload })],
    ['没有签名的 version.json', () => json(version('9.9.9'))],
    ['渠道不符', () => json(key.sign(version('9.9.9', 'dev')))],
    ['签名有效但结构不对', () => json(key.sign({ schema: 2, channel: 'release', version: '9.9.9' }))],
    ['404', () => json({}, 404)],
    ['不是 JSON', () => new Response('<html></html>')],
    ['断网', () => Promise.reject(new Error('offline'))],
  ];
  for (const [name, respond] of cases) {
    const { fetchImpl, calls } = stub({ [MIRRORED]: respond, [DIRECT]: () => json(version('0.2.0')) });
    const status = await check(fetchImpl);
    assert.deepEqual(calls, [MIRRORED, DIRECT], name);
    assert.equal(status.latest, '0.2.0', name);
    assert.equal(status.available, true, name);
    assert.notEqual(status.mirrored, true, name);
    assert.equal(status.error, null, name);
  }
});

test('镜像迟迟不响应或响应体读不完时，8 秒后改为直连', async (t) => {
  const tick = async (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const never = new Promise<never>(() => {});
  const cases: Array<() => Response | Promise<Response>> = [
    () => never,
    () => ({ ok: true, status: 200, json: () => never }) as unknown as Response,
  ];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const respond of cases) {
    const { fetchImpl, calls } = stub({ [MIRRORED]: respond, [DIRECT]: () => json(version('0.2.0')) });
    const pending = check(fetchImpl);
    for (let round = 0; round < 20; round += 1) await tick();
    assert.deepEqual(calls, [MIRRORED]);
    t.mock.timers.tick(7_999);
    for (let round = 0; round < 20; round += 1) await tick();
    assert.deepEqual(calls, [MIRRORED], '没到时间不改直连');
    t.mock.timers.tick(1);
    const status = await pending;
    assert.deepEqual(calls, [MIRRORED, DIRECT]);
    assert.equal(status.latest, '0.2.0');
  }
});

test('镜像返回旧清单时直连确认，直连有新版就用直连', async () => {
  for (const replayed of ['0.1.0', '0.0.9']) {
    const { fetchImpl, calls } = stub({
      [MIRRORED]: () => json(key.sign(version(replayed))),
      [DIRECT]: () => json(version('0.2.0')),
    });
    const status = await check(fetchImpl);
    assert.deepEqual(calls, [MIRRORED, DIRECT]);
    assert.equal(status.available, true);
    assert.equal(status.latest, '0.2.0');
    assert.notEqual(status.mirrored, true);
  }
});

test('镜像清单不比当前新而直连失败时，按无更新处理', async () => {
  const { fetchImpl, calls } = stub({ [MIRRORED]: () => json(key.sign(version('0.1.0'))) });
  const status = await check(fetchImpl);
  assert.equal(status.available, false);
  assert.equal(status.error, null);
  assert.equal(status.latest, '0.1.0');
  assert.ok(calls.includes(DIRECT));
});

test('镜像停在旧清单且 GitHub 直连失败时，允许回退就再问官网', async () => {
  const stale = { [MIRRORED]: () => json(key.sign(version('0.1.0'))) };
  const newer = stub({ ...stale, [SITE]: () => json(key.sign(version('0.2.0'))) });
  const found = await check(newer.fetchImpl, { fallback: true });
  assert.equal(found.available, true);
  assert.equal(found.latest, '0.2.0');
  assert.equal(found.source, 'site');
  assert.equal(found.fallbackFrom, 'github');

  const down = stub(stale);
  const none = await check(down.fetchImpl, { fallback: true });
  assert.ok(down.calls.includes(SITE));
  assert.equal(none.available, false);
  assert.equal(none.error, null);
  assert.equal(none.source, 'github');
});

test('没有公钥或没有镜像时直连取清单', async () => {
  const routes = { [MIRRORED]: () => json(key.sign(version('9.9.9'))), [DIRECT]: () => json(version('0.2.0')) };
  const noKeys = stub(routes);
  const status = await check(noKeys.fetchImpl, { publicKeys: [] });
  assert.deepEqual(noKeys.calls, [DIRECT]);
  assert.equal(status.manifest?.assets?.windows?.mirrorUrl, `${MIRROR}/${status.manifest?.assets?.windows?.url}`, '安装包仍经过镜像');

  const noMirror = stub(routes);
  const direct = await check(noMirror.fetchImpl, { mirror: '' });
  assert.deepEqual(noMirror.calls, [DIRECT]);
  assert.equal(direct.manifest?.assets?.windows?.mirrorUrl, undefined);
});

test('产物补上镜像地址并带进下载计划，校验文件保持直连', async () => {
  const { fetchImpl } = stub({ [MIRRORED]: () => json(key.sign(version('0.2.0'))) });
  const { manifest } = await check(fetchImpl);
  const assets = Object.values(manifest?.assets ?? {});
  assert.equal(assets.length, 4);
  for (const asset of assets) {
    assert.ok(asset.url.startsWith('https://raw.githubusercontent.com/'));
    assert.equal(asset.mirrorUrl, `${MIRROR}/${asset.url}`);
  }
  assert.equal(manifest?.checksumsUrl, 'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/release/SHA256SUMS.txt');

  const plan = planUpdateDownload(manifest, 'windows');
  assert.equal(plan.kind, 'download');
  if (plan.kind !== 'download') return;
  assert.equal(plan.target.url, manifest?.assets?.windows?.url);
  assert.equal(plan.target.mirrorUrl, manifest?.assets?.windows?.mirrorUrl);
  assert.equal(plan.target.sha256, 'a'.repeat(64));
});

test('GitHub API 与发布附件里的清单不经过镜像，附件下载补镜像地址', async () => {
  const release = stub({
    [UPDATE_API_FEEDS.release]: () => Promise.reject(new Error('offline')),
    [String(UPDATE_FEEDS.release)]: () => json(version('0.2.0')),
  });
  const status = await check(release.fetchImpl);
  assert.deepEqual(release.calls, [MIRRORED, DIRECT, UPDATE_API_FEEDS.release, UPDATE_FEEDS.release]);
  const windows = status.manifest?.assets?.windows;
  assert.match(String(windows?.url), /^https:\/\/github\.com\/muyangplus\/dawn-tick\/releases\/download\/v0\.2\.0\//);
  assert.equal(windows?.mirrorUrl, `${MIRROR}/${windows?.url}`);
  assert.ok(status.manifest?.checksumsUrl?.startsWith('https://github.com/'));
});

test('官网清单不经镜像，GitHub 备用地址带镜像', async () => {
  const { fetchImpl, calls } = stub({ [SITE]: () => json(key.sign(version('0.2.0'))) });
  const status = await check(fetchImpl, { source: 'site' });
  assert.deepEqual(calls, [SITE]);
  const windows = status.manifest?.assets?.windows;
  assert.match(String(windows?.siteUrl), /^https:\/\/www\.muyangplus\.top\//);
  assert.equal(windows?.mirrorUrl, `${MIRROR}/${windows?.url}`);
});

test('官网失败回退 GitHub 时也先走镜像', async () => {
  const { fetchImpl, calls } = stub({ [MIRRORED]: () => json(key.sign(version('0.2.0'))) });
  const status = await check(fetchImpl, { source: 'site', fallback: true });
  assert.deepEqual(calls, [SITE, MIRRORED]);
  assert.equal(status.fallbackFrom, 'site');
  assert.equal(status.source, 'github');
  assert.equal(status.mirrored, true);
});

test('镜像与直连都失败时给出直连的原因', async () => {
  const { fetchImpl } = stub({ [MIRRORED]: () => json({}, 503) });
  const status = await check(fetchImpl);
  assert.equal(status.available, false);
  assert.equal(status.error, updateTaskCopy.feedEmpty);
});

test('beta 渠道：测试版与正式版的清单都经镜像，取版本较高的', async () => {
  for (const [beta, stable, expected] of [
    ['0.2.0-beta.1', '0.1.9', '0.2.0-beta.1'],
    ['0.2.0-beta.1', '0.2.0', '0.2.0'],
  ] as const) {
    const { fetchImpl, calls } = stub({
      [MIRRORED_BETA]: () => json(key.sign(version(beta, 'beta'))),
      [MIRRORED]: () => json(key.sign(version(stable))),
    });
    const status = await check(fetchImpl, { channel: 'beta', receiveBeta: true });
    assert.deepEqual(calls, [MIRRORED_BETA, MIRRORED]);
    assert.equal(status.latest, expected);
    assert.equal(status.mirrored, true);
  }
});

test('beta 渠道：镜像拿正式版清单充当测试版时，测试版改为直连', async () => {
  const { fetchImpl, calls } = stub({
    [MIRRORED_BETA]: () => json(key.sign(version('0.2.0'))),
    [DIRECT_BETA]: () => json(version('0.3.0-beta.1', 'beta')),
    [MIRRORED]: () => json(key.sign(version('0.2.0'))),
  });
  const status = await check(fetchImpl, { channel: 'beta', receiveBeta: true });
  assert.deepEqual(calls, [MIRRORED_BETA, DIRECT_BETA, MIRRORED]);
  assert.equal(status.latest, '0.3.0-beta.1');
  assert.equal(status.manifest?.channel, 'beta');
  assert.notEqual(status.mirrored, true);
});

test('withMirrorUrls：没有镜像或没有产物时不改清单', () => {
  const asset = { url: 'https://github.com/o/r/releases/download/v1/a.exe' };
  const manifest = { channel: 'release' as const, version: '1.0.0', assets: { windows: asset } };
  assert.deepEqual(withMirrorUrls(manifest, ''), manifest);
  assert.deepEqual(withMirrorUrls({ channel: 'release', version: '1.0.0' }, MIRROR), { channel: 'release', version: '1.0.0' });
  assert.equal(withMirrorUrls(manifest, MIRROR).assets?.windows?.mirrorUrl, `${MIRROR}/${asset.url}`);
  assert.equal('mirrorUrl' in asset, false, '不改传入的清单');
});
