import { useEffect, useState, type ReactNode } from 'react';
import type { Storage } from '@dawn-tick/core';
import type { AppData } from '../../data.ts';
import { errorMessage } from '../../lib/errors.ts';
import { loadOverlay, type OverlaySource } from '../../lib/timetable-overlay.ts';
import { readTimetableBackground, type TimetableBackground } from '../../lib/timetable-background.ts';
import { logWarn } from '../../log.ts';

/** 课表页的附加显示：读取失败时照常显示自己的课表。 */
export interface TimetableExtras {
  overlay: OverlaySource | null;
  background: TimetableBackground | null;
}

/** 每次进入课表页重新读取，设置页的改动回来就生效。 */
export function TimetablePage({
  storage,
  data,
  children,
}: {
  storage: Storage;
  data: AppData;
  children: (extras: TimetableExtras) => ReactNode;
}) {
  const [overlay, setOverlay] = useState<OverlaySource | null>(null);
  const [background, setBackground] = useState<TimetableBackground | null>(null);
  const semesterId = data.semester?.id ?? null;
  // 翻页复用学期快照，节次数组不变；数据真正重读后才换新，借此判断要不要重读
  const { slots } = data;
  useEffect(() => {
    let cancelled = false;
    void loadOverlay(storage, semesterId)
      .catch((cause: unknown) => {
        logWarn('timetable', '读取叠加课表失败', { message: errorMessage(cause) });
        return null;
      })
      .then((next) => {
        if (!cancelled) setOverlay(next);
      });
    return () => {
      cancelled = true;
    };
  }, [storage, semesterId, slots]);
  useEffect(() => {
    let cancelled = false;
    void readTimetableBackground(storage)
      .catch((cause: unknown) => {
        logWarn('timetable', '读取课表背景图失败', { message: errorMessage(cause) });
        return null;
      })
      .then((next) => {
        if (!cancelled) setBackground(next);
      });
    return () => {
      cancelled = true;
    };
  }, [storage]);
  return children({ overlay, background });
}
