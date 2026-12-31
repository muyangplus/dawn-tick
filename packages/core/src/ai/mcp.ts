/**
 * MCP（Model Context Protocol）客户端：列出外部服务的工具并调用。
 * 协议以 2026-07-28 版为主（无会话、无握手），服务不认时退回 2025-11-25 及更早的 initialize 握手。
 * 远程服务走 Streamable HTTP，fetch 由调用方注入；本机程序走 stdio，收发由平台侧实现 `McpStdioChannel`。
 */
import type { AiFetch, AiFetchResponse } from './client.ts';

export const MCP_MODERN_VERSION = '2026-07-28';
export const MCP_LEGACY_VERSION = '2025-11-25';
/** 能按旧版握手交谈的协议版本 */
export const MCP_LEGACY_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export const MCP_LIST_TIMEOUT_MS = 30_000;
export const MCP_CALL_TIMEOUT_MS = 60_000;
/** 本机程序的版本探测等多久；不作声的按旧版握手 */
export const MCP_PROBE_TIMEOUT_MS = 5_000;
/** 单个响应的字符数上限 */
export const MCP_RESPONSE_LIMIT = 4_000_000;
/** tools/list 最多翻几页 */
const MAX_PAGES = 10;
const MAX_TOOLS = 200;

const HEADER_MISMATCH = -32020;
const MISSING_CAPABILITY = -32021;
const UNSUPPORTED_VERSION = -32022;
const METHOD_NOT_FOUND = -32601;

export interface McpTool {
  name: string;
  title: string | null;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpCallResult {
  text: string;
  /** 工具自己报告的失败；协议与网络错误用异常表示 */
  isError: boolean;
}

export interface McpClient {
  listTools(signal?: AbortSignal): Promise<McpTool[]>;
  callTool(tool: McpTool, args: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<McpCallResult>;
  close(): Promise<void>;
}

export interface McpClientInfo {
  name: string;
  version: string;
}

export class McpError extends Error {
  readonly code: number | null;
  readonly data: unknown;

