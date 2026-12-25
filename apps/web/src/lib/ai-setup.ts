import { useEffect, useState } from 'react';
import { aiConfigProblem, type AppSettings, type Storage } from '@dawn-tick/core';
import { aiCopy } from '../copy/settings-ai.ts';
import { logWarn } from '../log.ts';
import { readAiKey } from './ai-key.ts';
import { providerOf } from './ai-providers.ts';
import { onAiKeyChange } from './ai-services.ts';
import { errorMessage } from './errors.ts';

export type AiMissing = 'baseUrl' | 'model' | 'key';

/** 还缺哪几项；`hasKey` 为 null 表示密钥还没读完，先不算缺。 */
export function aiMissing(settings: Pick<AppSettings, 'aiBaseUrl' | 'aiModel'>, hasKey: boolean | null): AiMissing[] {
  const missing: AiMissing[] = [];
  if (aiConfigProblem({ baseUrl: settings.aiBaseUrl, model: '-', apiKey: '' }) !== null) missing.push('baseUrl');
  if (settings.aiModel.trim() === '') missing.push('model');
  if (hasKey === false && providerOf(settings.aiBaseUrl)?.needsKey === true) missing.push('key');
  return missing;
}

/** 设置清单里的一行摘要。 */
export function aiSummary(settings: Pick<AppSettings, 'aiBaseUrl' | 'aiModel'>, missing: readonly AiMissing[]): string {
  if (settings.aiBaseUrl.trim() === '' && settings.aiModel.trim() === '') return aiCopy.summaryOff;
  return missing.length === 0 ? aiCopy.summaryOn(settings.aiModel.trim()) : aiCopy.missing(missing.map((item) => aiCopy.missingItem[item]));
}

/** AI 服务还缺哪几项配置；密钥保存、清除或换了服务后重新判断。 */
export function useAiMissing(storage: Storage, settings: AppSettings): AiMissing[] {
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const { aiBaseUrl } = settings;
  useEffect(() => {
    let alive = true;
    const read = (): void => {
      readAiKey(storage, aiBaseUrl).then(
        (info) => {
          if (alive) setHasKey(info.usable !== '');
        },
        (error: unknown) => logWarn('app', 'AI 密钥状态读取失败', { message: errorMessage(error) }),
      );
    };
    read();
    const off = onAiKeyChange(read);
    return () => {
      alive = false;
      off();
    };
  }, [storage, aiBaseUrl]);
  return aiMissing(settings, hasKey);
}
