/**
 * AI 调用接口：业务只依赖 `AiClient`，具体服务可替换。
 * 内置一个 OpenAI 兼容的实现（`/chat/completions`），fetch 由调用方注入，
 * 桌面端走原生 HTTP 绕开跨域，安卓由 CapacitorHttp 接管，浏览器受跨域限制。
 */

export interface AiMessage {
  role: 'system' | 'user';
  content: string;
  /** 随文字一起发送的图片，data URL；需要模型支持图片 */
  images?: readonly string[];
}

export interface AiRequest {
  messages: AiMessage[];
  /** 调用方取消用 */
  signal?: AbortSignal;
}

/** 交给模型的一个函数（OpenAI 的 tools）。 */
export interface AiToolSpec {
  name: string;
  description: string;
  /** JSON Schema，顶层为 object */
  parameters: Record<string, unknown>;
}

export interface AiToolCall {
  id: string;
  name: string;
  /** 模型给出的参数 JSON 文本，可能不合法 */
  arguments: string;
}

/** 多轮对话里的一条消息：含模型的函数调用与回传的结果。 */
export type AiChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: AiToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface AiChatRequest {
  messages: AiChatMessage[];
  tools: AiToolSpec[];
  signal?: AbortSignal;
  /** 给出时按流式（SSE）请求，每收到一段文字回调一次目前为止的全文 */
  onText?: (text: string) => void;
  /** 服务确实按流式返回时回调一次，连接测试据此判断 */
  onStreamed?: () => void;
}

export interface AiChatReply {
  content: string;
  toolCalls: AiToolCall[];
}

/** 服务不接受函数调用（多为 400）：调用方据此退回 JSON 动作列表。 */
export class AiToolsUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiToolsUnsupportedError';
  }
}

export interface AiClient {
  /** 返回模型输出的原始文本；网络或服务出错时抛可读错误。 */
  complete(request: AiRequest): Promise<string>;
  /** 带函数调用的一轮；不支持函数调用的实现可以不提供 */
  chat?(request: AiChatRequest): Promise<AiChatReply>;
}

export interface AiConfig {
  /** 接口地址，如 `https://api.example.com/v1`；末尾的 `/` 与 `/chat/completions` 都可省略 */
  baseUrl: string;
  model: string;
  /** 本机服务（如 Ollama）不需要密钥；空串时不发 Authorization */
  apiKey: string;
}

/** 流式读取用的最小接口：与 `ReadableStream<Uint8Array>.getReader()` 兼容。 */
export interface AiByteReader {
  read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
  cancel?(reason?: unknown): Promise<void>;
}

export interface AiFetchResponse {
  ok: boolean;
  status: number;
  /** 响应头；AI 补全用不到，MCP 旧版会话从这里取会话编号 */
  headers?: { get(name: string): string | null };
  /** 响应体流；没有时整段读 `text()` */
  body?: { getReader(): AiByteReader } | null;
  text(): Promise<string>;
}

export type AiFetch = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<AiFetchResponse>;

/** 配置缺哪一项；齐全返回 null。密钥是否必填由服务决定，这里不查。 */
export function aiConfigProblem(config: AiConfig): string | null {
  if (config.baseUrl.trim() === '') return '未填写 AI 接口地址';
  if (!/^https?:\/\//i.test(config.baseUrl.trim())) return 'AI 接口地址要以 http:// 或 https:// 开头';
  if (config.model.trim() === '') return '未填写模型名称';
  return null;
}

/** 去掉末尾的 `/` 与 `/chat/completions`。 */
function apiRoot(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
}

/** 规范成完整的补全地址。 */
export function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return /\/chat\/completions$/i.test(trimmed) ? trimmed : `${trimmed}/chat/completions`;
}

/** 模型列表的地址。 */
export function modelsUrl(baseUrl: string): string {
  return `${apiRoot(baseUrl)}/models`;
}

function authHeaders(apiKey: string): Record<string, string> {
  return apiKey === '' ? {} : { Authorization: `Bearer ${apiKey}` };
}

/** 错误响应里的说明文字；取不到为空串。 */
function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string };
    const error = parsed.error;
    if (typeof error === 'string') return error.slice(0, 200);
    if (error !== undefined && typeof error.message === 'string') return error.message.slice(0, 200);
  } catch {
    // 非 JSON 响应只报状态码
  }
  return '';
}

