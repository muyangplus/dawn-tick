import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage, writeSettings } from '@dawn-tick/core';
import { aiCopy } from '../src/copy/settings-ai.ts';
import { readAiKey, saveAiKey } from '../src/lib/ai-key.ts';
import { AI_PROVIDERS, originOf, providerOf } from '../src/lib/ai-providers.ts';
import { listAiServices, onAiKeyChange } from '../src/lib/ai-services.ts';
import { aiMissing, aiSummary } from '../src/lib/ai-setup.ts';
import { loadAiClient, loadAiModels } from '../src/lib/ai.ts';
import { AI_API_KEY_META_KEY, saveStoredSecret, setSecretStoreForTests } from '../src/lib/credentials.ts';
import { AI_KEY_ORIGIN_META_KEY, AI_SERVICES_META_KEY } from '../src/lib/meta-keys.ts';
import { cipherStore, installDesktop } from './kit/mcp.ts';

const A = 'https://api.deepseek.com';
const B = 'https://api.openai.com/v1';
const LOCAL = 'http://localhost:11434/v1';
const CUSTOM = 'https://ai.example.com/v1';

interface FetchCall {
  url: string;
  init: { method: string; headers: Record<string, string>; signal?: AbortSignal };
}

const realFetch = globalThis.fetch;
let calls: FetchCall[] = [];

/** 接管全局 fetch；`respond` 可以抛错来模拟断网。 */
function stubFetch(respond: () => Response): void {
  globalThis.fetch = (async (url: string, init: FetchCall['init']) => {
    calls.push({ url, init });
    return respond();
  }) as unknown as typeof fetch;
}

const completion = (): Response => new Response(JSON.stringify({ choices: [{ message: { content: '好' } }] }), { status: 200 });

beforeEach(() => {
  setSecretStoreForTests(cipherStore());
  calls = [];
});

afterEach(() => {
  setSecretStoreForTests(undefined);
  globalThis.fetch = realFetch;
});

async function configured(baseUrl: string): Promise<MemoryStorage> {
  const storage = new MemoryStorage();
  await writeSettings(storage, { aiBaseUrl: baseUrl, aiModel: 'm' });
  return storage;
}

// ---- 服务商 ----

test('来源只看协议、域名与端口；不是 http(s) 地址时为空串', () => {
  assert.equal(originOf(' https://API.deepseek.com/v1/ '), A);
  assert.equal(originOf(LOCAL), 'http://localhost:11434');
  for (const value of ['', 'api.deepseek.com', 'ftp://a.com', 'javascript:1', 'https://']) assert.equal(originOf(value), '', value);
});

test('按地址认出服务商，端口、协议或域名不同的算自定义；只有本机服务不要求密钥', () => {
  for (const provider of AI_PROVIDERS) assert.equal(providerOf(`${provider.baseUrl}/`)?.id, provider.id);
  assert.equal(providerOf('http://localhost:9999/v1'), null);
  assert.equal(providerOf('http://api.deepseek.com'), null);
  assert.equal(providerOf('https://api.deepseek.com.evil.example'), null);
  assert.equal(providerOf(''), null);
  assert.deepEqual(AI_PROVIDERS.filter((provider) => !provider.needsKey).map((provider) => provider.id), ['ollama', 'lmstudio']);
});

// ---- 密钥归属 ----

/** 保存的信封，按来源取；没有这个服务时为 undefined。 */
async function sealed(storage: MemoryStorage, origin: string): Promise<string | undefined> {
  const raw = (await storage.readMeta(AI_SERVICES_META_KEY)) ?? '{}';
  return (JSON.parse(raw) as { services?: Record<string, { secret: string }> }).services?.[origin]?.secret;
}

const loose = async (storage: MemoryStorage) => [
  (await storage.readMeta(AI_API_KEY_META_KEY)) ?? '',
  (await storage.readMeta(AI_KEY_ORIGIN_META_KEY)) ?? '',
];

/** 旧版落库的样子；`origin` 省略表示没记来源。 */
async function legacy(key: string, origin?: string): Promise<MemoryStorage> {
  const storage = new MemoryStorage();
  await saveStoredSecret(storage, AI_API_KEY_META_KEY, key);
  if (origin !== undefined) await storage.writeMeta(AI_KEY_ORIGIN_META_KEY, origin);
  return storage;
}

