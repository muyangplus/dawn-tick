/**
 * 助手对话的本机保留：列表一个键，每段对话的正文（对话、计划卡片与模型历史）各一个键，
 * 都在 `app_meta`，不进备份与同步。
 * 存之前去掉计划步骤的 `params`（执行时按 args 重新解析，预览文字已在 `preview` 里）。
 */
import type { AiChatMessage, AiPlanStep, AssistantMode, Storage } from '@dawn-tick/core';
import type { SnapshotEntry } from '../backup.ts';
import { ASSISTANT_CHAT_INDEX_META_KEY, ASSISTANT_CHAT_META_KEY, ASSISTANT_CHAT_META_PREFIX } from '../lib/meta-keys.ts';
import { readMetaJson, writeMetaJson } from '../lib/meta.ts';
import { ENTRY_STATES, PLAN_CARD_STATUSES, titleOf, type ChatEntry, type ChatEntryState, type PlanCard } from './panel-model.ts';

/** 最多保留的对话条数：更早的连同挂在上面的卡片一起丢掉 */
export const STORED_ENTRY_LIMIT = 200;
/** 最多保留的对话段数：超出时删掉最久没用的 */
export const CONVERSATION_LIMIT = 50;

export interface StoredChat {
  version: 1;
  entries: ChatEntry[];
  cards: PlanCard[];
  history: AiChatMessage[];
  mode: AssistantMode | null;
  turn: number;
  snapshot: SnapshotEntry | null;
}

export const EMPTY_CHAT: StoredChat = {
  version: 1,
  entries: [],
  cards: [],
  history: [],
  mode: null,
  turn: 0,
  snapshot: null,
};

