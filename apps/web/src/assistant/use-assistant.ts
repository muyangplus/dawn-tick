import { useEffect, useMemo, useRef, useState } from 'react';
import {
  defineAction,
  executePlan,
  findAction,
  interruptedHistory,
  objectSchema,
  runAssistantTurn,
  type AiAction,
  type AppSettings,
  type Storage,
} from '@dawn-tick/core';
import { createSafetySnapshot, createSnapshot, pruneSnapshots, restoreSnapshot } from '../backup.ts';
import { confirmAction } from '../components/ui/confirm-dialog.tsx';
import { assistantPanelCopy as copy } from '../copy/assistant.ts';
import { snapshotsCopy } from '../copy/backup-snapshots.ts';
import { fail } from '../copy/common.ts';
import { mcpCopy } from '../copy/mcp.ts';
import type { AppData } from '../data.ts';
import { loadAiClient } from '../lib/ai.ts';
import { errorMessage } from '../lib/errors.ts';
import { logError, logInfo, logWarn } from '../log.ts';
import { loadExternalTools, type CallDecision, type CallPrompt } from '../mcp/assistant-tools.ts';
import { registerPendingRestart } from '../pending-restart.ts';
import { createAssistantHost, type AssistantHostDeps } from './host-impl.ts';
import type { AssistantContext } from './host.ts';
import {
  ASSISTANT_ACTIONS,
  applyExecution,
  cardsOf,
  contextNoteOf,
  dismissPending,
  executedSince,
  hasDanger,
  lastUserEntry,
  markRestored,
  markRunning,
  planStateNote,
  resetSkipped,
  rewindTo,
  selectedSteps,
  toggleCard,
  type ChatEntry,
  type PlanCard,
} from './panel-model.ts';
import { useConversations, type Chat, type Conversations } from './use-conversations.ts';

export interface AssistantDeps extends Omit<AssistantHostDeps, 'storage' | 'userId' | 'settings'> {
  onOpenChange: (open: boolean) => void;
  storage: Storage;
  userId: string;
  settings: AppSettings;
  data: AppData;
  /** 写入口统一拦截（只读回退时返回 false） */
  guardWrite: (action: string) => boolean;
}

/** 正在进行的一轮：停止时据此把已收到的部分写进对话。 */
interface ActiveTurn {
  controller: AbortController;
  text: string;
  /** 这一轮开始前的模型历史 */
  history: Chat['history'];
  draft: string;
}

export interface Assistant {
  conversations: Conversations;
  busy: boolean;
  executing: boolean;
  progress: string | null;
  /** 流式回复里目前收到的文字 */
  draft: string;
  /** 等用户确认的外部调用 */
  call: { prompt: CallPrompt; decide: (decision: CallDecision) => void } | null;
  /** 发送一句话；给出 `from` 时从那句话起重新开始。确实发出时回调 `onSent` */
  send: (text: string, options?: { from?: number; onSent?: () => void }) => Promise<void>;
  /** 重新回答最后一句话 */
  regenerate: () => Promise<void>;
  stop: () => void;
  execute: (turn: number) => Promise<void>;
  toggle: (stepId: string) => void;
  reselect: (turn: number) => void;
  dismiss: (turn: number) => void;
  restore: () => Promise<void>;
}

/** 动作说明的第一句：进度提示里给人看的名字。 */
function actionLabel(name: string): string {
  const action = findAction(ASSISTANT_ACTIONS, name);
  return action === undefined ? name : (action.description.split(/[，：；（。]/)[0] ?? name);
}

function appendEntry(chat: Chat, entry: Omit<ChatEntry, 'id' | 'turn'>): Chat {
  const id = chat.entries.reduce((max, item) => Math.max(max, item.id), 0) + 1;
  return { ...chat, entries: [...chat.entries, { ...entry, id, turn: chat.turn }] };
}

