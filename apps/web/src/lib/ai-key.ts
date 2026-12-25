import { logWarn } from '../log.ts';
import { originOf } from './ai-providers.ts';
import { notifyAiKeyChange, readServiceMap, withAiServices, writeServiceMap } from './ai-services.ts';
import {
  AI_API_KEY_META_KEY,
  readStoredSecret,
  saveStoredSecret,
  type PasswordStorage,
  type SaveWebdavPasswordResult,
  type WebdavPasswordInfo,
} from './credentials.ts';
import { errorMessage } from './errors.ts';
import { AI_KEY_ORIGIN_META_KEY } from './meta-keys.ts';

/**
 * AI 密钥：每个服务各存一个，只发给保存时的那个来源。
 * `ai_api_key` 只放还没填地址时先填的密钥，以及旧版保存的密钥，读到后归入对应的服务。
 */
export interface AiKeyInfo {
  secret: WebdavPasswordInfo;
  /** 可以发给当前地址的密钥；没有密钥或还没填地址时为空串 */
  usable: string;
}

/** 把某个服务的密钥当成单独的设置键读写，复用加解密与旧明文升级。 */
function serviceSecretStorage(storage: PasswordStorage, baseUrl: string): PasswordStorage {
  const origin = originOf(baseUrl);
  return {
    readMeta: async () => (await readServiceMap(storage))[origin]?.secret,
    writeMeta: async (_key, secret) => {
      const services = await readServiceMap(storage);
      const known = services[origin];
      if (known === undefined && secret === '') return;
      services[origin] = { baseUrl: known?.baseUrl ?? baseUrl.trim(), model: known?.model ?? '', secret };
      await writeServiceMap(storage, services);
    },
  };
}

/** `ai_api_key` 里的密钥属于哪个来源；没有密钥或还不知道时为空串。 */
async function looseKeyOwner(storage: PasswordStorage, current: string): Promise<string> {
  if (((await storage.readMeta(AI_API_KEY_META_KEY)) ?? '') === '') return '';
  // 没记来源的归到当前服务
  return (await storage.readMeta(AI_KEY_ORIGIN_META_KEY)) || current;
}

/** 把 `ai_api_key` 里的密钥归入它的服务。先写服务再清旧键，中途失败时旧键还在。 */
async function adoptLooseKey(storage: PasswordStorage, baseUrl: string): Promise<void> {
  const current = originOf(baseUrl);
  const owner = await looseKeyOwner(storage, current);
  if (owner === '') return;
  const secret = (await storage.readMeta(AI_API_KEY_META_KEY)) ?? '';
  await serviceSecretStorage(storage, owner === current ? baseUrl : owner).writeMeta(AI_API_KEY_META_KEY, secret);
  await storage.writeMeta(AI_API_KEY_META_KEY, '');
  await storage.writeMeta(AI_KEY_ORIGIN_META_KEY, '');
}

export function readAiKey(storage: PasswordStorage, baseUrl: string): Promise<AiKeyInfo> {
  return withAiServices(async () => {
    const current = originOf(baseUrl);
    let source = current === '' ? storage : serviceSecretStorage(storage, baseUrl);
    try {
      await adoptLooseKey(storage, baseUrl);
    } catch (cause: unknown) {
      logWarn('app', 'AI 密钥归入服务失败', { message: errorMessage(cause) });
      // 只读时写不进去，属于当前服务的旧密钥照常可用
      if (current !== '' && (await looseKeyOwner(storage, current).catch(() => '')) === current) source = storage;
    }
    const secret = await readStoredSecret(source, AI_API_KEY_META_KEY);
    return { secret, usable: current === '' ? '' : secret.password };
  });
}

/** 保存当前服务的密钥，不影响其他服务；空串表示清除。 */
export async function saveAiKey(storage: PasswordStorage, baseUrl: string, key: string): Promise<SaveWebdavPasswordResult> {
  const result = await withAiServices(async () => {
    try {
      await adoptLooseKey(storage, baseUrl);
    } catch (cause: unknown) {
      const error = errorMessage(cause);
      logWarn('app', 'AI 密钥归入服务失败', { message: error });
      return { state: 'failed', message: null, error, encryptionAvailable: false } satisfies SaveWebdavPasswordResult;
    }
    const target = originOf(baseUrl) === '' ? storage : serviceSecretStorage(storage, baseUrl);
    return saveStoredSecret(target, AI_API_KEY_META_KEY, key);
  });
  if (result.error === null) notifyAiKeyChange();
  return result;
}
