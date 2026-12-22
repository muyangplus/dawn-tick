import type { AppSettings, Storage } from '@dawn-tick/core';
import { CHANNEL, appVersion } from '../channel.ts';
import { errorMessage } from './errors.ts';
import { logDebug, logInfo, logWarn } from '../log.ts';
import {
  checkForUpdate,
  compareBuilds,
  resolveFeed,
  resolveReceiveBeta,
  type UpdateChannel,
  type UpdateStatus,
} from '../update.ts';
import { resolveDownloadSource } from './download-selection.ts';
import { planUpdateDownload, type UpdateDownloadHost, type UpdatePlatform } from './update-download.ts';
import { updateFetch } from './update-fetch.ts';
import { canAutoDownloadNow, createUpdateHost, detectWindowsInstallKind, updatePlatform } from './update-install.ts';
import { readIgnoredVersion, shouldPrompt } from './update-preferences.ts';
import type { AutoUpdateOutcome } from './update-schedule.ts';
import { discardStagedUpdate, isStagedWithdrawn, restoreStagedUpdate } from './update-staged.ts';
import { isUpdateTaskBusy, startBackgroundUpdate, updateTaskSnapshot } from './update-task.ts';

/**
 * 一次自动检查：查清单 → 需要时后台下载 → 交给界面提示。
 * 安装始终由用户点击；便携版和 Web 只提示不下载。
 */

export interface AutoUpdateInput {
  storage: Storage;
  settings: AppSettings;
  /** 提示界面：同一版本是否重复提示由调用方决定 */
  announce: (status: UpdateStatus) => void;
  /** 以下可注入，单测用 */
  check?: (settings: AppSettings) => Promise<UpdateStatus>;
  platform?: UpdatePlatform;
  installKind?: () => Promise<'portable' | 'installed'>;
  networkAllows?: (platform: UpdatePlatform) => Promise<boolean>;
  host?: UpdateDownloadHost;
  currentVersion?: string;
}

export function updateFeedOf(settings: Pick<AppSettings, 'receiveBeta'>): UpdateChannel {
  return resolveFeed(CHANNEL, resolveReceiveBeta(settings.receiveBeta, CHANNEL));
}

async function checkWithSettings(settings: AppSettings): Promise<UpdateStatus> {
  // 探测与取源都走原生 HTTP（桌面 Tauri / Android CapacitorHttp）：Gitee raw 无 CORS
  const doFetch = updateFetch();
  const resolved =
    typeof doFetch === 'function'
      ? await resolveDownloadSource(settings.downloadSource, doFetch, {
          feed: updateFeedOf(settings),
          mirror: settings.githubMirror,
        })
      : null;
  return checkForUpdate({
    channel: CHANNEL,
    receiveBeta: resolveReceiveBeta(settings.receiveBeta, CHANNEL),
    currentVersion: appVersion(),
    fetchImpl: doFetch,
    mirror: settings.githubMirror,
    ...(resolved === null ? {} : { source: resolved.source }),
    // 选中的源失败时回退另一个源：Gitee 镜像还没同步时也能拿到更新
    fallback: true,
  });
}

export async function runAutoUpdate(input: AutoUpdateInput): Promise<AutoUpdateOutcome> {
  const { storage, settings, announce } = input;
  const platform = input.platform ?? updatePlatform();
  const currentVersion = input.currentVersion ?? appVersion();
  if (isUpdateTaskBusy(updateTaskSnapshot().status)) return 'busy';

  const status = await (input.check ?? checkWithSettings)(settings);
  if (status.error !== null) {
    logWarn('update', '自动检查更新失败', { error: status.error, source: status.source });
    return 'failed';
  }
  // 检查期间用户可能已手动开始下载
  const task = updateTaskSnapshot();
  if (isUpdateTaskBusy(task.status)) return 'busy';

  const ready = task.status === 'ready' && !task.installed && task.target?.platform !== 'web' && task.version !== null;
  if (ready && task.version !== null) {
    const staged = { version: task.version, source: task.source };
    if (isStagedWithdrawn({ staged, latest: status.latest, source: status.source, mirrored: status.mirrored === true })) {
      logInfo('update', '已下载的版本被撤回', { version: task.version, latest: status.latest });
      if (platform !== 'web') await discardStagedUpdate(storage, input.host ?? createUpdateHost(platform));
    } else if (status.latest === null || compareBuilds(status.latest, task.version) <= 0) {
      // 已就绪的就是最新版；清单来自更旧的镜像时也保留它
      if (status.latest !== null && compareBuilds(status.latest, task.version) === 0) announce(status);
      return 'ready';
    }
  }
  if (!status.available) return 'current';

  const ignoredVersion = await readIgnoredVersion(storage);
  if (!shouldPrompt({ remote: status.latest, current: currentVersion, ignored: ignoredVersion })) {
    logDebug('update', '该版本已忽略，不提示也不下载', { version: status.latest });
    return 'current';
  }

  const mayDownload = settings.autoDownloadUpdate && (await supportsAutoDownload(input, platform));
  if (!mayDownload) {
    announce(status);
    return 'available';
  }
  if (planUpdateDownload(status.manifest, platform, 'installed').kind !== 'download') {
    announce(status);
    return 'available';
  }
  if (!(await (input.networkAllows ?? canAutoDownloadNow)(platform))) {
    announce(status);
    return 'waiting-wifi';
  }

  // 上面几步等待期间用户可能已手动开始下载
  if (isUpdateTaskBusy(updateTaskSnapshot().status)) return 'busy';

  logInfo('update', '开始自动下载更新', { version: status.latest, source: status.source });
  const final = await startBackgroundUpdate(status.manifest, {
    platform,
    source: status.source,
    ...(platform === 'windows' ? { installKind: 'installed' as const } : {}),
    ...(input.host === undefined ? {} : { host: input.host }),
  });
  // 用户取消或改为手动更新：不再打扰
  if (final.version !== (status.manifest?.version ?? null) || final.status === 'cancelled') return 'current';
  if (final.status === 'ready') {
    announce(status);
    return 'ready';
  }
  if (final.status !== 'failed') return 'busy';
  logWarn('update', '自动下载更新失败', { version: status.latest, error: final.error });
  // 之前下载好的旧版本仍可安装
  const restored = await restoreStagedUpdate({
    storage,
    platform,
    feed: updateFeedOf(settings),
    currentVersion,
    ignoredVersion,
    ...(input.host === undefined ? {} : { host: input.host }),
  }).catch((cause: unknown) => {
    logWarn('update', '恢复已下载的更新失败', { message: errorMessage(cause) });
    return false;
  });
  if (!restored) announce(status);
  return 'failed';
}

/** 安卓，以及 Windows 安装版。便携版要退出替换整个 exe，保持手动。 */
async function supportsAutoDownload(input: AutoUpdateInput, platform: UpdatePlatform): Promise<boolean> {
  if (platform === 'android') return true;
  if (platform !== 'windows') return false;
  return (await (input.installKind ?? detectWindowsInstallKind)()) === 'installed';
}
