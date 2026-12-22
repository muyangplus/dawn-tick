import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Trash2, Upload } from 'lucide-react';
import {
  WEEKDAY_LABELS,
  addDays,
  formatDate,
  loadSemesterSnapshot,
  weekOfDate,
  weekStart,
  type SemesterSnapshot,
  type Storage,
} from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { confirmAction } from '../../components/ui/confirm-dialog.tsx';
import { Checkbox } from '../../components/ui/controls.tsx';
import { Dialog, DialogContent } from '../../components/ui/dialog.tsx';
import { InlineError } from '../../components/ui/inline-error.tsx';
import { Input } from '../../components/ui/input.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { freeTimeCopy as copy } from '../../copy/free-time.ts';
import { useAction } from '../../lib/action.ts';
import { formatMonthDayRange } from '../../lib/dates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { fail } from '../../lib/fail.ts';
import {
  FREE_DAY_END,
  FREE_DAY_START,
  FREE_MIN_MINUTES,
  FREE_TIME_PEER_LIMIT,
  freeWeek,
  peerFromShare,
  readFreeTimePeers,
  writeFreeTimePeers,
  type FreeTimePeer,
} from '../../lib/free-time.ts';

export interface FreeTimeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  storage: Storage;
  semesterId: string;
}

/** 和同学对比空闲时间：同学的课表来自对方导出的分享文件，只存本机，不建学期。 */
export function FreeTimeDialog({ open, onOpenChange, storage, semesterId }: FreeTimeDialogProps) {
  const [mine, setMine] = useState<SemesterSnapshot | null>(null);
  const [peers, setPeers] = useState<FreeTimePeer[]>([]);
  const [week, setWeek] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const { busy, run } = useAction();

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setMine(null);
    setError(null);
    void Promise.all([loadSemesterSnapshot(storage, semesterId), readFreeTimePeers(storage)])
      .then(([snapshot, saved]) => {
        if (cancelled || snapshot === undefined) return;
        const { start_date: start, total_weeks: total, time_zone: zone } = snapshot.semester;
        setWeek(Math.min(total, Math.max(1, weekOfDate(formatDate(Date.now(), zone), start))));
        setPeers(saved);
        setMine(snapshot);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(fail(copy.loadWhat, errorMessage(cause), copy.loadNext).text);
      });
    return () => {
      cancelled = true;
    };
  }, [open, storage, semesterId]);

  const monday = mine === null ? null : addDays(weekStart(mine.semester.start_date), (week - 1) * 7);
  const result = useMemo(
    () => (mine === null || monday === null || peers.length === 0 ? null : freeWeek(mine, peers, monday)),
    [mine, monday, peers],
  );

  async function save(next: FreeTimePeer[]): Promise<void> {
    const previous = peers;
    setPeers(next);
    try {
      await writeFreeTimePeers(storage, next);
    } catch (cause: unknown) {
      setPeers(previous);
      toast.error(fail(copy.saveWhat, errorMessage(cause), copy.saveNext).text);
    }
  }

  async function addFiles(files: readonly File[]): Promise<void> {
    if (peers.length + files.length > FREE_TIME_PEER_LIMIT) {
      toast.error(copy.limit(FREE_TIME_PEER_LIMIT));
      return;
    }
    await run({
      scope: 'timetable',
      label: copy.adding,
      fail: { what: copy.addWhat, next: copy.addNext },
      logLevel: 'warn',
      task: async () => {
        const added: FreeTimePeer[] = [];
        for (const file of files) {
          added.push(peerFromShare(await file.text(), copy.defaultName(peers.length + added.length + 1)));
        }
        await save([...peers, ...added]);
      },
    });
  }

  async function remove(peer: FreeTimePeer): Promise<void> {
    const confirmed = await confirmAction({
      title: copy.removeTitle,
      description: copy.removeDescription(peer.name),
      confirmLabel: copy.removeConfirm,
    });
    if (confirmed) await save(peers.filter((item) => item.id !== peer.id));
  }

  function patch(id: string, change: Partial<FreeTimePeer>): void {
    void save(peers.map((peer) => (peer.id === id ? { ...peer, ...change } : peer)));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={copy.title} description={copy.description} data-role="free-time-dialog">
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
          {error !== null && <InlineError>{error}</InlineError>}
          {error === null && mine === null && <p className="text-sm text-muted">{copy.loading}</p>}
          {mine !== null && (
            <>
              {peers.length === 0 ? (
                <p className="text-sm text-muted">{copy.noPeers}</p>
              ) : (
                <ul aria-label={copy.peersAria} data-role="free-time-peers" className="flex flex-col gap-1">
                  {peers.map((peer) => (
                    <li key={peer.id} className="flex min-h-tap items-center gap-2">
                      <label className="flex min-h-tap min-w-tap items-center justify-center">
                        <Checkbox
                          checked={peer.included}
                          aria-label={copy.includeAria(peer.name)}
                          onCheckedChange={(checked) => patch(peer.id, { included: checked === true })}
                        />
                      </label>
                      <Input
                        key={peer.name}
                        defaultValue={peer.name}
                        maxLength={20}
                        aria-label={copy.nameAria(peer.name)}
                        onBlur={(event) => {
                          const name = event.target.value.trim();
                          if (name === '') event.target.value = peer.name;
                          else if (name !== peer.name) patch(peer.id, { name });
                        }}
                      />
                      <Button size="icon" variant="ghost" aria-label={copy.removeAria(peer.name)} onClick={() => void remove(peer)}>
                        <Trash2 className="size-4 text-danger-strong" aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <input
                ref={input}
                type="file"
                accept="application/json,.json,.txt"
                multiple
                hidden
                aria-label={copy.fileAria}
                data-role="free-time-file"
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  if (files.length > 0) void addFiles(files);
                  event.target.value = '';
                }}
              />
              <Button
                size="sm"
                variant="secondary"
                className="w-full tablet:w-auto tablet:self-start"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                <Upload className="size-4" aria-hidden />
                {copy.addFile}
              </Button>

              {result !== null && monday !== null && (
                <section className="flex flex-col gap-2" data-role="free-time-result">
                  <div className="flex items-center justify-between gap-2">
                    <Button size="icon" variant="ghost" aria-label={copy.prevWeek} disabled={week <= 1} onClick={() => setWeek(week - 1)}>
                      <ChevronLeft className="size-4" aria-hidden />
                    </Button>
                    <span className="tabular text-sm font-medium text-ink" aria-live="polite">
                      {copy.week(week, formatMonthDayRange(monday, addDays(monday, 6)))}
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={copy.nextWeek}
                      disabled={week >= mine.semester.total_weeks}
                      onClick={() => setWeek(week + 1)}
                    >
                      <ChevronRight className="size-4" aria-hidden />
                    </Button>
                  </div>
                  <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
                    {result.days.map((day, index) => (
                      <li key={day.date} className="flex gap-3 px-3 py-2 text-sm">
                        <span className="tabular w-24 shrink-0 text-muted">
                          {copy.day(WEEKDAY_LABELS[index] ?? '', formatMonthDayRange(day.date))}
                        </span>
                        {day.ranges.length === 0 ? (
                          <span className="text-muted">{copy.none}</span>
                        ) : (
                          <span className="tabular flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-ink">
                            {day.ranges.map((range) => (
                              <span key={range.start}>{copy.range(range.start, range.end)}</span>
                            ))}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {result.uncovered.length > 0 && <InlineError>{copy.uncovered(result.uncovered)}</InlineError>}
                  <p className="text-xs text-muted">{copy.note(FREE_DAY_START, FREE_DAY_END, FREE_MIN_MINUTES)}</p>
                </section>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
