import { useSyncExternalStore } from 'react';
import { isIgnoredVersion } from './update-preferences.ts';
import { subscribeUpdateTask, updateTaskManifest, updateTaskSnapshot } from './update-task.ts';
import { pendingUpdateStatus, currentIgnoredVersion, subscribeUpdatePrompt, requestUpdatePrompt } from '../components/update-prompt.ts';
import { appVersion } from '../channel.ts';
import type { UpdateStatus } from '../update.ts';

/** 待更新的版本：入口圆点、设备页更新分组与托盘菜单共用。 */

/** 已下载好的版本：离线启动、还没检查过时也能打开弹窗。 */
function readyStatus(): UpdateStatus | null {
  const task = updateTaskSnapshot();
  const manifest = updateTaskManifest();
  if (task.status !== 'ready' || task.installed || task.target?.platform === 'web' || manifest === null) return null;
  return {
    available: true,
    error: null,
    feed: manifest.channel,
    current: appVersion(),
    latest: manifest.version,
    manifest,
    source: task.source ?? 'github',
  };
}

function badgeStatus(): UpdateStatus | null {
  const status = pendingUpdateStatus() ?? readyStatus();
  return status === null || isIgnoredVersion(status.latest, currentIgnoredVersion()) ? null : status;
}

export function updateBadgeVersion(): string | null {
  return badgeStatus()?.latest ?? null;
}

/** 打开待更新版本的弹窗；没有待更新的版本时返回 false。 */
export function openPendingUpdate(): boolean {
  const status = badgeStatus();
  if (status === null) return false;
  requestUpdatePrompt(status);
  return true;
}

export function subscribeUpdateBadge(listener: () => void): () => void {
  const stopTask = subscribeUpdateTask(listener);
  const stopPrompt = subscribeUpdatePrompt(listener);
  return () => {
    stopTask();
    stopPrompt();
  };
}

export function useUpdateBadge(): string | null {
  return useSyncExternalStore(subscribeUpdateBadge, updateBadgeVersion, updateBadgeVersion);
}
