import type { EventPriority } from '@dawn-tick/core';
import { cn } from '../../lib/cn.ts';
import { timelineCopy } from '../../copy/home-timeline.ts';

/** 优先级文字的颜色：高用危险色，中用强调色，低不突出。 */
const PRIORITY_CLASS: Record<EventPriority, string> = {
  1: 'text-danger-strong',
  2: 'text-accent-strong',
  3: 'text-muted',
};

/** 条目行里的优先级文字；没标时不显示。 */
export function PriorityTag({ value, dimmed, dataRole }: { value: number | null | undefined; dimmed: boolean; dataRole: string }) {
  if (value !== 1 && value !== 2 && value !== 3) return null;
  return (
    <span
      className={cn('shrink-0 text-2xs font-semibold leading-none', dimmed ? 'text-muted' : PRIORITY_CLASS[value])}
      data-role={dataRole}
      data-priority={value}
    >
      {timelineCopy.priority[value]}
    </span>
  );
}
