import test, { beforeEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appUpdateCopy } from '../src/copy/app-update.ts';
import { DownloadCancelledError, type DownloadProgress } from '../src/lib/chunked-download.ts';
import { rankLines, resetLineSpeeds } from '../src/lib/line-speed.ts';
import { LinesFailedError, downloadFromLines, type LineDownloadRequest, type LineDownloadResult } from '../src/lib/line-download.ts';
import { lineListOf, lineOf, lineServer, offline, partial, sampleBytes, settle, status, whole, type Responder } from './kit/lines.ts';

const { probe } = lineListOf();
/** 不到两片，只有一条连接，Range 起点好核对 */
const FILE = sampleBytes(300 * 1024);
const LAST = FILE.length - 1;
const BIG = sampleBytes(1024 * 1024);
const [A, B, C] = [lineOf('a'), lineOf('b'), lineOf('c')];

beforeEach(() => resetLineSpeeds());

interface Run {
  result: Promise<LineDownloadResult>;
  /** `线路 起点-终点`，没带 Range 的只有线路 */
  log: () => string[];
  waits: number[];
  progress: DownloadProgress[];
}

function run(routes: Partial<Record<'a' | 'b' | 'c', Responder>>, extra: Partial<LineDownloadRequest> = {}): Run {
  const lines = [A, B, C].filter((line) => routes[line.id as 'a'] !== undefined);
  const { fetchImpl, requests } = lineServer(Object.fromEntries(lines.map((line) => [line.url, routes[line.id as 'a']!])));
  const waits: number[] = [];
  const progress: DownloadProgress[] = [];
  const result = downloadFromLines({
    lines,
    totalBytes: FILE.length,
    probe,
    fetchImpl,
    onProgress: (value) => progress.push(value),
    wait: async (ms) => { waits.push(ms); },
    ...extra,
  });
  const log = (): string[] =>
    requests.map(({ url, start, end }) => `${new URL(url).host[0]}${start === null ? '' : ` ${start}-${end}`}`);
  return { result, log, waits, progress };
}

const usedOf = (result: LineDownloadResult): string => result.used.map((line) => line.id).join('');

/** 每秒拨一次钟直到下完。 */
async function drive(t: TestContext, start: (now: () => number) => Run): Promise<{ run: Run; result: LineDownloadResult; seconds: number }> {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let clock = 0;
  const current = start(() => clock);
  let done = false;
  const finish = (): void => { done = true; };
  current.result.then(finish, finish);
  await settle();
  for (let second = 0; second < 120 && !done; second += 1) {
    clock += 1_000;
    t.mock.timers.tick(1_000);
    await settle();
  }
  assert.equal(done, true, '两分钟内应当结束');
  return { run: current, result: await current.result, seconds: clock / 1_000 };
}

test('第一条线路正常时只用它，进度到 100%', async () => {
  const { result, log, progress } = run({ a: partial(FILE), b: partial(FILE) });
  const done = await result;
  assert.deepEqual(done.bytes, FILE);
  assert.equal(usedOf(done), 'a');
  assert.deepEqual(log(), [`a 0-${LAST}`]);
  assert.equal(progress.at(-1)?.percent, 1);
});

test('断开后换下一条，从断点接着下；先不重试断开的线路，之后排到最后', async () => {
  const { result, log, waits, progress } = run({ a: partial(FILE, { only: 1000, then: 'drop' }), b: partial(FILE) });
  const done = await result;
  assert.deepEqual(done.bytes, FILE);
  assert.equal(usedOf(done), 'ab');
  assert.deepEqual(log(), [`a 0-${LAST}`, `b 1000-${LAST}`]);
  assert.deepEqual(waits, []);
  const received = progress.map((item) => item.received);
  assert.equal(received[0], 1000);
  assert.deepEqual(received, [...received].sort((x, y) => x - y), '进度不倒退');
  assert.equal(received.at(-1), FILE.length);
  const ranked = await rankLines([A, B], { size: 1, probe, connections: 1, fetchImpl: offline as unknown as typeof fetch });
  assert.deepEqual(ranked, [B, A]);
});

test('多片下载：一片断开时停下其余的，每片都从自己的断点续传', async () => {
  const quarter = BIG.length / 4;
  const { result, log } = run(
    {
      a: async (request) => {
        if (request.start !== 0) return partial(BIG, { only: 500, then: 'stall' })(request);
        await settle();
        return partial(BIG, { only: 1000, then: 'drop' })(request);
      },
      b: partial(BIG),
    },
    { totalBytes: BIG.length },
  );
  assert.deepEqual((await result).bytes, BIG);
  assert.deepEqual(
    log().filter((item) => item.startsWith('b')),
    [1000, 500, 500, 500].map((done, index) => `b ${index * quarter + done}-${(index + 1) * quarter - 1}`),
  );
});

test('连续 15 秒太慢时换线并续传，没到时间不换', async (t) => {
  const { run: current, result, seconds } = await drive(t, (now) =>
    run({ a: partial(FILE, { only: 1000, then: 'stall' }), b: partial(FILE) }, { now }));
  assert.equal(seconds, probe.slowSeconds);
  assert.deepEqual(result.bytes, FILE);
  assert.deepEqual(current.log(), [`a 0-${LAST}`, `b 1000-${LAST}`]);
});

