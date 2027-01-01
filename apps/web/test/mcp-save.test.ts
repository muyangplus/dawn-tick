import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Storage } from '@dawn-tick/core';
import { createStorage } from '@dawn-tick/core/testing';
import { mcpCopy as copy } from '../src/copy/mcp.ts';
import { sealText, setSecretStoreForTests } from '../src/lib/credentials.ts';
import { MCP_SERVERS_META_KEY } from '../src/lib/meta-keys.ts';
import { setMcpClientFactoryForTests } from '../src/mcp/connections.ts';
import { refreshServer, removeServer, saveServer, setServerEnabled } from '../src/mcp/save-server.ts';
import { EMPTY_SERVER_FORM, formOf, type ServerForm } from '../src/mcp/server-form.ts';
import { loadServers, patchServer, patchTool, updateServers, type McpServer } from '../src/mcp/servers.ts';
import { FakeMcp, cipherStore, mcpServer, mcpTool, storedTool } from './kit/mcp.ts';

let fake: FakeMcp;
let storage: Storage;

beforeEach(() => {
  fake = new FakeMcp();
  storage = createStorage();
  setMcpClientFactoryForTests(fake.factory);
  setSecretStoreForTests(cipherStore());
});

afterEach(() => {
  setMcpClientFactoryForTests(undefined);
  setSecretStoreForTests(undefined);
});

const FORM: ServerForm = { ...EMPTY_SERVER_FORM, name: ' 图书馆 ', url: ' https://lib.example.com/mcp ', secret: 'tk-1' };

async function seed(patch: Partial<McpServer> = {}): Promise<McpServer> {
  const server = mcpServer({ secret: 'enc:v1:cipher(tk-1)', tools: [storedTool({ enabled: false, always: true })], ...patch });
  await updateServers(storage, () => [server]);
  return server;
}

test('添加：连接成功后写入配置，令牌以 enc:v1: 存储', async () => {
  const saved = await saveServer(storage, FORM, null);
  assert.equal(fake.made[0]!.secret, 'tk-1', '连接用的是明文令牌');
  assert.equal(saved.secret, 'enc:v1:cipher(tk-1)');
  assert.deepEqual(await loadServers(storage), [
    { ...mcpServer(), id: saved.id, secret: 'enc:v1:cipher(tk-1)', tools: [storedTool()] },
  ]);
  assert.doesNotMatch((await storage.readMeta(MCP_SERVERS_META_KEY))!, /"tk-1"/);
});

test('连接失败：不写配置，关掉连接', async () => {
  fake.error = new Error('无法连接');
  await assert.rejects(saveServer(storage, FORM, null), /无法连接/);
  assert.equal(await storage.readMeta(MCP_SERVERS_META_KEY), undefined);
  assert.equal(fake.closed, 1);

  const server = await seed();
  const before = await storage.readMeta(MCP_SERVERS_META_KEY);
  await assert.rejects(saveServer(storage, { ...formOf(server), url: 'https://new.example.com' }, server.id), /无法连接/);
  assert.equal(await storage.readMeta(MCP_SERVERS_META_KEY), before);
});

test('取消：连接返回后也不写配置', async () => {
  const controller = new AbortController();
  fake.onList = () => controller.abort(new Error('用户停止'));
  await assert.rejects(saveServer(storage, FORM, null, controller.signal), /用户停止/);
  assert.equal(await storage.readMeta(MCP_SERVERS_META_KEY), undefined);
});

test('加密失败与表单不对：不连接也不写', async () => {
  await assert.rejects(saveServer(storage, { ...FORM, name: '' }, null), new RegExp(copy.nameMissing));
  setSecretStoreForTests({
    ...cipherStore(),
    encrypt: async () => {
      throw new Error('key lost');
    },
  });
  await assert.rejects(saveServer(storage, FORM, null), /key lost/);
  assert.equal(fake.made.length, 0);
  assert.equal(await storage.readMeta(MCP_SERVERS_META_KEY), undefined);
});

test('只改名称：沿用令牌、启用状态与工具选择', async () => {
  const server = await seed({ enabled: false });
  await saveServer(storage, { ...formOf(server), name: '新名' }, server.id);
  assert.deepEqual(await loadServers(storage), [{ ...server, name: '新名' }]);
  assert.equal(fake.made[0]!.secret, 'tk-1');
});