function serviceError(status: number, body: string): string {
  const detail = errorDetail(body);
  if (status === 401 || status === 403) return `AI 服务拒绝访问（${status}），检查 API 密钥`;
  if (status === 404) return 'AI 服务找不到接口（404），检查接口地址与模型名称';
  if (status === 429) return 'AI 服务请求过多或额度不足（429）';
  return detail === '' ? `AI 服务返回错误（${status}）` : `AI 服务返回错误（${status}）：${detail}`;
}

/** 从补全响应里取出文本。 */
export function completionText(body: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('AI 服务的响应不是 JSON');
  }
  const choices = (parsed as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) throw new Error('AI 服务没有返回内容');
  const content = (choices[0] as { message?: { content?: unknown } }).message?.content;
  if (typeof content !== 'string' || content.trim() === '') throw new Error('AI 服务没有返回内容');
  return content;
}

/** 一次性请求的消息转成线上格式：带图片时正文改用分段数组。 */
function promptMessages(messages: readonly AiMessage[]): unknown[] {
  return messages.map(({ role, content, images }) =>
    images === undefined || images.length === 0
      ? { role, content }
      : {
          role,
          content: [
            { type: 'text', text: content },
            ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
          ],
        },
  );
}

/** 正文提到图片、但原因不在模型能力：内容超长、模型不存在、图片本身有问题。 */
const OTHER_IMAGE_ERROR = /context[ _]length|too (long|large)|longer than|maximum model length|does not exist|invalid image/i;

/** 服务因为图片拒绝请求：状态码各家不一，错误正文里会提到图片或正文格式。 */
function rejectsImages(status: number, body: string): boolean {
  if (OTHER_IMAGE_ERROR.test(body)) return false;
  return [400, 404, 415, 422].includes(status) && /image|vision|multi-?modal|content.{0,40}(string|text)/i.test(body);
}

