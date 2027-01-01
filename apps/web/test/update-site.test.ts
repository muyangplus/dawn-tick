import test from 'node:test';
import assert from 'node:assert/strict';
import { UPDATE_API_FEEDS, checkForUpdate, withSiteUrls, type CheckUpdateOptions, type UpdateChannel } from '../src/update.ts';
import { updateTaskCopy } from '../src/copy/update-task.ts';
import { SITE_DOWNLOADS, assetsSignedVersionUrl, assetsVersionUrl } from '../src/lib/download-source.ts';
import { planUpdateDownload } from '../src/lib/update-download.ts';
import { createSigningKey } from './kit/signing.ts';

/** 从官网取更新清单：验签、换源、向 GitHub 确认。 */

const SITE = assetsSignedVersionUrl('site', 'release');
const SITE_BETA = assetsSignedVersionUrl('site', 'beta');
const GITHUB = assetsVersionUrl('github', 'release');
const GITHUB_BETA = assetsVersionUrl('github', 'beta');

const key = createSigningKey();
const other = createSigningKey();

type Respond = () => Response | Promise<Response>;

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

const signed = (value: string, channel?: UpdateChannel): Respond => () => json(key.sign(version(value, channel)));
const plain = (value: string, channel?: UpdateChannel): Respond => () => json(version(value, channel));

/** 按地址应答并记录请求；没登记的地址回 404。 */
function stub(routes: Record<string, Respond>): { fetchImpl: typeof fetch; calls: string[] } {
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
    source: 'site',
    fallback: true,
    publicKeys: [key.publicKey],
    fetchImpl,
    ...overrides,
  });
}

test('官网清单有新版时直接采用，不请求 GitHub', async () => {
  const { fetchImpl, calls } = stub({ [SITE]: signed('0.2.0'), [GITHUB]: plain('0.3.0') });
  const status = await check(fetchImpl);
  assert.deepEqual(calls, [SITE]);
  assert.equal(status.available, true);
  assert.equal(status.latest, '0.2.0');
  assert.equal(status.source, 'site');
  assert.equal(status.fallbackFrom, undefined);
  assert.equal(status.error, null);
});

test('官网清单的产物：siteUrl 指向官网，url 与校验文件指向同标签的 GitHub Release', async () => {
  const { fetchImpl } = stub({ [SITE]: signed('0.2.0') });
  const { manifest } = await check(fetchImpl);
  const release = 'https://github.com/muyangplus/dawn-tick/releases/download/v0.2.0';
  const assets = Object.values(manifest?.assets ?? {});
  assert.equal(assets.length, 4);
  for (const asset of assets) {
    assert.equal(asset.siteUrl, `${SITE_DOWNLOADS}/release/${asset.name}`);
    assert.equal(asset.url, `${release}/${asset.name}`);
  }
  assert.equal(manifest?.checksumsUrl, `${release}/SHA256SUMS.txt`);

  const plan = planUpdateDownload(manifest ?? null, 'windows');
  assert.equal(plan.kind, 'download');
  if (plan.kind !== 'download') return;
  assert.equal(plan.target.siteUrl, manifest?.assets?.windows?.siteUrl);
  assert.equal(plan.target.url, manifest?.assets?.windows?.url);
  assert.equal(plan.target.sha256, 'a'.repeat(64));
});

test('清单来自 GitHub 时产物也带官网地址，与允不允许换源无关；开发版没有', async () => {
  for (const fallback of [true, false]) {
    const { fetchImpl, calls } = stub({ [GITHUB]: plain('0.2.0') });
    const { manifest } = await check(fetchImpl, { source: 'github', fallback });
    assert.deepEqual(calls, [GITHUB]);
    const assets = Object.values(manifest?.assets ?? {});
    assert.equal(assets.length, 4);
    for (const asset of assets) assert.equal(asset.siteUrl, `${SITE_DOWNLOADS}/release/${asset.name}`);
  }
  const dev = stub({ [assetsVersionUrl('github', 'dev')]: plain('0.2.0', 'dev') });
  const assets = Object.values((await check(dev.fetchImpl, { source: 'github', channel: 'dev' })).manifest?.assets ?? {});
  assert.equal(assets.length, 4);
  for (const asset of assets) assert.equal('siteUrl' in asset, false);
});

