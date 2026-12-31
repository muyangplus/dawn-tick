import { useState } from 'react';
import { BookOpenCheck } from 'lucide-react';
import { diffDays } from '@dawn-tick/core';
import type { AutoReview } from '../app/use-auto-review.ts';
import { autoReviewCopy as copy } from '../copy/auto-review.ts';
import { dateLabel } from '../screens/cards/timeline.ts';
import { useBusyAction } from '../lib/busy.ts';
import { Button } from './ui/button.tsx';
import { Dialog, DialogContent, DialogFooter } from './ui/dialog.tsx';

export interface AutoReviewBarProps {
  review: AutoReview;
  today: string;
  timeZone: string;
}

/** 考试临近、复习已排好的提示：看过时段后一次加入日程。 */
export function AutoReviewBar({ review, today, timeZone }: AutoReviewBarProps) {
  const [open, setOpen] = useState(false);
  const { busy, run } = useBusyAction();
  const { plans } = review;
  const first = plans[0];
  if (first === undefined) return null;
  const count = plans.reduce((total, plan) => total + plan.sessions.length, 0);
  const add = (): void =>
    void run(copy.adding, async () => {
      await review.add();
      setOpen(false);
    });

  return (
    <section
      aria-label={copy.aria}
      data-role="auto-review-prompt"
      className="flex flex-col gap-2 rounded-md border border-line bg-surface-muted px-3 py-2"
    >
      <span className="flex items-center gap-2 text-sm text-ink">
        <BookOpenCheck className="size-4 shrink-0 text-muted" aria-hidden />
        {plans.length === 1 ? copy.one(first.exam.title, diffDays(first.exam.date, today), count) : copy.many(plans.length, count)}
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={busy} onClick={add}>
          {copy.add}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          {copy.view}
        </Button>
        <Button size="sm" variant="ghost" onClick={review.later}>
          {copy.later}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void review.dismiss()}>
          {copy.dismiss}
        </Button>
      </span>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={copy.dialogTitle} description={copy.dialogDescription(count)} data-role="auto-review-dialog">
          {plans.map(({ exam, sessions }) => (
            <section key={exam.id} className="flex flex-col gap-1">
              <span className="text-sm font-medium text-ink">{copy.examLine(exam.title, dateLabel(exam.date, timeZone))}</span>
              <ul className="flex flex-col gap-1">
                {sessions.map((session) => (
                  <li key={session.date} className="text-sm text-muted" data-role="auto-review-session">
                    {copy.sessionLine(dateLabel(session.date, timeZone), session.startTime, session.endTime)}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
              {copy.close}
            </Button>
            <Button variant="primary" loading={busy} onClick={add}>
              {copy.add}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
