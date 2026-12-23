import { minuteToY, type GridMetrics, type GridSlot } from '../lib/grid-metrics.ts';
import { localMinuteOfDay } from '../lib/timeline.ts';
import { useNowTick } from '../lib/use-now.ts';

export interface NowIndicatorProps {
  slots: GridSlot[];
  metrics: GridMetrics;
  rowHeight: number;
  gridHeight: number;
  timeZone: string;
}

/** 当前时间线，画在今天那一列。自己订阅时刻，到点只重绘这条线，不带动整个周视图。 */
export function NowIndicator({ slots, metrics, rowHeight, gridHeight, timeZone }: NowIndicatorProps) {
  const now = useNowTick(60_000);
  if (gridHeight === 0) return null;
  const y = minuteToY(localMinuteOfDay(now, timeZone), slots, rowHeight, metrics);
  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-10 flex -translate-y-1/2 items-center"
      style={{ top: `${Math.max(0, Math.min(gridHeight, y))}px` }}
      data-role="now-indicator"
      aria-hidden
    >
      <span className="size-2 shrink-0 rounded-full bg-danger" />
      <span className="h-0.5 flex-1 rounded-full bg-danger/70" />
    </div>
  );
}