/** 对话消息转成 OpenAI 的线上格式。 */
export function wireMessages(messages: readonly AiChatMessage[]): unknown[] {
  return messages.map((message) => {
    if (message.role === 'tool') return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
    if (message.role === 'assistant' && message.toolCalls !== undefined && message.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: message.content === '' ? null : message.content,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    return { role: message.role, content: message.content };
  });
}

/** 从带函数调用的响应里取出文本与调用；两样都没有时报错。 */
export function chatReplyOf(body: string): AiChatReply {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('AI 服务的响应不是 JSON');
  }
  const choices = (parsed as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) throw new Error('AI 服务没有返回内容');
  const message = (choices[0] as { message?: { content?: unknown; tool_calls?: unknown } }).message ?? {};
  const content = typeof message.content === 'string' ? message.content : '';
  const toolCalls: AiToolCall[] = [];
  if (Array.isArray(message.tool_calls)) {
    message.tool_calls.forEach((raw: unknown, index) => {
      const call = raw as { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
      const name = call.function?.name;
      if (typeof name !== 'string' || name === '') return;
      const args = call.function?.arguments;
      toolCalls.push({
        id: typeof call.id === 'string' && call.id !== '' ? call.id : `call_${index}`,
        name,
        arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
      });
    });
  }
  if (content.trim() === '' && toolCalls.length === 0) throw new Error('AI 服务没有返回内容');
  return { content, toolCalls };
}

/** 流式回复的累加器：按 SSE 的 `data:` 行合并文字与函数调用的增量。 */
export class ChatStreamAccumulator {
  private content = '';
  private readonly calls = new Map<number, { id: string; name: string; arguments: string }>();
  private pending = '';
  /** 收到过至少一个 `data:` 事件 */
  sawEvent = false;
  /** 原样留下的全文：服务没按流式返回时整段按普通响应解析 */
  raw = '';

  private readonly onText: ((text: string) => void) | undefined;

  constructor(onText?: (text: string) => void) {
    this.onText = onText;
  }

  /** 喂入一段文本（可能截断在行中间）。 */
  push(chunk: string): void {
    this.raw += chunk;
    this.pending += chunk;
    let index = this.pending.indexOf('\n');
    while (index >= 0) {
      this.line(this.pending.slice(0, index));
      this.pending = this.pending.slice(index + 1);
      index = this.pending.indexOf('\n');
    }
  }

  private line(rawLine: string): void {
    const line = rawLine.replace(/\r$/, '');
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    this.sawEvent = true;
    if (data === '' || data === '[DONE]') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    const error = (parsed as { error?: { message?: unknown } | string }).error;
    if (error !== undefined && error !== null) {
      const message = typeof error === 'string' ? error : typeof error.message === 'string' ? error.message : '';
      throw new Error(message === '' ? 'AI 服务中途报错' : `AI 服务中途报错：${message.slice(0, 200)}`);
    }
    const choices = (parsed as { choices?: unknown }).choices;
    if (!Array.isArray(choices) || choices.length === 0) return;
    const delta = (choices[0] as { delta?: { content?: unknown; tool_calls?: unknown } }).delta ?? {};
    if (typeof delta.content === 'string' && delta.content !== '') {
      this.content += delta.content;
      this.onText?.(this.content);
    }
    if (Array.isArray(delta.tool_calls)) {
      delta.tool_calls.forEach((raw: unknown, position) => {
        const call = raw as { index?: unknown; id?: unknown; function?: { name?: unknown; arguments?: unknown } };
        const index = typeof call.index === 'number' ? call.index : position;
        const current = this.calls.get(index) ?? { id: '', name: '', arguments: '' };
        if (typeof call.id === 'string' && call.id !== '') current.id = call.id;
        if (typeof call.function?.name === 'string') current.name += call.function.name;
        if (typeof call.function?.arguments === 'string') current.arguments += call.function.arguments;
        this.calls.set(index, current);
      });
    }
  }

  /** 收尾：返回合并后的回复；没收到任何事件时按普通 JSON 响应解析。 */
  finish(): AiChatReply {
    if (this.pending !== '') {
      this.line(this.pending);
      this.pending = '';
    }
    if (!this.sawEvent) {
      const reply = chatReplyOf(this.raw);
      if (reply.content !== '') this.onText?.(reply.content);
      return reply;
    }
    const toolCalls: AiToolCall[] = [...this.calls.entries()]
      .sort(([left], [right]) => left - right)
      .filter(([, call]) => call.name !== '')
      .map(([index, call]) => ({ id: call.id === '' ? `call_${index}` : call.id, name: call.name, arguments: call.arguments }));
    if (this.content.trim() === '' && toolCalls.length === 0) throw new Error('AI 服务没有返回内容');
    return { content: this.content, toolCalls };
  }
}

/** 读完流式响应：有响应体流时边读边解析，否则整段读出再解析。 */
async function readChatStream(response: AiFetchResponse, accumulator: ChatStreamAccumulator): Promise<AiChatReply> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    accumulator.push(await response.text());
    return accumulator.finish();
  }
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value !== undefined) accumulator.push(decoder.decode(value, { stream: true }));
    }
    accumulator.push(decoder.decode());
  } catch (error) {
    await reader.cancel?.(error).catch(() => undefined);
    throw error;
  }
  return accumulator.finish();
}

/** 只读请求用的 fetch：模型列表是 GET，没有请求体。 */
export type AiGetFetch = (
  input: string,
  init: { method: 'GET'; headers: Record<string, string>; signal?: AbortSignal },
) => Promise<AiFetchResponse>;