/** 存储用的形状：条数封顶，步骤去掉 params。 */
export function toStored(chat: Omit<StoredChat, 'version'>): StoredChat {
  const entries = chat.entries.slice(-STORED_ENTRY_LIMIT);
  const firstTurn = entries[0]?.turn ?? chat.turn;
  const cards = chat.cards
    .filter((card) => card.turn >= firstTurn)
    .map((card) => ({ ...card, step: { ...card.step, params: null } }));
  return { version: 1, entries, cards, history: chat.history, mode: chat.mode, turn: chat.turn, snapshot: chat.snapshot };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function entryOf(value: unknown): ChatEntry | null {
  if (!isRecord(value)) return null;
  const { id, role, text, turn, state } = value;
  if (typeof id !== 'number' || typeof text !== 'string' || typeof turn !== 'number') return null;
  if (role !== 'user' && role !== 'assistant' && role !== 'note') return null;
  return ENTRY_STATES.includes(state as ChatEntryState) ? { id, role, text, turn, state: state as ChatEntryState } : { id, role, text, turn };
}

function stepOf(value: unknown): AiPlanStep | null {
  if (!isRecord(value)) return null;
  const { id, action, args, preview, risk } = value;
  if (typeof id !== 'string' || typeof action !== 'string' || typeof preview !== 'string' || !isRecord(args)) return null;
  if (risk !== 'write' && risk !== 'danger') return null;
  return { id, action, args, params: null, preview, risk };
}

function cardOf(value: unknown): PlanCard | null {
  if (!isRecord(value)) return null;
  const step = stepOf(value['step']);
  const { turn, checked, status, message, snapshotId } = value;
  if (step === null || typeof turn !== 'number' || typeof checked !== 'boolean') return null;
  if (!PLAN_CARD_STATUSES.includes(status as PlanCard['status'])) return null;
  if (message !== null && typeof message !== 'string') return null;
  // 存下时还在执行的项：结果不明，按未执行处理，可以重新勾选
  const resolved = status === 'running' ? 'skipped' : (status as PlanCard['status']);
  const card: PlanCard = { step, turn, checked: resolved === 'skipped' ? false : checked, status: resolved, message };
  return typeof snapshotId === 'string' ? { ...card, snapshotId } : card;
}

function messageOf(value: unknown): AiChatMessage | null {
  if (!isRecord(value) || typeof value['content'] !== 'string') return null;
  const content = value['content'];
  switch (value['role']) {
    case 'system':
    case 'user':
      return { role: value['role'], content };
    case 'tool':
      return typeof value['toolCallId'] === 'string' ? { role: 'tool', toolCallId: value['toolCallId'], content } : null;
    case 'assistant': {
      const calls = value['toolCalls'];
      if (calls === undefined) return { role: 'assistant', content };
      if (!Array.isArray(calls)) return null;
      const toolCalls = calls.flatMap((call: unknown) =>
        isRecord(call) && typeof call['id'] === 'string' && typeof call['name'] === 'string' && typeof call['arguments'] === 'string'
          ? [{ id: call['id'], name: call['name'], arguments: call['arguments'] }]
          : [],
      );
      return toolCalls.length === calls.length ? { role: 'assistant', content, toolCalls } : null;
    }
    default:
      return null;
  }
}

function snapshotOf(value: unknown): SnapshotEntry | null {
  if (!isRecord(value)) return null;
  const { id, createdAt, bytes, kind } = value;
  if (typeof id !== 'string' || typeof createdAt !== 'number' || typeof bytes !== 'number') return null;
  if (kind !== 'file' && kind !== 'json') return null;
  return { id, createdAt, bytes, kind };
}

/** 校验存储内容；任何一处不对整段作废（返回 null），不拼半截对话。 */
export function parseStoredChat(value: unknown): StoredChat | null {
  if (!isRecord(value) || value['version'] !== 1) return null;
  const { entries, cards, history, mode, turn, snapshot } = value;
  if (!Array.isArray(entries) || !Array.isArray(cards) || !Array.isArray(history) || typeof turn !== 'number') return null;
  if (mode !== null && mode !== 'tools' && mode !== 'json') return null;
  const parsedEntries = entries.map(entryOf);
  const parsedCards = cards.map(cardOf);
  const parsedHistory = history.map(messageOf);
  if (parsedEntries.includes(null) || parsedCards.includes(null) || parsedHistory.includes(null)) return null;
  const parsedSnapshot = snapshot === null || snapshot === undefined ? null : snapshotOf(snapshot);
  if (snapshot !== null && snapshot !== undefined && parsedSnapshot === null) return null;
  return {
    version: 1,
    entries: parsedEntries as ChatEntry[],
    cards: parsedCards as PlanCard[],
    history: parsedHistory as AiChatMessage[],
    mode,
    turn,
    snapshot: parsedSnapshot,
  };
}

export interface ConversationItem {
  id: string;
  title: string;
  updatedAt: number;
}

export interface ConversationIndex {
  version: 1;
  /** 上次打开的对话；null 表示停在新对话 */
  activeId: string | null;
  /** 最近用过的在前 */
  items: ConversationItem[];
}

export const EMPTY_INDEX: ConversationIndex = { version: 1, activeId: null, items: [] };

export function parseIndex(value: unknown): ConversationIndex | null {
  if (!isRecord(value) || value['version'] !== 1 || !Array.isArray(value['items'])) return null;
  const items = value['items'].flatMap((item: unknown) =>
    isRecord(item) && typeof item['id'] === 'string' && typeof item['title'] === 'string' && typeof item['updatedAt'] === 'number'
      ? [{ id: item['id'], title: item['title'], updatedAt: item['updatedAt'] }]
      : [],
  );
  const activeId = value['activeId'];
  return { version: 1, activeId: items.some((item) => item.id === activeId) ? (activeId as string) : null, items };
}

/** 记一次使用：不在列表里的加进去，用过的提到最前；标题只在加入时取。 */
export function touchItem(index: ConversationIndex, item: ConversationItem): ConversationIndex {
  const existing = index.items.find((candidate) => candidate.id === item.id);
  const next = existing === undefined ? item : { ...existing, updatedAt: item.updatedAt };
  return { version: 1, activeId: item.id, items: [next, ...index.items.filter((candidate) => candidate.id !== item.id)] };
}

export function renameItem(index: ConversationIndex, id: string, title: string): ConversationIndex {
  const text = title.trim();
  if (text === '') return index;
  return { ...index, items: index.items.map((item) => (item.id === id ? { ...item, title: text } : item)) };
}

export function removeItem(index: ConversationIndex, id: string): ConversationIndex {
  return { ...index, activeId: index.activeId === id ? null : index.activeId, items: index.items.filter((item) => item.id !== id) };
}

export function conversationKey(id: string): string {
  return `${ASSISTANT_CHAT_META_PREFIX}${id}`;
}

export function loadConversation(storage: Storage, id: string): Promise<StoredChat> {
  return readMetaJson(storage, conversationKey(id), { parse: parseStoredChat, fallback: EMPTY_CHAT, scope: 'app' });
}

export async function saveConversation(storage: Storage, id: string, chat: Omit<StoredChat, 'version'>): Promise<void> {
  await writeMetaJson(storage, conversationKey(id), toStored(chat), { scope: 'app' });
}

export async function deleteConversation(storage: Storage, id: string): Promise<void> {
  await storage.collection('app_meta').delete(conversationKey(id));
}

/** 写列表；超出上限的旧对话连正文一起删掉，返回实际保存的列表。 */
export async function saveIndex(storage: Storage, index: ConversationIndex): Promise<ConversationIndex> {
  const kept = { ...index, items: index.items.slice(0, CONVERSATION_LIMIT) };
  await writeMetaJson(storage, ASSISTANT_CHAT_INDEX_META_KEY, kept, { scope: 'app' });
  for (const item of index.items.slice(CONVERSATION_LIMIT)) await deleteConversation(storage, item.id);
  return kept;
}

/** 读列表；旧版只有一段对话，第一次读时转进列表。 */
export async function loadIndex(storage: Storage, legacyId: string, now: number): Promise<ConversationIndex> {
  const index = await readMetaJson(storage, ASSISTANT_CHAT_INDEX_META_KEY, { parse: parseIndex, fallback: EMPTY_INDEX, scope: 'app' });
  const legacy = await readMetaJson(storage, ASSISTANT_CHAT_META_KEY, { parse: parseStoredChat, fallback: EMPTY_CHAT, scope: 'app' });
  if (legacy.entries.length === 0) return index;
  const next = touchItem(index, { id: legacyId, title: titleOf(legacy.entries), updatedAt: now });
  await saveConversation(storage, legacyId, legacy);
  const saved = await saveIndex(storage, next);
  await storage.writeMeta(ASSISTANT_CHAT_META_KEY, '');
  return saved;
}