  constructor(message: string, code: number | null = null, data: unknown = undefined) {
    super(message);
    this.name = 'McpError';
    this.code = code;
    this.data = data;
  }
}

/** 等待超时：与服务明确返回的错误区分开。 */
class McpTimeoutError extends McpError {
  constructor(ms: number) {
    super(`外部服务 ${Math.round(ms / 1000)} 秒内没有响应`);
    this.name = 'McpTimeoutError';
  }
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// ---- 地址 ----

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) return true;
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const [a, b] = parts.map(Number) as [number, number, number, number];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** 服务地址有什么问题；可用返回 null。令牌不经明文 http 发往公网。 */
export function mcpUrlProblem(url: string, hasToken: boolean): string | null {
  if (url.trim() === '') return '未填写服务地址';
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return '服务地址不正确';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '服务地址要以 http:// 或 https:// 开头';
  if (parsed.username !== '' || parsed.password !== '') return '服务地址里不能带用户名和密码，令牌请单独填写';
  if (hasToken && parsed.protocol === 'http:' && !isPrivateHost(parsed.hostname)) return '带令牌的服务要用 https:// 地址';
  return null;
}

// ---- 请求头 ----

function utf8Base64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** 请求头的值：含非 ASCII、控制字符或首尾空白时按规范包成 `=?base64?…?=`。 */
export function mcpHeaderValue(value: string): string {
  const plain = /^[\x20-\x7e\t]*$/.test(value) && value.trim() === value && !/^=\?base64\?.*\?=$/.test(value);
  return plain ? value : `=?base64?${utf8Base64(value)}?=`;
}

interface HeaderParam {
  path: string[];
  name: string;
}

const HEADER_KEY = 'x-mcp-header';

/** 收集 inputSchema 里要镜像到请求头的参数；标注不合规范时返回 null，整个工具弃用。 */
export function mcpHeaderParams(inputSchema: Json): HeaderParam[] | null {
  const found: HeaderParam[] = [];
  const seen = new Set<string>();
  const visit = (node: unknown, path: string[] | null): boolean => {
    if (Array.isArray(node)) return node.every((item) => visit(item, null));
    if (!isRecord(node)) return true;
    if (HEADER_KEY in node) {
      const name = node[HEADER_KEY];
      if (path === null || path.length === 0 || typeof name !== 'string' || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) return false;
      if (!['string', 'integer', 'boolean'].includes(String(node['type'])) || seen.has(name.toLowerCase())) return false;
      seen.add(name.toLowerCase());
      found.push({ path, name });
    }
    return Object.entries(node).every(([key, child]) => {
      if (key === 'properties' && isRecord(child)) {
        return Object.entries(child).every(([property, schema]) => visit(schema, path === null ? null : [...path, property]));
      }
      // 示例与默认值是数据，不是 schema
      if (['default', 'const', 'enum', 'examples'].includes(key)) return true;
      return visit(child, null);
    });
  };
  return visit(inputSchema, []) ? found : null;
}

function valueAt(args: Readonly<Json>, path: readonly string[]): unknown {
  let current: unknown = args;
  for (const key of path) {
    if (!isRecord(current) || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}

function paramHeaders(tool: McpTool, args: Readonly<Json>): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const { path, name } of mcpHeaderParams(tool.inputSchema) ?? []) {
    const value = valueAt(args, path);
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      headers[`Mcp-Param-${name}`] = mcpHeaderValue(String(value));
    }
  }
  return headers;
}

// ---- 响应解析 ----

function toolOf(raw: unknown): McpTool | null {
  if (!isRecord(raw) || typeof raw['name'] !== 'string' || raw['name'] === '') return null;
  const inputSchema = isRecord(raw['inputSchema']) ? raw['inputSchema'] : { type: 'object', properties: {} };
  if (mcpHeaderParams(inputSchema) === null) return null;
  const annotations = isRecord(raw['annotations']) ? raw['annotations'] : {};
  const title = [raw['title'], annotations['title']].find((item) => typeof item === 'string' && item !== '');
  return {
    name: raw['name'],
    title: (title as string | undefined) ?? null,
    description: typeof raw['description'] === 'string' ? raw['description'] : '',
    inputSchema,
  };
}

function contentText(item: unknown): string {
  if (!isRecord(item)) return '';
  switch (item['type']) {
    case 'text':
      return typeof item['text'] === 'string' ? item['text'] : '';
    case 'image':
      return '[图片]';
    case 'audio':
      return '[音频]';
    case 'resource_link':
      return `[链接] ${String(item['name'] ?? '')} ${String(item['uri'] ?? '')}`.trim();
    case 'resource': {
      const resource = isRecord(item['resource']) ? item['resource'] : {};
      return typeof resource['text'] === 'string' ? resource['text'] : `[文件] ${String(resource['uri'] ?? '')}`;
    }
    default:
      return '';
  }
}

/** tools/call 的结果转成给模型看的文本：优先正文，没有正文时用结构化内容。 */
export function mcpCallResult(result: unknown): McpCallResult {
  if (!isRecord(result)) throw new McpError('外部服务的响应格式不正确');
  if (result['resultType'] === 'input_required') throw new McpError('这个工具要求中途补充信息，暂不支持');
  const content = Array.isArray(result['content']) ? result['content'] : [];
  let text = content.map(contentText).filter((part) => part !== '').join('\n');
  if (text === '' && result['structuredContent'] !== undefined) text = JSON.stringify(result['structuredContent']);
  return { text, isError: result['isError'] === true };
}

function rpcError(error: unknown): McpError {
  const record = isRecord(error) ? error : {};
  const message = typeof record['message'] === 'string' ? record['message'].slice(0, 300) : '';
  const code = typeof record['code'] === 'number' ? record['code'] : null;
  return new McpError(message === '' ? '外部服务返回错误' : `外部服务返回错误：${message}`, code, record['data']);
}

/** 从一条 JSON-RPC 响应取结果；有 error 时抛 `McpError`。 */
function resultOf(message: Json): unknown {
  if (message['error'] !== undefined) throw rpcError(message['error']);
  return message['result'];
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isResponseTo(message: unknown, id: number): message is Json {
  return isRecord(message) && message['id'] === id && ('result' in message || 'error' in message);
}

/** SSE 按空行分事件，`data:` 多行拼接；返回解析出的消息与还没收完的尾巴。 */
function drainEvents(buffer: string): { messages: unknown[]; rest: string } {
  const messages: unknown[] = [];
  // 末尾的 \r 可能是被截断的 \r\n，留到下一段
  const held = buffer.endsWith('\r') ? '\r' : '';
  const blocks = (held === '' ? buffer : buffer.slice(0, -1)).replace(/\r\n?/g, '\n').split('\n\n');
  const rest = (blocks.pop() ?? '') + held;
  for (const block of blocks) {
    const data = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data !== '') messages.push(tryJson(data));
  }
  return { messages, rest };
}

const TOO_LARGE = '外部服务返回的内容过大';

/** 边读边找对应 id 的响应：旧版服务可能在给出响应后仍不关流。 */
async function readRpcResponse(response: AiFetchResponse, id: number): Promise<Json> {
  const reader = response.body?.getReader();
  let raw = '';
  let pending = '';
  const feed = (chunk: string): Json | undefined => {
    raw += chunk;
    if (raw.length > MCP_RESPONSE_LIMIT) throw new McpError(TOO_LARGE);
    // 没出现空行就还没有完整事件，先攒着，免得每段都重扫一遍
    if (!/\n\r?\n|\r\r/.test(pending.slice(-3) + chunk)) {
      pending += chunk;
      return undefined;
    }
    const drained = drainEvents(pending + chunk);
    pending = drained.rest;
    return drained.messages.flatMap((item) => (Array.isArray(item) ? item : [item])).find((item) => isResponseTo(item, id)) as Json | undefined;
  };
  const whole = (): Json => {
    const parsed = tryJson(raw);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const direct = list.find((item) => isResponseTo(item, id));
    if (direct !== undefined) return direct as Json;
    const last = feed('\n\n');
    if (last !== undefined) return last;
    // 出错时服务可能认不出请求 id
    const failure = list.find((item) => isRecord(item) && item['error'] !== undefined);
    if (failure !== undefined) return failure as Json;
    throw new McpError('外部服务没有返回结果');
  };
  if (reader === undefined) {
    raw = await response.text();
    if (raw.length > MCP_RESPONSE_LIMIT) throw new McpError(TOO_LARGE);
    pending = raw;
    return whole();
  }
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      const found = feed(decoder.decode(value, { stream: true }));
      if (found !== undefined) {
        void reader.cancel?.().catch(() => undefined);
        return found;
      }
    }
    return whole();
  } catch (error) {
    void reader.cancel?.(error).catch(() => undefined);
    throw error;
  }
}

