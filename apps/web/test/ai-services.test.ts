import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from '@dawn-tick/core';
import { readAiKey, saveAiKey } from '../src/lib/ai-key.ts';
import { forgetAiService, listAiServices, onAiKeyChange, switchAiService } from '../src/lib/ai-services.ts';
import { setSecretStoreForTests } from '../src/lib/credentials.ts';
import { AI_SERVICES_META_KEY } from '../src/lib/meta-keys.ts';
import { cipherStore } from './kit/mcp.ts';

const A = 'https://api.deepseek.com';
const B = 'https://api.openai.com/v1';
const B_ORIGIN = 'https://api.openai.com';
const CUSTOM = 'https://ai.example.com/v1';
const CUSTOM_ORIGIN = 'https://ai.example.com';

beforeEach(() => setSecretStoreForTests(cipherStore()));
afterEach(() => setSecretStoreForTests(undefined));

/** 每次读写都让出几轮，放大并发读改写的间隙。 */
class SlowStorage extends MemoryStorage {
  override async readMeta(key: string): Promise<string | undefined> {
    const value = await super.readMeta(key);
    await new Promise((resolve) => setTimeout(resolve, 1));
    return value;
  }
  override async writeMeta(key: string, value: string): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 1));
    await super.writeMeta(key, value);
  }
}

const origins = async (storage: MemoryStorage): Promise<string[]> => (await listAiServices(storage)).map((item) => item.origin);

test('换服务时记下原来的地址与模型，换回来取到；密钥不受影响，也不给界面', async () => {
  const storage = new MemoryStorage();
  await saveAiKey(storage, A, 'sk-a');
  assert.equal(await switchAiService(storage, { from: { baseUrl: ` ${A}/v1 `, model: ' chat ' }, to: B, typed: false }), null);
  const back = await switchAiService(storage, { from: { baseUrl: B, model: 'gpt' }, to: A, typed: false });
  assert.deepEqual(back, { origin: A, baseUrl: `${A}/v1`, model: 'chat', hasKey: true });
  assert.equal((await readAiKey(storage, A)).usable, 'sk-a');
  const listed = await listAiServices(storage);
  assert.deepEqual(listed, [back, { origin: B_ORIGIN, baseUrl: B, model: 'gpt', hasKey: false }]);
  assert.equal(JSON.stringify(listed).includes('sk-a'), false);
});

test('没有模型也没存过的服务不记；存过的连空模型一起更新', async () => {
  const storage = new MemoryStorage();
  await switchAiService(storage, { from: { baseUrl: A, model: ' ' }, to: B, typed: false });
  assert.deepEqual(await listAiServices(storage), []);
  await saveAiKey(storage, A, 'sk-a');
  await switchAiService(storage, { from: { baseUrl: A, model: 'chat' }, to: B, typed: false });
  await switchAiService(storage, { from: { baseUrl: A, model: '' }, to: B, typed: false });
  assert.deepEqual(await listAiServices(storage), [{ origin: A, baseUrl: A, model: '', hasKey: true }]);
});

test('直接改地址：没存过的自定义地址不记，认得的服务商与存过密钥的照记', async () => {
  const storage = new MemoryStorage();
  await switchAiService(storage, { from: { baseUrl: CUSTOM, model: 'm' }, to: A, typed: true });
  assert.deepEqual(await origins(storage), []);
  await switchAiService(storage, { from: { baseUrl: A, model: 'chat' }, to: CUSTOM, typed: true });
  assert.deepEqual(await origins(storage), [A]);
  await saveAiKey(storage, CUSTOM, 'sk-c');
  await switchAiService(storage, { from: { baseUrl: CUSTOM, model: 'm' }, to: A, typed: true });
  assert.equal((await listAiServices(storage)).find((item) => item.origin === CUSTOM_ORIGIN)?.model, 'm');
});

test('从选单换走时，没有密钥的自定义地址有模型就记', async () => {
  const storage = new MemoryStorage();
  await switchAiService(storage, { from: { baseUrl: CUSTOM, model: 'm' }, to: '', typed: false });
  assert.deepEqual(await listAiServices(storage), [{ origin: CUSTOM_ORIGIN, baseUrl: CUSTOM, model: 'm', hasKey: false }]);
});

