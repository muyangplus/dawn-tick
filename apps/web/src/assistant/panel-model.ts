/**
 * 助手面板的纯逻辑：动作清单、上下文说明、计划卡片的勾选与执行结果。界面只负责渲染与调度。
 */
import {
  AI_QUERY_ACTIONS,
  AI_TIMETABLE_ACTIONS,
  interruptedHistory,
  rewindHistory,
  type AiAction,
  type AiChatMessage,
  type AiPlanStep,
  type PlanExecution,
  type SemesterRow,
} from '@dawn-tick/core';
import { assistantPanelCopy as copy } from '../copy/assistant.ts';
import { AI_ADJUST_ACTIONS } from './actions-adjust.ts';
import { AI_APP_ACTIONS } from './actions-app.ts';
import { AI_EVENT_ACTIONS } from './actions-events.ts';
import type { AssistantContext } from './host.ts';

/** 助手可用的全部动作：查询在前，写入随后，平台与界面动作最后。 */
export const ASSISTANT_ACTIONS: readonly AiAction<AssistantContext>[] = [
  ...AI_QUERY_ACTIONS,
  ...AI_TIMETABLE_ACTIONS,
  ...AI_EVENT_ACTIONS,
  ...AI_ADJUST_ACTIONS,
  ...AI_APP_ACTIONS,
];

const WEEKDAY = ['一', '二', '三', '四', '五', '六', '日'];

export interface ContextNoteInput {
  today: string;
  /** 1-7，周一为 1 */
  todayOfWeek: number;
  timeZone: string;
  semester: Pick<SemesterRow, 'id' | 'name' | 'start_date' | 'total_weeks'> | null;
  week: number;
}

/** 拼在 system 提示后的当前状态：模型据此理解「今天」「这周」「下周三」。 */
export function contextNoteOf(input: ContextNoteInput): string {
  const lines = [`今天是 ${input.today}（星期${WEEKDAY[input.todayOfWeek - 1] ?? ''}），时区 ${input.timeZone}。`];
  if (input.semester === null) {
    lines.push('还没有学期。');
  } else {
    const { semester } = input;
    lines.push(
      `当前学期「${semester.name}」（id ${semester.id}），${semester.start_date} 开学，共 ${semester.total_weeks} 周，今天是第 ${input.week} 周。`,
    );
  }
  return lines.join('\n');
}

/** `dismissed` 是用户放弃的计划，`restored` 是执行后又随快照撤回的项。 */
export const PLAN_CARD_STATUSES = ['pending', 'running', 'done', 'failed', 'skipped', 'dismissed', 'restored'] as const;
export type PlanCardStatus = (typeof PLAN_CARD_STATUSES)[number];

/** 一轮没有正常结束的原因：据此显示「重试」或「继续」。 */
export const ENTRY_STATES = ['failed', 'stopped', 'exhausted'] as const;
export type ChatEntryState = (typeof ENTRY_STATES)[number];

/** 对话里的一条：用户的话、助手回复或系统提示；`turn` 把计划卡片挂到对应的那一轮。 */
export interface ChatEntry {
  id: number;
  role: 'user' | 'assistant' | 'note';
  text: string;
  turn: number;
  state?: ChatEntryState;
}

export interface PlanCard {
  step: AiPlanStep;
  /** 产出这一步的那一轮 */
  turn: number;
  checked: boolean;
  status: PlanCardStatus;
  /** 执行结果或失败原因 */
  message: string | null;
  /** 执行这一步之前做的快照 */
  snapshotId?: string;
}

/** 新收到的计划：默认全选；高危项也勾上，执行前另行二次确认。 */
export function cardsOf(steps: readonly AiPlanStep[], turn: number): PlanCard[] {
  return steps.map((step) => ({ step, turn, checked: true, status: 'pending', message: null }));
}

/** 卡片挂在哪一条后面：那一轮的最后一条助手回复，没有回复时是最后一条提示；找不到时返回 null，放到对话末尾。 */
export function anchorOfTurn(entries: readonly ChatEntry[], turn: number): number | null {
  const own = entries.filter((entry) => entry.turn === turn && entry.role !== 'user');
  return (own.findLast((entry) => entry.role === 'assistant') ?? own.at(-1))?.id ?? null;
}

export function toggleCard(cards: readonly PlanCard[], id: string): PlanCard[] {
  return cards.map((card) => (card.step.id === id && card.status === 'pending' ? { ...card, checked: !card.checked } : card));
}

/** 待执行的勾选项，按计划顺序。 */
export function selectedSteps(cards: readonly PlanCard[]): AiPlanStep[] {
  return cards.filter((card) => card.checked && card.status === 'pending').map((card) => card.step);
}

export function hasDanger(steps: readonly AiPlanStep[]): boolean {
  return steps.some((step) => step.risk === 'danger');
}

/** 执行开始：勾选项标为执行中。 */
export function markRunning(cards: readonly PlanCard[], steps: readonly AiPlanStep[]): PlanCard[] {
  const ids = new Set(steps.map((step) => step.id));
  return cards.map((card) => (ids.has(card.step.id) ? { ...card, status: 'running' } : card));
}

