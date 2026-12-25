import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Copy, Pencil, RefreshCw, Sparkles } from 'lucide-react';
import { anchorOfTurn, lastUserEntry, type ChatEntry, type PlanCard } from '../assistant/panel-model.ts';
import type { Assistant } from '../assistant/use-assistant.ts';
import { assistantPanelCopy as copy } from '../copy/assistant.ts';
import { cn } from '../lib/cn.ts';
import { copyText } from '../system-actions.ts';
import { AssistantExternalCall } from './assistant-external-call.tsx';
import { AssistantPlan, AssistantRestoreButton } from './assistant-plan.tsx';
import { AssistantRichText } from './assistant-rich-text.tsx';
import { Button } from './ui/button.tsx';
import { toast } from './ui/toaster.tsx';

/** 离底部多近算「停在底部」：再有新内容时继续跟随 */
const STICK_DISTANCE = 48;

export interface AssistantChatProps {
  assistant: Assistant;
  onEdit: (entry: ChatEntry) => void;
}

async function copyEntry(text: string): Promise<void> {
  if (await copyText(text)) toast.success(copy.copied);
  else toast.error(copy.copyFailed);
}

/** 对话正文：自己滚动，停在底部时跟随新内容，翻上去后不打扰。 */
export function AssistantChat({ assistant, onEdit }: AssistantChatProps) {
  const { conversations, busy, executing, draft, progress, call } = assistant;
  const { entries, cards, snapshot } = conversations.chat;
  const scroller = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);

  function toBottom(): void {
    const node = scroller.current;
    if (node === null) return;
    node.scrollTop = node.scrollHeight;
    stick.current = true;
    setAway(false);
  }

  // 切换对话、发出新的一句话：回到底部
  const lastUser = lastUserEntry(entries);
  const turnKey = `${conversations.activeId ?? ''}:${lastUser?.turn ?? 0}`;
  useLayoutEffect(toBottom, [turnKey]);
  useEffect(() => {
    if (stick.current) toBottom();
  }, [entries, cards, draft, progress, call]);

  // 输入区变高、窗口变小时正文区跟着变矮：原来停在底部的继续停在底部
  useEffect(() => {
    const node = scroller.current;
    if (node === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      if (stick.current) toBottom();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // 计划挂在产出它的那一轮回复后面；找不到那一轮（对话被截短）时放到末尾
  const plansByAnchor = new Map<number | null, Map<number, PlanCard[]>>();
  for (const card of cards) {
    const anchor = anchorOfTurn(entries, card.turn);
    const turns = plansByAnchor.get(anchor) ?? new Map<number, PlanCard[]>();
    turns.set(card.turn, [...(turns.get(card.turn) ?? []), card]);
    plansByAnchor.set(anchor, turns);
  }
  const plansAt = (anchor: number | null) =>
    [...(plansByAnchor.get(anchor) ?? [])].map(([turn, list]) => (
      <AssistantPlan
        key={turn}
        cards={list}
        busy={busy || executing}
        executing={executing}
        restorable={snapshot !== null && list.some((card) => card.snapshotId === snapshot.id)}
        onToggle={assistant.toggle}
        onExecute={() => void assistant.execute(turn)}
        onDismiss={() => assistant.dismiss(turn)}
        onReselect={() => assistant.reselect(turn)}
        onRestore={() => void assistant.restore()}
      />
    ));

  const idle = !busy && !executing;
  const lastReply = entries.findLast((entry) => entry.role === 'assistant');

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-4 py-3"
        data-role="assistant-chat"
        aria-live="polite"
        onScroll={(event) => {
          const node = event.currentTarget;
          const near = node.scrollHeight - node.scrollTop - node.clientHeight < STICK_DISTANCE;
          stick.current = near;
          setAway(!near);
        }}
      >
        {entries.length === 0 && !busy && (
          <div className="my-auto flex flex-col gap-3" data-role="assistant-examples">
            <div className="flex flex-col items-center gap-3 pb-3 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-surface-muted text-primary-strong" aria-hidden>
                <Sparkles className="size-6" />
              </span>
              <p className="max-w-72 text-sm text-muted">{copy.description}</p>
            </div>
            <p className="text-xs text-muted">{copy.examplesTitle}</p>
            <div className="flex flex-col gap-2">
              {copy.examples.map((example) => (
                <Button key={example} type="button" size="sm" variant="secondary" className="justify-start text-left" onClick={() => void assistant.send(example)}>
                  {example}
                </Button>
              ))}
            </div>
          </div>
        )}
        {entries.map((entry) => {
          const resumable = idle && entry.state !== undefined && entry.turn === lastUser?.turn;
          return (
            <Fragment key={entry.id}>
              <div
                data-role={`assistant-${entry.role}`}
                data-state={entry.state}
                className={cn(
                  'text-sm',
                  entry.role === 'user' && 'max-w-[85%] self-end whitespace-pre-wrap break-words rounded-lg bg-primary px-3 py-2 text-on-primary',
                  entry.role === 'assistant' && 'self-stretch text-ink',
                  entry.role === 'note' && 'self-stretch whitespace-pre-wrap rounded-md border border-line px-3 py-2 text-muted',
                )}
              >
                <span className="sr-only">{copy.speaker(entry.role === 'user' ? copy.you : copy.assistant)}</span>
                {entry.role === 'assistant' ? <AssistantRichText text={entry.text} /> : entry.text}
                {entry.role === 'assistant' && entry.state === 'stopped' && <p className="mt-1 text-xs text-muted">{copy.stopped}</p>}
                {resumable && (
                  <div className="mt-2">
                    {entry.state === 'exhausted' ? (
                      <Button type="button" size="sm" variant="secondary" data-role="assistant-continue" onClick={() => void assistant.send(copy.continueText)}>
                        {copy.continue}
                      </Button>
                    ) : (
                      <Button type="button" size="sm" variant="secondary" data-role="assistant-retry" onClick={() => void assistant.regenerate()}>
                        {copy.retry}
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {entry.role === 'user' && idle && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="-my-1 -mr-3 self-end text-muted"
                  aria-label={copy.edit}
                  title={copy.edit}
                  data-role="assistant-edit"
                  onClick={() => onEdit(entry)}
                >
                  <Pencil className="size-4" aria-hidden />
                </Button>
              )}
              {entry.role === 'assistant' && (
                <div className="-my-1 -ml-3 flex self-start">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="text-muted"
                    aria-label={copy.copy}
                    title={copy.copy}
                    data-role="assistant-copy"
                    onClick={() => void copyEntry(entry.text)}
                  >
                    <Copy className="size-4" aria-hidden />
                  </Button>
                  {idle && entry.id === lastReply?.id && entry.turn === lastUser?.turn && entry.state === undefined && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="text-muted"
                      aria-label={copy.regenerate}
                      title={copy.regenerate}
                      data-role="assistant-regenerate"
                      onClick={() => void assistant.regenerate()}
                    >
                      <RefreshCw className="size-4" aria-hidden />
                    </Button>
                  )}
                </div>
              )}
              {plansAt(entry.id)}
            </Fragment>
          );
        })}
        {plansAt(null)}
        {/* 执行过的计划已不在对话里（被截短，或旧版存档没有记录归属）时，恢复入口放在末尾 */}
        {snapshot !== null && !cards.some((card) => card.snapshotId === snapshot.id) && (
          <AssistantRestoreButton disabled={!idle} onRestore={() => void assistant.restore()} />
        )}
        {draft !== '' && (
          <div data-role="assistant-draft" className="self-stretch text-sm text-ink">
            <AssistantRichText text={draft} />
          </div>
        )}
        {call !== null && <AssistantExternalCall prompt={call.prompt} onDecide={call.decide} />}
        {progress !== null && (
          <p className="text-xs text-muted" data-role="assistant-progress">
            {progress}
          </p>
        )}
      </div>
      {away && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="absolute bottom-2 left-1/2 -translate-x-1/2 shadow-md"
          data-role="assistant-to-bottom"
          onClick={toBottom}
        >
          <ArrowDown className="size-4" aria-hidden />
          {copy.toBottom}
        </Button>
      )}
    </div>
  );
}
