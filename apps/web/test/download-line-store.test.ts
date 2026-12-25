import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  LINE_LIST_RETRY_MS,
  LINE_LIST_TIMEOUT_MS,
  LINE_LIST_TTL_MS,
  LINE_LIST_URL,
  attachLineListStorage,
  downloadChoice,
  lineListSnapshot,
  loadLineList,
  resetLineList,
  setDownloadChoice,
} from '../src/lib/download-line-store.ts';
import { AUTO_CHOICE, BUILT_IN_LINES } from '../src/lib/download-lines.ts';
import { DOWNLOAD_LINES_META_KEY } from '../src/lib/meta-keys.ts';
import { LINES_JSON, settle } from './kit/lines.ts';
import { metaStorage } from './kit/update.ts';

const NEWER = BUILT_IN_LINES.version + 10;
const textOf = (version: number): string => JSON.stringify({ ...LINES_JSON, version });

beforeEach(() => resetLineList());

/** 依次给出应答，最后一个一直沿用；记录每次带的 If-None-Match。 */
function server(...responses: Array<() => Response | Promise<Response>>): { fetchImpl: typeof fetch; etags: Array<string | null> } {
  const etags: Array<string | null> = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    assert.equal(String(input), LINE_LIST_URL);
    etags.push(new Headers(init?.headers).get('if-none-match'));
    return responses[Math.min(etags.length, responses.length) - 1]!();
  }) as unknown as typeof fetch;
  return { fetchImpl, etags };
}

const ok = (version: number, etag?: string) => (): Response =>
  new Response(textOf(version), { headers: etag === undefined ? {} : { etag } });

test('6 小时内不重取；到期后带 ETag，304 沿用并重新计时', async () => {
  let clock = 1_000;
  const now = (): number => clock;
  const { fetchImpl, etags } = server(ok(NEWER, '"v1"'), () => new Response(null, { status: 304 }), ok(NEWER + 1));
  assert.equal((await loadLineList(fetchImpl, now)).version, NEWER);
  assert.equal(lineListSnapshot().version, NEWER);

  clock += LINE_LIST_TTL_MS - 1;
  await loadLineList(fetchImpl, now);
  assert.equal(etags.length, 1);

  clock += 1;
  assert.equal((await loadLineList(fetchImpl, now)).version, NEWER);
  assert.deepEqual(etags, [null, '"v1"']);

  clock += LINE_LIST_TTL_MS - 1;
  await loadLineList(fetchImpl, now);
  assert.equal(etags.length, 2, '304 之后重新计时');
  clock += 1;
  assert.equal((await loadLineList(fetchImpl, now)).version, NEWER + 1);
});

test('没取到时沿用现有的，10 分钟内不再试', async () => {
  const failures: Array<[name: string, respond: () => Response]> = [
    ['断网', () => { throw new Error('offline'); }],
    ['404', () => new Response(null, { status: 404 })],
    ['网页', () => new Response('<html></html>')],
    ['超过 64 KB', () => new Response(textOf(NEWER).padEnd(65 * 1024))],
    ['凭空的 304', () => new Response(null, { status: 304 })],
  ];
  for (const [name, respond] of failures) {
    resetLineList();
    let clock = 0;
    const { fetchImpl, etags } = server(respond, ok(NEWER));
    assert.equal(await loadLineList(fetchImpl, () => clock), BUILT_IN_LINES, name);
    clock = LINE_LIST_RETRY_MS - 1;
    await loadLineList(fetchImpl, () => clock);
    assert.equal(etags.length, 1, name);
    clock += 1;
    assert.equal((await loadLineList(fetchImpl, () => clock)).version, NEWER, name);
  }
});

test('取到过之后再失败或格式坏了，沿用上次取到的', async () => {
  let clock = 0;
  const { fetchImpl, etags } = server(ok(NEWER), () => new Response('{"schema":9}'));
  await loadLineList(fetchImpl, () => clock);
  clock = LINE_LIST_TTL_MS;
  assert.equal((await loadLineList(fetchImpl, () => clock)).version, NEWER);
  assert.equal(etags.length, 2);
});

test('3 秒没有响应或正文读不完时放弃，并中止请求', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const never = new Promise<never>(() => {});
  for (const respond of [() => never, async () => ({ ok: true, status: 200, headers: new Headers(), text: () => never }) as unknown as Response]) {
    resetLineList();
    let signal: AbortSignal | null | undefined;
    let done = false;
    const pending = loadLineList(((_url: unknown, init?: RequestInit) => {
      signal = init?.signal;
      return respond();
    }) as typeof fetch, () => 0).finally(() => { done = true; });
    await settle();
    t.mock.timers.tick(LINE_LIST_TIMEOUT_MS - 1);
    await settle();
    assert.equal(done, false);
    t.mock.timers.tick(1);
    assert.equal(await pending, BUILT_IN_LINES);
    assert.equal(signal?.aborted, true);
  }
});

test('同时要几次只请求一次', async () => {
  const { fetchImpl, etags } = server(ok(NEWER));
  const lists = await Promise.all([1, 2, 3].map(() => loadLineList(fetchImpl, () => 0)));
  assert.equal(etags.length, 1);
  assert.ok(lists.every((list) => list === lists[0] && list.version === NEWER));
});

test('取到的清单存进 app_meta，重启后读出并继续计时', async () => {
  const { storage, rows } = metaStorage();
  await attachLineListStorage(storage);
  await loadLineList(server(ok(NEWER, '"v1"')).fetchImpl, () => 500);
  await settle();
  assert.deepEqual(JSON.parse(rows.get(DOWNLOAD_LINES_META_KEY) ?? 'null'), { text: textOf(NEWER), etag: '"v1"', fetchedAt: 500 });

  resetLineList();
  assert.equal(lineListSnapshot(), BUILT_IN_LINES);
  // 不等读完就要清单，也要用上存下的
  void attachLineListStorage(storage);
  const again = server(() => new Response(null, { status: 304 }));
  assert.equal((await loadLineList(again.fetchImpl, () => 600)).version, NEWER);
  assert.deepEqual(again.etags, []);
  await loadLineList(again.fetchImpl, () => 500 + LINE_LIST_TTL_MS);
  assert.deepEqual(again.etags, ['"v1"']);
});

test('存下的比内置的旧或已损坏时用内置的', async () => {
  const saved = (text: string): string => JSON.stringify({ text, etag: null, fetchedAt: 0 });
  for (const raw of [saved(textOf(BUILT_IN_LINES.version - 1)), saved('{'), '{', '[]', JSON.stringify({ text: textOf(NEWER) })]) {
    resetLineList();
    await attachLineListStorage(metaStorage({ [DOWNLOAD_LINES_META_KEY]: raw }).storage);
    assert.equal(lineListSnapshot(), BUILT_IN_LINES, raw.slice(0, 30));
  }
});

test('存不下时本次运行照常使用', async () => {
  const { storage } = metaStorage();
  storage.writeMeta = async () => { throw new Error('disk full'); };
  await attachLineListStorage(storage);
  assert.equal((await loadLineList(server(ok(NEWER)).fetchImpl, () => 0)).version, NEWER);
  await settle();
});

test('当前设置可改，复位后回到自动', () => {
  const choice = { source: 'github', mirror: 'direct' } as const;
  setDownloadChoice(choice);
  assert.equal(downloadChoice(), choice);
  resetLineList();
  assert.equal(downloadChoice(), AUTO_CHOICE);
});