test('其他线路都不通时，回到较慢的里最快的一条接着下', async (t) => {
  const slowThenFull = (only: number): Responder => (request) =>
    partial(FILE, request.nth === 0 ? { only, then: 'stall' } : {})(request);
  const { run: current, result } = await drive(t, (now) =>
    run({ a: slowThenFull(1000), b: slowThenFull(5000), c: status(404) }, { now }));
  assert.deepEqual(result.bytes, FILE);
  assert.equal(usedOf(result), 'ab');
  assert.deepEqual(current.log(), [`a 0-${LAST}`, `b 1000-${LAST}`, `c 6000-${LAST}`, `b 6000-${LAST}`]);
});

test('只有一条线路时再慢也不断开', async (t) => {
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let clock = 0;
  const { result, log } = run(
    { a: async (request) => { await gate; return partial(FILE)(request); } },
    { now: () => clock },
  );
  for (let second = 0; second < 25; second += 1) {
    clock += 1_000;
    t.mock.timers.tick(1_000);
    await settle(2);
  }
  release();
  assert.deepEqual((await result).bytes, FILE);
  assert.equal(log().length, 1);
});

test('不支持 Range 的线路先跳过；都不支持时整包下载', async () => {
  const mixed = run({ a: whole(FILE), b: partial(FILE) });
  assert.equal(usedOf(await mixed.result), 'b');
  assert.deepEqual(mixed.log(), [`a 0-${LAST}`, `b 0-${LAST}`]);

  const none = run({ a: whole(FILE), b: status(404) });
  const done = await none.result;
  assert.deepEqual(done.bytes, FILE);
  assert.equal(usedOf(done), 'a');
  assert.deepEqual(none.log(), [`a 0-${LAST}`, `b 0-${LAST}`, 'a']);
  assert.deepEqual(none.waits, []);
});

test('整包长度与清单不符时算失败，换下一条', async () => {
  const { result, log } = run({ a: whole(FILE.slice(0, 100)), b: whole(FILE) });
  const done = await result;
  assert.deepEqual(done.bytes, FILE);
  assert.equal(usedOf(done), 'b');
  assert.deepEqual(log().slice(2), ['a', 'b']);
});

test('最后一条线路断开后重试两次，每次从断点继续', async () => {
  const { result, log, waits } = run({
    a: status(404),
    b: (request) => partial(FILE, request.nth < 2 ? { only: 1000, then: 'drop' } : {})(request),
  });
  assert.deepEqual((await result).bytes, FILE);
  assert.deepEqual(log(), [`a 0-${LAST}`, `b 0-${LAST}`, `b 1000-${LAST}`, `b 2000-${LAST}`]);
  assert.deepEqual(waits, [300, 900]);

  const down = run({ a: offline });
  await assert.rejects(down.result, { message: 'offline' });
  assert.equal(down.log().length, 3);
});

test('404 与 429 不重试', async () => {
  for (const code of [404, 429]) {
    const { result, log, waits } = run({ a: status(code) });
    await assert.rejects(result, { message: appUpdateCopy.download.httpStatus(code) });
    assert.equal(log().length, 1);
    assert.deepEqual(waits, []);
  }
});

test('总大小与清单不符、内容超出所要范围时换线', async () => {
  const extra: Responder = () => new Response(sampleBytes(FILE.length + 1), { status: 206 });
  for (const respond of [partial(FILE, { total: FILE.length + 1 }), extra]) {
    const { result } = run({ a: respond, b: partial(FILE) });
    const done = await result;
    assert.deepEqual(done.bytes, FILE);
    assert.equal(done.used.at(-1), B);
  }
});

test('全部失败时逐条写明原因', async () => {
  const { result } = run({ a: status(404), b: status(429), c: partial(FILE, { total: 1 }) });
  await assert.rejects(result, (cause: unknown) => {
    assert.ok(cause instanceof LinesFailedError);
    assert.deepEqual(cause.failures.map(({ line }) => line), [A, B, C]);
    assert.equal(
      cause.message,
      `A：${appUpdateCopy.download.httpStatus(404)}；B：${appUpdateCopy.download.httpStatus(429)}；C：${appUpdateCopy.download.sizeMismatch(FILE.length, 1)}`,
    );
    return true;
  });
});

test('总长未知时整包下载，失败换下一条从头下', async () => {
  const { result, log, progress } = run({ a: status(404), b: whole(FILE) }, { totalBytes: null });
  const done = await result;
  assert.deepEqual(done.bytes, FILE);
  assert.equal(usedOf(done), 'b');
  assert.deepEqual(log(), ['a', 'b']);
  assert.equal(progress.at(-1)?.total, FILE.length);
});

test('取消：下载中、整包下载中、等待重试时都不再请求别的线路', async () => {
  const cases: Array<[name: string, total: number | null, requests: number]> = [
    ['分片', FILE.length, 1],
    ['整包', null, 1],
  ];
  for (const [name, totalBytes, count] of cases) {
    const controller = new AbortController();
    const hang: Responder = () => new Promise<Response>(() => {});
    const { result, log } = run({ a: hang, b: whole(FILE) }, { totalBytes, signal: controller.signal });
    await settle();
    controller.abort();
    await assert.rejects(result, DownloadCancelledError, name);
    assert.equal(log().length, count, name);
  }

  const waiting = new AbortController();
  const retry = run({ a: offline }, { signal: waiting.signal, wait: async () => waiting.abort() });
  await assert.rejects(retry.result, DownloadCancelledError);
  assert.equal(retry.log().length, 1);

  const before = run({ a: whole(FILE) }, { signal: AbortSignal.abort() });
  await assert.rejects(before.result, DownloadCancelledError);
  assert.deepEqual(before.log(), []);
});