/** 之后写入 `keys` 里的键都失败；省略时全部只读。 */
function failWrites(storage: MemoryStorage, keys?: readonly string[]): void {
  const write = storage.writeMeta.bind(storage);
  storage.writeMeta = async (key, value) => {
    if (keys === undefined || keys.includes(key)) throw new Error('只读');
    await write(key, value);
  };
}

test('密钥按来源加密保存，旧键不再使用；同一服务换路径仍可用', async () => {
  const storage = new MemoryStorage();
  const result = await saveAiKey(storage, `${A}/v1`, 'sk-a');
  assert.equal(result.state, 'encrypted');
  assert.equal(await sealed(storage, A), 'enc:v1:cipher(sk-a)');
  assert.deepEqual(await loose(storage), ['', '']);
  const info = await readAiKey(storage, `${A}/beta`);
  assert.equal(info.usable, 'sk-a');
  assert.equal(info.secret.state, 'encrypted');
});

test('各服务的密钥互不影响：换服务读不到别家的，保存与清除只动当前的', async () => {
  const storage = new MemoryStorage();
  await saveAiKey(storage, A, 'sk-a');
  const away = await readAiKey(storage, B);
  assert.equal(away.usable, '');
  assert.equal(away.secret.password, '');
  assert.equal(away.secret.state, 'empty');
  await saveAiKey(storage, B, 'sk-b');
  assert.equal((await readAiKey(storage, A)).usable, 'sk-a');
  assert.equal((await readAiKey(storage, B)).usable, 'sk-b');
  await saveAiKey(storage, B, '');
  assert.equal((await readAiKey(storage, B)).secret.state, 'empty');
  assert.equal((await readAiKey(storage, A)).usable, 'sk-a');
});

test('协议或端口不同也算别的服务', async () => {
  const storage = new MemoryStorage();
  await saveAiKey(storage, CUSTOM, 'sk-a');
  for (const other of ['http://ai.example.com/v1', 'https://ai.example.com:8443/v1', 'https://ai.example.com.evil.example/v1']) {
    assert.equal((await readAiKey(storage, other)).secret.password, '', other);
  }
});

test('没有加密能力时明文保存；之后能加密了，读取时换成密文', async () => {
  setSecretStoreForTests(null);
  const storage = new MemoryStorage();
  await saveAiKey(storage, A, 'sk-a');
  assert.equal(await sealed(storage, A), 'sk-a');
  assert.equal((await readAiKey(storage, A)).secret.state, 'plaintext');
  setSecretStoreForTests(cipherStore());
  const info = await readAiKey(storage, A);
  assert.equal(info.secret.state, 'migrated');
  assert.equal(info.usable, 'sk-a');
  assert.equal(await sealed(storage, A), 'enc:v1:cipher(sk-a)');
});

test('旧版密钥没有来源记录：归到当前服务并清空旧键，之后换服务不再发送', async () => {
  const storage = await legacy('sk-old');
  assert.equal((await readAiKey(storage, `${A}/v1`)).usable, 'sk-old');
  assert.equal(await sealed(storage, A), 'enc:v1:cipher(sk-old)');
  assert.deepEqual(await loose(storage), ['', '']);
  assert.deepEqual(await listAiServices(storage), [{ origin: A, baseUrl: `${A}/v1`, model: '', hasKey: true }]);
  assert.equal((await readAiKey(storage, B)).usable, '');
});

test('旧版密钥记了来源：归到那个来源，不给当前服务', async () => {
  const storage = await legacy('sk-old', A);
  const info = await readAiKey(storage, B);
  assert.equal(info.usable, '');
  assert.equal(info.secret.password, '');
  assert.deepEqual(await loose(storage), ['', '']);
  assert.equal((await readAiKey(storage, A)).usable, 'sk-old');
});

test('旧版密钥记了来源、当前没有地址：照样归到那个来源', async () => {
  const storage = await legacy('sk-old', A);
  const info = await readAiKey(storage, '');
  assert.equal(info.usable, '');
  assert.equal(info.secret.state, 'empty');
  assert.equal((await readAiKey(storage, B)).usable, '');
  assert.equal((await readAiKey(storage, A)).usable, 'sk-old');
});

test('保存新密钥时旧版密钥先归位：给别家保存不会丢，给同一家保存以新的为准', async () => {
  const other = await legacy('sk-old', A);
  await saveAiKey(other, B, 'sk-b');
  assert.equal((await readAiKey(other, A)).usable, 'sk-old');
  assert.equal((await readAiKey(other, B)).usable, 'sk-b');
  const same = await legacy('sk-old', A);
  await saveAiKey(same, A, 'sk-new');
  assert.equal((await readAiKey(same, A)).usable, 'sk-new');
  assert.deepEqual(await loose(same), ['', '']);
});

