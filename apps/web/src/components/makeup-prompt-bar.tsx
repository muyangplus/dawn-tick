import { useMemo, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { WEEKDAY_LABELS, type Storage } from '@dawn-tick/core';
import type { AppData } from '../data.ts';
import { scheduleCopy } from '../copy/home-schedule.ts';
import { makeupPromptOf } from '../lib/makeup-prompt.ts';
import { dateLabel } from '../screens/cards/timeline.ts';
import { useScheduleActions } from '../screens/cards/use-schedule-actions.ts';
import { Button } from './ui/button.tsx';

export interface MakeupPromptBarProps {
  storage: Storage;
  data: AppData;
  onChanged: () => void;
}

/** 调休上班日提示：选一天的课表来补，或标为不补课。「稍后」只在这次运行里收起。 */
export function MakeupPromptBar({ storage, data, onChanged }: MakeupPromptBarProps) {
  const prompt = useMemo(() => makeupPromptOf(data), [data]);
  const actions = useScheduleActions({ storage, data, onChanged });
  const [postponed, setPostponed] = useState<string | null>(null);
  if (prompt === null || prompt.date === postponed) return null;

  return (
    <section
      aria-label={scheduleCopy.makeupPromptAria}
      data-role="makeup-prompt"
      data-date={prompt.date}
      className="flex flex-col gap-2 rounded-md border border-line bg-surface-muted px-3 py-2"
    >
      <span className="flex items-center gap-2 text-sm text-ink">
        <CalendarClock className="size-4 shrink-0 text-muted" aria-hidden />
        {scheduleCopy.makeupPrompt(dateLabel(prompt.date, data.timeZone), prompt.reason)}
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {prompt.options.map((option) => (
          <Button
            key={option.dayOfWeek}
            size="sm"
            variant="secondary"
            data-day={option.dayOfWeek}
            onClick={() => void actions.setMakeup(prompt.date, option.dayOfWeek)}
          >
            {scheduleCopy.makeupOption(WEEKDAY_LABELS[option.dayOfWeek - 1] ?? '', option.lessons)}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => void actions.setMakeup(prompt.date, null)}>
          {scheduleCopy.makeupSkip}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setPostponed(prompt.date)}>
          {scheduleCopy.makeupLater}
        </Button>
      </span>
    </section>
  );
}
