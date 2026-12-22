import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createStorage } from '@dawn-tick/core/testing';
import { createLanPairing, findLanPairingBySession, type LanPairing } from '../src/lan-pairings.ts';
import {
  createPairing,
  handleLanRequest,
  issueTrustedToken,
  pairWithPeer,
  pullFromPeer,
  type LanServerContext,
  type Pairing,
  type TrustedToken,
} from '../src/lan-sync.ts';
import { setLanDiscoveryScannerForTests } from '../src/lan-sync-discovery.ts';
import {
  LAN_PAIRINGS_STORAGE_KEY,
  createLanPairingStore,
  rememberLanPairing,
  updateLanPairings,
  type LanPairingStore,
} from '../src/lan-sync-pairing-store.ts';
import { probeStoredPairing } from '../src/lan-sync-probe.ts';
import { LAN_PAIRINGS_META_KEY } from '../src/lib/meta-keys.ts';

const PEER = { host: '192.168.1.5', port: 8765 };

/** 把 fetch 接到服务端处理函数；`before` 在处理刷新请求之前执行。 */
function serve(t: TestContext, init: { pairing?: Pairing; tokens?: TrustedToken[]; before?: () => Promise<void> }) {
  const state = { refreshes: 0, tokens: init.tokens ?? [] };
  let pairing = init.pairing ?? null;
  const storage = createStorage();
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, request: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname === '/pair/refresh') {
      state.refreshes += 1;
      await init.before?.();
    }
    const context: LanServerContext = { storage, pairing, tokens: state.tokens };
    const reply = await handleLanRequest(context, {
      method: request.method ?? 'GET',
      path: url.pathname,
      query: url.search.slice(1),
      authorization: new Headers(request.headers).get('authorization'),
      body: typeof request.body === 'string' ? request.body : '',
    });
    if (reply.consumePairing === true) pairing = null;
    if (reply.tokens !== undefined) state.tokens = reply.tokens;
    return new Response(reply.body, { status: reply.status });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  return state;
}

function memoryStore(initial: LanPairing[]): LanPairingStore {
  let rows = initial;
  return {
    load: async () => rows,
    save: async (next) => {
      rows = [...next];
    },
  };
}

test('B7 同时探测同一条配对只刷新一次，两处都在线且存下的令牌可用', async (t) => {
  const issued = issueTrustedToken('手机');
  const server = serve(t, { tokens: [issued.record] });
  const pairing = createLanPairing({ peer: PEER, token: issued.token, name: '书房电脑' });
  const store = memoryStore([pairing]);
  const results = await Promise.all([probeStoredPairing(store, pairing.id), probeStoredPairing(store, pairing.id)]);
  assert.deepEqual(results.map((item) => item?.probe.state), ['online', 'online']);
  assert.equal(server.refreshes, 1);

  assert.equal((await probeStoredPairing(store, pairing.id))?.probe.state, 'online', '下一轮用的是写回的新令牌');
  assert.equal(server.refreshes, 2);
});

test('B7 探测期间移除的配对不会写回', async (t) => {
  const issued = issueTrustedToken('手机');
  const pairing = createLanPairing({ peer: PEER, token: issued.token, name: '书房电脑' });
  const store = memoryStore([pairing]);
  serve(t, {
    tokens: [issued.record],
    before: async () => {
      await updateLanPairings(store, () => []);
    },
  });
  await probeStoredPairing(store, pairing.id);
  assert.deepEqual(await store.load(), []);
  assert.equal(await probeStoredPairing(store, pairing.id), null);
});

test('B7 配对、探测换令牌之后，从存储取的会话仍能拉取', async (t) => {
  setLanDiscoveryScannerForTests(async () => []);
  t.after(() => setLanDiscoveryScannerForTests(null));
  const code = createPairing();
  serve(t, { pairing: code });
  const storage = createStorage();
  const store = createLanPairingStore(storage, { localStorage: null });
  const paired = await pairWithPeer(PEER, code.code);
  assert.ok(paired.session !== null);
  await rememberLanPairing(store, paired.session, { name: '书房电脑', deviceId: 'dev-abc123' });
  const [saved] = await store.load();
  assert.ok(saved !== undefined);
  assert.equal((await probeStoredPairing(store, saved.id))?.probe.state, 'online');

  const latest = findLanPairingBySession(await store.load(), paired.session);
  assert.ok(latest !== null, '令牌换过后仍按地址认出面板上的会话');
  const pulled = await pullFromPeer(storage, { ...paired.session, token: latest.token }, ['timetable']);
  assert.equal(pulled.ok, true, pulled.error ?? '');
});

test('B7 同时写入的两处改动都保留', async () => {
  const one = createLanPairing({ peer: PEER, token: 'a'.repeat(32), name: '甲', deviceId: 'dev-one' });
  const two = createLanPairing({ peer: { ...PEER, host: '192.168.1.6' }, token: 'b'.repeat(32), name: '乙', deviceId: 'dev-two' });
  const store = createLanPairingStore(createStorage(), { localStorage: null });
  await Promise.all([
    updateLanPairings(store, (current) => [...current, one]),
    updateLanPairings(store, (current) => [...current, two]),
  ]);
  assert.deepEqual((await store.load()).map((item) => item.name).sort(), ['乙', '甲'].sort());
});

test('B7 移除到空列表后，不再从旧的 app_meta 里读回来', async () => {
  const storage = createStorage();
  const old = createLanPairing({ peer: PEER, token: 'a'.repeat(32), name: '旧电脑' });
  await storage.writeMeta(LAN_PAIRINGS_META_KEY, JSON.stringify([old]));
  const values = new Map<string, string>();
  const local = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
  const store = createLanPairingStore(storage, { localStorage: local });
  assert.equal((await store.load()).length, 1, '从没写过时读旧数据');
  await store.save([]);
  assert.equal(values.get(LAN_PAIRINGS_STORAGE_KEY), '[]');
  assert.deepEqual(await store.load(), []);
});
