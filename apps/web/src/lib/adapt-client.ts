import { invokeNative } from './native.ts';
import { isAndroidApp, isDesktopApp } from './capabilities.ts';
import { PLUGIN_NAMES, loadPlugin, type AdaptUploadPlugin } from './plugins.ts';
import { desktopHttpFetch } from './update-fetch.ts';
import { withDeadline, withTimeout } from './timeout.ts';
import { adaptCopy } from '../copy/import-adapt.ts';

/**
 * 学校适配信息的收集接口（约定见 docs/design/adapt.contract.md）。
 *
 * 只有提交内容走原生层：安装包在那里附上来源验证；查询状态、进度与撤回用普通请求。
 * 失败不自动重试，由用户决定再传还是存成文件。
 */

export const ADAPT_ENDPOINT = 'https://www.muyangplus.top/give/dawn-tick/school';
const TIMEOUT_MS = 30_000;

export interface AdaptStatus {
  open: boolean;
  /** 单次上限（字节） */
  max: number;
  /** 服务器时间（秒） */
  now: number;
}

export type AdaptSubmitFailure = 'closed' | 'limited' | 'large' | 'rejected' | 'network';
export type AdaptSubmitResult = { ok: true; receipt: string } | { ok: false; reason: AdaptSubmitFailure };

export type AdaptProgress = { state: 'new' | 'gone' } | { state: 'done'; note: string };

export interface AdaptReply {
  status: number;
  body: string;
}

/** 请求出口；测试里替换。 */
export interface AdaptTransport {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** 提交内容；`now` 是刚取到的服务器时间（秒） */
  submit: (body: string, now: number) => Promise<AdaptReply>;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function submitByPlatform(body: string, now: number): Promise<AdaptReply> {
  if (isDesktopApp()) {
    const reply = await invokeNative<AdaptReply>('submit_adapt_pack', { body, now });
    if (reply !== undefined) return reply;
  }
  if (isAndroidApp()) {
    const plugin = await loadPlugin<AdaptUploadPlugin>(PLUGIN_NAMES.adaptUpload);
    if (plugin !== null) return await plugin.submit({ body, now });
  }
  const response = await globalThis.fetch(ADAPT_ENDPOINT, {
    method: 'POST',
    headers: JSON_HEADERS,
    body,
    credentials: 'omit',
  });
  return { status: response.status, body: await response.text() };
}

export const adaptTransport: AdaptTransport = {
  fetch: (url, init = {}) => {
    // 桌面端的原生请求默认带外壳的 Origin，置空即不发送
    if (isDesktopApp()) return desktopHttpFetch(url, { ...init, headers: { ...init.headers, Origin: '' } });
    return globalThis.fetch(url, { ...init, credentials: 'omit' });
  },
  submit: submitByPlatform,
};

function recordOf(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 普通请求：正文也在时限内读完。 */
function send(transport: AdaptTransport, path: string, body?: unknown): Promise<AdaptReply> {
  return withDeadline(TIMEOUT_MS, adaptCopy.timeout, async (signal) => {
    const init: RequestInit =
      body === undefined ? { signal } : { signal, method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) };
    const response = await transport.fetch(`${ADAPT_ENDPOINT}${path}`, init);
    return { status: response.status, body: await response.text() };
  });
}

/** 接口状态；取不到或不是认识的版本都按关闭处理，返回 null。 */
export async function fetchAdaptStatus(transport: AdaptTransport = adaptTransport): Promise<AdaptStatus | null> {
  try {
    const reply = await send(transport, '');
    if (reply.status !== 200) return null;
    const record = recordOf(reply.body);
    if (record === null || record['version'] !== 1) return null;
    const { open, max, now } = record;
    if (typeof open !== 'boolean' || typeof max !== 'number' || typeof now !== 'number') return null;
    return { open, max, now };
  } catch {
    return null;
  }
}

function failureOf(status: number): AdaptSubmitFailure {
  if (status === 503) return 'closed';
  if (status === 429) return 'limited';
  if (status === 413) return 'large';
  if (status === 422 || status === 400 || status === 401) return 'rejected';
  return 'network';
}

/** 提交一份适配包；提交前重新取一次状态，来源验证要用当时的服务器时间。 */
export async function submitAdaptPack(
  body: string,
  transport: AdaptTransport = adaptTransport,
): Promise<AdaptSubmitResult> {
  const status = await fetchAdaptStatus(transport);
  if (status === null) return { ok: false, reason: 'network' };
  if (!status.open) return { ok: false, reason: 'closed' };
  if (new TextEncoder().encode(body).length > status.max) return { ok: false, reason: 'large' };
  try {
    const reply = await withTimeout(transport.submit(body, status.now), TIMEOUT_MS, adaptCopy.timeout);
    if (reply.status !== 201) return { ok: false, reason: failureOf(reply.status) };
    const receipt = recordOf(reply.body)?.['receipt'];
    // 已收下但读不出回执：不当成失败，免得再传一份
    return { ok: true, receipt: typeof receipt === 'string' ? receipt : '' };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

/** 处理进度；取不到时返回 null。撤回、到期与不存在的回执都是 `gone`。 */
export async function fetchAdaptProgress(
  receipt: string,
  transport: AdaptTransport = adaptTransport,
): Promise<AdaptProgress | null> {
  try {
    const reply = await send(transport, '/state', { receipt });
    if (reply.status !== 200) return null;
    const record = recordOf(reply.body);
    const state = record?.['state'];
    if (state === 'new' || state === 'gone') return { state };
    if (state !== 'done') return null;
    const note = record?.['note'];
    return { state, note: typeof note === 'string' ? note.trim() : '' };
  } catch {
    return null;
  }
}

/** 撤回一份；回执早已失效也算成功。 */
export async function withdrawAdaptPack(
  receipt: string,
  transport: AdaptTransport = adaptTransport,
): Promise<boolean> {
  try {
    return (await send(transport, '/withdraw', { receipt })).status === 204;
  } catch {
    return false;
  }
}
