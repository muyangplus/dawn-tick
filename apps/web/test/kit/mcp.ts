import type { McpCallResult, McpClient, McpTool } from '@dawn-tick/core';
import type { McpServer, StoredTool } from '../../src/mcp/servers.ts';
import type { SecretStore } from '../../src/lib/credentials.ts';

export function mcpTool(patch: Partial<McpTool> = {}): McpTool {
  return {
    name: 'search',
    title: '查书',
    description: '按书名查馆藏',
    inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
    ...patch,
  };
}

export function storedTool(patch: Partial<StoredTool> = {}): StoredTool {
  return { tool: mcpTool(), enabled: true, always: false, ...patch };
}

export function mcpServer(patch: Partial<McpServer> = {}): McpServer {
  return {
    id: 'lib1',
    name: '图书馆',
    kind: 'http',
    enabled: true,
    url: 'https://lib.example.com/mcp',
    program: '',
    args: [],
    secret: '',
    tools: [storedTool()],
    ...patch,
  };
}

/** 假服务：`live` 为服务端当前的工具清单，可随时改；`error` 非空时列工具失败。 */
export class FakeMcp {
  live: McpTool[] = [mcpTool()];
  error: Error | null = null;
  onList: (() => void) | null = null;
  result: McpCallResult = { text: '三本在馆', isError: false };
  readonly made: Array<{ server: McpServer; secret: string }> = [];
  readonly calls: Array<{ tool: McpTool; args: Readonly<Record<string, unknown>> }> = [];
  lists = 0;
  closed = 0;

  readonly factory = (server: McpServer, secret: string): McpClient => {
    this.made.push({ server, secret });
    return {
      listTools: async () => {
        this.lists += 1;
        this.onList?.();
        if (this.error !== null) throw this.error;
        return this.live;
      },
      callTool: async (tool, args) => {
        this.calls.push({ tool, args });
        return this.result;
      },
      close: async () => {
        this.closed += 1;
      },
    };
  };
}

/** 密文是 `cipher(明文)` 的密钥库。 */
export function cipherStore(): SecretStore {
  return {
    encrypt: async (plaintext) => `cipher(${plaintext})`,
    decrypt: async (ciphertext) => {
      const matched = /^cipher\((.*)\)$/s.exec(ciphertext);
      if (matched === null) throw new Error('密文损坏');
      return matched[1] as string;
    },
    isAvailable: async () => true,
  };
}

/** 把运行环境伪装成桌面壳，`invoke` 接管原生命令；返回还原函数。 */
export function installDesktop(invoke: (command: string, args: Record<string, unknown>) => unknown = () => undefined): () => void {
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown; window?: unknown };
  const previous = { tauri: scope.__TAURI_INTERNALS__, window: scope.window };
  scope.__TAURI_INTERNALS__ = { invoke: async (command: string, args: Record<string, unknown>) => invoke(command, args) };
  scope.window = globalThis;
  return () => {
    if (previous.tauri === undefined) delete scope.__TAURI_INTERNALS__;
    else scope.__TAURI_INTERNALS__ = previous.tauri;
    if (previous.window === undefined) delete scope.window;
    else scope.window = previous.window;
  };
}
