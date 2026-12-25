import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { appUpdateCopy } from '../src/copy/app-update.ts';
import { resetLineList } from '../src/lib/download-line-store.ts';
import type { DownloadLine } from '../src/lib/download-lines.ts';
import { describeLineSpeeds, measureUpdateLines } from '../src/lib/line-report.ts';
import {
  lastLineSpeed,
  measureLine,
  measureLines,
  rankLines,
  resetLineSpeeds,
  restLine,
  type RankOptions,
} from '../src/lib/line-speed.ts';
import type { UpdateManifest } from '../src/update.ts';
import { LINES_JSON, lineListOf, lineOf, lineServer, offline, partial, sampleBytes, settle, status, whole, type Responder } from './kit/lines.ts';

const { probe } = lineListOf();
const SIZE = 1024 * 1024;
const FILE = sampleBytes(SIZE);
const [A, B, C] = [lineOf('a'), lineOf('b'), lineOf('c')];
const HOUR = 60 * 60_000;

beforeEach(() => {
  resetLineSpeeds();
  resetLineList();
});

function optionsOf(fetchImpl: typeof fetch, extra: Partial<RankOptions> = {}): RankOptions {
  return { size: SIZE, probe, connections: 4, fetchImpl, ...extra };
}

const idsOf = (lines: readonly DownloadLine[]): string => lines.map((line) => line.id).join('');

test('4 条连接平分开头的 256 KB，按总字节数与用时计算', async () => {
  let clock = 0;
  const { fetchImpl, requests } = lineServer({
    [A.url]: (request) => {
      clock = 500;
      return partial(FILE)(request);
    },
  });
  assert.equal(await measureLine(A, optionsOf(fetchImpl, { now: () => clock })), (256 * 1024) / 0.5);
  assert.deepEqual(requests.map(({ start, end }) => [start, end]), [[0, 65_535], [65_536, 131_071], [131_072, 196_607], [196_608, 262_143]]);
});

test('文件比测速长度小时只取文件本身', async () => {
  const small = sampleBytes(10);
  const { fetchImpl, requests } = lineServer({ [A.url]: partial(small) });
  assert.ok((await measureLine(A, optionsOf(fetchImpl, { size: small.length }))) > 0);
  assert.deepEqual(requests.map(({ start, end }) => [start, end]), [[0, 1], [2, 4], [5, 6], [7, 9]]);
});

test('到时间没下完按已下到的算，一个字节都没有为 0', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [only, expected] of [[1000, 800], [0, 0]] as const) {
    let clock = 0;
    const { fetchImpl } = lineServer({ [A.url]: partial(FILE, { only, then: 'stall' }) });
    const pending = measureLine(A, optionsOf(fetchImpl, { now: () => clock }));
    await settle();
    clock = probe.timeoutMs;
    t.mock.timers.tick(probe.timeoutMs);
    assert.equal(await pending, expected);
  }
});

test('不通的线路为 0：整包 200、404、断网、总长不符、中途断开', async () => {
  const cases: Array<[name: string, respond: Responder]> = [
    ['200', whole(FILE)],
    ['404', status(404)],
    ['断网', offline],
    ['总长不符', partial(FILE, { total: SIZE + 1 })],
    ['中途断开', partial(FILE, { only: 1000, then: 'drop' })],
    ['只坏一条连接', (request) => (request.start === 0 ? status(503) : partial(FILE))(request)],
  ];
  for (const [name, respond] of cases) {
    assert.equal(await measureLine(A, optionsOf(lineServer({ [A.url]: respond }).fetchImpl)), 0, name);
  }
  const silent = lineServer({ [A.url]: partial(FILE, { total: null }) });
  assert.ok((await measureLine(A, optionsOf(silent.fetchImpl))) > 0, '没有 Content-Range 时不核对总长');
});

test('rankLines：按测到的快慢排，歇着的排最后，歇完恢复', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 0;
  let wall = 0;
  const only = (bytes: number): Responder => partial(FILE, { only: bytes, then: 'stall' });
  const { fetchImpl } = lineServer({ [A.url]: only(1000), [B.url]: status(404), [C.url]: only(9000) });
  const options = optionsOf(fetchImpl, { now: () => clock, wallClock: () => wall });
  const rank = async (): Promise<string> => {
    const pending = rankLines([A, B, C], options);
    await settle();
    clock += probe.timeoutMs;
    t.mock.timers.tick(probe.timeoutMs);
    return idsOf(await pending);
  };
  assert.equal(await rank(), 'cab');
  restLine('c', 60, () => wall);
  assert.equal(lastLineSpeed('c'), undefined, '歇着的线路下次重测');
  assert.equal(await rank(), 'abc');
  wall = HOUR;
  assert.equal(await rank(), 'cab');
});

