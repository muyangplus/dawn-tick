import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mcpCopy as copy } from '../src/copy/mcp.ts';
import { setSecretStoreForTests } from '../src/lib/credentials.ts';
import { TOOLS_FRESH_MS, callServerTool, disconnect, listServerTools, setMcpClientFactoryForTests } from '../src/mcp/connections.ts';
import { FakeMcp, cipherStore, installDesktop, mcpServer, mcpTool } from './kit/mcp.ts';

let fake: FakeMcp;

beforeEach(() => {
  fake = new FakeMcp();
  setMcpClientFactoryForTests(fake.factory);
  setSecretStoreForTests(cipherStore());
});

afterEach(() => {
  setMcpClientFactoryForTests(undefined);
  setSecretStoreForTests(undefined);
});

test('工具清单缓存十分钟；fresh 时重新取', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const server = mcpServer();
  await listServerTools(server);
  await listServerTools(server);
  assert.equal(fake.lists, 1);
  await listServerTools(server, { fresh: true });
  assert.equal(fake.lists, 2);
  t.mock.timers.tick(TOOLS_FRESH_MS);
  await listServerTools(server);
  assert.equal(fake.lists, 3);
  assert.equal(fake.made.length, 1, '同一份配置复用连接');
});

test('地址或令牌变了：关掉旧连接，另建一个', async () => {
  await listServerTools(mcpServer());
  await listServerTools(mcpServer({ url: 'https://new.example.com' }));
  await listServerTools(mcpServer({ url: 'https://new.example.com', secret: 'enc:v1:cipher(tk)' }));
  assert.equal(fake.made.length, 3);
  assert.equal(fake.closed, 2);
  assert.equal(fake.made[2]!.secret, 'tk');
});

test('令牌解不开：提示重新填写，不建连接', async () => {
  await assert.rejects(listServerTools(mcpServer({ secret: 'enc:v1:坏' })), new RegExp(copy.secretUnreadable));
  assert.equal(fake.made.length, 0);
});

test('本机程序出错后丢掉连接，下次重新启动；远程服务保留', async () => {
  fake.error = new Error('退出');
  const local = mcpServer({ id: 'loc1', kind: 'stdio', program: 'npx', url: '' });
  await assert.rejects(listServerTools(local), /退出/);
  assert.equal(fake.closed, 1);
  await assert.rejects(listServerTools(mcpServer()), /退出/);
  assert.equal(fake.closed, 1);
  fake.error = null;
  await listServerTools(local);
  assert.equal(fake.made.length, 3);
});

test('本机程序闲置五分钟后结束，期间用过重新计时；远程服务不受影响', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const local = mcpServer({ id: 'loc1', kind: 'stdio', program: 'npx', url: '' });
  await listServerTools(mcpServer());
  await listServerTools(local);
  t.mock.timers.tick(4 * 60_000);
  await callServerTool(local, mcpTool(), {});
  t.mock.timers.tick(4 * 60_000);
  assert.equal(fake.closed, 0);
  t.mock.timers.tick(60_000);
  assert.equal(fake.closed, 1);
});

test('非桌面端不启动本机程序', async () => {
  setMcpClientFactoryForTests(undefined);
  await assert.rejects(listServerTools(mcpServer({ kind: 'stdio', program: 'npx', url: '' })), new RegExp(copy.localUnsupported));
});

interface Invoked {
  command: string;
  args: Record<string, unknown>;
}

test('桌面端本机程序：经原生命令启动、收发、停止，环境变量解密后传入', async (t) => {
  const invoked: Invoked[] = [];
  t.after(
    installDesktop((command, args) => {
      invoked.push({ command, args });
      if (command === 'mcp_stdio_start') return 7;
      if (command !== 'mcp_stdio_send') return undefined;
      const rpc = JSON.parse(String(args['line'])) as { id: number; method: string };
      const results: Record<string, unknown> = { 'server/discover': {}, 'tools/list': { tools: [mcpTool()] } };
      const result = results[rpc.method] ?? { content: [{ type: 'text', text: '好' }] };
      return JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result });
    }),
  );
  setMcpClientFactoryForTests(undefined);
  const local = mcpServer({ id: 'loc1', kind: 'stdio', program: 'npx', args: ['-y', 'x'], url: '', secret: 'enc:v1:cipher({"TOKEN":"s"})' });
  assert.deepEqual(await listServerTools(local), [mcpTool()]);
  assert.equal((await callServerTool(local, mcpTool(), { q: '高数' })).text, '好');
  await disconnect('loc1');
  assert.deepEqual(invoked.map((item) => item.command), ['mcp_stdio_start', 'mcp_stdio_send', 'mcp_stdio_send', 'mcp_stdio_send', 'mcp_stdio_stop']);
  assert.deepEqual(invoked[0]!.args, { program: 'npx', args: ['-y', 'x'], env: { TOKEN: 's' } });
  assert.deepEqual([invoked[1]!.args['session'], invoked[1]!.args['id'], invoked[1]!.args['timeoutMs']], [7, 1, 30_000]);
  assert.deepEqual(invoked[4]!.args, { session: 7 });
});

test('桌面端本机程序：调用中取消会通知程序并结束它', async (t) => {
  const invoked: Invoked[] = [];
  const controller = new AbortController();
  t.after(
    installDesktop((command, args) => {
      invoked.push({ command, args });
      if (command === 'mcp_stdio_start') return 7;
      if (command !== 'mcp_stdio_send') return undefined;
      const rpc = JSON.parse(String(args['line'])) as { id?: number; method: string };
      if (rpc.method === 'server/discover') return JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: {} });
      if (rpc.method === 'tools/list') return JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { tools: [] } });
      if (rpc.method !== 'tools/call') return null;
      setImmediate(() => controller.abort(new Error('用户停止')));
      return new Promise(() => undefined);
    }),
  );
  setMcpClientFactoryForTests(undefined);
  const local = mcpServer({ id: 'loc1', kind: 'stdio', program: 'npx', url: '' });
  await assert.rejects(callServerTool(local, mcpTool(), {}, controller.signal), /用户停止/);
  await new Promise((resolve) => setImmediate(resolve));
  const sent = invoked.filter((item) => item.command === 'mcp_stdio_send').map((item) => JSON.parse(String(item.args['line'])) as { id?: number; method: string; params?: unknown });
  const call = sent.find((item) => item.method === 'tools/call');
  assert.deepEqual(sent.at(-1), { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: call?.id } });
  assert.ok(invoked.some((item) => item.command === 'mcp_stdio_stop'));
});
