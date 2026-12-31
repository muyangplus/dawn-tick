import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mcpAccessCopy, mcpAccessModelCopy } from '../src/copy/mcp-access.ts';
import { setSecretStoreForTests } from '../src/lib/credentials.ts';
import { MCP_ACCESS_META_KEY } from '../src/lib/meta-keys.ts';
import { MCP_ACCESS_EVENT, type McpAccessRequest } from '../src/lib/native.ts';
import { logsText } from '../src/log.ts';
import type { AccessBridge } from '../src/mcp-access/bridge.ts';
import { accessToken, claudeDesktopConfig, loadAccessConfig } from '../src/mcp-access/config.ts';
import { accessState, connectAccess, decideChanges, rotateAccessToken, subscribeAccess, updateAccess } from '../src/mcp-access/service.ts';
import { cipherStore } from './kit/mcp.ts';
import { accessFixture, courseNames, type AccessFixture } from './kit/mcp-access.ts';

async function until(ready: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.fail(`等不到：${what}`);
}

/** 内存里的原生监听：`send` 相当于外部软件发来一条工具调用。 */
class FakeBridge implements AccessBridge {
  readonly starts: Array<{ port: number; lan: boolean; token: string }> = [];
  readonly replies = new Map<number, { status: number; body: string }>();
  startError: Error | null = null;
  pollError: Error | null = null;
  stops = 0;
  private readonly queue: McpAccessRequest[] = [];
  private listener: (() => void) | null = null;
  private nextId = 0;

  get listening(): boolean {
    return this.listener !== null;
  }

  async start(options: { port: number; lan: boolean; token: string }) {
    this.starts.push(options);
    if (this.startError !== null) throw this.startError;
    return { port: options.port, lanHost: options.lan ? '192.168.1.5' : null, program: null };
  }

  async stop(): Promise<void> {
    this.stops += 1;
  }

  async poll(): Promise<McpAccessRequest | null> {
    const error = this.pollError;
    this.pollError = null;
    if (error !== null) throw error;
    return this.queue.shift() ?? null;
  }

  async respond(id: number, status: number, body: string): Promise<void> {
    this.replies.set(id, { status, body });
  }

  async onRequest(listener: () => void): Promise<() => void> {
    this.listener = listener;
    return () => {
      this.listener = null;
    };
  }

