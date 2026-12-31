import { useEffect, useState } from 'react';
import type { Storage } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { confirmAction } from '../../components/ui/confirm-dialog.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { adaptCopy as copy } from '../../copy/import-adapt.ts';
import { useAction } from '../../lib/action.ts';
import { fetchAdaptProgress, withdrawAdaptPack } from '../../lib/adapt-client.ts';
import {
  readAdaptPrompt,
  readAdaptReceipts,
  removeAdaptReceipt,
  setAdaptMuted,
  type AdaptReceipt,
} from '../../lib/adapt-memory.ts';
import { dayStampLocal } from '../../lib/dates.ts';

/** 上传过的适配信息：查进度、撤回；点过「以后别问」时在这里恢复。都没有就不占位置。 */
export function AdaptReceipts({ storage }: { storage: Storage }) {
  const [receipts, setReceipts] = useState<AdaptReceipt[]>([]);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState<Record<string, string>>({});
  const { busy, run } = useAction();

  useEffect(() => {
    let cancelled = false;
    void Promise.all([readAdaptReceipts(storage), readAdaptPrompt(storage)]).then(([list, prompt]) => {
      if (cancelled) return;
      setReceipts(list);
      setMuted(prompt.muted);
    });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  async function check(item: AdaptReceipt): Promise<void> {
    await run({
      scope: 'import',
      label: copy.checking,
      fail: false,
      cancellable: true,
      task: async (signal) => {
        const result = await fetchAdaptProgress(item.receipt);
        if (signal.aborted) return;
        if (result === null) {
          toast.error(copy.progressFail);
          return;
        }
        const text = result.state === 'done' ? copy.progress.done(result.note) : copy.progress[result.state];
        setProgress((current) => ({ ...current, [item.receipt]: text }));
      },
    });
  }

  async function withdraw(item: AdaptReceipt): Promise<void> {
    await run({
      scope: 'import',
      label: copy.checking,
      fail: { what: copy.withdraw },
      confirm: () =>
        confirmAction({
          title: copy.withdrawConfirm.title(item.school),
          description: copy.withdrawConfirm.body,
          confirmLabel: copy.withdrawConfirm.action,
          tone: 'danger',
        }),
      task: async () => {
        if (!(await withdrawAdaptPack(item.receipt))) {
          toast.error(copy.withdrawFail);
          return;
        }
        setReceipts(await removeAdaptReceipt(storage, item.receipt));
        toast.success(copy.withdrawn);
      },
    });
  }

  if (receipts.length === 0 && !muted) return null;
  return (
    <section className="flex flex-col gap-2 rounded-md border border-line p-3" data-role="adapt-receipts" aria-label={copy.receiptsTitle}>
      <span className="text-sm font-medium text-ink">{copy.receiptsTitle}</span>
      {receipts.map((item) => (
        <div key={item.receipt} className="flex flex-wrap items-center gap-2">
          <span className="flex min-w-0 grow flex-col text-xs text-ink">
            {copy.receiptLine(item.school, dayStampLocal(item.at))}
            {progress[item.receipt] !== undefined && (
              <span className="break-words text-muted" role="status">
                {progress[item.receipt]}
              </span>
            )}
          </span>
          <Button size="sm" variant="secondary" disabled={busy} aria-label={copy.checkAria(item.school)} onClick={() => void check(item)}>
            {copy.check}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} aria-label={copy.withdrawAria(item.school)} onClick={() => void withdraw(item)}>
            {copy.withdraw}
          </Button>
        </div>
      ))}
      {muted && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="grow text-xs text-muted">{copy.mutedLine}</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setMuted(false);
              void setAdaptMuted(storage, false).catch(() => setMuted(true));
            }}
          >
            {copy.unmute}
          </Button>
        </div>
      )}
    </section>
  );
}
