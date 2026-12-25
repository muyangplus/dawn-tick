import { logWarn } from '../log.ts';
import { originOf, providerOf } from './ai-providers.ts';
import type { PasswordStorage } from './credentials.ts';
import { errorMessage } from './errors.ts';
import { AI_SERVICES_META_KEY } from './meta-keys.ts';

/**
 * 用过的 AI 服务：按来源（协议 + 域名 + 端口）各存一份地址、模型与密钥，换回来时直接可用。
 * 正在使用的地址与模型仍在设置里，这里的模型在换服务时更新。
 */
export interface AiServiceEntry {
  baseUrl: string;
  model: string;
  /** 加密信封；平台不支持加密时是明文，没有密钥时为空串 */
  secret: string;
}

export type AiServiceMap = Record<string, AiServiceEntry>;

/** 给界面用的一项，不带密钥内容。 */
export interface SavedAiService {
  origin: string;
  baseUrl: string;
  model: string;
  hasKey: boolean;
}

const listeners = new Set<() => void>();

/** 密钥或保存的服务变化后通知；返回取消订阅。 */
export function onAiKeyChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyAiKeyChange(): void {
  for (const listener of listeners) listener();
}

let queue: Promise<unknown> = Promise.resolve();

/** 全部服务存在一个键里，读改写要排队，否则同时进行的两次会互相覆盖。 */
export function withAiServices<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** 读存储失败时抛出：当成空的会在下次写入时丢掉全部密钥。只在 `withAiServices` 里调用。 */
export async function readServiceMap(storage: PasswordStorage): Promise<AiServiceMap> {
  const raw = (await storage.readMeta(AI_SERVICES_META_KEY)) ?? '';
  const map: AiServiceMap = {};
  if (raw === '') return map;
  try {
    const parsed: unknown = JSON.parse(raw);
    const services = isRecord(parsed) ? parsed['services'] : undefined;
    if (!isRecord(services)) return map;
    for (const [origin, entry] of Object.entries(services)) {
      if (originOf(origin) !== origin || !isRecord(entry)) continue;
      map[origin] = { baseUrl: textOf(entry['baseUrl']) || origin, model: textOf(entry['model']), secret: textOf(entry['secret']) };
    }
  } catch (cause: unknown) {
    logWarn('app', '保存的 AI 服务无法解析', { message: errorMessage(cause) });
  }
  return map;
}

export async function writeServiceMap(storage: PasswordStorage, services: AiServiceMap): Promise<void> {
  await storage.writeMeta(AI_SERVICES_META_KEY, JSON.stringify({ version: 1, services }));
}

const viewOf = (origin: string, { baseUrl, model, secret }: AiServiceEntry): SavedAiService => ({
  origin,
  baseUrl,
  model,
  hasKey: secret !== '',
});

export function listAiServices(storage: PasswordStorage): Promise<SavedAiService[]> {
  return withAiServices(async () => Object.entries(await readServiceMap(storage)).map(([origin, entry]) => viewOf(origin, entry)));
}

export interface SwitchAiServiceInput {
  /** 换之前的地址与模型 */
  from: { baseUrl: string; model: string };
  /** 换到的地址，空串表示还没填 */
  to: string;
  /** 直接改地址框时为 true：没存过密钥的自定义地址多半是没输完或输错的，不记 */
  typed: boolean;
}

/** 记下换之前的服务，返回要换到的服务上次的配置；没用过时为 null。 */
export function switchAiService(storage: PasswordStorage, { from, to, typed }: SwitchAiServiceInput): Promise<SavedAiService | null> {
  return withAiServices(async () => {
    const services = await readServiceMap(storage);
    const left = originOf(from.baseUrl);
    const target = originOf(to);
    const known = services[left];
    const model = from.model.trim();
    const worthKeeping = known !== undefined || (model !== '' && (!typed || providerOf(from.baseUrl) !== null));
    if (left !== '' && left !== target && worthKeeping) {
      services[left] = { baseUrl: from.baseUrl.trim(), model, secret: known?.secret ?? '' };
      await writeServiceMap(storage, services);
    }
    const entry = services[target];
    return entry === undefined ? null : viewOf(target, entry);
  });
}

/** 不再保存这个服务，密钥一起删除。 */
export async function forgetAiService(storage: PasswordStorage, baseUrl: string): Promise<void> {
  await withAiServices(async () => {
    const services = await readServiceMap(storage);
    delete services[originOf(baseUrl)];
    await writeServiceMap(storage, services);
  });
  notifyAiKeyChange();
}
