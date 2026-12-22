/** 外部服务的连接：按配置建客户端、缓存工具清单，本机程序闲置后结束。 */
import {
  createHttpMcpClient,
  createStdioMcpClient,
  type AiFetch,
  type McpClient,
  type McpClientInfo,
  type McpStdioChannel,
  type McpTool,
} from '@dawn-tick/core';
import { appVersion } from '../channel.ts';
import { mcpCopy as copy } from '../copy/mcp.ts';
import { aiFetch } from '../lib/ai.ts';
import { canRunLocalMcp, supportsNativeHttp } from '../lib/capabilities.ts';
import { revealSecret } from '../lib/credentials.ts';
import { invokeNative } from '../lib/native.ts';
import { logWarn } from '../log.ts';
import { errorMessage } from '../lib/errors.ts';
import type { McpServer } from './servers.ts';

/** 工具清单多久重新核对一次 */
export const TOOLS_FRESH_MS = 10 * 60_000;
/** 本机程序闲置多久后结束 */
const IDLE_MS = 5 * 60_000;

function clientInfo(): McpClientInfo {
  return { name: 'DawnTick', version: appVersion() };
}

/** 桌面端的原生请求默认带外壳的 Origin，MCP 服务会按来源拒绝；置空即不发送。 */
function mcpFetch(): AiFetch {
  const base = aiFetch();
  if (!supportsNativeHttp()) return base;
  return (input, init) => base(input, { ...init, headers: { ...init.headers, Origin: '' } });
}

/** 经 Rust 收发的本机程序；第一次发送时才启动。 */
function nativeChannel(program: string, args: string[], env: Record<string, string>): McpStdioChannel {
  let starting: Promise<number> | null = null;
  let closed = false;
  const session = (): Promise<number> => {
    starting ??= invokeNative<number>('mcp_stdio_start', { program, args, env }).then((id) => {
      if (id === undefined) throw new Error(copy.localUnsupported);
      return id;
    });
    return starting;
  };
  return {
    async send(line, id, timeoutMs, signal) {
      if (closed) throw new Error(copy.serverGone);
      const target = await session();
      signal.throwIfAborted();
      const onAbort = (): void => {
        if (id === null) return;
        const cancel = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } });
        void invokeNative('mcp_stdio_send', { session: target, line: cancel, id: null, timeoutMs: 0 }).catch(() => undefined);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        return (await invokeNative<string | null>('mcp_stdio_send', { session: target, line, id, timeoutMs })) ?? null;
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    },
    async close() {
      closed = true;
      const target = await starting?.catch(() => undefined);
      if (target !== undefined) await invokeNative('mcp_stdio_stop', { session: target });
    },
  };
}

export type McpClientFactory = (server: McpServer, secret: string) => McpClient;

function defaultFactory(server: McpServer, secret: string): McpClient {
  if (server.kind === 'http') return createHttpMcpClient({ url: server.url, token: secret }, mcpFetch(), clientInfo());
  if (!canRunLocalMcp()) throw new Error(copy.localUnsupported);
  const env = secret === '' ? {} : (JSON.parse(secret) as Record<string, string>);
  return createStdioMcpClient(nativeChannel(server.program, server.args, env), clientInfo());
}

let factory: McpClientFactory = defaultFactory;

/** 测试注入：替换真实连接。 */
export function setMcpClientFactoryForTests(next: McpClientFactory | undefined): void {
  factory = next ?? defaultFactory;
  for (const id of [...connections.keys()]) void disconnect(id);
}

interface Connection {
  key: string;
  client: McpClient;
  tools: McpTool[] | null;
  listedAt: number;
  /** 进行中的请求数：大于 0 时不按闲置结束 */
  active: number;
  idle: ReturnType<typeof setTimeout> | null;
}

const connections = new Map<string, Connection>();

function keyOf(server: McpServer): string {
  return JSON.stringify([server.kind, server.url, server.program, server.args, server.secret]);
}

export async function disconnect(serverId: string): Promise<void> {
  const connection = connections.get(serverId);
  if (connection === undefined) return;
  connections.delete(serverId);
  if (connection.idle !== null) clearTimeout(connection.idle);
  await connection.client.close().catch((error: unknown) => logWarn('app', '外部服务断开失败', { message: errorMessage(error) }));
}

async function connectionOf(server: McpServer): Promise<Connection> {
  const key = keyOf(server);
  if (connections.has(server.id) && connections.get(server.id)?.key !== key) await disconnect(server.id);
  let secret: string;
  const existing = connections.get(server.id);
  if (existing !== undefined) return existing;
  try {
    secret = await revealSecret(server.secret);
  } catch {
    throw new Error(copy.secretUnreadable);
  }
  // 解密期间别处可能已经建好
  const raced = connections.get(server.id);
  if (raced?.key === key) return raced;
  const connection: Connection = { key, client: factory(server, secret), tools: null, listedAt: 0, active: 0, idle: null };
  connections.set(server.id, connection);
  return connection;
}

async function use<T>(server: McpServer, task: (connection: Connection) => Promise<T>): Promise<T> {
  const connection = await connectionOf(server);
  if (connection.idle !== null) clearTimeout(connection.idle);
  connection.idle = null;
  connection.active += 1;
  try {
    return await task(connection);
  } catch (error) {
    // 本机程序出错多半已退出，丢掉连接，下次重新启动
    if (server.kind === 'stdio' && connections.get(server.id) === connection) await disconnect(server.id);
    throw error;
  } finally {
    connection.active -= 1;
    if (server.kind === 'stdio' && connection.active === 0 && connections.get(server.id) === connection) {
      connection.idle = setTimeout(() => void disconnect(server.id), IDLE_MS);
      (connection.idle as { unref?: () => void }).unref?.();
    }
  }
}

/** 服务端当前的工具清单；`fresh` 时一定重新取。 */
export function listServerTools(server: McpServer, options: { fresh?: boolean; signal?: AbortSignal } = {}): Promise<McpTool[]> {
  return use(server, async (connection) => {
    if (options.fresh !== true && connection.tools !== null && Date.now() - connection.listedAt < TOOLS_FRESH_MS) return connection.tools;
    const tools = await connection.client.listTools(options.signal);
    connection.tools = tools;
    connection.listedAt = Date.now();
    return tools;
  });
}

export function callServerTool(server: McpServer, tool: McpTool, args: Readonly<Record<string, unknown>>, signal?: AbortSignal) {
  return use(server, (connection) => connection.client.callTool(tool, args, signal));
}
