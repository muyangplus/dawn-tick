/**
 * MCP 服务端的协议层：把一条 HTTP 请求变成一条响应，不碰网络与业务。
 * 新版（2026-07-28，每个请求自带版本）与旧版（initialize 握手）都支持；两者都不记会话。
 * 来源与令牌由原生层先行检查，走到这里的请求已经通过。
 */
import { MCP_LEGACY_VERSIONS, MCP_MODERN_VERSION } from './mcp.ts';

export interface McpServerTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface McpServerCall {
  name: string;
  args: Record<string, unknown>;
  /** 对方自报的名称，只用于显示；旧版协议里为 null */
  client: string | null;
}

export interface McpServerDeps {
  info: { name: string; title: string; version: string };
  /** 给模型看的用法说明 */
  instructions: string;
  tools: readonly McpServerTool[];
  /** 执行工具；抛出的错误作为工具失败交回模型 */
  call(call: McpServerCall): Promise<unknown>;
}

export interface McpHttpRequest {
  /** 键为小写 */
  headers: Readonly<Record<string, string>>;
  body: string;
}

export interface McpHttpReply {
  status: number;
  body: string;
}

type Json = Record<string, unknown>;

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;

const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CLIENT = 'io.modelcontextprotocol/clientInfo';
const META_SERVER = 'io.modelcontextprotocol/serverInfo';
const CLIENT_NAME_LIMIT = 60;

const SUPPORTED: readonly string[] = [MCP_MODERN_VERSION, ...MCP_LEGACY_VERSIONS];

function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 解开 `=?base64?…?=` 形式的请求头；格式不对返回 null。 */
function decodeHeader(value: string): string | null {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value)?.[1];
  if (encoded === undefined) return value;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

function failure(status: number, id: unknown, code: number, message: string, data?: unknown): McpHttpReply {
  const error = { code, message, ...(data === undefined ? {} : { data }) };
  return { status, body: JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), error }) };
}

function resultText(result: unknown): string {
  return typeof result === 'string' ? result : JSON.stringify(result ?? null);
}

/** 新版请求的头与正文必须一致；一致返回 null。 */
function headerProblem(headers: Readonly<Record<string, string>>, version: string, method: string, params: Json): string | null {
  if (headers['mcp-protocol-version'] !== version) return 'MCP-Protocol-Version does not match the request body';
  if (headers['mcp-method'] !== method) return 'Mcp-Method does not match the request body';
  if (method !== 'tools/call') return null;
  const name = headers['mcp-name'];
  return name !== undefined && decodeHeader(name) === params['name'] ? null : 'Mcp-Name does not match the request body';
}

function clientName(meta: Json): string | null {
  const info = meta[META_CLIENT];
  const name = isRecord(info) ? info['name'] : undefined;
  return typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, CLIENT_NAME_LIMIT) : null;
}

export async function handleMcpRequest(request: McpHttpRequest, deps: McpServerDeps): Promise<McpHttpReply> {
  let message: unknown;
  try {
    message = JSON.parse(request.body);
  } catch {
    return failure(400, undefined, PARSE_ERROR, 'Parse error');
  }
  if (!isRecord(message) || message['jsonrpc'] !== '2.0' || typeof message['method'] !== 'string') {
    return failure(400, undefined, INVALID_REQUEST, 'Invalid request');
  }
  const { method, id } = message as { method: string; id?: unknown };
  // 通知没有 id，也不需要回应
  if (id === undefined) return { status: 202, body: '' };
  if (typeof id !== 'string' && typeof id !== 'number') return failure(400, undefined, INVALID_REQUEST, 'Invalid request id');

  const params = isRecord(message['params']) ? message['params'] : {};
  const meta = isRecord(params['_meta']) ? params['_meta'] : {};
  const declared = meta[META_VERSION];
  const header = request.headers['mcp-protocol-version'];
  const modern = declared !== undefined || header === MCP_MODERN_VERSION;
  const requested = declared ?? header;
  if (requested !== undefined && (typeof requested !== 'string' || !SUPPORTED.includes(requested) || (declared !== undefined && requested !== MCP_MODERN_VERSION))) {
    return failure(400, id, UNSUPPORTED_VERSION, 'Unsupported protocol version', { supported: SUPPORTED, requested });
  }
  if (modern) {
    const problem = declared === undefined ? 'The request body has no protocol version' : headerProblem(request.headers, MCP_MODERN_VERSION, method, params);
    if (problem !== null) return failure(400, id, HEADER_MISMATCH, `Header mismatch: ${problem}`);
  }

  const success = (result: Json): McpHttpReply => ({
    status: 200,
    body: JSON.stringify({ jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result } : result }),
  });
  // 工具只随版本变化，但清单对授权的调用方才可见
  const cache = modern ? { ttlMs: 0, cacheScope: 'private' } : {};
  const capabilities = { tools: {} };

  switch (method) {
    case 'initialize': {
      if (modern) break;
      const wanted = params['protocolVersion'];
      const protocolVersion = MCP_LEGACY_VERSIONS.find((version) => version === wanted) ?? MCP_LEGACY_VERSIONS[0];
      return success({ protocolVersion, capabilities, serverInfo: deps.info, instructions: deps.instructions });
    }
    case 'server/discover':
      if (!modern) break;
      return success({ supportedVersions: SUPPORTED, capabilities, instructions: deps.instructions, _meta: { [META_SERVER]: deps.info }, ...cache });
    case 'ping':
      return success({});
    case 'tools/list':
      return success({ tools: deps.tools, ...cache });
    case 'tools/call': {
      const name = params['name'];
      const args = params['arguments'] ?? {};
      if (typeof name !== 'string' || !isRecord(args)) return failure(modern ? 400 : 200, id, INVALID_PARAMS, 'Invalid params');
      if (!deps.tools.some((tool) => tool.name === name)) return failure(modern ? 400 : 200, id, INVALID_PARAMS, `Unknown tool: ${name}`);
      try {
        const result = await deps.call({ name, args, client: clientName(meta) });
        return success({ content: [{ type: 'text', text: resultText(result) }], isError: false });
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        return success({ content: [{ type: 'text', text }], isError: true });
      }
    }
  }
  return failure(modern ? 404 : 200, id, METHOD_NOT_FOUND, `Method not found: ${method}`);
}
