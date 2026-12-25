import type { AppSettings, Storage } from '@dawn-tick/core';
import { logDebug, logInfo, logWarn } from '../log.ts';
import { resolvePresetSource, storeDownloadedSnapshot } from '../preset-cache.ts';
import { checkPresetUpdate, fetchSnapshot, presetFetchOptionsOf, type PresetFetchOptions } from '../preset-update.ts';
import { errorMessage } from './errors.ts';
import type { AutoUpdateOutcome } from './update-schedule.ts';

export interface PresetAutoUpdateInput {
  storage: Storage;
  settings: AppSettings;
  /** 以下可注入，单测用 */
  resolveSource?: (settings: AppSettings) => PresetFetchOptions;
  fetchImpl?: typeof fetch;
}

/** 一次预设自动检查：有新版就校验并存下，下次启动套用。不弹提示。 */
export async function runPresetAutoUpdate(input: PresetAutoUpdateInput): Promise<AutoUpdateOutcome> {
  const { storage, settings } = input;
  try {
    const options = (input.resolveSource ?? presetFetchOptionsOf)(settings);
    const fetchImpl = input.fetchImpl ?? globalThis.fetch;
    const current = await resolvePresetSource(storage);
    const status = await checkPresetUpdate({ cachedVersion: current.version, fetchImpl, ...options });
    if (status.error !== null) {
      logWarn('preset', '自动检查预设失败', { error: status.error, current: current.version });
      return 'failed';
    }
    if (!status.available || status.version === null) {
      logDebug('preset', '预设已是最新', { current: current.version });
      return 'current';
    }
    const snapshot = await fetchSnapshot(status.version, fetchImpl, {
      ...options,
      ...(status.downloadSource === undefined ? {} : { source: status.downloadSource }),
    });
    const stored = await storeDownloadedSnapshot(storage, snapshot);
    if (!stored.ok) {
      logWarn('preset', '预设正文校验未通过，未缓存', { version: snapshot.version, message: stored.reason ?? '未知原因' });
      return 'failed';
    }
    logInfo('preset', '预设快照已下载', { version: snapshot.version, hash: snapshot.hash });
    return 'current';
  } catch (cause: unknown) {
    logWarn('preset', '自动更新预设失败', { message: errorMessage(cause) });
    return 'failed';
  }
}