/** 放弃旧计划的动作：只有存在待确认的计划时才交给模型。 */
function discardAction(onDiscard: () => void): AiAction<AssistantContext> {
  return defineAction<AssistantContext, null>({
    name: 'discard_pending_plan',
    description: '放弃之前列出、用户还没执行的全部计划；用户要改动这些操作时，先调用它，再重新列出完整的新计划',
    parameters: objectSchema({}),
    risk: 'query',
    parse: () => null,
    preview: () => '',
    run: async () => {
      onDiscard();
      return { status: '已放弃' };
    },
  });
}

/** 助手的对话与执行流程；界面只负责渲染。 */
export function useAssistant(deps: AssistantDeps): Assistant {
  const { storage, userId } = deps;
  const conversations = useConversations(storage);
  const { commit, current } = conversations;
  const [progress, setProgress] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [call, setCall] = useState<Assistant['call']>(null);
  const active = useRef<ActiveTurn | null>(null);
  const executingRef = useRef(false);
  // 最新的回调与设置：动作在异步执行中途读取，不能用渲染时的快照
  const latest = useRef(deps);
  latest.current = deps;

  useEffect(() => () => active.current?.controller.abort(), []);

  const context = useMemo<AssistantContext>(() => {
    const host = createAssistantHost({
      storage,
      userId,
      settings: () => latest.current.settings,
      patchSettings: (patch) => latest.current.patchSettings(patch),
      reloadSettings: () => latest.current.reloadSettings(),
      onDataChanged: () => latest.current.onDataChanged(),
      navigate: (target) => {
        latest.current.onOpenChange(false);
        latest.current.navigate(target);
      },
      openImport: (text) => {
        latest.current.onOpenChange(false);
        latest.current.openImport(text);
      },
    });
    return {
      storage,
      userId,
      now: () => Date.now(),
      get timeZone() {
        return latest.current.data.timeZone;
      },
      host,
    };
  }, [storage, userId]);

  function note(text: string): void {
    commit((chat) => appendEntry(chat, { role: 'note', text }));
  }

  function setCards(update: (cards: readonly PlanCard[]) => PlanCard[]): void {
    commit((chat) => ({ ...chat, cards: update(chat.cards) }));
  }

  /** 收起进行中的显示；已经开始了新的一轮时不动它。 */
  function settle(turn: ActiveTurn): void {
    if (active.current !== turn) return;
    active.current = null;
    setBusy(false);
    setProgress(null);
    setDraft('');
  }

  /** 显示确认框并等用户选；点了停止按拒绝处理。 */
  function askCall(prompt: CallPrompt, turn: ActiveTurn): Promise<CallDecision> {
    const { signal } = turn.controller;
    return new Promise((resolve) => {
      const decide = (decision: CallDecision): void => {
        signal.removeEventListener('abort', onAbort);
        setCall(null);
        resolve(decision);
      };
      const onAbort = (): void => decide('deny');
      if (signal.aborted) {
        resolve('deny');
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      setDraft('');
      setProgress(mcpCopy.callWaiting);
      setCall({ prompt, decide });
    });
  }

  async function send(raw: string, { from, onSent }: { from?: number; onSent?: () => void } = {}): Promise<void> {
    const text = raw.trim();
    if (text === '' || active.current !== null || executingRef.current || !conversations.hydrated) return;
    if (from !== undefined && executedSince(current(), from)) {
      const ok = await confirmAction({
        title: copy.resendTitle,
        description: copy.resendDescription,
        confirmLabel: copy.resendConfirm,
        tone: 'danger',
      });
      if (!ok || active.current !== null || executingRef.current) return;
    }
    const base = from === undefined ? current() : rewindTo(current(), from);
    const turnNo = base.turn + 1;
    const turn: ActiveTurn = { controller: new AbortController(), text, history: base.history, draft: '' };
    const { signal } = turn.controller;
    active.current = turn;
    commit(() => appendEntry({ ...base, turn: turnNo }, { role: 'user', text }));
    onSent?.();
    setBusy(true);
    setProgress(copy.thinking);
    setDraft('');
    const show = (value: string): void => {
      turn.draft = value;
      setDraft(value);
    };
    try {
      const client = await loadAiClient(storage);
      const external = await loadExternalTools<AssistantContext>(storage, {
        signal,
        ask: (prompt) => askCall(prompt, turn),
        onDecision: (kind, label) => {
          if (signal.aborted) return;
          note(kind === 'auto' ? mcpCopy.callAuto(label) : kind === 'allowed' ? mcpCopy.callAllowed(label) : mcpCopy.callDenied(label));
          setProgress(kind === 'denied' ? copy.thinking : copy.calling(label));
        },
      });
      let discarded = false;
      const pending = base.cards.some((card) => card.status === 'pending');
      const { data } = latest.current;
      const result = await runAssistantTurn({
        client,
        actions: [
          ...ASSISTANT_ACTIONS,
          ...(pending
            ? [
                discardAction(() => {
                  discarded = true;
                }),
              ]
            : []),
          ...external.actions,
        ],
        approve: external.approve,
        context,
        history: base.history,
        userText: text,
        contextNote: [
          contextNoteOf({
            today: data.today,
            todayOfWeek: data.todayOfWeek,
            timeZone: data.timeZone,
            semester: data.semester,
            week: data.week,
          }),
          planStateNote(base.cards),
        ]
          .filter((part) => part !== '')
          .join('\n'),
        stepIdPrefix: `t${turnNo}`,
        ...(base.mode === null ? {} : { mode: base.mode }),
        signal,
        onCall: (name, risk) => {
          if (signal.aborted) return;
          show('');
          if (risk === 'external') setProgress(mcpCopy.connecting);
          else if (name === 'discard_pending_plan') setProgress(copy.discarding);
          else setProgress(risk === 'query' ? copy.querying(actionLabel(name)) : risk === null ? copy.calling(name) : copy.planning(actionLabel(name)));
        },
        onText: (partial) => {
          if (!signal.aborted) show(partial);
        },
      });
      // 停止或切换对话之后才回来的结果：底层请求可能没认 signal，丢掉
      if (signal.aborted) return;
      commit((chat) =>
        appendEntry(
          { ...chat, history: result.history, mode: result.mode, cards: [...(discarded ? dismissPending(chat.cards) : chat.cards), ...cardsOf(result.plan, turnNo)] },
          result.exhausted
            ? { role: 'assistant', text: copy.exhausted, state: 'exhausted' }
            : { role: 'assistant', text: result.reply === '' ? copy.emptyReply : result.reply },
        ),
      );
      logInfo('app', '助手回复', { mode: result.mode, plan: result.plan.length, exhausted: result.exhausted });
    } catch (cause: unknown) {
      if (signal.aborted) return;
      const message = errorMessage(cause);
      commit((chat) =>
        appendEntry(
          { ...chat, history: interruptedHistory(turn.history, text, copy.historyFailed) },
          { role: 'note', text: fail(copy.requestWhat, message), state: 'failed' },
        ),
      );
      logWarn('app', '助手请求失败', { message });
    } finally {
      settle(turn);
    }
  }

  /** 停止当前一轮：已收到的部分留在对话和历史里。 */
  function stop(): void {
    const turn = active.current;
    if (turn === null) return;
    const partial = turn.draft.trim();
    turn.controller.abort();
    commit((chat) =>
      appendEntry(
        { ...chat, history: interruptedHistory(turn.history, turn.text, partial === '' ? copy.historyStopped : `${partial}\n${copy.historyStopped}`) },
        partial === '' ? { role: 'note', text: copy.stopped, state: 'stopped' } : { role: 'assistant', text: partial, state: 'stopped' },
      ),
    );
    settle(turn);
  }

  async function regenerate(): Promise<void> {
    const last = lastUserEntry(current().entries);
    if (last !== undefined) await send(last.text, { from: last.id });
  }

  function setRunning(value: boolean): void {
    executingRef.current = value;
    setExecuting(value);
  }

  async function execute(turn: number): Promise<void> {
    const steps = selectedSteps(current().cards.filter((card) => card.turn === turn));
    if (steps.length === 0 || executingRef.current || active.current !== null) return;
    if (!latest.current.guardWrite(copy.title)) return;
    setRunning(true);
    try {
      if (hasDanger(steps)) {
        const ok = await confirmAction({
          title: copy.dangerConfirmTitle,
          description: copy.dangerConfirmDescription(steps.filter((step) => step.risk === 'danger').map((step) => step.preview)),
          confirmLabel: copy.dangerConfirm,
          tone: 'danger',
        });
        if (!ok) return;
      }
      const safe = await createSnapshot(storage).catch((error: unknown) => {
        logError('app', '助手执行前快照失败', { error: String(error) });
        return null;
      });
      if (safe === null) {
        note(copy.snapshotSkipped);
        return;
      }
      // 计划里要恢复的旧快照不能先被清理掉
      if (!steps.some((step) => step.action === 'restore_snapshot')) await pruneSnapshots(storage, latest.current.settings.backupKeep);
      const ids = new Set(steps.map((step) => step.id));
      commit((chat) => ({
        ...chat,
        snapshot: safe,
        cards: markRunning(chat.cards, steps).map((card) => (ids.has(card.step.id) ? { ...card, snapshotId: safe.id } : card)),
      }));
      const execution = await executePlan(steps, ASSISTANT_ACTIONS, context);
      commit((chat) =>
        appendEntry(
          { ...chat, cards: applyExecution(chat.cards, steps, execution) },
          {
            role: 'note',
            text: copy.executedNote(
              execution.failed === null ? copy.executedAll(execution.done.length) : copy.executedPartly(execution.done.length, execution.failed.message),
              safe.id,
            ),
          },
        ),
      );
      logInfo('app', '助手计划已执行', { done: execution.done.length, failed: execution.failed?.step.action ?? null });
      if (execution.done.length > 0) latest.current.onDataChanged();
    } finally {
      setRunning(false);
    }
  }

  async function restore(): Promise<void> {
    const { snapshot } = current();
    if (snapshot === null || executingRef.current || active.current !== null || !latest.current.guardWrite(copy.restoreWhat)) return;
    setRunning(true);
    try {
      const ok = await confirmAction({
        title: copy.restoreTitle,
        description: copy.restoreDescription,
        confirmLabel: copy.restoreConfirm,
        tone: 'danger',
      });
      if (!ok) return;
      // 恢复前再留一份当前状态，留不下来就不恢复；要恢复的那份不会被清理
      try {
        await createSafetySnapshot(storage, latest.current.settings.backupKeep, snapshot);
      } catch (error) {
        const message = errorMessage(error);
        logWarn('app', '助手恢复前快照失败', { error: message });
        note(fail(copy.restoreWhat, message));
        return;
      }
      const outcome = await restoreSnapshot(storage, snapshot);
      if (!outcome.ok) {
        note(fail(copy.restoreWhat, outcome.error));
        return;
      }
      const restored = (text: string): void =>
        commit((chat) => appendEntry({ ...chat, snapshot: null, cards: markRestored(chat.cards, snapshot.id) }, { role: 'note', text }));
      if (outcome.needsRestart) {
        // 文件快照重启后才套用，数据还没变，不刷新
        registerPendingRestart('snapshot-restore');
        restored(snapshotsCopy.restoreQueued);
        return;
      }
      await latest.current.reloadSettings();
      latest.current.onDataChanged();
      restored(copy.restored);
    } finally {
      setRunning(false);
    }
  }

  return {
    conversations,
    busy,
    executing,
    progress,
    draft,
    call,
    send,
    regenerate,
    stop,
    execute,
    toggle: (stepId) => setCards((cards) => toggleCard(cards, stepId)),
    reselect: (turn) => setCards((cards) => resetSkipped(cards, turn)),
    dismiss: (turn) => setCards((cards) => dismissPending(cards, turn)),
    restore,
  };
}
