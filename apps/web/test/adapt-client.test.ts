import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPT_ENDPOINT,
  fetchAdaptProgress,
  fetchAdaptStatus,
  submitAdaptPack,
  withdrawAdaptPack,
  type AdaptReply,
  type AdaptTransport,
} from '../src/lib/adapt-client.ts';

const NOW = 1_798_261_200;
const OPEN = JSON.stringify({ open: true, version: 1, max: 65_536, now: NOW });

interface Script {
  /** 普通请求的回答；抛错表示断网 */
  reply?: () => { status: number; body: string };
  submit?: () => AdaptReply;
}

/** 照剧本回答的假接口，按先后记下每次请求。 */
function transportOf({ reply = () => ({ status: 200, body: OPEN }), submit = () => ({ status: 201, body: '{"receipt":"r1"}' }) }: Script = {}) {
  const calls: { kind: 'fetch' | 'submit'; url?: string; method?: string; body: unknown; now?: number }[] = [];
  const transport: AdaptTransport = {
    fetch: async (url, init = {}) => {
      calls.push({ kind: 'fetch', url, method: init.method ?? 'GET', body: init.body });
      const { status, body } = reply();
      return new Response(status === 204 ? null : body, { status });
    },
    submit: async (body, now) => {
      calls.push({ kind: 'submit', body, now });
      return submit();
    },
  };
  return { transport, calls };
}

function offline(): never {
  throw new TypeError('fetch failed');
}

test('接口状态：只认版本 1 且字段齐全的回答', async () => {
  const { transport, calls } = transportOf();
  assert.deepEqual(await fetchAdaptStatus(transport), { open: true, max: 65_536, now: NOW });
  assert.deepEqual(calls, [{ kind: 'fetch', url: ADAPT_ENDPOINT, method: 'GET', body: undefined }]);

  const closed = transportOf({ reply: () => ({ status: 200, body: JSON.stringify({ open: false, version: 1, max: 1, now: 2 }) }) });
  assert.equal((await fetchAdaptStatus(closed.transport))?.open, false);

  const bad = [
    { status: 503, body: OPEN },
    { status: 404, body: '' },
    { status: 200, body: '<html>' },
    { status: 200, body: '[]' },
    { status: 200, body: 'null' },
    { status: 200, body: JSON.stringify({ open: true, version: 2, max: 1, now: 1 }) },
    { status: 200, body: JSON.stringify({ open: 'true', version: 1, max: 1, now: 1 }) },
    { status: 200, body: JSON.stringify({ open: true, version: 1, max: '1', now: 1 }) },
    { status: 200, body: JSON.stringify({ open: true, version: 1, max: 1 }) },
  ];
  for (const answer of bad) {
    assert.equal(await fetchAdaptStatus(transportOf({ reply: () => answer }).transport), null, answer.body);
  }
  assert.equal(await fetchAdaptStatus(transportOf({ reply: offline }).transport), null);
});

test('提交：先取状态，再用服务器时间提交原文，只发一次', async () => {
  const { transport, calls } = transportOf();
  assert.deepEqual(await submitAdaptPack('{"version":1}', transport), { ok: true, receipt: 'r1' });
  assert.deepEqual(calls.map((call) => call.kind), ['fetch', 'submit']);
  assert.deepEqual(calls[1], { kind: 'submit', body: '{"version":1}', now: NOW });
});

test('提交：每种状态码给出对应原因，都不重试', async () => {
  const cases = [
    [400, 'rejected'],
    [401, 'rejected'],
    [422, 'rejected'],
    [413, 'large'],
    [429, 'limited'],
    [503, 'closed'],
    [500, 'network'],
    [502, 'network'],
    [404, 'network'],
    [302, 'network'],
    [200, 'network'],
  ] as const;
  for (const [status, reason] of cases) {
    const { transport, calls } = transportOf({ submit: () => ({ status, body: '{"field":"page"}' }) });
    assert.deepEqual(await submitAdaptPack('{}', transport), { ok: false, reason }, String(status));
    assert.equal(calls.filter((call) => call.kind === 'submit').length, 1, String(status));
  }
});

test('提交：断网不抛错也不重试', async () => {
  const broken = transportOf({ submit: offline });
  assert.deepEqual(await submitAdaptPack('{}', broken.transport), { ok: false, reason: 'network' });
  assert.equal(broken.calls.length, 2);
});

test('提交：取不到状态、接口关闭、超过上限时不发送', async () => {
  const answers = [
    [transportOf({ reply: offline }), 'network'],
    [transportOf({ reply: () => ({ status: 200, body: JSON.stringify({ open: false, version: 1, max: 100, now: NOW }) }) }), 'closed'],
    [transportOf({ reply: () => ({ status: 200, body: JSON.stringify({ open: true, version: 1, max: 5, now: NOW }) }) }), 'large'],
  ] as const;
  for (const [{ transport, calls }, reason] of answers) {
    // 两个汉字 6 字节：上限按字节算
    assert.deepEqual(await submitAdaptPack('课表', transport), { ok: false, reason });
    assert.deepEqual(calls.map((call) => call.kind), ['fetch']);
  }
  const exact = transportOf({ reply: () => ({ status: 200, body: JSON.stringify({ open: true, version: 1, max: 6, now: NOW }) }) });
  assert.equal((await submitAdaptPack('课表', exact.transport)).ok, true);
});

test('提交：收下了但读不出回执，也算成功', async () => {
  for (const body of ['', 'ok', '{}', '{"receipt":1}']) {
    const { transport } = transportOf({ submit: () => ({ status: 201, body }) });
    assert.deepEqual(await submitAdaptPack('{}', transport), { ok: true, receipt: '' }, body);
  }
});

test('进度：等待、已处理、已失效', async () => {
  const progress = async (status: number, body: string) =>
    fetchAdaptProgress('r1', transportOf({ reply: () => ({ status, body }) }).transport);
  assert.deepEqual(await progress(200, '{"state":"new"}'), { state: 'new' });
  assert.deepEqual(await progress(200, '{"state":"gone"}'), { state: 'gone' });
  assert.deepEqual(await progress(200, '{"state":"done","note":" 已加入预设 "}'), { state: 'done', note: '已加入预设' });
  assert.deepEqual(await progress(200, '{"state":"done"}'), { state: 'done', note: '' });
  assert.equal(await progress(200, '{"state":"other"}'), null);
  assert.equal(await progress(200, 'x'), null);
  assert.equal(await progress(429, '{"state":"new"}'), null);
  assert.equal(await fetchAdaptProgress('r1', transportOf({ reply: offline }).transport), null);

  const { transport, calls } = transportOf({ reply: () => ({ status: 200, body: '{"state":"new"}' }) });
  await fetchAdaptProgress('r1', transport);
  assert.deepEqual(calls, [{ kind: 'fetch', url: `${ADAPT_ENDPOINT}/state`, method: 'POST', body: '{"receipt":"r1"}' }]);
});

test('撤回：只有 204 算成功', async () => {
  const { transport, calls } = transportOf({ reply: () => ({ status: 204, body: '' }) });
  assert.equal(await withdrawAdaptPack('r1', transport), true);
  assert.deepEqual(calls, [{ kind: 'fetch', url: `${ADAPT_ENDPOINT}/withdraw`, method: 'POST', body: '{"receipt":"r1"}' }]);
  for (const status of [200, 404, 429, 503]) {
    assert.equal(await withdrawAdaptPack('r1', transportOf({ reply: () => ({ status, body: '' }) }).transport), false, String(status));
  }
  assert.equal(await withdrawAdaptPack('r1', transportOf({ reply: offline }).transport), false);
});