// ---- 两种传输共用的会话 ----

/** 发一条请求并等响应；`legacy` 为空表示按新版协议发。 */
interface McpWire {
  /** 先用 `server/discover` 探测版本；为 false 时直接拿首个 tools/list 试探 */
  discovers: boolean;
  request(method: string, params: Json, options: WireOptions): Promise<unknown>;
  notify(method: string, options: WireOptions): Promise<void>;
  /** 首次请求的失败是否说明对方只会旧版握手 */
  isLegacySignal(error: unknown): boolean;
  /** 旧版会话失效（请求未被执行），重新握手后可再发 */
  isSessionLost(error: unknown): boolean;
  /** 丢掉旧版会话 */
  reset(): void;
  close(): Promise<void>;
}

interface WireOptions {
  legacy: string | null;
  headers?: Record<string, string>;
  signal: AbortSignal;
}

async function withTimeout<T>(ms: number, outer: AbortSignal | undefined, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
  outer?.throwIfAborted();
  const controller = new AbortController();
  const onAbort = (): void => controller.abort(outer?.reason);
  outer?.addEventListener('abort', onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // 底层请求可能不认 signal，超时与取消都在这里直接结束等待
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
      timer = setTimeout(() => controller.abort(new McpTimeoutError(ms)), ms);
    });
    return await Promise.race([task(controller.signal), stopped]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  }
}

