import { quietWindowEnd, type AppSettings } from '@dawn-tick/core';
import { updateNoticeCopy } from '../copy/update-notice.ts';
import { logWarn } from '../log.ts';
import { notifyNow } from '../notify.ts';
import type { UpdateStatus } from '../update.ts';
import { announcePendingUpdate } from '../components/update-prompt.ts';
import { isDesktopApp } from './capabilities.ts';
import { errorMessage } from './errors.ts';
import { toast } from './toast.ts';
import { openPendingUpdate } from './update-badge.ts';
import { updateTaskSnapshot } from './update-task.ts';

/** 窗口隐藏到托盘、最小化或页面不可见。 */
async function inBackground(): Promise<boolean> {
  if (isDesktopApp()) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const current = getCurrentWindow();
    return !(await current.isVisible()) || (await current.isMinimized());
  }
  return document.hidden;
}

/**
 * 自动检查发现新版本：不弹窗，只在入口加圆点并提示一次。
 * 窗口在后台时改发系统通知；勿扰时段内只留圆点。
 */
export async function announceUpdate(
  status: UpdateStatus,
  settings: Pick<AppSettings, 'quietHours' | 'timeZone'>,
  background: () => Promise<boolean> = inBackground,
): Promise<void> {
  announcePendingUpdate(status);
  const version = status.latest ?? '';
  const task = updateTaskSnapshot();
  const text = updateNoticeCopy.found(version, task.status === 'ready' && task.version === status.latest);
  try {
    if (!(await background())) {
      toast.info(text, { duration: 8000, action: { label: updateNoticeCopy.view, onClick: () => void openPendingUpdate() } });
      return;
    }
    if (quietWindowEnd(Date.now(), settings.quietHours, settings.timeZone) !== null) return;
    await notifyNow(updateNoticeCopy.notificationTitle, text);
  } catch (cause: unknown) {
    logWarn('update', '更新提示发送失败', { message: errorMessage(cause) });
  }
}
