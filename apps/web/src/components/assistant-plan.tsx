import { AlertTriangle } from 'lucide-react';
import { hasDanger, selectedSteps, type PlanCard } from '../assistant/panel-model.ts';
import { assistantPanelCopy as copy } from '../copy/assistant.ts';
import { cn } from '../lib/cn.ts';
import { Button } from './ui/button.tsx';
import { Checkbox } from './ui/controls.tsx';

export interface AssistantPlanProps {
  /** 同一轮产出的计划 */
  cards: readonly PlanCard[];
  /** 正在回复或正在执行：全部操作停用 */
  busy: boolean;
  executing: boolean;
  /** 这一轮执行前的快照还能恢复 */
  restorable: boolean;
  onToggle: (stepId: string) => void;
  onExecute: () => void;
  onDismiss: () => void;
  onReselect: () => void;
  onRestore: () => void;
}

/** 一轮的计划：逐项勾选，执行、放弃与恢复都在这一组里。 */
export function AssistantPlan({ cards, busy, executing, restorable, onToggle, onExecute, onDismiss, onReselect, onRestore }: AssistantPlanProps) {
  const selected = selectedSteps(cards);
  const pending = cards.some((card) => card.status === 'pending');
  const running = cards.some((card) => card.status === 'running');
  const skipped = cards.some((card) => card.status === 'skipped');
  const title = pending ? copy.planTitle : copy.planTitleSettled;
  return (
    <section className="flex flex-col gap-2 self-stretch" data-role="assistant-plan" aria-label={title}>
      <h3 className="text-xs font-medium text-muted">{title}</h3>
      {cards.map((card) => (
        <PlanCardRow key={card.step.id} card={card} disabled={busy || card.status !== 'pending'} onToggle={() => onToggle(card.step.id)} />
      ))}
      {(pending || running || skipped || restorable) && (
        <div className="flex flex-wrap gap-2" data-role="assistant-plan-actions">
          {(pending || running) && (
            <Button
              type="button"
              size="sm"
              variant={hasDanger(selected) ? 'danger' : 'primary'}
              data-role="assistant-execute"
              disabled={selected.length === 0 || busy}
              loading={executing && running}
              onClick={onExecute}
            >
              {executing && running ? copy.executing : copy.execute(selected.length)}
            </Button>
          )}
          {skipped && (
            <Button type="button" size="sm" variant="secondary" data-role="assistant-reselect" disabled={busy} onClick={onReselect}>
              {copy.reselectSkipped}
            </Button>
          )}
          {restorable && <AssistantRestoreButton disabled={busy} onRestore={onRestore} />}
          {(pending || skipped) && (
            <Button type="button" size="sm" variant="ghost" data-role="assistant-dismiss" disabled={busy} onClick={onDismiss}>
              {copy.dismiss}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

export function AssistantRestoreButton({ disabled, onRestore }: { disabled: boolean; onRestore: () => void }) {
  return (
    <Button type="button" size="sm" variant="secondary" className="self-start" data-role="assistant-restore" disabled={disabled} onClick={onRestore}>
      {copy.restoreSnapshot}
    </Button>
  );
}

function PlanCardRow({ card, disabled, onToggle }: { card: PlanCard; disabled: boolean; onToggle: () => void }) {
  const danger = card.step.risk === 'danger';
  const id = `assistant-step-${card.step.id}`;
  return (
    <div
      data-role="assistant-step"
      data-risk={card.step.risk}
      data-status={card.status}
      className={cn('flex items-start gap-3 rounded-md border p-3', danger ? 'border-danger' : 'border-line')}
    >
      <Checkbox id={id} checked={card.checked} disabled={disabled} onCheckedChange={onToggle} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <label htmlFor={id} className={cn('text-sm', danger ? 'text-danger-strong' : 'text-ink')}>
          {danger && (
            <span className="mr-1 inline-flex items-center gap-0.5 font-medium">
              <AlertTriangle className="size-3.5" aria-hidden />
              {copy.danger}
            </span>
          )}
          {card.step.preview}
        </label>
        {card.status !== 'pending' && (
          <span className={cn('text-xs', card.status === 'failed' ? 'text-danger-strong' : 'text-muted')} data-role="assistant-step-status">
            {copy.stepStatus(copy.status[card.status], card.message)}
          </span>
        )}
      </div>
    </div>
  );
}