function createClient(wire: McpWire, info: McpClientInfo): McpClient {
  /** null 表示还没谈妥；'' 表示新版；其余为旧版协议版本 */
  let agreed: string | null = null;

  const modernParams = (params: Json): Json => ({
    ...params,
    _meta: {
      'io.modelcontextprotocol/protocolVersion': MCP_MODERN_VERSION,
      'io.modelcontextprotocol/clientInfo': info,
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  });

  const handshake = async (signal: AbortSignal): Promise<string> => {
    wire.reset();
    const result = await wire.request(
      'initialize',
      { protocolVersion: MCP_LEGACY_VERSION, capabilities: {}, clientInfo: info },
      { legacy: '', signal },
    );
    const version = isRecord(result) ? result['protocolVersion'] : undefined;
    if (typeof version !== 'string' || !MCP_LEGACY_VERSIONS.includes(version)) throw new McpError('外部服务的 MCP 版本不受支持');
    await wire.notify('notifications/initialized', { legacy: version, signal });
    return version;
  };

  /**
   * 探测对方讲新版还是旧版。旧版程序在握手前可能报错、不作声，或按旧版语义处理普通请求，
   * 所以只有 `server/discover` 有结果才算新版。
   */
  const discover = async (signal: AbortSignal): Promise<string> => {
    try {
      await withTimeout(MCP_PROBE_TIMEOUT_MS, signal, (inner) =>
        wire.request('server/discover', modernParams({}), { legacy: null, signal: inner }),
      );
      return '';
    } catch (error) {
      if (signal.aborted || !(error instanceof McpTimeoutError || wire.isLegacySignal(error))) throw error;
    }
    try {
      return await handshake(signal);
    } catch (error) {
      // 只会新版的程序启动慢时也会错过探测，它会明确拒绝握手
      if (error instanceof McpError && error.code !== null) return '';
      throw error;
    }
  };

  const send = async (method: string, params: Json, headers: Record<string, string>, signal: AbortSignal): Promise<unknown> => {
    if (agreed === null && wire.discovers) agreed = await discover(signal);
    if (agreed === '') return wire.request(method, modernParams(params), { legacy: null, headers, signal });
    if (agreed !== null) {
      try {
        return await wire.request(method, params, { legacy: agreed, signal });
      } catch (error) {
        if (!wire.isSessionLost(error)) throw error;
        // 握手失败时留在未谈妥的状态，下次从头再来
        agreed = null;
        agreed = await handshake(signal);
        return wire.request(method, params, { legacy: agreed, signal });
      }
    }
    // tools/call 不能拿来试探；走到这里说明旧版会话正在重建
    if (method !== 'tools/list') {
      agreed = await handshake(signal);
      return wire.request(method, params, { legacy: agreed, signal });
    }
    // 试探请求没有副作用，可以换一种方式重发
    try {
      const result = await wire.request(method, modernParams(params), { legacy: null, headers, signal });
      agreed = '';
      return result;
    } catch (error) {
      if (signal.aborted || !wire.isLegacySignal(error)) throw error;
    }
    agreed = await handshake(signal);
    return wire.request(method, params, { legacy: agreed, signal });
  };

  const listTools = (signal?: AbortSignal): Promise<McpTool[]> =>
    withTimeout(MCP_LIST_TIMEOUT_MS, signal, async (inner) => {
      const tools = new Map<string, McpTool>();
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES && tools.size < MAX_TOOLS; page += 1) {
        const result = await send('tools/list', cursor === undefined ? {} : { cursor }, {}, inner);
        if (!isRecord(result) || !Array.isArray(result['tools'])) throw new McpError('外部服务没有返回工具清单');
        for (const raw of result['tools']) {
          const tool = toolOf(raw);
          if (tool !== null && !tools.has(tool.name) && tools.size < MAX_TOOLS) tools.set(tool.name, tool);
        }
        const next = result['nextCursor'];
        if (typeof next !== 'string' || next === '') break;
        cursor = next;
      }
      return [...tools.values()];
    });

  return {
    listTools,
    async callTool(tool, args, signal) {
      if (agreed === null) await listTools(signal);
      return withTimeout(MCP_CALL_TIMEOUT_MS, signal, async (inner) =>
        mcpCallResult(await send('tools/call', { name: tool.name, arguments: args }, paramHeaders(tool, args), inner)),
      );
    },
    close: () => wire.close(),
  };
}

// ---- Streamable HTTP ----

export interface McpHttpConfig {
  url: string;
  /** 访问令牌；空串表示不需要 */
  token: string;
}

class McpHttpError extends McpError {
  readonly status: number;

  constructor(status: number, message: string, code: number | null, data: unknown) {
    super(message, code, data);
    this.name = 'McpHttpError';
    this.status = status;
  }
}

function httpError(status: number, body: string): McpHttpError {
  const parsed = tryJson(body);
  const rpc = isRecord(parsed) && isRecord(parsed['error']) ? rpcError(parsed['error']) : null;
  const message =
    status === 401 || status === 403
      ? `外部服务拒绝访问（${status}），检查访问令牌。暂不支持需要网页登录的服务`
      : (rpc?.message ?? `外部服务返回错误（${status}）`);
  return new McpHttpError(status, message, rpc?.code ?? null, rpc?.data);
}

