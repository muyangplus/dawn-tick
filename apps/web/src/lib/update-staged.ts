import type { Storage } from '@dawn-tick/core';
import { compareBuilds, isUpdateManifest, type UpdateChannel } from '../update.ts';
import { DOWNLOAD_SOURCES, type DownloadSource } from './download-source.ts';
import { errorMessage } from './errors.ts';
import { logInfo, logWarn } from '../log.ts';
import { readMetaJson, writeMetaJson } from './meta.ts';
import { STAGED_UPDATE_META_KEY } from './meta-keys.ts';
import type { UpdateDownloadHost, UpdatePlatform } from './update-download.ts';
import { createUpdateHost } from './update-install.ts';
import { isIgnoredVersion } from './update-preferences.ts';
import {
  dismissUpdateTask,
  isUpdateTaskBusy,
  restoreUpdateTask,
  subscribeUpdateTask,
  updateTaskManifest,
  updateTaskSnapshot,
  type RestoredUpdate,
} from './update-task.ts';

/**
 * 已下载、等待安装的更新：记录存 `app_meta`，安装包留在应用私有目录。
 * 重启后按记录里的 SHA-256 复核，通过才重新显示为可安装；装完、忽略、换渠道或版本撤回后一并删除。
 */

type MetaStorage = Pick<Storage, 'readMeta' | 'writeMeta'>;

function parseStaged(value: unknown): RestoredUpdate | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { manifest, source, platform, kind, fileName, path, sha256 } = record;
  if (!isUpdateManifest(manifest)) return null;
  if (platform !== 'windows' && platform !== 'android') return null;
  if (kind !== 'installer' && kind !== 'portable') return null;
  if (typeof fileName !== 'string' || typeof path !== 'string' || path === '') return null;
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null;
  const known = DOWNLOAD_SOURCES.find((item) => item === source) ?? null;
  return { manifest, source: known, platform, kind, fileName, path, sha256 };
}

export async function readStagedUpdate(storage: Pick<Storage, 'readMeta'>): Promise<RestoredUpdate | null> {
  return readMetaJson(storage, STAGED_UPDATE_META_KEY, { parse: parseStaged, fallback: null, scope: 'update' });
}

/** 任务变为「已就绪」时记下安装包；返回取消订阅函数。 */
export function persistStagedUpdates(storage: MetaStorage): () => void {
  let saved: string | null = null;
  const save = (): void => {
    const { status, target, source, installed } = updateTaskSnapshot();
    const manifest = updateTaskManifest();
    if (status !== 'ready') saved = null;
    if (status !== 'ready' || installed || manifest === null || target === null || target.platform === 'web') return;
    if (target.path === null || target.sha256 === null || target.fileName === null || saved === target.sha256) return;
    saved = target.sha256;
    const record: RestoredUpdate = {
      manifest,
      source,
      platform: target.platform,
      kind: target.kind,
      fileName: target.fileName,
      path: target.path,
      sha256: target.sha256,
    };
    void writeMetaJson(storage, STAGED_UPDATE_META_KEY, record, { scope: 'update' }).catch((cause: unknown) => {
      saved = null;
      logWarn('update', '记录已下载的更新失败', { message: errorMessage(cause) });
    });
  };
  save();
  return subscribeUpdateTask(save);
}

/** 删除留下的安装包与记录，界面回到没有下载任务。 */
export async function discardStagedUpdate(storage: MetaStorage, host: UpdateDownloadHost): Promise<void> {
  if (updateTaskSnapshot().status === 'ready') dismissUpdateTask();
  try {
    if (((await storage.readMeta(STAGED_UPDATE_META_KEY)) ?? '') !== '') await storage.writeMeta(STAGED_UPDATE_META_KEY, '');
    await host.clearStaged?.();
  } catch (cause: unknown) {
    logWarn('update', '清理安装包失败', { message: errorMessage(cause) });
  }
}

/** 查询源里会出现的发布渠道：测试版也收正式版。 */
function channelAllowed(channel: UpdateChannel, feed: UpdateChannel): boolean {
  return channel === feed || (feed === 'beta' && channel === 'release');
}

export interface RestoreStagedInput {
  storage: MetaStorage;
  platform: UpdatePlatform;
  feed: UpdateChannel;
  currentVersion: string;
  ignoredVersion: string | null;
  host?: UpdateDownloadHost;
}

/** 启动时恢复上次下载好的更新；不再适用或复核不过的删除。返回是否可安装。 */
export async function restoreStagedUpdate(input: RestoreStagedInput): Promise<boolean> {
  const { storage, platform, feed, currentVersion, ignoredVersion } = input;
  if (platform === 'web' || isUpdateTaskBusy(updateTaskSnapshot().status)) return false;
  const host = input.host ?? createUpdateHost(platform);
  const staged = await readStagedUpdate(storage);
  const wanted =
    staged !== null &&
    staged.platform === platform &&
    compareBuilds(staged.manifest.version, currentVersion) > 0 &&
    channelAllowed(staged.manifest.channel, feed) &&
    !isIgnoredVersion(staged.manifest.version, ignoredVersion);
  if (wanted) {
    let intact = false;
    try {
      intact = (await host.checkStaged?.(staged.path, staged.sha256)) === true;
    } catch (cause: unknown) {
      logWarn('update', '复核安装包失败', { message: errorMessage(cause) });
    }
    // 复核期间用户可能已开始新的下载：以新的为准
    if (isUpdateTaskBusy(updateTaskSnapshot().status)) return false;
    if (intact) {
      restoreUpdateTask(staged);
      logInfo('update', '已恢复上次下载的更新', { version: staged.manifest.version });
      return true;
    }
  }
  await discardStagedUpdate(storage, host);
  return false;
}

/**
 * 查到的结果是否说明已下载的版本不该再装：同一个源明确给出了更低的版本，或没有更新。
 * 镜像和另一个源可能停在旧清单上，不作数。
 */
export function isStagedWithdrawn(input: {
  staged: { version: string; source: DownloadSource | null };
  latest: string | null;
  source: DownloadSource;
  mirrored: boolean;
}): boolean {
  const { staged, latest, source, mirrored } = input;
  if (mirrored || latest === null || staged.source !== source) return false;
  return compareBuilds(latest, staged.version) < 0;
}