test('来源没变或地址无效时不写入', async () => {
  const storage = new MemoryStorage();
  const written: string[] = [];
  storage.writeMeta = async (key) => void written.push(key);
  await switchAiService(storage, { from: { baseUrl: A, model: 'm' }, to: `${A}/v1`, typed: false });
  await switchAiService(storage, { from: { baseUrl: '', model: 'm' }, to: A, typed: false });
  await switchAiService(storage, { from: { baseUrl: 'api.example.com', model: 'm' }, to: A, typed: false });
  assert.deepEqual(written, []);
});

test('同时保存多个服务、同时换服务，互不覆盖', async () => {
  const storage = new SlowStorage();
  await Promise.all([
    saveAiKey(storage, A, 'sk-a'),
    saveAiKey(storage, B, 'sk-b'),
    switchAiService(storage, { from: { baseUrl: CUSTOM, model: 'm' }, to: A, typed: false }),
    saveAiKey(storage, CUSTOM, 'sk-c'),
  ]);
  assert.equal((await readAiKey(storage, A)).usable, 'sk-a');
  assert.equal((await readAiKey(storage, B)).usable, 'sk-b');
  assert.equal((await readAiKey(storage, CUSTOM)).usable, 'sk-c');
  assert.equal((await listAiServices(storage)).find((item) => item.origin === CUSTOM_ORIGIN)?.model, 'm');
});

test('一次失败不堵住后面的读写', async () => {
  const storage = new MemoryStorage();
  const read = storage.readMeta;
  storage.readMeta = async () => {
    throw new Error('数据库锁住');
  };
  await assert.rejects(listAiServices(storage), /数据库锁住/);
  storage.readMeta = read;
  assert.deepEqual(await listAiServices(storage), []);
});

test('读不出时换服务与移除都抛错，不覆盖已有内容', async () => {
  const storage = new MemoryStorage();
  await saveAiKey(storage, A, 'sk-a');
  const before = await storage.readMeta(AI_SERVICES_META_KEY);
  const read = storage.readMeta;
  storage.readMeta = async () => {
    throw new Error('数据库锁住');
  };
  await assert.rejects(switchAiService(storage, { from: { baseUrl: B, model: 'gpt' }, to: A, typed: false }), /数据库锁住/);
  await assert.rejects(forgetAiService(storage, A), /数据库锁住/);
  storage.readMeta = read;
  assert.equal(await storage.readMeta(AI_SERVICES_META_KEY), before);
});

test('移除服务连密钥一起删除并通知，其他服务不动', async () => {
  const storage = new MemoryStorage();
  await saveAiKey(storage, CUSTOM, 'sk-c');
  await saveAiKey(storage, A, 'sk-a');
  let changed = 0;
  const off = onAiKeyChange(() => (changed += 1));
  await forgetAiService(storage, `${CUSTOM_ORIGIN}/other`);
  off();
  assert.equal(changed, 1);
  assert.deepEqual(await origins(storage), [A]);
  assert.equal((await storage.readMeta(AI_SERVICES_META_KEY))?.includes('sk-c'), false);
  assert.equal((await readAiKey(storage, CUSTOM)).usable, '');
  assert.equal((await readAiKey(storage, A)).usable, 'sk-a');
});

test('解析时跳过不合法的来源与条目，缺的字段补默认值', async () => {
  const storage = new MemoryStorage();
  const services = { [A]: { model: 3 }, 'https://a.com/path': { secret: 'x' }, 不是地址: {}, [B_ORIGIN]: null, [CUSTOM_ORIGIN]: { baseUrl: CUSTOM, model: 'm', secret: 's' } };
  await storage.writeMeta(AI_SERVICES_META_KEY, JSON.stringify({ version: 1, services }));
  assert.deepEqual(await listAiServices(storage), [
    { origin: A, baseUrl: A, model: '', hasKey: false },
    { origin: CUSTOM_ORIGIN, baseUrl: CUSTOM, model: 'm', hasKey: true },
  ]);
});
