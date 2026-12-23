import { WEEKDAY_LABELS, dayOfWeek, diffDays, formatTime } from '@dawn-tick/core';
import { trayCopy } from './copy/tray.ts';
import type { AppData } from './data.ts';
import { isDesktopApp } from './lib/capabilities.ts';
import { invokeNative, nativeErrorMessage } from './lib/native.ts';
import { logWarn } from './log.ts';

/** 今天、明天、一周内写周几，更远写日期。 */
function dayLabel(date: string, today: string): string {
  const days = diffDays(date, today);
  if (days <= 0) return trayCopy.today;
  if (days === 1) return trayCopy.tomorrow;
  if (days < 7) return WEEKDAY_LABELS[dayOfWeek(date) - 1] ?? '';
  const [, month = 0, day = 0] = date.split('-').map(Number);
  return trayCopy.monthDay(month, day);
}

/** 托盘提示的课程部分；没有学期时为 null，只显示应用名。 */
export function buildTrayTooltip(
  data: Pick<AppData, 'semester' | 'today' | 'timeZone' | 'currentLesson' | 'nextLesson'>,
): string | null {
  if (data.semester === null) return null;
  const { currentLesson: current, nextLesson: next, timeZone } = data;
  const nextLine =
    next === undefined
      ? trayCopy.noNext
      : trayCopy.next({
          day: dayLabel(next.date, data.today),
          time: `${formatTime(next.startAt, timeZone)}–${formatTime(next.endAt, timeZone)}`,
          name: next.courseName,
          room: next.room,
        });
  if (current === undefined) return nextLine;
  return `${trayCopy.current({ name: current.courseName, end: formatTime(current.endAt, timeZone) })}\n${nextLine}`;
}

/** 更新托盘图标的提示；非桌面端什么都不做，失败返回 false。 */
export async function syncTrayTooltip(text: string | null): Promise<boolean> {
  if (!isDesktopApp()) return true;
  try {
    await invokeNative('set_tray_tooltip', { text });
    return true;
  } catch (cause: unknown) {
    logWarn('app', '托盘提示更新失败', { message: nativeErrorMessage(cause) });
    return false;
  }
}