test('改了地址：旧令牌与「不再询问」都不带过去', async () => {
  const server = await seed();
  await saveServer(storage, { ...formOf(server), url: 'https://new.example.com/mcp' }, server.id);
  assert.equal(fake.made.length, 1);
  assert.equal(fake.made[0]!.secret, '', '旧令牌不发给新地址');
  const [saved] = await loadServers(storage);
  assert.equal(saved!.secret, '');
  assert.deepEqual(saved!.tools, [{ tool: mcpTool(), enabled: true, always: false }]);
});

test('改了地址并填新令牌：用新令牌', async () => {
  const server = await seed();
  await saveServer(storage, { ...formOf(server), url: 'https://new.example.com/mcp', secret: 'tk-2' }, server.id);
  assert.equal(fake.made[0]!.secret, 'tk-2');
  assert.equal((await loadServers(storage))[0]!.secret, 'enc:v1:cipher(tk-2)');
});

test('勾选清除：令牌置空，其余保留', async () => {
  const server = await seed();
  await saveServer(storage, { ...formOf(server), clearSecret: true }, server.id);
  assert.deepEqual(await loadServers(storage), [{ ...server, secret: '' }]);
});

test('保存期间在别处改过的工具选择不被盖掉', async () => {
  const server = await seed({ tools: [storedTool()] });
  let other: Promise<unknown> = Promise.resolve();
  fake.onList = () => {
    other = updateServers(storage, (list) => patchTool(list, server.id, 'search', { enabled: false }));
  };
  await saveServer(storage, { ...formOf(server), name: '新名' }, server.id);
  await other;
  const [saved] = await loadServers(storage);
  assert.equal(saved!.name, '新名');
  assert.equal(saved!.tools[0]!.enabled, false);
});

test('正在修改的服务已被删除：报错', async () => {
  await assert.rejects(saveServer(storage, FORM, 'gone'), new RegExp(copy.serverGone));
});

test('本机程序：环境变量整体加密，连接时解开', async () => {
  const saved = await saveServer(storage, { ...EMPTY_SERVER_FORM, kind: 'stdio', name: '本机', program: ' npx ', args: '-y\nx', secret: 'TOKEN=s3cret', url: 'https://忽略' }, null);
  assert.deepEqual([saved.program, saved.args, saved.url], ['npx', ['-y', 'x'], '']);
  assert.equal(saved.secret, 'enc:v1:cipher({"TOKEN":"s3cret"})');
  assert.equal(fake.made[0]!.secret, '{"TOKEN":"s3cret"}');
});

test('刷新：重新取清单并合并；失败时配置不动', async () => {
  const server = await seed();
  fake.live = [mcpTool({ description: '变了' }), mcpTool({ name: 'new' })];
  assert.equal(await refreshServer(storage, server), 2);
  assert.deepEqual((await loadServers(storage))[0]!.tools, [
    { tool: mcpTool({ description: '变了' }), enabled: false, always: false },
    { tool: mcpTool({ name: 'new' }), enabled: true, always: false },
  ]);
  const before = await storage.readMeta(MCP_SERVERS_META_KEY);
  fake.error = new Error('无法连接');
  await assert.rejects(refreshServer(storage, server), /无法连接/);
  assert.equal(await storage.readMeta(MCP_SERVERS_META_KEY), before);
});

test('停用与删除都断开连接', async () => {
  const server = await seed();
  await refreshServer(storage, server);
  await setServerEnabled(storage, server.id, false);
  assert.equal((await loadServers(storage))[0]!.enabled, false);
  assert.equal(fake.closed, 1);
  await updateServers(storage, (list) => patchServer(list, server.id, { enabled: true }));
  await refreshServer(storage, server);
  await removeServer(storage, server.id);
  assert.deepEqual(await loadServers(storage), []);
  assert.equal(fake.closed, 2);
});

test('sealText：能加密时封信封；没有加密能力时原样并标记，拒绝冒充信封的明文', async () => {
  assert.deepEqual(await sealText('tk'), { value: 'enc:v1:cipher(tk)', encrypted: true });
  assert.deepEqual(await sealText(''), { value: '', encrypted: true });
  setSecretStoreForTests(null);
  assert.deepEqual(await sealText('tk'), { value: 'tk', encrypted: false });
  await assert.rejects(sealText('enc:v1:x'));
});
