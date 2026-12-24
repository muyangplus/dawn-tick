import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { WEEKDAY_LABELS } from '@dawn-tick/core';
import type { AppData } from '../data.ts';
import { Button } from '../components/ui/button.tsx';
import { monthCopy as copy } from '../copy/home-month.ts';
import { cn } from '../lib/cn.ts';
import { monthDays, monthOf, shiftMonth, type MonthDay, type MonthItemKind } from '../lib/month-calendar.ts';
import { useBackHandler } from '../lib/use-back.ts';

/** 一格里最多列几条，其余计数 */
const MAX_ITEMS = 3;

const ITEM_CLASS: Record<MonthItemKind, string> = {
  exam: 'bg-danger/10 text-danger-strong',
  homework: 'bg-primary/10 text-primary-strong',
  plan: 'bg-surface-muted text-ink',
};

export interface MonthCalendarProps {
  data: AppData;
  /** 日程页正在查看的日期 */
  selected: string;
  onPick: (date: string) => void;
  onClose: () => void;
}

/** 月历：考试、作业截止、日程、放假与调休。单击某天回到时间线并定位到那天。 */
export function MonthCalendar({ data, selected, onPick, onClose }: MonthCalendarProps) {
  const [month, setMonth] = useState(() => monthOf(selected));
  // 顶部换了查看日期时翻到那个月
  useEffect(() => setMonth(monthOf(selected)), [selected]);
  const days = useMemo(() => monthDays(data, month), [data, month]);
  const [year, number] = month.split('-').map(Number) as [number, number];
  useBackHandler(true, onClose);

  return (
    <section
      aria-label={copy.regionLabel}
      data-role="month-calendar"
      data-month={month}
      className="dt-surface flex flex-col gap-2 rounded-lg p-2 tablet:p-3"
    >
      <div className="flex items-center gap-1">
        <Button size="icon" variant="ghost" aria-label={copy.prevMonth} onClick={() => setMonth(shiftMonth(month, -1))}>
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <span className="tabular min-w-24 text-center text-sm font-semibold text-ink" aria-live="polite">
          {copy.title(year, number)}
        </span>
        <Button size="icon" variant="ghost" aria-label={copy.nextMonth} onClick={() => setMonth(shiftMonth(month, 1))}>
          <ChevronRight className="size-4" aria-hidden />
        </Button>
        {month !== monthOf(data.today) && (
          <Button size="sm" variant="secondary" onClick={() => setMonth(monthOf(data.today))}>
            {copy.thisMonth}
          </Button>
        )}
        <Button size="icon" variant="ghost" className="ml-auto" aria-label={copy.close} onClick={onClose}>
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      <div className="grid grid-cols-7 text-center text-xs text-muted" aria-hidden>
        {copy.weekdays.map((label) => (
          <span key={label} className="py-1">
            {label}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-md border border-line bg-line">
        {days.map((day) => (
          <DayCell
            key={day.date}
            day={day}
            today={day.date === data.today}
            selected={day.date === selected}
            onPick={onPick}
          />
        ))}
      </div>
    </section>
  );
}

function ariaOf(day: MonthDay): string {
  const [, month, date] = day.date.split('-').map(Number) as [number, number, number];
  const parts: string[] = [];
  if (day.holiday !== null) parts.push(copy.holidayAria(day.holiday));
  if (day.makeup !== null) parts.push(copy.makeupAria(WEEKDAY_LABELS[day.makeup - 1] ?? ''));
  else if (day.workday) parts.push(copy.workdayAria);
  for (const kind of ['exam', 'homework', 'plan'] as const) {
    const count = day.items.filter((item) => item.kind === kind).length;
    if (count > 0) parts.push(copy.itemsAria(copy.itemAria[kind], count));
  }
  return copy.dayAria(month, date, parts);
}

function DayCell({
  day,
  today,
  selected,
  onPick,
}: {
  day: MonthDay;
  today: boolean;
  selected: boolean;
  onPick: (date: string) => void;
}) {
  const shown = day.items.length > MAX_ITEMS ? day.items.slice(0, MAX_ITEMS - 1) : day.items;
  const badge =
    day.holiday ??
    (day.makeup !== null ? copy.makeup(WEEKDAY_LABELS[day.makeup - 1] ?? '') : day.workday ? copy.workday : null);
  return (
    <button
      type="button"
      aria-label={ariaOf(day)}
      aria-current={today ? 'date' : undefined}
      aria-pressed={selected}
      data-role="month-day"
      data-date={day.date}
      onClick={() => onPick(day.date)}
      className={cn(
        'flex min-h-20 min-w-0 flex-col items-stretch gap-0.5 p-0.5 text-left tablet:min-h-24 tablet:p-1',
        'hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-strong',
        day.inMonth ? 'bg-surface' : 'bg-page',
        selected && 'ring-2 ring-inset ring-primary-strong',
      )}
    >
      <span className="flex min-w-0 flex-col items-start tablet:flex-row tablet:items-center tablet:gap-1">
        <span
          className={cn(
            'tabular flex size-5 shrink-0 items-center justify-center rounded-full text-xs',
            today ? 'bg-primary font-semibold text-on-primary' : day.inMonth ? 'text-ink' : 'text-muted',
          )}
        >
          {Number(day.date.slice(8))}
        </span>
        {badge !== null && (
          <span
            data-role="month-badge"
            className={cn('max-w-full truncate text-4xs tablet:text-3xs', day.holiday !== null ? 'text-danger-strong' : 'text-muted')}
          >
            {badge}
          </span>
        )}
      </span>
      {shown.map((item) => (
        <span
          key={item.key}
          data-role="month-item"
          data-kind={item.kind}
          className={cn(
            'truncate rounded-sm px-0.5 text-4xs leading-4 tablet:px-1 tablet:text-2xs',
            item.done ? 'bg-surface-muted text-muted line-through' : ITEM_CLASS[item.kind],
          )}
        >
          {item.title}
        </span>
      ))}
      {shown.length < day.items.length && (
        <span className="tabular text-4xs text-muted tablet:text-3xs">{copy.more(day.items.length - shown.length)}</span>
      )}
    </button>
  );
}
