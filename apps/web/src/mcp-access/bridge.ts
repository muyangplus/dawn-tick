/** 外部 AI 访问的原生通道：开停监听、取请求、回写响应。 */
import { isAndroidApp, isDesktopApp } from '../lib/capabilities.ts';
import { mcpAccessCopy } from '../copy/mcp-access.ts';
import { MCP_ACCESS_EVENT, invokeNative, type McpAccessListen, type McpAccessRequest } from '../lib/native.ts';
import { PLUGIN_NAMES, loadPlugin, type McpAccessPlugin } from '../lib/plugins.ts';

export interface AccessBridge {
  start(options: { port: number; lan: boolean; token: string }): Promise<McpAccessListen>;
  stop(): Promise<void>;
  poll(): Promise<McpAccessRequest | null>;
  respond(id: number, status: number, body: string): Promise<void>;
  /** 有新请求时回调；返回取消监听的函数 */
  onRequest(listener: () => void): Promise<() => void>;
}

function requestOf(raw: Partial<McpAccessRequest> | null | undefined): McpAccessRequest | null {
  if (raw === null || raw === undefined || typeof raw.id !== 'number' || typeof raw.body !== 'string') return null;
  return { id: raw.id, body: raw.body, headers: raw.headers ?? {} };
}

const desktopBridge: AccessBridge = {
  async start(options) {
    const listen = await invokeNative<McpAccessListen>('mcp_access_start', options);
    if (listen === undefined) throw new Error(mcpAccessCopy.unsupported);
    return listen;
  },
  stop: () => invokeNative('mcp_access_stop'),
  poll: async () => requestOf(await invokeNative<McpAccessRequest | null>('mcp_access_poll')),
  respond: (id, status, body) => invokeNative('mcp_access_respond', { id, status, body }),
  async onRequest(listener) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen(MCP_ACCESS_EVENT, listener);
  },
};

async function plugin(): Promise<McpAccessPlugin> {
  const loaded = await loadPlugin<McpAccessPlugin>(PLUGIN_NAMES.mcpAccess);
  if (loaded === null) throw new Error(mcpAccessCopy.unsupported);
  return loaded;
}

const androidBridge: AccessBridge = {
  // 手机上没有别的本机 AI 软件可连，开启即接受局域网
  start: async ({ port, token }) => (await plugin()).start({ port, token }),
  stop: async () => (await plugin()).stop(),
  poll: async () => requestOf(await (await plugin()).poll()),
  respond: async (id, status, body) => (await plugin()).respond({ id, status, body }),
  async onRequest(listener) {
    const handle = await (await plugin()).addListener('request', listener);
    return () => void handle.remove();
  },
};

export function platformBridge(): AccessBridge | null {
  if (isDesktopApp()) return desktopBridge;
  return isAndroidApp() ? androidBridge : null;
}
