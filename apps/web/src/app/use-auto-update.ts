import { useEffect, useRef } from 'react';
import type { AppSettings, Storage } from '@dawn-tick/core';
import { appVersion } from '../channel.ts';
import { errorMessage } from '../lib/errors.ts';
import { logWarn } from '../log.ts';
import { runAutoUpdate, updateFeedOf } from '../lib/auto-update.ts';
import { updatePlatform } from '../lib/update-install.ts';
import { readIgnoredVersion } from '../lib/update-preferences.ts';
import { saveUpdateResume, takeUpdateResume, type ResumeView } from '../lib/update-resume.ts';
import { startUpdateSchedule } from '../lib/update-schedule.ts';
import { persistStagedUpdates, restoreStagedUpdate } from '../lib/update-staged.ts';
import { setBeforeUpdateExit } from '../lib/update-task.ts';
import { requestUpdatePrompt } from '../components/update-prompt.ts';
import type { UpdateStatus } from '../update.ts';

/**
 * 自动更新的副作用：恢复上次下载的安装包、按时检查并下载。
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
  /** 本次运行已提示过的版本：每天检查时不重复弹窗 */
  const announced = useRef(new Set<string>());
  /** 恢复结束后才检查：检查结果要决定留下的安装包是否还能用 */
  const restored = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => (storage === null || !writable ? undefined : persistStagedUpdates(storage)), [storage, writable]);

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
      requestUpdatePrompt(status);
    };
    const stop = startUpdateSchedule(
      async () => {
        await restored.current;
        return runAutoUpdate({ storage, settings: latest.current, announce });
      },
      checkTick === 0 ? {} : { firstDelayMs: 0 },
    );
    return () => {
      active = false;
      stop();
    };
  }, [storage, settings.autoCheckUpdate, checkTick]);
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
