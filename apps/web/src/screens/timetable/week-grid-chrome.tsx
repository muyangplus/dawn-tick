import { dayOfWeek as nextDayOfWeek, WEEKDAY_LABELS } from '@dawn-tick/core';
import type { AppData } from '../../data.ts';
import { cn } from '../../lib/cn.ts';
import { formatMonthDayRange } from '../../lib/dates.ts';
import { padLabel, type GridMetrics, type GridSlot } from '../../lib/grid-metrics.ts';
import { weekCopy } from '../../copy/timetable-week.ts';

/** 表头行：节次列 + 每列的星期、日期、今天/放假标记。 */
export function WeekHeaderRow({ data }: { data: AppData }) {
  return (
    <div
      className="grid border-b border-line"
      style={{ gridTemplateColumns: `var(--dt-axis) repeat(${data.windowDates.length}, minmax(0, 1fr))` }}
    >
      <div className="whitespace-nowrap px-1 py-2 text-center text-xs text-muted">{weekCopy.periodColumn}</div>
      {data.windowDates.map((date) => {
        const label = WEEKDAY_LABELS[nextDayOfWeek(date) - 1] ?? '';
        const isToday = date === data.today;
        const isHoliday = data.holidayLabels.has(date);
        return (
          <div
            key={date}
            className={cn(
              'px-1 py-2 text-center text-3xs tablet:px-2 tablet:text-xs',
              isToday ? 'font-semibold text-primary-strong' : isHoliday ? 'text-muted' : 'text-ink',
            )}
          >
            <span className="flex flex-col items-center gap-0.5">
              <span className="truncate">{label}</span>
              <span className="tabular text-4xs text-muted tablet:text-3xs">{formatMonthDayRange(date)}</span>
              {isToday && (
                <span className="rounded-full bg-primary px-1.5 text-4xs font-semibold text-on-primary tablet:text-3xs">
                  {weekCopy.todayMark}
                </span>
              )}
              {isHoliday && <span className="text-4xs text-muted tablet:text-3xs">{weekCopy.holidayMark}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

interface GridAxisProps {
  slots: GridSlot[];
  metrics: GridMetrics;
  rowHeight: number;
}

/** 左侧节次轴：每节显示节号与起止时间。 */
export function PeriodAxis({ slots, metrics, rowHeight }: GridAxisProps) {
  return (
    <div aria-hidden data-role="period-axis" className="relative">
      {slots.map((slot, index) => (
        <div
          key={slot.periodNo}
          className="absolute inset-x-0 flex flex-col items-center justify-center gap-0.5 border-b border-line/60 text-4xs text-muted tablet:text-2xs"
          style={{ top: `${metrics.padTop + index * rowHeight}px`, height: `${rowHeight}px` }}
        >
          <span className="tabular font-semibold text-ink">{slot.periodNo}</span>
          <span className="tabular">{slot.startTime}</span>
          <span className="tabular">{slot.endTime}</span>
        </div>
      ))}
    </div>
  );
}

/** 头部/尾部补白：只有自定义时间条目超出节次范围时才出现，标出真实时间范围 */
export function GridPads({
  metrics,
  rowHeight,
  opaque = false,
}: Omit<GridAxisProps, 'slots'> & {
  /** 有背景图时用不透明底色，保证文字清楚 */
  opaque?: boolean;
}) {
  return (
    <>
      {metrics.padTop > 0 && (
        <div
          aria-hidden
          data-role="grid-pad-top"
          className={cn('pointer-events-none absolute left-[var(--dt-axis)] right-0 top-0 flex items-center justify-center border-b border-dashed border-line text-4xs text-muted tablet:text-3xs', opaque ? 'bg-surface-muted' : 'bg-surface-muted/50')}
          style={{ height: `${metrics.padTop}px` }}
        >
          {padLabel(metrics.firstMinute - Math.round((metrics.padTop * metrics.minutesPerRow) / rowHeight), metrics.firstMinute)}
        </div>
      )}
      {metrics.padBottom > 0 && (
        <div
          aria-hidden
          data-role="grid-pad-bottom"
          className={cn('pointer-events-none absolute bottom-0 left-[var(--dt-axis)] right-0 flex items-center justify-center border-t border-dashed border-line text-4xs text-muted tablet:text-3xs', opaque ? 'bg-surface-muted' : 'bg-surface-muted/50')}
          style={{ height: `${metrics.padBottom}px` }}
        >
          {padLabel(metrics.lastMinute, metrics.lastMinute + Math.round((metrics.padBottom * metrics.minutesPerRow) / rowHeight))}
        </div>
      )}
    </>
  );
}
