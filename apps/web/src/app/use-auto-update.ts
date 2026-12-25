import { useEffect, useRef } from 'react';
import type { AppSettings, Storage } from '@dawn-tick/core';
import { appVersion } from '../channel.ts';
import { errorMessage } from '../lib/errors.ts';
import { logWarn } from '../log.ts';
import { attachLineListStorage, setDownloadChoice } from '../lib/download-line-store.ts';
import { runAutoUpdate, updateFeedOf } from '../lib/auto-update.ts';
import { runPresetAutoUpdate } from '../lib/preset-auto-update.ts';
import { updatePlatform } from '../lib/update-install.ts';
import { readIgnoredVersion } from '../lib/update-preferences.ts';
import { saveUpdateResume, takeUpdateResume, type ResumeView } from '../lib/update-resume.ts';
import { onRecoverySignal } from '../lib/recovery-signal.ts';
import { startUpdateSchedule } from '../lib/update-schedule.ts';
import { persistStagedUpdates, restoreStagedUpdate } from '../lib/update-staged.ts';
import { setBeforeUpdateExit } from '../lib/update-task.ts';
import { announceUpdate } from '../lib/update-notice.ts';
import { openPendingUpdate, subscribeUpdateBadge, updateBadgeVersion } from '../lib/update-badge.ts';
import { isDesktopApp } from '../lib/capabilities.ts';
import { invokeNative } from '../lib/native.ts';
import type { UpdateStatus } from '../update.ts';

/** 托盘点「更新到 x」时发出，与 `tray.rs` 的 `UPDATE_EVENT` 一致 */
const TRAY_UPDATE_EVENT = 'tray-update';

/**
 * 自动更新的副作用：恢复上次下载的安装包、按时检查并下载，预设（含放假安排）单独检查。
 * 安装由用户在弹窗或设备页点击。
 */
export function useAutoUpdate(input: {
  /** 界面用的存储；null 表示还没就绪 */
  storage: Storage | null;
  /** 临时回退或数据库损坏时为 false：读不到真实记录，不恢复也不清理安装包 */
  writable: boolean;
  settings: AppSettings;
  /** 递增时立即再查一次（切到测试版后） */
  checkTick: number;
}): void {
  const { storage, writable, settings, checkTick } = input;
  const latest = useRef(settings);
  latest.current = settings;
  /** 本次运行已提示过的版本：每天检查时不重复提示 */
  const announced = useRef(new Set<string>());
  /** 恢复结束后才检查：检查结果要决定留下的安装包是否还能用 */
  const restored = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => (storage === null || !writable ? undefined : persistStagedUpdates(storage)), [storage, writable]);

  const { downloadSource, githubMirror } = settings;
  useEffect(() => setDownloadChoice({ source: downloadSource, mirror: githubMirror }), [downloadSource, githubMirror]);
  useEffect(() => {
    void attachLineListStorage(writable ? storage : null);
  }, [storage, writable]);

  const feed = updateFeedOf(settings);
  useEffect(() => {
    if (storage === null || !writable) return;
    restored.current = (async () => {
      const ignoredVersion = await readIgnoredVersion(storage);
      await restoreStagedUpdate({ storage, platform: updatePlatform(), feed, currentVersion: appVersion(), ignoredVersion });
    })().catch((cause: unknown) => {
      logWarn('update', '恢复已下载的更新失败', { message: errorMessage(cause) });
    });
  }, [storage, writable, feed]);

  useEffect(() => {
    if (storage === null || !settings.autoCheckUpdate) return;
    let active = true;
    const announce = (status: UpdateStatus): void => {
      const version = status.latest;
      if (!active || version === null || announced.current.has(version)) return;
      announced.current.add(version);
      void announceUpdate(status, latest.current);
    };
    const stop = startUpdateSchedule(
      async () => {
        await restored.current;
        return runAutoUpdate({ storage, settings: latest.current, announce });
      },
      { onRecovery: onRecoverySignal, ...(checkTick === 0 ? {} : { firstDelayMs: 0 }) },
    );
    return () => {
      active = false;
      stop();
    };
  }, [storage, settings.autoCheckUpdate, checkTick]);

  useEffect(() => {
    if (storage === null || !writable || !settings.autoCheckUpdate) return;
    return startUpdateSchedule(() => runPresetAutoUpdate({ storage, settings: latest.current }), {
      onRecovery: onRecoverySignal,
    });
  }, [storage, writable, settings.autoCheckUpdate]);
}

/** 托盘菜单的「更新到 x」：跟着待更新版本显示，点击后打开更新弹窗。 */
export function useTrayUpdate(): void {
  useEffect(() => {
    if (!isDesktopApp()) return;
    let stopped = false;
    let unlisten: (() => void) | null = null;
    let shown: string | null = null;
    const sync = (): void => {
      const version = updateBadgeVersion();
      if (version === shown) return;
      shown = version;
      void invokeNative('set_tray_update', { version }).catch((cause: unknown) => {
        logWarn('update', '托盘更新菜单刷新失败', { message: errorMessage(cause) });
      });
    };
    sync();
    const unsubscribe = subscribeUpdateBadge(sync);
    void (async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const off = await listen(TRAY_UPDATE_EVENT, () => void openPendingUpdate());
      if (stopped) off();
      else unlisten = off;
    })().catch((cause: unknown) => {
      logWarn('update', '托盘更新菜单监听失败', { message: errorMessage(cause) });
    });
    return () => {
      stopped = true;
      unsubscribe();
      unlisten?.();
    };
  }, []);
}

/** 更新重启后回到原来的页面。 */
export function useUpdateResume(input: {
  storage: Storage | null;
  view: ResumeView;
  onResume: (view: ResumeView) => void;
}): void {
  const { storage, view, onResume } = input;
  const current = useRef(view);
  current.current = view;
  const resume = useRef(onResume);
  resume.current = onResume;

  useEffect(() => {
    if (storage === null) return;
    setBeforeUpdateExit(() => saveUpdateResume(storage, current.current));
    void takeUpdateResume(storage)
      .then((target) => {
        if (target !== null) resume.current(target);
      })
      .catch((cause: unknown) => {
        logWarn('update', '读取更新前的页面失败', { message: errorMessage(cause) });
      });
    return () => setBeforeUpdateExit(null);
  }, [storage]);
}