test('官网地址按清单所在渠道拼接', async () => {
  const { fetchImpl } = stub({ [GITHUB_BETA]: plain('0.2.0-beta.2', 'beta'), [GITHUB]: plain('0.1.0') });
  const { manifest } = await check(fetchImpl, { source: 'github', channel: 'beta', receiveBeta: true });
  const windows = manifest?.assets?.windows;
  assert.equal(windows?.siteUrl, `${SITE_DOWNLOADS}/beta/${windows?.name}`);
});

test('withSiteUrls：没有文件名的产物不补，不改传入的清单', () => {
  const asset = { url: 'https://github.com/o/r/releases/download/v1/a.exe' };
  const manifest = { channel: 'release' as const, version: '1.0.0', assets: { windows: asset, web: { ...asset, name: 'w.zip' } } };
  const next = withSiteUrls(manifest);
  assert.deepEqual(next.assets?.windows, asset);
  assert.equal(next.assets?.web?.siteUrl, `${SITE_DOWNLOADS}/release/w.zip`);
  assert.equal('siteUrl' in manifest.assets.web, false);
  assert.deepEqual(withSiteUrls({ channel: 'release', version: '1.0.0' }), { channel: 'release', version: '1.0.0' });
});

test('官网清单不可信或取不到时改用 GitHub，从不请求官网的 version.json', async () => {
  const good = key.sign(version('9.9.9'));
  const cases: Array<[name: string, respond: Respond]> = [
    ['别的密钥签名', () => json(other.sign(version('9.9.9')))],
    ['内容被改', () => json({ ...good, payload: key.sign(version('9.9.8')).payload })],
    ['没有签名', plain('9.9.9')],
    ['渠道不符', signed('9.9.9', 'beta')],
    ['签名有效但结构不对', () => json(key.sign({ schema: 2, channel: 'release', version: '9.9.9' }))],
    ['404', () => json({}, 404)],
    ['429', () => json({}, 429)],
    ['正文截断', () => new Response('{"schema":1,')],
    ['断网', () => Promise.reject(new Error('offline'))],
  ];
  for (const [name, respond] of cases) {
    const { fetchImpl, calls } = stub({
      [SITE]: respond,
      [assetsVersionUrl('site', 'release')]: plain('9.9.9'),
      [GITHUB]: plain('0.2.0'),
    });
    const status = await check(fetchImpl);
    assert.deepEqual(calls, [SITE, GITHUB], name);
    assert.equal(status.latest, '0.2.0', name);
    assert.equal(status.source, 'github', name);
    assert.equal(status.fallbackFrom, 'site', name);
    assert.equal(status.error, null, name);
  }
});

test('没有内置公钥时不采用官网清单', async () => {
  const { fetchImpl } = stub({ [SITE]: signed('9.9.9'), [GITHUB]: plain('0.2.0') });
  const status = await check(fetchImpl, { publicKeys: [] });
  assert.equal(status.source, 'github');
  assert.equal(status.latest, '0.2.0');
});

test('不允许换源时只请求官网并给出原因', async () => {
  const mismatched = stub({ [SITE]: () => json(other.sign(version('9.9.9'))) });
  const status = await check(mismatched.fetchImpl, { fallback: false });
  assert.deepEqual(mismatched.calls, [SITE]);
  assert.equal(status.available, false);
  assert.equal(status.source, 'site');
  assert.equal(status.error, updateTaskCopy.signatureMismatch);

  const current = stub({ [SITE]: signed('0.1.0') });
  assert.equal((await check(current.fetchImpl, { fallback: false })).error, null);
  assert.deepEqual(current.calls, [SITE], '也不向 GitHub 确认');
});

test('官网没有更新时向 GitHub 确认，GitHub 有新版就采用', async () => {
  for (const onSite of ['0.1.0', '0.0.9']) {
    const { fetchImpl, calls } = stub({ [SITE]: signed(onSite), [GITHUB]: plain('0.2.0') });
    const status = await check(fetchImpl);
    assert.deepEqual(calls, [SITE, GITHUB], onSite);
    assert.equal(status.available, true, onSite);
    assert.equal(status.latest, '0.2.0', onSite);
    assert.equal(status.source, 'github', onSite);
  }
});

