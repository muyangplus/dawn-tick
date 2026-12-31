import { useEffect, useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  addDays,
  deleteEvents,
  formatDate,
  REVIEW_COUNT_MAX,
  REVIEW_MINUTES_MAX,
  REVIEW_MINUTES_MIN,
  REVIEW_PER_DAY_MAX,
  type ReviewDayPart,
  type ReviewSession,
  type Storage,
} from '@dawn-tick/core';
import type { AppData } from '../../data.ts';
import { Button } from '../../components/ui/button.tsx';
import { Dialog, DialogContent, DialogFooter } from '../../components/ui/dialog.tsx';
import { InlineError } from '../../components/ui/inline-error.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { useBusyAction } from '../../lib/busy.ts';
import { errorMessage } from '../../lib/errors.ts';
import { logInfo, logWarn } from '../../log.ts';
import { reviewPlanCopy as copy } from '../../copy/review-plan.ts';
import {
  busyRangesOf,
  defaultReviewOptions,
  generateSessions,
  replaceableReviews,
  reviewEventInput,
  sessionProblem,
  writeReviewSessions,
  type ReviewExam,
  type ReviewOptions,
} from './review-plan-model.ts';

export interface ReviewPlanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  storage: Storage;
  userId: string;
  semesterId: string;
  data: AppData;
  exam: ReviewExam;
  onCreated: () => void;
}

const PARTS: readonly ReviewDayPart[] = ['morning', 'afternoon', 'evening'];

interface NumberFieldProps {
  label: string;
  min: number;
  max: number;
  value: number;
  onCommit: (value: number) => void;
}

/** 数字输入：离开输入框时才夹到范围内，输入过程中可以清空重填。 */
function NumberField({ label, min, max, value, onCommit }: NumberFieldProps) {
  const [text, setText] = useState<string | null>(null);
  function commit(): void {
    if (text === null) return;
    const parsed = Math.round(Number(text));
    if (text.trim() !== '' && Number.isFinite(parsed)) onCommit(Math.min(max, Math.max(min, parsed)));
    setText(null);
  }
  return (
    <Field label={label}>
      <Input
        type="number"
        min={min}
        max={max}
        value={text ?? value}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
      />
    </Field>
  );
}

