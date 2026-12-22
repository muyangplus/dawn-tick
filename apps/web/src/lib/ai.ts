import {
  aiConfigProblem,
  createOpenAiCompatibleClient,
  listAiModels,
  readSettings,
  type AiClient,
  type AiFetch,
  type AiGetFetch,
  type Storage,
} from '@dawn-tick/core';
import { pluginStreamFetch } from './ai-stream.ts';
import { isAndroidApp, isWebApp, supportsNativeHttp } from './capabilities.ts';
import { readAiKey } from './ai-key.ts';
import { errorMessage } from './errors.ts';
import { logWarn } from '../log.ts';
import { loadPlugin, PLUGIN_NAMES, type AiStreamPlugin } from './plugins.ts';
import { desktopHttpFetch } from './update-fetch.ts';
import { providerOf } from './ai-providers.ts';
import { aiCopy } from '../copy/settings-ai.ts';

let androidFetch: Promise<AiFetch> | null = null;

/** 安卓：优先走 AiStream 插件逐段读回复；插件加载不到时退回 CapacitorHttp 接管的全局 fetch（整段返回）。 */
function loadAndroidFetch(): Promise<AiFetch> {
  androidFetch ??= loadPlugin<AiStreamPlugin>(PLUGIN_NAMES.aiStream)
    .then((plugin) => (plugin === null ? (globalThis.fetch as unknown as AiFetch) : pluginStreamFetch(plugin)))
    .catch((error: unknown) => {
      logWarn('app', 'AI 流式插件加载失败，改用整段返回', { error });
      return globalThis.fetch as unknown as AiFetch;
    });
  return androidFetch;
}

/** AI 请求的出口：桌面走原生 HTTP 绕开跨域，安卓走流式插件，浏览器受跨域限制。 */
export function aiFetch(): AiFetch {
  if (supportsNativeHttp()) return desktopHttpFetch as unknown as AiFetch;
  if (isAndroidApp()) return async (input, init) => (await loadAndroidFetch())(input, init);
  return globalThis.fetch as unknown as AiFetch;
}

/** 连不上服务时浏览器只给「Failed to fetch」：换成能照着排查的说明，取消照旧抛出。 */
async function reachable<T>(signal: AbortSignal | undefined, task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (cause: unknown) {
    if (signal?.aborted === true || (cause instanceof Error && cause.name === 'AbortError')) throw cause;
    logWarn('app', 'AI 服务连接失败', { message: errorMessage(cause) });
    throw new Error(isWebApp() ? aiCopy.unreachableWeb : aiCopy.unreachable(errorMessage(cause)));
  }
}

/** 测试注入：替换真实客户端。 */
let injected: AiClient | undefined;

export function setAiClientForTests(client: AiClient | undefined): void {
  injected = client;
}

/** 按当前设置组装客户端；密钥现取现解密，不留在设置对象里。 */
export async function loadAiClient(storage: Storage): Promise<AiClient> {
  if (injected !== undefined) return injected;
  const settings = await readSettings(storage);
  const config = { baseUrl: settings.aiBaseUrl, model: settings.aiModel, apiKey: await usableKey(storage, settings.aiBaseUrl) };
  const problem = aiConfigProblem(config);
  if (problem !== null) throw new Error(problem);
  const send = aiFetch();
  return createOpenAiCompatibleClient(config, (input, init) => reachable(init.signal, () => send(input, init)));
}

/** 能发给这个地址的密钥；读不出来或属于别的服务时说明原因。 */
async function usableKey(storage: Storage, baseUrl: string): Promise<string> {
  const { secret, usable, foreignOrigin } = await readAiKey(storage, baseUrl);
  if (secret.state === 'error') throw new Error(aiCopy.keyUnreadable);
  if (usable === '' && providerOf(baseUrl)?.needsKey === true) {
    throw new Error(foreignOrigin === null ? aiCopy.keyMissing : aiCopy.keyForeign(foreignOrigin));
  }
  return usable;
}

/** 读取服务提供的模型名称。 */
export async function loadAiModels(storage: Storage, baseUrl: string, signal?: AbortSignal): Promise<string[]> {
  const apiKey = await usableKey(storage, baseUrl);
  // 安卓的流式插件只发 POST，GET 走 CapacitorHttp 接管的全局 fetch
  const send = (supportsNativeHttp() ? desktopHttpFetch : globalThis.fetch) as unknown as AiGetFetch;
  return listAiModels({ baseUrl, apiKey }, (input, init) => reachable(init.signal, () => send(input, init)), signal);
}