test('官网没有更新，GitHub 也没有或连不上时以官网为准，不查发布接口', async () => {
  const cases: Array<[name: string, respond: Respond]> = [
    ['相同版本', plain('0.1.0')],
    ['404', () => json({}, 404)],
    ['断网', () => Promise.reject(new Error('offline'))],
  ];
  for (const [name, respond] of cases) {
    const { fetchImpl, calls } = stub({ [SITE]: signed('0.1.0'), [GITHUB]: respond });
    const status = await check(fetchImpl);
    assert.deepEqual(calls, [SITE, GITHUB], name);
    assert.equal(calls.includes(UPDATE_API_FEEDS.release), false, name);
    assert.equal(status.available, false, name);
    assert.equal(status.error, null, name);
    assert.equal(status.source, 'site', name);
    assert.equal(status.latest, '0.1.0', name);
  }
});

test('向 GitHub 确认最多等 5 秒，超时以官网为准', async (t) => {
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 20; round += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { fetchImpl, calls } = stub({ [SITE]: signed('0.1.0'), [GITHUB]: () => new Promise<Response>(() => {}) });
  let done = false;
  const pending = check(fetchImpl).finally(() => {
    done = true;
  });
  // 验签走 WebCrypto 线程池，等到确认请求发出再拨时钟
  while (!calls.includes(GITHUB)) await settle();
  t.mock.timers.tick(4_999);
  await settle();
  assert.equal(done, false);
  t.mock.timers.tick(1);
  const status = await pending;
  assert.equal(status.error, null);
  assert.equal(status.source, 'site');
  assert.equal(status.available, false);
});

test('GitHub 失败时改用官网', async () => {
  const { fetchImpl, calls } = stub({ [SITE]: signed('0.2.0') });
  const status = await check(fetchImpl, { source: 'github' });
  assert.equal(calls[0], GITHUB);
  assert.equal(calls.at(-1), SITE);
  assert.equal(status.source, 'site');
  assert.equal(status.fallbackFrom, 'github');
  assert.equal(status.latest, '0.2.0');
});

test('两个源都失败时给出两边的原因，来源保持首选源', async () => {
  const { fetchImpl } = stub({ [SITE]: () => json({}, 429), [GITHUB]: () => json({}, 500), [UPDATE_API_FEEDS.release]: () => json({}, 500) });
  const status = await check(fetchImpl);
  assert.equal(status.available, false);
  assert.equal(status.source, 'site');
  assert.equal(status.fallbackFrom, undefined);
  assert.match(String(status.error), /官网：更新来源返回 429/);
  assert.match(String(status.error), /GitHub：更新来源返回 500/);
});

test('开发版不请求官网：选了官网也只查 GitHub，失败时不换', async () => {
  const devVersion = assetsVersionUrl('github', 'dev');
  const dev = { channel: 'dev' } as const;
  const found = stub({ [devVersion]: plain('0.2.0', 'dev') });
  const status = await check(found.fetchImpl, dev);
  assert.deepEqual(found.calls, [devVersion]);
  assert.equal(status.source, 'github');
  assert.equal(status.latest, '0.2.0');

  const down = stub({});
  const failed = await check(down.fetchImpl, dev);
  assert.equal(failed.source, 'github');
  assert.equal(failed.fallbackFrom, undefined);
  assert.equal(failed.error, updateTaskCopy.feedEmpty);
  assert.equal(down.calls.some((url) => url.startsWith(SITE_DOWNLOADS)), false, down.calls.join('\n'));
});

test('测试版：官网两个渠道取较高的；都没有更新时到 GitHub 两个渠道确认', async () => {
  const beta = { channel: 'beta', receiveBeta: true, currentVersion: '0.2.0-beta.1' } as const;
  const newer = stub({ [SITE_BETA]: signed('0.2.0-beta.2', 'beta'), [SITE]: signed('0.2.0') });
  const status = await check(newer.fetchImpl, beta);
  assert.deepEqual(newer.calls, [SITE_BETA, SITE]);
  assert.equal(status.latest, '0.2.0');
  assert.equal(status.manifest?.assets?.windows?.siteUrl, `${SITE_DOWNLOADS}/release/${status.manifest?.assets?.windows?.name}`);

  const behind = stub({
    [SITE_BETA]: signed('0.2.0-beta.1', 'beta'),
    [SITE]: signed('0.1.0'),
    [GITHUB_BETA]: plain('0.2.0-beta.2', 'beta'),
  });
  const confirmed = await check(behind.fetchImpl, beta);
  assert.deepEqual(behind.calls, [SITE_BETA, SITE, GITHUB_BETA, GITHUB]);
  assert.equal(confirmed.latest, '0.2.0-beta.2');
  assert.equal(confirmed.source, 'github');
});
