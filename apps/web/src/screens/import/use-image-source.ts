import { useState } from 'react';
import type { ImportedSchedule, Storage } from '@dawn-tick/core';
import { importImageCopy as copy } from '../../copy/import-image.ts';
import { importPasteCopy } from '../../copy/import-paste.ts';
import { useAction } from '../../lib/action.ts';
import { loadAiClient } from '../../lib/ai.ts';
import { fail } from '../../lib/fail.ts';
import { imageDataUrl, isImageFile } from '../../lib/image-input.ts';
import { logInfo, logWarn } from '../../log.ts';
import { recognizeImageWithAi } from './ai-recognize.ts';

/** 识图比识别文字慢，整学期的课表输出也长：放宽单次操作的时限。 */
const RECOGNIZE_TIMEOUT_MS = 180_000;

export interface ImageSourceApi {
  /** 选中的图片，已缩小并转成 data URL */
  image: string | null;
  error: string | null;
  busy: boolean;
  pick: (file: File) => Promise<void>;
  recognize: () => Promise<void>;
}

/** 截图识别：选图 → 发给用户配置的 AI 服务 → 草稿进导入预览。 */
export function useImageSource(options: {
  storage: Storage;
  semesterId: string;
  onAccepted: (next: ImportedSchedule[], warnings: string[]) => void;
}): ImageSourceApi {
  const { storage, semesterId, onAccepted } = options;
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useAction();

  async function pick(file: File): Promise<void> {
    setError(null);
    setImage(null);
    if (!isImageFile(file)) {
      setError(fail(copy.readWhat, copy.notImage, copy.readNext).text);
      return;
    }
    const result = await run({
      scope: 'import',
      label: copy.reading,
      log: '课表图片读取失败',
      logLevel: 'warn',
      task: async () => setImage(await imageDataUrl(file)),
    });
    if (result.error !== null) setError(fail(copy.readWhat, result.error, copy.readNext).text);
  }

  async function recognize(): Promise<void> {
    if (image === null) return;
    setError(null);
    const result = await run({
      scope: 'import',
      label: copy.running,
      log: '课表图片识别失败',
      logLevel: 'warn',
      cancellable: true,
      timeoutMs: RECOGNIZE_TIMEOUT_MS,
      task: async (signal) => {
        const client = await loadAiClient(storage);
        const parsed = await recognizeImageWithAi(client, storage, semesterId, image, signal);
        if (signal.aborted) return;
        if (parsed.schedules.length === 0) {
          logWarn('import', '课表图片未识别出课程', { warnings: parsed.warnings.length });
          throw new Error(parsed.warnings.join(importPasteCopy.warningSeparator) || copy.noResult);
        }
        logInfo('import', '课表图片已识别', { schedules: parsed.schedules.length, warnings: parsed.warnings.length });
        onAccepted(parsed.schedules, parsed.warnings);
      },
    });
    if (result.error !== null) setError(fail(copy.recognizeWhat, result.error, copy.recognizeNext).text);
  }

  return { image, error, busy, pick, recognize };
}