/** 考前复习：按空档生成时段 → 逐条修改 → 确认后写成日程。 */
export function ReviewPlanDialog({
  open,
  onOpenChange,
  storage,
  userId,
  semesterId,
  data,
  exam,
  onCreated,
}: ReviewPlanDialogProps) {
  const today = formatDate(Date.now(), data.timeZone);
  const replaced = useMemo(() => replaceableReviews(data.todos, exam.id, Date.now()), [data, exam.id]);
  const busyRanges = useMemo(
    () => busyRangesOf({ ...data, todos: data.todos.filter((row) => !replaced.includes(row)) }),
    [data, replaced],
  );
  const [options, setOptions] = useState<ReviewOptions>(() => defaultReviewOptions(today, exam.date));
  const [sessions, setSessions] = useState<ReviewSession[]>([]);
  /** 上次生成时空档不够：生成的次数与所选次数 */
  const [short, setShort] = useState<{ made: number; wanted: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useBusyAction();

  function generate(next: ReviewOptions): void {
    const made = generateSessions(next, exam.date, busyRanges, Date.now(), data.timeZone);
    setSessions(made);
    setShort(made.length > 0 && made.length < next.count ? { made: made.length, wanted: next.count } : null);
    setError(null);
  }

  useEffect(() => {
    if (!open) return;
    const next = defaultReviewOptions(today, exam.date);
    setOptions(next);
    generate(next);
    // 只在打开时生成，之后的修改由用户决定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const problems = sessions.map((_, index) => sessionProblem(sessions, index, { today, examDate: exam.date, busy: busyRanges }));
  const blocked = problems.some((problem) => problem !== null && problem !== 'overlap');
  const change = (index: number, patch: Partial<ReviewSession>): void =>
    setSessions((previous) => previous.map((item, at) => (at === index ? { ...item, ...patch } : item)));

  async function write(): Promise<void> {
    await run(copy.writing, async () => {
      try {
        const context = { userId, semesterId, timeZone: data.timeZone };
        await writeReviewSessions(storage, sessions.map((session) => reviewEventInput(session, exam, context)), replaced.map((row) => row.id));
        logInfo('todo', '已写入复习安排', { count: sessions.length });
        toast.success(copy.written(sessions.length));
        onCreated();
        onOpenChange(false);
      } catch (cause: unknown) {
        logWarn('todo', '写入复习安排失败', { error: errorMessage(cause) });
        setError(copy.writeFailed(errorMessage(cause)));
      }
    });
  }

  async function removeAuto(): Promise<void> {
    await run(copy.writing, async () => {
      try {
        await deleteEvents(storage, replaced.map((row) => row.id));
        logInfo('todo', '已删除自动安排的复习', { count: replaced.length });
        toast.success(copy.removedAuto(replaced.length));
        onCreated();
        onOpenChange(false);
      } catch (cause: unknown) {
        logWarn('todo', '删除自动安排的复习失败', { error: errorMessage(cause) });
        setError(copy.removeFailed(errorMessage(cause)));
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={copy.dialogTitle}
        description={copy.dialogDescription(exam.title, exam.date)}
        data-role="review-plan-dialog"
      >
        {replaced.length > 0 && (
          <div className="flex flex-wrap items-center gap-2" data-role="review-plan-auto">
            <span className="text-sm text-muted">{copy.replaceAuto(replaced.length)}</span>
            <Button size="sm" variant="ghost" className="ml-auto" disabled={busy} onClick={() => void removeAuto()}>
              {copy.removeAuto}
            </Button>
          </div>
        )}
        <div className="grid grid-cols-3 gap-3">
          <NumberField
            label={copy.countLabel}
            min={1}
            max={REVIEW_COUNT_MAX}
            value={options.count}
            onCommit={(count) => setOptions({ ...options, count })}
          />
          <NumberField
            label={copy.minutesLabel}
            min={REVIEW_MINUTES_MIN}
            max={REVIEW_MINUTES_MAX}
            value={options.minutes}
            onCommit={(minutes) => setOptions({ ...options, minutes })}
          />
          <NumberField
            label={copy.perDayLabel}
            min={1}
            max={REVIEW_PER_DAY_MAX}
            value={options.maxPerDay}
            onCommit={(maxPerDay) => setOptions({ ...options, maxPerDay })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={copy.preferLabel}>
          {PARTS.map((part) => (
            <Button
              key={part}
              size="sm"
              variant={options.prefer === part ? 'primary' : 'secondary'}
              aria-pressed={options.prefer === part}
              onClick={() => setOptions({ ...options, prefer: part })}
            >
              {copy.prefer[part]}
            </Button>
          ))}
          <Button size="sm" variant="secondary" className="ml-auto" onClick={() => generate(options)}>
            {copy.generateButton}
          </Button>
        </div>

        <section className="flex flex-col gap-2" aria-label={copy.listTitle(sessions.length)} data-role="review-plan-list">
          <span className="text-sm font-medium text-ink">{copy.listTitle(sessions.length)}</span>
          {sessions.length === 0 && <p className="text-sm text-muted">{copy.empty}</p>}
          {short !== null && <p className="text-xs text-muted">{copy.short(short.made, short.wanted)}</p>}
          <ul className="flex flex-col gap-2">
            {sessions.map((session, index) => {
              const problem = problems[index] ?? null;
              return (
                <li key={index} className="flex flex-col gap-1" data-role="review-plan-row">
                  {/* 窄屏分两行：日期与删除一行，起止时间一行 */}
                  <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 tablet:grid-cols-[5fr_4fr_4fr_auto]">
                    <Input
                      type="date"
                      className="col-span-2 min-w-0 tablet:col-span-1 tablet:px-2"
                      min={today}
                      max={addDays(exam.date, -1)}
                      value={session.date}
                      aria-label={copy.dateAria(index + 1)}
                      onChange={(event) => change(index, { date: event.target.value })}
                    />
                    <Input
                      type="time"
                      className="order-1 min-w-0 tablet:order-none tablet:px-2"
                      value={session.startTime}
                      aria-label={copy.startAria(index + 1)}
                      onChange={(event) => change(index, { startTime: event.target.value })}
                    />
                    <Input
                      type="time"
                      className="order-1 min-w-0 tablet:order-none tablet:px-2"
                      value={session.endTime}
                      aria-label={copy.endAria(index + 1)}
                      onChange={(event) => change(index, { endTime: event.target.value })}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      className="tablet:order-1"
                      aria-label={copy.removeAria(index + 1)}
                      onClick={() => setSessions((previous) => previous.filter((_, at) => at !== index))}
                    >
                      <X className="size-4" aria-hidden />
                    </Button>
                  </div>
                  {problem === 'overlap' && <span className="text-xs text-muted">{copy.problem.overlap}</span>}
                  {problem !== null && problem !== 'overlap' && <InlineError>{copy.problem[problem]}</InlineError>}
                </li>
              );
            })}
          </ul>
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            onClick={() =>
              setSessions((previous) => [
                ...previous,
                { date: addDays(exam.date, -1), startTime: '19:00', endTime: '20:30' },
              ])
            }
          >
            <Plus className="size-4" aria-hidden />
            {copy.addButton}
          </Button>
        </section>
        {error !== null && (
          <div role="alert">
            <InlineError>{error}</InlineError>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            {copy.cancelButton}
          </Button>
          <Button variant="primary" loading={busy} disabled={sessions.length === 0 || blocked} onClick={() => void write()}>
            {copy.writeButton(sessions.length)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
