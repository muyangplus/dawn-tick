import { useEffect, useRef } from 'react';
import type { Storage } from '@dawn-tick/core';
import { supportsCalendarFeeds } from '../lib/capabilities.ts';
import { refreshCalendarFeeds } from '../lib/calendar-feeds.ts';
import { errorMessage } from '../lib/errors.ts';
import { logWarn } from '../log.ts';

/** 启动后稍等再联网，不和首屏抢 */
const FIRST_DELAY_MS = 10_000;
const CHECK_INTERVAL_MS = 10 * 60_000;

/** 到时间的订阅日历在后台更新，更新后刷新界面。`storage` 为 null 时停用。 */
export function useCalendarFeeds(storage: Storage | null, timeZone: string, onUpdated: () => void): void {
  const latest = useRef(onUpdated);
  latest.current = onUpdated;
  useEffect(() => {
    if (storage === null || !supportsCalendarFeeds()) return undefined;
    let running = false;
    let stopped = false;
    const check = async (): Promise<void> => {
      if (running || document.visibilityState === 'hidden') return;
      running = true;
      try {
        const { updated } = await refreshCalendarFeeds(storage, { timeZone });
        if (updated > 0 && !stopped) latest.current();
      } catch (cause: unknown) {
        logWarn('timetable', '订阅日历更新失败', { message: errorMessage(cause) });
      } finally {
        running = false;
      }
    };
    const run = (): void => void check();
    const first = setTimeout(run, FIRST_DELAY_MS);
    const timer = setInterval(run, CHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', run);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', run);
    };
  }, [storage, timeZone]);
}