/** 读取服务提供的模型名称，按名称排序。服务没有这个接口时抛可读错误。 */
export async function listAiModels(
  config: Pick<AiConfig, 'baseUrl' | 'apiKey'>,
  fetchImpl: AiGetFetch,
  signal?: AbortSignal,
): Promise<string[]> {
  const problem = aiConfigProblem({ ...config, model: '-' });
  if (problem !== null) throw new Error(problem);
  const response = await fetchImpl(modelsUrl(config.baseUrl), {
    method: 'GET',
    headers: { Accept: 'application/json', ...authHeaders(config.apiKey) },
    ...(signal === undefined ? {} : { signal }),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(response.status === 404 ? '这个服务不提供模型列表' : serviceError(response.status, body));
  }
  let data: unknown;
  try {
    data = (JSON.parse(body) as { data?: unknown } | null)?.data;
  } catch {
    throw new Error('AI 服务的响应不是 JSON');
  }
  if (!Array.isArray(data)) throw new Error('这个服务不提供模型列表');
  const ids = data.flatMap((item: unknown) => {
    const id = (item as { id?: unknown } | null)?.id;
    return typeof id === 'string' && id.trim() !== '' ? [id] : [];
  });
  return [...new Set(ids)].sort((left, right) => left.localeCompare(right));
}

/** 不接受 temperature 的服务与模型：记下来，之后的请求不再先试一次。 */
const fixedTemperature = new Set<string>();

export function createOpenAiCompatibleClient(config: AiConfig, fetchImpl: AiFetch): AiClient {
  const url = chatCompletionsUrl(config.baseUrl);
  const model = config.model.trim();
  const temperatureKey = `${url} ${model}`;
  const request = (payload: Record<string, unknown>, signal: AbortSignal | undefined): Promise<AiFetchResponse> =>
    fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(config.apiKey) },
      body: JSON.stringify({ model, ...(fixedTemperature.has(temperatureKey) ? {} : { temperature: 0 }), ...payload }),
      ...(signal === undefined ? {} : { signal }),
    });
  const send = async (payload: Record<string, unknown>, signal: AbortSignal | undefined): Promise<AiFetchResponse> => {
    const problem = aiConfigProblem(config);
    if (problem !== null) throw new Error(problem);
    const response = await request(payload, signal);
    if (response.status !== 400 || fixedTemperature.has(temperatureKey)) return response;
    const body = await response.text();
    // 正文已经读掉，原样放回去给调用方
    if (!/temperature/i.test(body)) return { ok: false, status: response.status, text: async () => body };
    fixedTemperature.add(temperatureKey);
    return request(payload, signal);
  };
  const post = async (payload: Record<string, unknown>, signal: AbortSignal | undefined) => {
    const response = await send(payload, signal);
    return { response, body: await response.text() };
  };
  return {
    async complete(request: AiRequest): Promise<string> {
      const { response, body } = await post({ messages: promptMessages(request.messages) }, request.signal);
      const withImages = request.messages.some((message) => (message.images?.length ?? 0) > 0);
      if (!response.ok && withImages && rejectsImages(response.status, body)) {
        const detail = errorDetail(body);
        throw new Error(`当前模型不接受图片（${response.status}）${detail === '' ? '' : `：${detail}`}`);
      }
      if (!response.ok) throw new Error(serviceError(response.status, body));
      return completionText(body);
    },
    async chat(request: AiChatRequest): Promise<AiChatReply> {
      const streaming = request.onText !== undefined;
      const response = await send(
        {
          messages: wireMessages(request.messages),
          ...(request.tools.length === 0
            ? {}
            : {
                tools: request.tools.map((tool) => ({
                  type: 'function',
                  function: { name: tool.name, description: tool.description, parameters: tool.parameters },
                })),
              }),
          ...(streaming ? { stream: true } : {}),
        },
        request.signal,
      );
      if (!response.ok) {
        const body = await response.text();
        // 400/422 且错误里提到 tools / function：模型或服务不认函数调用；超长的报错里也有 functions 字样，照常报错
        if ((response.status === 400 || response.status === 422) && request.tools.length > 0 && /tool|function/i.test(body) && !/context[ _]length|too long/i.test(body)) {
          throw new AiToolsUnsupportedError(serviceError(response.status, body));
        }
        throw new Error(serviceError(response.status, body));
      }
      if (!streaming) return chatReplyOf(await response.text());
      const accumulator = new ChatStreamAccumulator(request.onText);
      const reply = await readChatStream(response, accumulator);
      if (accumulator.sawEvent) request.onStreamed?.();
      return reply;
    },
  };
}

/** 连接测试的结果：助手依赖的两项能力各自是否可用。 */
export interface AiProbe {
  /** null：服务接受了函数，但模型没有按要求调用 */
  tools: boolean | null;
  streaming: boolean;
}

const PROBE_TOOL: AiToolSpec = {
  name: 'ping',
  description: '连接测试，不带参数',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
};

/** 测试连接：让模型调用一个空函数。服务不认函数调用时再发一句普通对话，确认地址、模型与密钥可用。 */
export async function probeAiClient(client: AiClient, signal?: AbortSignal): Promise<AiProbe> {
  const abort = signal === undefined ? {} : { signal };
  if (client.chat !== undefined) {
    let streaming = false;
    try {
      const reply = await client.chat({
        messages: [{ role: 'user', content: '调用 ping 函数。' }],
        tools: [PROBE_TOOL],
        onText: () => undefined,
        onStreamed: () => {
          streaming = true;
        },
        ...abort,
      });
      return { tools: reply.toolCalls.some((call) => call.name === PROBE_TOOL.name) ? true : null, streaming };
    } catch (error) {
      if (!(error instanceof AiToolsUnsupportedError)) throw error;
    }
  }
  await client.complete({ messages: [{ role: 'user', content: 'ping' }], ...abort });
  return { tools: false, streaming: false };
}