/** 把执行结果写回卡片：成功的记结果，失败的记原因，失败之后的勾选项标为未执行。 */
export function applyExecution(cards: readonly PlanCard[], steps: readonly AiPlanStep[], execution: PlanExecution): PlanCard[] {
  const done = new Map(execution.done.map((item) => [item.step.id, item.summary]));
  const ran = new Set(steps.map((step) => step.id));
  return cards.map((card) => {
    if (!ran.has(card.step.id)) return card;
    const summary = done.get(card.step.id);
    if (summary !== undefined) return { ...card, status: 'done', message: summary };
    if (execution.failed?.step.id === card.step.id) return { ...card, status: 'failed', message: execution.failed.message };
    return { ...card, status: 'skipped', message: null };
  });
}

/** 未执行的项可以再勾选执行；给出 `turn` 时只处理那一轮的。 */
export function resetSkipped(cards: readonly PlanCard[], turn?: number): PlanCard[] {
  return cards.map((card) => (card.status === 'skipped' && (turn === undefined || card.turn === turn) ? { ...card, status: 'pending', checked: false } : card));
}

/** 放弃还没执行的计划；给出 `turn` 时只放弃那一轮的。 */
export function dismissPending(cards: readonly PlanCard[], turn?: number): PlanCard[] {
  return cards.map((card) =>
    (card.status === 'pending' || card.status === 'skipped') && (turn === undefined || card.turn === turn)
      ? { ...card, checked: false, status: 'dismissed', message: null }
      : card,
  );
}

/** 恢复快照后：那次执行完成的项标为已撤回。 */
export function markRestored(cards: readonly PlanCard[], snapshotId: string): PlanCard[] {
  return cards.map((card) =>
    card.snapshotId === snapshotId && card.status === 'done' ? { ...card, checked: false, status: 'restored', message: null } : card,
  );
}

const STATE_LABEL: Record<PlanCardStatus, string> = {
  pending: '等用户确认，还没执行',
  running: '正在执行',
  done: '已执行',
  failed: '执行失败',
  skipped: '没有执行',
  dismissed: '用户已放弃，没有执行',
  restored: '执行后已撤回，等于没有执行',
};

/** 说明里最多列几项操作：更早的已经没有参考价值 */
const STATE_NOTE_LIMIT = 20;

/**
 * 计划的最新状态，拼在 system 提示后面。
 * 函数结果里只写过「等用户确认」，执行、失败、放弃与撤回都发生在那之后，要在这里告诉模型。
 */
export function planStateNote(cards: readonly PlanCard[]): string {
  if (cards.length === 0) return '';
  const lines = cards.slice(-STATE_NOTE_LIMIT).map((card) => {
    const reason = card.status === 'failed' && card.message !== null ? `（${card.message}）` : '';
    return `- ${card.step.preview}：${STATE_LABEL[card.status]}${reason}`;
  });
  return ['之前计划里各项操作的最新状态，与对话记录不一致时以这里为准：', ...lines].join('\n');
}

/** 对话的默认标题：第一句话的开头。 */
export function titleOf(entries: readonly ChatEntry[]): string {
  const first = entries.find((entry) => entry.role === 'user')?.text.replace(/\s+/g, ' ').trim() ?? '';
  return first.length > 24 ? `${first.slice(0, 24)}…` : first;
}

export interface Rewindable {
  entries: ChatEntry[];
  cards: PlanCard[];
  history: AiChatMessage[];
}

/** 回到某句用户的话之前：它和之后的对话、计划与模型历史一起去掉。找不到那句话时原样返回。 */
export function rewindTo<T extends Rewindable>(chat: T, entryId: number): T {
  const index = chat.entries.findIndex((entry) => entry.id === entryId && entry.role === 'user');
  if (index < 0) return chat;
  const removed = chat.entries.slice(index);
  const turns = new Set(removed.filter((entry) => entry.role === 'user').map((entry) => entry.turn));
  return {
    ...chat,
    entries: chat.entries.slice(0, index),
    cards: chat.cards.filter((card) => !turns.has(card.turn)),
    history: rewindHistory(
      chat.history,
      removed.filter((entry) => entry.role === 'user').map((entry) => entry.text),
    ),
  };
}

/** 从这句话起有没有已经执行的操作：重发不会撤回它们，要先说明。 */
export function executedSince(chat: Rewindable, entryId: number): boolean {
  const kept = new Set(rewindTo(chat, entryId).cards.map((card) => card.step.id));
  return chat.cards.some((card) => card.status === 'done' && !kept.has(card.step.id));
}

/** 回复途中应用被关掉的一轮：补上「已停止」，重新打开后能重试，模型也知道有过这句话。 */
export function resumeInterrupted<T extends Rewindable>(chat: T): T {
  const last = lastUserEntry(chat.entries);
  if (last === undefined) return chat;
  const answered = chat.entries.some((entry) => entry.turn === last.turn && (entry.role === 'assistant' || entry.state !== undefined));
  if (answered) return chat;
  const id = Math.max(...chat.entries.map((entry) => entry.id)) + 1;
  return {
    ...chat,
    entries: [...chat.entries, { id, role: 'note', text: copy.stopped, turn: last.turn, state: 'stopped' }],
    history: interruptedHistory(chat.history, last.text, copy.historyStopped),
  };
}

/** 最后一句用户的话。 */
export function lastUserEntry(entries: readonly ChatEntry[]): ChatEntry | undefined {
  return entries.findLast((entry) => entry.role === 'user');
}
