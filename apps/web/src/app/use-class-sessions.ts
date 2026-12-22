import { useEffect, useRef } from 'react';
import type { AppSettings } from '@dawn-tick/core';
import { buildClassSessions, syncClassSessions } from '../class-sessions.ts';
import type { AppData } from '../data.ts';
import { hasClassMode } from '../lib/capabilities.ts';

/**
 * 课表或设置变化后，把上课静音与进度通知的课次同步给安卓原生侧；内容没变不重复同步。
 * `fallback` 为 true 时读到的是临时库：不同步，免得清掉已排好的课次。
 */
export function useClassSessions(data: AppData | null, settings: AppSettings, fallback: boolean): void {
  const synced = useRef<string | null>(null);
  const { classMute, classMuteExcluded, classProgress } = settings;
  useEffect(() => {
    if (!hasClassMode() || fallback || data === null) return;
    const sessions = buildClassSessions({
      lessonsByDate: data.lessonsByDate,
      timeZone: data.timeZone,
      now: Date.now(),
      mute: classMute,
      muteExcluded: classMuteExcluded,
      progress: classProgress,
    });
    const signature = JSON.stringify(sessions);
    if (synced.current === signature) return;
    synced.current = signature;
    void syncClassSessions(sessions).then((ok) => {
      if (!ok && synced.current === signature) synced.current = null;
    });
  }, [data, classMute, classMuteExcluded, classProgress, fallback]);
}
