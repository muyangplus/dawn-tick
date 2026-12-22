import { AI_KEY_ORIGIN_META_KEY } from './meta-keys.ts';
import {
  AI_API_KEY_META_KEY,
  readStoredSecret,
  saveStoredSecret,
  type PasswordStorage,
  type SaveWebdavPasswordResult,
  type WebdavPasswordInfo,
} from './credentials.ts';
import { originOf } from './ai-providers.ts';

/**
 * AI 密钥与它所属的服务。
 * 密钥只发给保存时的那个来源：接口地址换了服务后不再发送，要求重新填写。
 */
export interface AiKeyInfo {
  secret: WebdavPasswordInfo;
  /** 可以发给当前地址的密钥；没有密钥或属于别的服务时为空串 */
  usable: string;
  /** 密钥属于别的服务时是那个来源，否则为 null */
  foreignOrigin: string | null;
}

const listeners = new Set<() => void>();

/** 密钥保存或清除后通知；返回取消订阅。 */
export function onAiKeyChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function readAiKey(storage: PasswordStorage, baseUrl: string): Promise<AiKeyInfo> {
  const secret = await readStoredSecret(storage, AI_API_KEY_META_KEY);
  if (secret.password === '') return { secret, usable: '', foreignOrigin: null };
  const current = originOf(baseUrl);
  const owner = (await storage.readMeta(AI_KEY_ORIGIN_META_KEY)) ?? '';
  if (current === '') return { secret, usable: '', foreignOrigin: null };
  if (owner === '') {
    // 旧版保存的密钥没记来源，或先填密钥后填地址：归到当前服务
    await storage.writeMeta(AI_KEY_ORIGIN_META_KEY, current);
    return { secret, usable: secret.password, foreignOrigin: null };
  }
  return owner === current ? { secret, usable: secret.password, foreignOrigin: null } : { secret, usable: '', foreignOrigin: owner };
}

/** 保存密钥并记下它属于哪个服务；空串表示清除。 */
export async function saveAiKey(storage: PasswordStorage, baseUrl: string, key: string): Promise<SaveWebdavPasswordResult> {
  const result = await saveStoredSecret(storage, AI_API_KEY_META_KEY, key);
  if (result.error === null) {
    await storage.writeMeta(AI_KEY_ORIGIN_META_KEY, key === '' ? '' : originOf(baseUrl));
    for (const listener of listeners) listener();
  }
  return result;
}
