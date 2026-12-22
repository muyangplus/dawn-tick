import { useEffect, useState } from 'react';
import { formatDateTime, type Storage } from '@dawn-tick/core';
import { HelpHint } from '../../components/ui/help-hint.tsx';
import { SwitchField } from '../../components/ui/controls.tsx';
import { Button } from '../../components/ui/button.tsx';
import { StatusLine } from '../../components/ui/status-line.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { systemCalendarCopy as copy } from '../../copy/system-calendar.ts';
import { fail } from '../../copy/common.ts';
import { useAction } from '../../lib/action.ts';
import {
  SystemCalendarAccessError,
  disableSystemCalendar,
  enableSystemCalendar,
  readSystemCalendarState,
  type SystemCalendarState,
} from '../../lib/system-calendar.ts';

export interface SystemCalendarFieldProps {
  storage: Storage;
  semesterId: string;
  timeZone: string;
}

function statusOf(state: SystemCalendarState, timeZone: string): string {
  if (state.error !== null) return copy.statusFailed(state.error);
  return state.lastAt === 0 ? copy.statusPending : copy.status(formatDateTime(state.lastAt, timeZone), state.count);
}

/** 写入手机系统日历的开关与上次写入结果；只在安卓显示。 */
export function SystemCalendarField({ storage, semesterId, timeZone }: SystemCalendarFieldProps) {
  const [state, setState] = useState<SystemCalendarState | null>(null);
  const { busy, run } = useAction();

  useEffect(() => {
    let cancelled = false;
    void readSystemCalendarState(storage).then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  async function write(): Promise<void> {
    await run({
      scope: 'timetable',
      label: copy.syncing,
      log: '系统日历写入失败',
      logLevel: 'warn',
      task: async () => {
        try {
          const next = await enableSystemCalendar(storage, semesterId);
          setState(next);
          toast.success(copy.enabled(next.count));
        } catch (cause: unknown) {
          const next = cause instanceof SystemCalendarAccessError ? copy.accessNext : copy.retryNext;
          toast.error(fail(copy.enableWhat, cause instanceof Error ? cause.message : String(cause), next));
        }
      },
    });
  }

  async function turnOff(): Promise<void> {
    await run({
      scope: 'timetable',
      label: copy.removing,
      fail: { what: copy.disableWhat, next: copy.retryNext },
      task: async () => {
        await disableSystemCalendar(storage);
        setState(await readSystemCalendarState(storage));
        toast.success(copy.disabled);
      },
    });
  }

  if (state === null) return null;
  return (
    <div className="flex flex-col gap-2" data-role="system-calendar">
      <SwitchField
        label={copy.label}
        checked={state.enabled}
        onCheckedChange={(checked) => void (checked ? write() : turnOff())}
        ariaLabel={copy.label}
      />
      <span className="flex items-center gap-1 text-xs text-muted">
        {copy.hint}
        <HelpHint label={copy.label}>{copy.help}</HelpHint>
      </span>
      {state.enabled && (
        <StatusLine
          dataRole="system-calendar-status"
          action={
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void write()}>
              {copy.retry}
            </Button>
          }
        >
          {statusOf(state, timeZone)}
        </StatusLine>
      )}
    </div>
  );
}
