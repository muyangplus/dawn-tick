import { useEffect, useRef } from 'react';
import type { AppData } from '../data.ts';
import { buildTrayTooltip, syncTrayTooltip } from '../tray-tooltip.ts';

/** 课表变化或跨过上下课、零点重新载入后，更新托盘图标的提示；内容没变不重复发。 */
export function useTrayTooltip(data: AppData | null): void {
  const synced = useRef<string | null>(null);
  useEffect(() => {
    if (data === null) return;
    const text = buildTrayTooltip(data);
    if (synced.current === text) return;
    synced.current = text;
    void syncTrayTooltip(text).then((ok) => {
      if (!ok && synced.current === text) synced.current = null;
    });
  }, [data]);
}