test('先填密钥后填地址：没有地址时留在旧键，填好后归到那个服务', async () => {
  const storage = new MemoryStorage();
  await saveAiKey(storage, '', 'sk-a');
  const waiting = await readAiKey(storage, '');
  assert.equal(waiting.usable, '');
  assert.equal(waiting.secret.state, 'encrypted');
  assert.deepEqual(await loose(storage), ['enc:v1:cipher(sk-a)', '']);
  assert.deepEqual(await listAiServices(storage), []);
  assert.equal((await readAiKey(storage, A)).usable, 'sk-a');
  assert.deepEqual(await loose(storage), ['', '']);
  assert.equal((await readAiKey(storage, B)).usable, '');
});

test('清空地址再填别的服务，不会把原来的密钥归过去', async () => {
  const storage = new MemoryStorage();
  await saveAiKey(storage, A, 'sk-a');
  await readAiKey(storage, '');
  assert.equal((await readAiKey(storage, B)).usable, '');
});

test('只读时归不进去：当前服务的旧密钥照常可用，别家的绝不返回', async () => {
  const unowned = await legacy('sk-old');
  failWrites(unowned);
  assert.equal((await readAiKey(unowned, A)).usable, 'sk-old');
  const owned = await legacy('sk-old', A);
  failWrites(owned);
  assert.equal((await readAiKey(owned, A)).usable, 'sk-old');
  const foreign = await readAiKey(owned, B);
  assert.equal(foreign.usable, '');
  assert.equal(foreign.secret.password, '');
  assert.deepEqual(await loose(owned), ['enc:v1:cipher(sk-old)', A]);
});

test('归入后旧键没清掉：仍只给所属的服务，恢复写入后补清', async () => {
  const storage = await legacy('sk-old', A);
  const write = storage.writeMeta;
  failWrites(storage, [AI_API_KEY_META_KEY]);
  assert.equal((await readAiKey(storage, A)).usable, 'sk-old');
  assert.equal((await readAiKey(storage, B)).secret.password, '');
  storage.writeMeta = write;
  assert.equal((await readAiKey(storage, A)).usable, 'sk-old');
  assert.deepEqual(await loose(storage), ['', '']);
});

test('清除密钥后读不到；保存与清除都会通知，失败不通知，退订后不再通知', async () => {
  const storage = new MemoryStorage();
  let changed = 0;
  const off = onAiKeyChange(() => (changed += 1));
  await saveAiKey(storage, A, 'sk-a');
  await saveAiKey(storage, A, '');
  assert.equal(changed, 2);
  assert.equal(await sealed(storage, A), '');
  assert.equal((await readAiKey(storage, A)).secret.state, 'empty');
  const write = storage.writeMeta;
  failWrites(storage);
  const failed = await saveAiKey(storage, A, 'sk-a');
  assert.equal(failed.state, 'failed');
  assert.match(failed.error ?? '', /只读/);
  assert.equal(changed, 2);
  storage.writeMeta = write;
  off();
  await saveAiKey(storage, A, 'sk-a');
  assert.equal(changed, 2);
});

test('读不出已保存的服务时保存与清除都失败，原内容不动', async () => {
  const storage = new MemoryStorage();
  await saveAiKey(storage, A, 'sk-a');
  const before = await storage.readMeta(AI_SERVICES_META_KEY);
  const read = storage.readMeta;
  storage.readMeta = async (key) => {
    if (key === AI_SERVICES_META_KEY) throw new Error('数据库锁住');
    return read.call(storage, key);
  };
  for (const key of ['sk-b', '']) assert.match((await saveAiKey(storage, B, key)).error ?? '', /数据库锁住/);
  const info = await readAiKey(storage, A);
  assert.equal(info.secret.state, 'error');
  assert.equal(info.usable, '');
  storage.readMeta = read;
  assert.equal(await storage.readMeta(AI_SERVICES_META_KEY), before);
});

test('保存的内容损坏时当作空，可以重新保存', async () => {
  for (const raw of ['{ 不是 JSON', '[]', '{"services":[]}']) {
    const storage = new MemoryStorage();
    await storage.writeMeta(AI_SERVICES_META_KEY, raw);
    assert.equal((await readAiKey(storage, A)).secret.state, 'empty', raw);
    assert.equal((await saveAiKey(storage, A, 'sk-a')).error, null, raw);
    assert.equal((await readAiKey(storage, A)).usable, 'sk-a', raw);
  }
});

