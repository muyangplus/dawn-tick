/** 外部 AI 访问的设置：存在 `app_meta`，令牌加密在内，不进备份与同步。 */
import type { Storage } from '@dawn-tick/core';
import { revealSecret, sealText } from '../lib/credentials.ts';
import { MCP_ACCESS_META_KEY } from '../lib/meta-keys.ts';
import { readMetaJson, writeMetaJson } from '../lib/meta.ts';

/** 固定端口：外部软件的配置里写着它，不能每次换。 */
export const MCP_ACCESS_DEFAULT_PORT = 17645;

export interface McpAccessConfig {
  enabled: boolean;
  /** 是否接受局域网里的其他设备 */
  lan: boolean;
  port: number;
  /** 令牌的信封文本；空串表示还没生成 */
  secret: string;
}

export const MCP_ACCESS_DEFAULTS: McpAccessConfig = { enabled: false, lan: false, port: MCP_ACCESS_DEFAULT_PORT, secret: '' };

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

export function parseAccessConfig(value: unknown): McpAccessConfig | null {
  if (value === null || typeof value !== 'object') return null;
  const { version, enabled, lan, port, secret } = value as Record<string, unknown>;
  if (version !== 1 || typeof port !== 'number' || !isValidPort(port) || typeof secret !== 'string') return null;
  return { enabled: enabled === true, lan: lan === true, port, secret };
}

export function loadAccessConfig(storage: Storage): Promise<McpAccessConfig> {
  return readMetaJson(storage, MCP_ACCESS_META_KEY, { parse: parseAccessConfig, fallback: MCP_ACCESS_DEFAULTS, scope: 'app' });
}

export async function saveAccessConfig(storage: Storage, config: McpAccessConfig): Promise<void> {
  await writeMetaJson(storage, MCP_ACCESS_META_KEY, { version: 1, ...config }, { scope: 'app' });
}

/** 256 位随机令牌。 */
export function newAccessToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function withNewToken(config: McpAccessConfig): Promise<McpAccessConfig> {
  return { ...config, secret: (await sealText(newAccessToken())).value };
}

export function accessToken(config: McpAccessConfig): Promise<string> {
  return revealSecret(config.secret);
}

// ---- 给外部软件的配置 ----

export function accessUrl(host: string, port: number): string {
  return `http://${host}:${port}/mcp`;
}

export function claudeCodeCommand(url: string, token: string): string {
  return `claude mcp add --transport http dawntick ${url} --header "Authorization: Bearer ${token}"`;
}

/** Claude Desktop 只会启动本机程序，由晓刻的转接模式连到正在运行的晓刻。 */
export function claudeDesktopConfig(program: string, url: string, token: string): string {
  const dawntick = { command: program, args: ['--mcp-relay'], env: { DAWNTICK_MCP_URL: url, DAWNTICK_MCP_TOKEN: token } };
  return JSON.stringify({ mcpServers: { dawntick } }, null, 2);
}
