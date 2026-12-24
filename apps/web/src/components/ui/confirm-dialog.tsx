import { useEffect, useState } from 'react';
import { Button } from './button.tsx';
import { Dialog, DialogContent, DialogFooter } from './dialog.tsx';
import { uiCopy } from '../../copy/ui.ts';

/** 破坏性动作确认：同一时刻只保留一个待确认请求，返回是否确认执行。 */
export interface ConfirmRequest {
  title: string;
  /** 后果说明，句式来自 copy/common.ts 的 DELETE / OVERWRITE */
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
}

/** 确认框的结果：取消、确认执行，或选了另一种做法。 */
export type ConfirmChoice = 'cancel' | 'confirm' | 'alternative';

interface PendingConfirm {
  request: ConfirmRequest & { alternativeLabel?: string };
  resolve: (choice: ConfirmChoice) => void;
}

let pending: PendingConfirm | null = null;
const listeners = new Set<(next: PendingConfirm | null) => void>();

function publish(next: PendingConfirm | null): void {
  pending = next;
  for (const listener of listeners) listener(next);
}

/** 弹确认框并等待结果；新请求会先把上一个请求按「取消」处理。 */
export async function confirmAction(request: ConfirmRequest): Promise<boolean> {
  return (await chooseAction(request)) === 'confirm';
}

/** 同上，另给一个影响更小的做法（如只跳过这一次）。 */
export function chooseAction(request: PendingConfirm['request']): Promise<ConfirmChoice> {
  if (pending !== null) {
    const previous = pending;
    publish(null);
    previous.resolve('cancel');
  }
  return new Promise<ConfirmChoice>((resolve) => {
    publish({ request, resolve });
  });
}

function settle(choice: ConfirmChoice): void {
  const current = pending;
  if (current === null) return;
  publish(null);
  current.resolve(choice);
}

/** 全局唯一的确认框宿主，挂在应用根节点。 */
export function ConfirmDialogHost() {
  const [current, setCurrent] = useState<PendingConfirm | null>(pending);
  useEffect(() => {
    const listener = (next: PendingConfirm | null): void => setCurrent(next);
    listeners.add(listener);
    listener(pending);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const request = current?.request ?? null;
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) settle('cancel');
      }}
    >
      <DialogContent title={request?.title ?? uiCopy.confirm.title} description={request?.description ?? ''}>
        <DialogFooter>
          <Button variant="ghost" onClick={() => settle('cancel')}>
            {request?.cancelLabel ?? uiCopy.confirm.cancelButton}
          </Button>
          {request?.alternativeLabel !== undefined && (
            <Button variant="secondary" data-role="confirm-alternative" onClick={() => settle('alternative')}>
              {request.alternativeLabel}
            </Button>
          )}
          <Button
            variant={request?.tone === 'default' ? 'primary' : 'danger'}
            data-role="confirm-action"
            onClick={() => settle('confirm')}
          >
            {request?.confirmLabel ?? uiCopy.confirm.confirmButton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