  /** 只入队，不通知。 */
  push(name: string, args: Record<string, unknown> = {}): number {
    this.nextId += 1;
    this.queue.push({ id: this.nextId, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    return this.nextId;
  }

  notify(): void {
    this.listener?.();
  }

  send(name: string, args: Record<string, unknown> = {}): number {
    const id = this.push(name, args);
    this.notify();
    return id;
  }

  async reply(id: number): Promise<{ text: string; isError: boolean }> {
    await until(() => this.replies.has(id), `请求 ${id} 的答复`);
    const { result } = JSON.parse(this.replies.get(id)!.body) as { result: { content: [{ text: string }]; isError: boolean } };
    return { text: result.content[0].text, isError: result.isError };
  }
}

/** 接上服务；用例结束时断开，状态是模块级的。 */
async function connect(t: TestContext, enabled = true): Promise<{ bridge: FakeBridge; fixture: AccessFixture; disconnect: () => Promise<void> }> {
  setSecretStoreForTests(cipherStore());
  const fixture = await accessFixture();
  const bridge = new FakeBridge();
  const off = connectAccess({ ...fixture.deps, bridge });
  const disconnect = async (): Promise<void> => {
    off();
    await until(() => !bridge.listening, '断开');
    // 排到断开之后，确认它已经做完
    await updateAccess({}).catch(() => undefined);
  };
  t.after(async () => {
    await disconnect();
    setSecretStoreForTests(undefined);
  });
  await until(() => bridge.listening, '接上');
  if (enabled) await updateAccess({ enabled: true });
  return { bridge, fixture, disconnect };
}

test('默认不监听；开启时生成令牌，关闭后停止', async (t) => {
  const { bridge, fixture } = await connect(t, false);
  await updateAccess({ port: 20000 });
  assert.equal(bridge.starts.length, 0);
  assert.equal(accessState().listen, null);

  let updates = 0;
  t.after(subscribeAccess(() => (updates += 1)));
  await updateAccess({ enabled: true });
  assert.equal(bridge.starts.length, 1);
  const [started] = bridge.starts;
  assert.match(started!.token, /^[0-9a-f]{64}$/);
  assert.deepEqual([started!.port, started!.lan], [20000, false]);
  assert.equal(accessState().listen?.port, 20000);
  assert.deepEqual([accessState().starting, accessState().error], [false, null]);
  assert.ok(updates > 0);

  const stops = bridge.stops;
  await updateAccess({ enabled: false });
  assert.equal(bridge.stops, stops + 1);
  assert.equal(accessState().listen, null);
  assert.equal((await loadAccessConfig(fixture.storage)).enabled, false);
});

test('重新接上：按保存的设置自动监听，令牌不变', async (t) => {
  const { bridge, fixture, disconnect } = await connect(t);
  await disconnect();
  assert.ok(bridge.stops > 0);
  assert.equal(accessState().config.enabled, false, '断开后状态复位');
  const next = new FakeBridge();
  const off = connectAccess({ ...fixture.deps, bridge: next });
  t.after(off);
  await until(() => accessState().listen !== null, '自动监听');
  assert.deepEqual(next.starts, bridge.starts);
});

test('令牌不以明文进 app_meta 与日志；更换后用新令牌重新监听', async (t) => {
  const { bridge, fixture } = await connect(t);
  await rotateAccessToken();
  bridge.startError = new Error('端口被占用');
  await updateAccess({ port: 20001 });
  const tokens = bridge.starts.map((item) => item.token);
  assert.equal(tokens.length, 3);
  assert.notEqual(tokens[0], tokens[1]);
  assert.equal(tokens[1], tokens[2], '换端口不换令牌');
  assert.equal(await accessToken(accessState().config), tokens[1]);
  const { secret } = JSON.parse((await fixture.storage.readMeta(MCP_ACCESS_META_KEY))!) as { secret: string };
  assert.equal(secret, `enc:v1:cipher(${tokens[1]})`);
  for (const token of tokens) assert.equal(logsText().includes(token), false);
});

test('开启失败写进状态，不抛出；下次成功后清掉', async (t) => {
  const { bridge } = await connect(t, false);
  bridge.startError = new Error('端口被占用');
  await updateAccess({ enabled: true });
  assert.match(accessState().error ?? '', /端口被占用/);
  assert.deepEqual([accessState().listen, accessState().starting, accessState().config.enabled], [null, false, true]);
  bridge.startError = null;
  await updateAccess({ port: 20002 });
  assert.equal(accessState().error, null);
  assert.equal(accessState().listen?.port, 20002);
});

test('没接上时改设置报错', async () => {
  await assert.rejects(updateAccess({ enabled: true }), new RegExp(mcpAccessCopy.unsupported));
});

test('一次通知取空队列；处理途中来的也不漏', async (t) => {
  const { bridge } = await connect(t);
  const first = [bridge.push('get_today'), bridge.push('list_courses')];
  bridge.notify();
  bridge.notify();
  const later = bridge.send('list_periods');
  for (const id of [...first, later]) assert.equal((await bridge.reply(id)).isError, false);
  assert.equal(accessState().view.calls, 3);
});

test('读取请求失败后，下一次通知照常处理', async (t) => {
  const { bridge } = await connect(t);
  bridge.pollError = new Error('桥断了');
  const id = bridge.send('get_today');
  await until(() => bridge.pollError === null, '失败的读取');
  await new Promise((resolve) => setTimeout(resolve, 5));
  bridge.notify();
  assert.equal((await bridge.reply(id)).isError, false);
});

test('等用户确认的请求不挡后面的；确认后拿到结果', async (t) => {
  const { bridge, fixture } = await connect(t);
  fixture.flags.waitMs = 60_000;
  const slow = bridge.send('update_course', { id: fixture.courseId, name: '高数' });
  await until(() => accessState().view.waiting.length === 1, '等待确认');
  const quick = bridge.send('get_today');
  await bridge.reply(quick);
  assert.equal(bridge.replies.has(slow), false);
  const ids = accessState().view.waiting.map((item) => item.id);
  await decideChanges(ids, ids);
  assert.equal((await bridge.reply(slow)).isError, false);
  assert.deepEqual(await courseNames(fixture.storage), ['高数']);
});

test('关闭：等待中的改动作废，之后轮到的请求被拒绝', async (t) => {
  const { bridge, fixture } = await connect(t);
  fixture.flags.waitMs = 60_000;
  const waiting = bridge.send('update_course', { id: fixture.courseId, name: '高数' });
  await until(() => accessState().view.waiting.length === 1, '等待确认');
  await updateAccess({ enabled: false });
  assert.equal((await bridge.reply(waiting)).text, mcpAccessModelCopy.denied);
  assert.equal(accessState().view.waiting.length, 0);
  const late = bridge.send('create_course', { name: '大学英语' });
  assert.deepEqual(await bridge.reply(late), { text: mcpAccessCopy.serviceStopped, isError: true });
  assert.deepEqual(await courseNames(fixture.storage), ['高等数学']);
});

test('关闭时还在排队的新增不再写入', async (t) => {
  const { bridge, fixture } = await connect(t, false);
  let release = (): void => undefined;
  let snapshotting = false;
  // 快照做到一半时关闭
  const held = new Promise<void>((resolve) => (release = resolve));
  fixture.hold = () => {
    snapshotting = true;
    return held;
  };
  await updateAccess({ enabled: true });
  const ids = [bridge.send('create_course', { name: '大学英语' }), bridge.send('create_course', { name: '大学物理' })];
  await until(() => snapshotting, '快照开始');
  await updateAccess({ enabled: false });
  release();
  for (const id of ids) assert.deepEqual(await bridge.reply(id), { text: mcpAccessCopy.serviceStopped, isError: true });
  assert.deepEqual(await courseNames(fixture.storage), ['高等数学']);
});

/* ---------- 跨语言静态核对；命令名与插件方法名另有测试 ---------- */

const source = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('事件名、转接参数、令牌长度与超时：Rust、Kotlin 与 TS 一致', () => {
  const rust = source('desktop/src-tauri/src/mcp_access.rs');
  const rustConst = (name: string): string | undefined => new RegExp(`const ${name}: &str = "([^"]*)";`).exec(rust)?.[1];
  assert.equal(rustConst('REQUEST_EVENT'), MCP_ACCESS_EVENT);
  const { args, env } = (JSON.parse(claudeDesktopConfig('p', 'u', 't')) as { mcpServers: { dawntick: { args: string[]; env: Record<string, string> } } })
    .mcpServers.dawntick;
  assert.deepEqual(args, [rustConst('RELAY_ARG')]);
  assert.deepEqual(env, { [rustConst('URL_ENV')!]: 'u', [rustConst('TOKEN_ENV')!]: 't' });

  const android = 'mobile/android/app/src/main/java/com/dawntick/app/';
  const plugin = source(`${android}lan/McpAccessPlugin.kt`);
  assert.equal(/MIN_TOKEN_LEN: usize = (\d+)/.exec(rust)?.[1], '32');
  assert.equal(/MIN_TOKEN_LENGTH = (\d+)/.exec(plugin)?.[1], '32');
  assert.match(plugin, /REQUEST_EVENT = "request"/);
  assert.match(source(`${android}MainActivity.java`), /registerPlugin\(McpAccessPlugin\.class\)/);
  // 转接程序等 30 秒，监听要先答
  assert.match(source('desktop/src-tauri/src/lan_sync.rs'), /MCP_RESPONSE_TIMEOUT: Duration = Duration::from_secs\(28\)/);
  assert.match(source(`${android}lan/LanSyncServer.kt`), /MCP_RESPONSE_TIMEOUT_MS = 28_000L/);
  assert.match(rust, /RELAY_TIMEOUT_MS: u64 = 30_000/);
});