// ---- 发出去的请求 ----

test('换服务后旧密钥不发送：要求密钥的服务报错说明，本机服务照常请求但不带密钥', async () => {
  stubFetch(completion);
  const storage = await configured(B);
  await saveAiKey(storage, A, 'sk-a');
  await assert.rejects(loadAiClient(storage), { message: aiCopy.keyMissing });
  await assert.rejects(loadAiModels(storage, B), { message: aiCopy.keyMissing });
  assert.equal(calls.length, 0);
  await writeSettings(storage, { aiBaseUrl: LOCAL });
  await (await loadAiClient(storage)).complete({ messages: [] });
  assert.equal(calls.length, 1);
  assert.equal(JSON.stringify(calls[0]).includes('sk-a'), false);
});

test('读取模型列表：带上属于这个服务的密钥', async () => {
  stubFetch(() => new Response('{"data":[{"id":"m2"},{"id":"m1"}]}', { status: 200 }));
  const storage = await configured(A);
  await saveAiKey(storage, A, 'sk-a');
  assert.deepEqual(await loadAiModels(storage, A), ['m1', 'm2']);
  assert.equal(calls[0]?.url, `${A}/models`);
  assert.equal(calls[0]?.init.method, 'GET');
  assert.equal(calls[0]?.init.headers['Authorization'], 'Bearer sk-a');
});

test('连不上服务：浏览器里换成可排查的说明，原生端带上原因', async () => {
  const storage = await configured(LOCAL);
  stubFetch(() => {
    throw new TypeError('Failed to fetch');
  });
  const client = await loadAiClient(storage);
  await assert.rejects(client.complete({ messages: [] }), { message: aiCopy.unreachableWeb });
  await assert.rejects(loadAiModels(storage, LOCAL), { message: aiCopy.unreachableWeb });
  const restore = installDesktop();
  try {
    await assert.rejects(client.complete({ messages: [] }), { message: aiCopy.unreachable('Failed to fetch') });
  } finally {
    restore();
  }
});

test('取消请求：原样抛出，不改写成连不上', async () => {
  const storage = await configured(LOCAL);
  const abort = new DOMException('aborted', 'AbortError');
  stubFetch(() => {
    throw abort;
  });
  await assert.rejects((await loadAiClient(storage)).complete({ messages: [] }), (error: unknown) => error === abort);
  const controller = new AbortController();
  const failure = new Error('连接断开');
  stubFetch(() => {
    controller.abort();
    throw failure;
  });
  await assert.rejects(loadAiModels(storage, LOCAL, controller.signal), (error: unknown) => error === failure, 'signal 已中止时底层抛什么都照旧');
});

test('服务返回的错误照常说明，不当成连不上', async () => {
  stubFetch(() => new Response('', { status: 401 }));
  await assert.rejects((await loadAiClient(await configured(LOCAL))).complete({ messages: [] }), /拒绝访问（401）/);
});

// ---- 缺项 ----

test('缺项：密钥只对要求它的服务算缺，还没读完时先不算', () => {
  const missing = (aiBaseUrl: string, aiModel: string, hasKey: boolean | null) => aiMissing({ aiBaseUrl, aiModel }, hasKey);
  assert.deepEqual(missing('', '', false), ['baseUrl', 'model']);
  assert.deepEqual(missing('api.deepseek.com', 'm', true), ['baseUrl'], '没写协议的地址不能用');
  assert.deepEqual(missing(A, ' ', false), ['model', 'key']);
  assert.deepEqual(missing(A, 'm', null), []);
  assert.deepEqual(missing(A, 'm', true), []);
  assert.deepEqual(missing(LOCAL, 'm', false), []);
  assert.deepEqual(missing('https://api.example.com/v1', 'm', false), []);
});

test('缺项摘要：两项都没填是「未配置」，填了一部分写明缺什么', () => {
  assert.equal(aiSummary({ aiBaseUrl: ' ', aiModel: '' }, ['baseUrl', 'model']), '未配置');
  assert.equal(aiSummary({ aiBaseUrl: A, aiModel: '' }, ['model', 'key']), '缺模型、密钥');
  assert.equal(aiSummary({ aiBaseUrl: A, aiModel: ' m ' }, []), '已配置 · m');
});