test('只有一条线路或文件不大于测速长度时不测，歇着的照样排后', async () => {
  const { fetchImpl, requests } = lineServer({});
  assert.equal(idsOf(await rankLines([A], optionsOf(fetchImpl))), 'a');
  restLine('a', 60);
  assert.equal(idsOf(await rankLines([A, B], optionsOf(fetchImpl, { size: probe.bytes }))), 'ba');
  assert.deepEqual(requests, []);
});

test('结果复用 24 小时；fresh 重测；缺一条就全部重测', async () => {
  let wall = 0;
  const { fetchImpl, requests } = lineServer({ [A.url]: partial(FILE), [B.url]: partial(FILE), [C.url]: status(404) });
  const measure = async (lines: DownloadLine[], fresh = false): Promise<number> => {
    requests.length = 0;
    await measureLines(lines, optionsOf(fetchImpl, { fresh, wallClock: () => wall }));
    return new Set(requests.map((item) => item.url)).size;
  };
  assert.equal(await measure([A, B]), 2);
  wall = 24 * HOUR - 1;
  assert.equal(await measure([A, B]), 0);
  assert.equal(await measure([B]), 0);
  assert.equal(await measure([A, B, C]), 3, '新来一条，全部重测');
  assert.equal(await measure([A, B, C]), 0, '不通的结果也复用');
  assert.equal(await measure([A, B], true), 2);
  restLine('a', 60, () => wall);
  assert.equal(await measure([A, B]), 2);
  wall += 24 * HOUR;
  assert.equal(await measure([A, B]), 2, '满 24 小时失效');
});

test('最多同时测 4 条线路', async () => {
  const lines = ['a', 'b', 'c', 'd', 'e', 'f'].map(lineOf);
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const respond: Responder = async (request) => {
    await gate;
    return partial(FILE)(request);
  };
  const { fetchImpl, requests } = lineServer(Object.fromEntries(lines.map((line) => [line.url, respond])));
  const pending = measureLines(lines, optionsOf(fetchImpl));
  await settle();
  const started = new Set(requests.map((item) => item.url)).size;
  release();
  assert.equal(started, 4);
  assert.ok([...(await pending).values()].every((speed) => speed > 0));
});

// —— 设置里的「测速」 ——

const GITHUB_URL = 'https://github.com/o/r/releases/download/v1/a.exe';
const SITE_URL = 'https://www.muyangplus.top/dl/dawn-tick/release/a.exe';

function manifest(channel: 'dev' | 'release', size: number | undefined = SIZE): UpdateManifest {
  const asset = { url: GITHUB_URL, size, ...(channel === 'dev' ? {} : { siteUrl: SITE_URL }) };
  return { channel, version: '1.0.0', assets: { windows: asset as NonNullable<NonNullable<UpdateManifest['assets']>['windows']> } };
}

test('测速按设置与渠道选线路，状态行由快到慢、不通的在后', async () => {
  const { fetchImpl } = lineServer({
    'https://www.muyangplus.top/dl/lines.json': () => new Response(JSON.stringify({ ...LINES_JSON, version: 99 })),
    [SITE_URL]: status(404),
    [GITHUB_URL]: partial(FILE),
  });
  assert.equal(describeLineSpeeds([]), appUpdateCopy.lines.unmeasured);
  const lines = await measureUpdateLines(manifest('release'), 'windows', { source: 'auto', mirror: 'auto' }, fetchImpl);
  assert.deepEqual(lines.map((line) => line.id), ['site', 'github', 'github/one.example.com', 'github/two.example.com']);
  assert.match(
    describeLineSpeeds(lines),
    /^GitHub [\d.]+ [KMG]?B\/s · 官网 不可用 · GitHub 镜像 一号 不可用 · GitHub 镜像 二号 不可用$/,
  );

  const direct = await measureUpdateLines(manifest('release'), 'windows', { source: 'github', mirror: 'direct' }, fetchImpl);
  assert.deepEqual(direct.map((line) => line.id), ['github']);
  const dev = await measureUpdateLines(manifest('dev'), 'windows', { source: 'site', mirror: 'direct' }, fetchImpl);
  assert.deepEqual(dev.map((line) => line.id), ['github', 'github/one.example.com', 'github/two.example.com']);
  await assert.rejects(measureUpdateLines(manifest('dev'), 'android', { source: 'auto', mirror: 'auto' }, fetchImpl), {
    message: appUpdateCopy.lines.noPackage,
  });
});

test('网页版测速只测官网与 GitHub 直连，不取线路清单', async () => {
  const { assets, ...rest } = manifest('release');
  const { fetchImpl, requests } = lineServer({ [SITE_URL]: partial(FILE), [GITHUB_URL]: partial(FILE) });
  const lines = await measureUpdateLines({ ...rest, assets: { web: assets!.windows! } }, 'web', { source: 'auto', mirror: 'auto' }, fetchImpl);
  assert.deepEqual(lines.map((line) => line.id), ['site', 'github']);
  assert.deepEqual([...new Set(requests.map((item) => item.url))].sort(), [GITHUB_URL, SITE_URL].sort());
});