function isLegacyCode(error: McpError): boolean {
  if (error.code === UNSUPPORTED_VERSION) {
    const supported = isRecord(error.data) ? error.data['supported'] : undefined;
    return Array.isArray(supported) && supported.some((item) => MCP_LEGACY_VERSIONS.includes(String(item)));
  }
  return error.code !== HEADER_MISMATCH && error.code !== MISSING_CAPABILITY;
}

export function createHttpMcpClient(config: McpHttpConfig, fetchImpl: AiFetch, info: McpClientInfo): McpClient {
  let sequence = 0;
  let session: string | null = null;

  const post = async (message: Json, headers: Record<string, string>, signal: AbortSignal): Promise<AiFetchResponse> => {
    const problem = mcpUrlProblem(config.url, config.token !== '');
    if (problem !== null) throw new McpError(problem);
    const response = await fetchImpl(config.url.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(config.token === '' ? {} : { Authorization: `Bearer ${config.token}` }),
        ...headers,
      },
      body: JSON.stringify(message),
      signal,
    });
    if (!response.ok) throw httpError(response.status, await response.text());
    return response;
  };

  const legacyHeaders = (version: string): Record<string, string> => ({
    ...(version === '' ? {} : { 'MCP-Protocol-Version': version }),
    ...(session === null ? {} : { 'Mcp-Session-Id': session }),
  });

  return createClient(
    {
      discovers: false,
      async request(method, params, { legacy, headers, signal }) {
        sequence += 1;
        const id = sequence;
        const name = params['name'];
        const wireHeaders =
          legacy === null
            ? {
                'MCP-Protocol-Version': MCP_MODERN_VERSION,
                'Mcp-Method': method,
                ...(method === 'tools/call' && typeof name === 'string' ? { 'Mcp-Name': mcpHeaderValue(name) } : {}),
                ...headers,
              }
            : legacyHeaders(legacy);
        const response = await post({ jsonrpc: '2.0', id, method, params }, wireHeaders, signal);
        const result = resultOf(await readRpcResponse(response, id));
        if (method === 'initialize') session = response.headers?.get('mcp-session-id') ?? null;
        return result;
      },
      async notify(method, { legacy, signal }) {
        const response = await post({ jsonrpc: '2.0', method }, legacyHeaders(legacy ?? ''), signal);
        await response.text().catch(() => '');
      },
      isLegacySignal(error) {
        if (error instanceof McpHttpError) {
          return error.status >= 400 && error.status < 500 && ![401, 403, 429].includes(error.status) && isLegacyCode(error);
        }
        return error instanceof McpError && error.code !== null && isLegacyCode(error);
      },
      isSessionLost: (error) => session !== null && error instanceof McpHttpError && error.status === 404 && error.code !== METHOD_NOT_FOUND,
      reset() {
        session = null;
      },
      close: async () => undefined,
    },
    info,
  );
}

// ---- stdio ----

/** 本机程序的收发通道：平台侧负责启动进程、按行收发与按 id 取回响应。 */
export interface McpStdioChannel {
  /** 写一行；`id` 非空时等到同 id 的响应行，否则写完即返回 null */
  send(line: string, id: number | null, timeoutMs: number, signal: AbortSignal): Promise<string | null>;
  close(): Promise<void>;
}

export function createStdioMcpClient(channel: McpStdioChannel, info: McpClientInfo): McpClient {
  let sequence = 0;
  return createClient(
    {
      discovers: true,
      async request(method, params, { signal }) {
        sequence += 1;
        const id = sequence;
        const timeout = method === 'tools/call' ? MCP_CALL_TIMEOUT_MS : MCP_LIST_TIMEOUT_MS;
        const line = await channel.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }), id, timeout, signal);
        const message = line === null ? undefined : tryJson(line);
        if (!isRecord(message)) throw new McpError('本机程序的响应格式不正确');
        return resultOf(message);
      },
      async notify(method, { signal }) {
        await channel.send(JSON.stringify({ jsonrpc: '2.0', method }), null, MCP_LIST_TIMEOUT_MS, signal);
      },
      isLegacySignal: (error) => error instanceof McpError && error.code !== null && isLegacyCode(error),
      isSessionLost: () => false,
      reset: () => undefined,
      close: () => channel.close(),
    },
    info,
  );
}
