import { useState } from 'react';
import { CalendarClock, CircleCheck, Trash2, X } from 'lucide-react';
import { addDays, isDateText, type EventRow } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { confirmAction } from '../../components/ui/confirm-dialog.tsx';
import { Dialog, DialogContent, DialogFooter } from '../../components/ui/dialog.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { timelineCopy } from '../../copy/home-timeline.ts';
import { useBackHandler } from '../../lib/use-back.ts';
import { pickKey, summarize, toggleAll, type TimelineSelection } from './timeline-selection.ts';
import type { ScheduleActions } from './use-schedule-actions.ts';

export interface TimelineBatchBarProps {
  selection: TimelineSelection;
  onSelectionChange: (selection: TimelineSelection) => void;
  /** 当天可选的条目 */
  dayEvents: readonly EventRow[];
  today: string;
  actions: ScheduleActions;
  onExit: () => void;
}

/** 多选时固定在时间线顶部的操作条 */
export function TimelineBatchBar({ selection, onSelectionChange, dayEvents, today, actions, onExit }: TimelineBatchBarProps) {
  const [moving, setMoving] = useState(false);
  const [date, setDate] = useState(() => addDays(today, 1));
  const { picks, ids, repeating, allDone } = summarize(selection);
  const empty = picks.length === 0;
  const movable = ids.length - repeating;
  useBackHandler(true, onExit);

  async function finish(task: Promise<boolean>): Promise<void> {
    if (!(await task)) return;
    setMoving(false);
    onExit();
  }

  async function removeAll(): Promise<void> {
    const ok = await confirmAction({
      title: timelineCopy.batchDeleteTitle(ids.length),
      description: timelineCopy.batchDeleteDescription(ids.length, repeating),
      confirmLabel: timelineCopy.deleteConfirmButton,
    });
    if (ok) await finish(actions.removeMany(ids));
  }

  return (
    <div
      role="toolbar"
      aria-label={timelineCopy.selectToolbar}
      data-role="timeline-batch"
      className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-lg border border-line-strong bg-surface p-2 shadow-md"
    >
      <span className="tabular px-1 text-sm font-semibold text-ink" aria-live="polite" data-role="timeline-batch-count">
        {timelineCopy.selected(picks.length)}
      </span>
      <Button
        size="sm"
        variant="ghost"
        disabled={dayEvents.length === 0}
        onClick={() => onSelectionChange(toggleAll(selection, dayEvents))}
      >
        {dayEvents.length > 0 && dayEvents.every((event) => selection.has(pickKey(event)))
          ? timelineCopy.unselectDay
          : timelineCopy.selectDay}
      </Button>
      <span className="flex-1" />
      <Button size="icon" variant="ghost" className="tablet:order-last" aria-label={timelineCopy.batchExit} onClick={onExit}>
        <X className="size-4" aria-hidden />
      </Button>
      {/* 窄屏时三个操作单独占一行 */}
      <div className="flex w-full gap-2 tablet:w-auto">
        <Button size="sm" className="flex-1" disabled={empty} onClick={() => void finish(actions.setManyDone(picks, !allDone))}>
          <CircleCheck className="size-4" aria-hidden />
          {allDone ? timelineCopy.batchUndone : timelineCopy.batchDone}
        </Button>
        <Button size="sm" className="flex-1" disabled={movable === 0} onClick={() => setMoving(true)}>
          <CalendarClock className="size-4" aria-hidden />
          {timelineCopy.batchMove}
        </Button>
        <Button size="sm" className="flex-1" disabled={empty} onClick={() => void removeAll()}>
          <Trash2 className="size-4" aria-hidden />
          {timelineCopy.batchDelete}
        </Button>
      </div>

      <Dialog open={moving} onOpenChange={setMoving}>
        <DialogContent title={timelineCopy.moveTitle(movable)} description={timelineCopy.moveDescription}>
          {repeating > 0 && <p className="text-xs text-muted">{timelineCopy.moveSkipped(repeating)}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void finish(actions.moveMany(ids, { days: 1 }))}>
              {timelineCopy.postponeDay}
            </Button>
            <Button size="sm" onClick={() => void finish(actions.moveMany(ids, { days: 7 }))}>
              {timelineCopy.postponeWeek}
            </Button>
          </div>
          <Field label={timelineCopy.moveDate}>
            <Input
              type="date"
              className="w-40"
              aria-label={timelineCopy.moveDate}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button
              variant="primary"
              disabled={!isDateText(date)}
              onClick={() => void finish(actions.moveMany(ids, { date }))}
            >
              {timelineCopy.moveSubmit}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
