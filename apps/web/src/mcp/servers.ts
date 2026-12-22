/**
 * 外部服务（MCP）的配置：存在 `app_meta`，机密部分加密在内，不进备份与同步。
 * 工具清单一并存下：助手不必每轮都连接，也用来发现工具定义被服务端改过。
 */
import { externalToolName, sameMcpTool, type McpTool, type Storage } from '@dawn-tick/core';
import { MCP_SERVERS_META_KEY } from '../lib/meta-keys.ts';
import { readMetaJson, writeMetaJson } from '../lib/meta.ts';

export type McpServerKind = 'http' | 'stdio';

export interface StoredTool {
  tool: McpTool;
  /** 是否交给助手使用 */
  enabled: boolean;
  /** 用户选过「以后不再询问」 */
  always: boolean;
}

export interface McpServer {
  /** 小写字母与数字，拼进函数名 */
  id: string;
  name: string;
  kind: McpServerKind;
  enabled: boolean;
  url: string;
  program: string;
  args: string[];
  /** 信封文本：http 为访问令牌，stdio 为环境变量的 JSON；空串表示没有 */
  secret: string;
  tools: StoredTool[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toolOf(value: unknown): StoredTool | null {
  if (!isRecord(value) || !isRecord(value['tool'])) return null;
  const { name, title, description, inputSchema } = value['tool'];
  if (typeof name !== 'string' || typeof description !== 'string' || !isRecord(inputSchema)) return null;
  return {
    tool: { name, title: typeof title === 'string' ? title : null, description, inputSchema },
    enabled: value['enabled'] === true,
    always: value['always'] === true,
  };
}

function serverOf(value: unknown): McpServer | null {
  if (!isRecord(value)) return null;
  const { id, name, kind, enabled, url, program, args, secret, tools } = value;
  if (typeof id !== 'string' || !/^[a-z0-9]+$/.test(id) || typeof name !== 'string') return null;
  if (kind !== 'http' && kind !== 'stdio') return null;
  if (typeof url !== 'string' || typeof program !== 'string' || typeof secret !== 'string') return null;
  if (!Array.isArray(args) || !args.every((item) => typeof item === 'string') || !Array.isArray(tools)) return null;
  return {
    id,
    name,
    kind,
    enabled: enabled === true,
    url,
    program,
    args: args as string[],
    secret,
    tools: tools.map(toolOf).filter((tool) => tool !== null),
  };
}

/** 单个服务的内容不对时丢掉那一个，其余照常可用。 */
export function parseServers(value: unknown): McpServer[] | null {
  if (!isRecord(value) || value['version'] !== 1 || !Array.isArray(value['servers'])) return null;
  return value['servers'].map(serverOf).filter((server) => server !== null);
}

export function loadServers(storage: Storage): Promise<McpServer[]> {
  return readMetaJson(storage, MCP_SERVERS_META_KEY, { parse: parseServers, fallback: [], scope: 'app' });
}

let queue: Promise<unknown> = Promise.resolve();

/** 读出最新配置、修改、写回；设置页与助手可能同时改，排队执行。 */
export function updateServers(storage: Storage, change: (servers: McpServer[]) => McpServer[]): Promise<McpServer[]> {
  const run = async (): Promise<McpServer[]> => {
    const next = change(await loadServers(storage));
    await writeMetaJson(storage, MCP_SERVERS_META_KEY, { version: 1, servers: next }, { scope: 'app' });
    return next;
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

export function patchServer(servers: readonly McpServer[], id: string, patch: Partial<McpServer>): McpServer[] {
  return servers.map((server) => (server.id === id ? { ...server, ...patch } : server));
}

export function patchTool(servers: readonly McpServer[], id: string, toolName: string, patch: Partial<StoredTool>): McpServer[] {
  return servers.map((server) =>
    server.id === id
      ? { ...server, tools: server.tools.map((item) => (item.tool.name === toolName ? { ...item, ...patch } : item)) }
      : server,
  );
}

/** 用服务端的最新清单更新：新工具默认启用；定义变了的收回「不再询问」。 */
export function mergeTools(previous: readonly StoredTool[], live: readonly McpTool[]): StoredTool[] {
  return live.map((tool) => {
    const old = previous.find((item) => item.tool.name === tool.name);
    if (old === undefined) return { tool, enabled: true, always: false };
    return { tool, enabled: old.enabled, always: old.always && sameMcpTool(old.tool, tool) };
  });
}

export function newServerId(taken: readonly McpServer[], random: () => number = Math.random): string {
  for (;;) {
    const id = Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0');
    if (!taken.some((server) => server.id === id)) return id;
  }
}

/** 按函数名找回服务与工具；停用的不算。 */
export function findTool(servers: readonly McpServer[], action: string): { server: McpServer; item: StoredTool } | null {
  for (const server of servers) {
    if (!server.enabled) continue;
    const item = server.tools.find((tool) => tool.enabled && externalToolName(server.id, tool.tool.name) === action);
    if (item !== undefined) return { server, item };
  }
  return null;
}
