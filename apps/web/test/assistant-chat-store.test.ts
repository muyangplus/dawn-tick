import test from 'node:test';
import assert from 'node:assert/strict';
import type { AiPlanStep } from '@dawn-tick/core';
import { createStorage } from '@dawn-tick/core/testing';
import {
  CONVERSATION_LIMIT,
  EMPTY_CHAT,
  EMPTY_INDEX,
  STORED_ENTRY_LIMIT,
  conversationKey,
  deleteConversation,
  loadConversation,
  loadIndex,
  parseIndex,
  parseStoredChat,
  removeItem,
  renameItem,
  saveConversation,
  saveIndex,
  toStored,
  touchItem,
  type ConversationIndex,
  type ConversationItem,
  type StoredChat,
} from '../src/assistant/chat-store.ts';
import type { ChatEntry, PlanCard } from '../src/assistant/panel-model.ts';
import { ASSISTANT_CHAT_INDEX_META_KEY, ASSISTANT_CHAT_META_KEY } from '../src/lib/meta-keys.ts';

function step(id: string, risk: AiPlanStep['risk'] = 'write'): AiPlanStep {
  return { id, action: 'create_event', args: { title: id }, params: { title: id, parsed: true }, preview: `预览 ${id}`, risk };
}

function card(id: string, turn: number, overrides: Partial<PlanCard> = {}): PlanCard {
  return { step: step(id), turn, checked: true, status: 'pending', message: null, ...overrides };
}

function entry(id: number, role: ChatEntry['role'], turn: number): ChatEntry {
  return { id, role, text: `第 ${id} 条`, turn };
}

function sampleChat(): Omit<StoredChat, 'version'> {
  return {
    entries: [entry(1, 'user', 1), entry(2, 'assistant', 1), entry(3, 'user', 2), entry(4, 'note', 2)],
    cards: [card('s1', 1, { status: 'done', message: '已新建' }), card('s2', 2, { step: step('s2', 'danger'), checked: false })],
    history: [
      { role: 'user', content: '问' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'get_lessons', arguments: '{}' }] },
      { role: 'tool', toolCallId: 'c1', content: '{"result":[]}' },
      { role: 'assistant', content: '没有课' },
      { role: 'system', content: '系统' },
    ],
    mode: 'tools',
    turn: 2,
    snapshot: { id: 'backup:1', createdAt: 1_790_000_000_000, bytes: 1024, kind: 'json' },
  };
}

/** 序列化再解析：模拟写入 app_meta 后读回。 */
function roundTrip(value: unknown): StoredChat | null {
  return parseStoredChat(JSON.parse(JSON.stringify(value)));
}

// ---- toStored ----

test('toStored：去掉步骤的 params，其余原样，带 version 1', () => {
  const chat = sampleChat();
  const stored = toStored(chat);
  assert.equal(stored.version, 1);
  assert.deepEqual(stored.entries, chat.entries);
  assert.deepEqual(stored.history, chat.history);
  assert.equal(stored.mode, 'tools');
  assert.equal(stored.turn, 2);
  assert.deepEqual(stored.snapshot, chat.snapshot);
  for (const item of stored.cards) assert.equal(item.step.params, null);
  assert.deepEqual(
    stored.cards.map((item) => ({ ...item, step: { ...item.step, params: 'x' } })),
    chat.cards.map((item) => ({ ...item, step: { ...item.step, params: 'x' } })),
  );
  assert.deepEqual(chat.cards[0]!.step.params, { title: 's1', parsed: true }, '不改传入的卡片');
});

test('toStored：对话条数封顶，丢掉的轮次上的卡片一起丢', () => {
  assert.equal(STORED_ENTRY_LIMIT, 200);
  // 每轮两条：共 150 轮 300 条，只留最后 200 条（第 51 轮起）
  const entries: ChatEntry[] = [];
  for (let turn = 1; turn <= 150; turn += 1) entries.push(entry(turn * 2 - 1, 'user', turn), entry(turn * 2, 'assistant', turn));
  const cards = [card('old', 1), card('edge-before', 50), card('edge', 51), card('last', 150)];
  const stored = toStored({ ...EMPTY_CHAT, entries, cards, turn: 150 });
  assert.equal(stored.entries.length, STORED_ENTRY_LIMIT);
  assert.equal(stored.entries[0]!.turn, 51);
  assert.equal(stored.entries.at(-1)!.id, 300);
  assert.deepEqual(stored.cards.map((item) => item.step.id), ['edge', 'last']);
});

test('toStored：没有对话时卡片按当前轮次过滤', () => {
  const stored = toStored({ ...EMPTY_CHAT, cards: [card('old', 1), card('now', 3)], turn: 3 });
  assert.deepEqual(stored.cards.map((item) => item.step.id), ['now']);
});

// ---- parseStoredChat ----

test('parseStoredChat：toStored 的结果序列化后能原样读回', () => {
  const stored = toStored(sampleChat());
  assert.deepEqual(roundTrip(stored), stored);
  assert.deepEqual(roundTrip(toStored({ ...sampleChat(), snapshot: null, mode: null })), toStored({ ...sampleChat(), snapshot: null, mode: null }));
  assert.deepEqual(roundTrip(EMPTY_CHAT), EMPTY_CHAT);
});

test('parseStoredChat：缺 snapshot 字段按 null', () => {
  const { snapshot: _snapshot, ...rest } = toStored(sampleChat());
  assert.equal(roundTrip(rest)?.snapshot, null);
});

test('parseStoredChat：读回时一律去掉 params', () => {
  const raw = JSON.parse(JSON.stringify({ ...toStored(sampleChat()) })) as { cards: Array<{ step: Record<string, unknown> }> };
  raw.cards[0]!.step['params'] = { injected: true };
  const parsed = parseStoredChat(raw);
  assert.equal(parsed?.cards[0]?.step.params, null);
});

test('parseStoredChat：执行中的卡变成未执行且不勾选，其余状态与勾选不变', () => {
  const chat = sampleChat();
  chat.cards = [
    card('a', 1, { status: 'running' }),
    card('b', 1, { status: 'running', checked: false }),
    card('c', 1, { status: 'skipped', checked: true }),
    card('d', 1, { status: 'failed', message: '坏了' }),
    card('e', 2, { status: 'pending', checked: false }),
  ];
  const parsed = roundTrip(toStored(chat));
  assert.deepEqual(
    parsed?.cards.map((item) => [item.step.id, item.status, item.checked, item.message]),
    [
      ['a', 'skipped', false, null],
      ['b', 'skipped', false, null],
      ['c', 'skipped', false, null],
      ['d', 'failed', true, '坏了'],
      ['e', 'pending', false, null],
    ],
  );
});

test('parseStoredChat：顶层不对整段作废', () => {
  const good = JSON.parse(JSON.stringify(toStored(sampleChat()))) as Record<string, unknown>;
  const cases: Array<[string, unknown]> = [
    ['null', null],
    ['数组', []],
    ['字符串', 'x'],
    ['缺 version', { ...good, version: undefined }],
    ['version 2', { ...good, version: 2 }],
    ['entries 不是数组', { ...good, entries: {} }],
    ['cards 缺失', { ...good, cards: undefined }],
    ['history 不是数组', { ...good, history: 'x' }],
    ['turn 不是数字', { ...good, turn: '2' }],
    ['mode 未知', { ...good, mode: 'stream' }],
    ['mode 缺失', { ...good, mode: undefined }],
  ];
  for (const [name, value] of cases) assert.equal(parseStoredChat(value), null, name);
});

test('parseStoredChat：任一条目、卡片、消息或快照不对，整段作废', () => {
  const base = (): Record<string, unknown> => JSON.parse(JSON.stringify(toStored(sampleChat()))) as Record<string, unknown>;
  const mutate = (name: string, change: (value: Record<string, unknown>) => void): void => {
    const value = base();
    change(value);
    assert.equal(parseStoredChat(value), null, name);
  };
  const entries = (value: Record<string, unknown>) => value['entries'] as Array<Record<string, unknown>>;
  const cards = (value: Record<string, unknown>) => value['cards'] as Array<Record<string, unknown>>;
  const history = (value: Record<string, unknown>) => value['history'] as Array<Record<string, unknown>>;
  const stepOf = (value: Record<string, unknown>) => cards(value)[0]!['step'] as Record<string, unknown>;

  mutate('条目角色未知', (value) => (entries(value)[1]!['role'] = 'system'));
  mutate('条目 id 不是数字', (value) => (entries(value)[0]!['id'] = '1'));
  mutate('条目缺 turn', (value) => delete entries(value)[0]!['turn']);
  mutate('条目文字不是字符串', (value) => (entries(value)[0]!['text'] = null));
  mutate('条目是 null', (value) => ((entries(value) as unknown[])[2] = null));

  mutate('卡片状态未知', (value) => (cards(value)[0]!['status'] = 'queued'));
  mutate('卡片 checked 不是布尔', (value) => (cards(value)[0]!['checked'] = 1));
  mutate('卡片缺 turn', (value) => delete cards(value)[0]!['turn']);
  mutate('卡片 message 是数字', (value) => (cards(value)[0]!['message'] = 3));
  mutate('步骤风险是查询', (value) => (stepOf(value)['risk'] = 'query'));
  mutate('步骤 args 是数组', (value) => (stepOf(value)['args'] = []));
  mutate('步骤缺 preview', (value) => delete stepOf(value)['preview']);
  mutate('步骤缺 id', (value) => delete stepOf(value)['id']);

  mutate('消息角色未知', (value) => (history(value)[0]!['role'] = 'function'));
  mutate('消息内容不是字符串', (value) => (history(value)[0]!['content'] = null));
  mutate('tool 消息缺 toolCallId', (value) => delete history(value)[2]!['toolCallId']);
  mutate('toolCalls 不是数组', (value) => (history(value)[1]!['toolCalls'] = {}));
  mutate('toolCalls 里有坏项', (value) => ((history(value)[1]!['toolCalls'] as unknown[]).push({ id: 'x', name: 'y' })));

  mutate('快照 kind 未知', (value) => ((value['snapshot'] as Record<string, unknown>)['kind'] = 'zip'));
  mutate('快照缺 createdAt', (value) => delete (value['snapshot'] as Record<string, unknown>)['createdAt']);
  mutate('快照是字符串', (value) => (value['snapshot'] = 'backup:1'));
});

test('parseStoredChat：多余字段忽略', () => {
  const raw = JSON.parse(JSON.stringify(toStored(sampleChat()))) as Record<string, unknown>;
  raw['extra'] = 1;
  (raw['entries'] as Array<Record<string, unknown>>)[0]!['extra'] = 'x';
  const parsed = parseStoredChat(raw);
  assert.ok(parsed !== null);
  assert.equal('extra' in parsed, false);
  assert.deepEqual(parsed.entries[0], entry(1, 'user', 1));
});

test('parseStoredChat：停止、失败与用完步骤的标记读回；认不得的标记去掉，不作废整段', () => {
  const chat = sampleChat();
  chat.entries = [
    { ...entry(1, 'assistant', 1), state: 'stopped' },
    { ...entry(2, 'note', 1), state: 'failed' },
    { ...entry(3, 'assistant', 1), state: 'exhausted' },
  ];
  assert.deepEqual(roundTrip(toStored(chat))?.entries, chat.entries);
  const raw = JSON.parse(JSON.stringify(toStored(chat))) as { entries: Array<Record<string, unknown>> };
  raw.entries[0]!['state'] = 'paused';
  const parsed = parseStoredChat(raw);
  assert.equal(parsed?.entries.length, 3);
  assert.equal('state' in parsed!.entries[0]!, false);
});

test('parseStoredChat：已放弃、已撤回的状态与执行前的快照编号读回', () => {
  const chat = sampleChat();
  chat.cards = [card('a', 1, { status: 'dismissed', checked: false }), card('b', 1, { status: 'restored', checked: false, snapshotId: 'backup:1' })];
  assert.deepEqual(
    roundTrip(toStored(chat))?.cards.map((item) => [item.status, item.snapshotId]),
    [
      ['dismissed', undefined],
      ['restored', 'backup:1'],
    ],
  );
});

// ---- 单段对话的读写 ----

test('保存再读取：经 app_meta 往返，params 去掉，各段互不影响', async () => {
  const storage = createStorage();
  const chat = sampleChat();
  await saveConversation(storage, 'a', chat);
  await saveConversation(storage, 'b', EMPTY_CHAT);
  const raw = await storage.readMeta(conversationKey('a'));
  assert.ok(raw !== undefined);
  assert.equal(raw.includes('"parsed"'), false, '落盘内容不含 params');
  assert.deepEqual(await loadConversation(storage, 'a'), toStored(chat));
  assert.deepEqual(await loadConversation(storage, 'b'), EMPTY_CHAT);
  await deleteConversation(storage, 'a');
  assert.equal(await storage.readMeta(conversationKey('a')), undefined);
  assert.deepEqual(await loadConversation(storage, 'a'), EMPTY_CHAT);
});

test('读取：没存过、JSON 损坏或结构不对时回落为空对话', async () => {
  const storage = createStorage();
  assert.deepEqual(await loadConversation(storage, 'x'), EMPTY_CHAT);
  await storage.writeMeta(conversationKey('x'), '{ 不是 JSON');
  assert.deepEqual(await loadConversation(storage, 'x'), EMPTY_CHAT);
  await storage.writeMeta(conversationKey('x'), JSON.stringify({ ...toStored(sampleChat()), version: 9 }));
  assert.deepEqual(await loadConversation(storage, 'x'), EMPTY_CHAT);
});

// ---- 对话列表 ----

function item(id: string, updatedAt = 1): ConversationItem {
  return { id, title: `标题 ${id}`, updatedAt };
}

const indexOf = (...ids: string[]): ConversationIndex => ({ version: 1, activeId: ids[0] ?? null, items: ids.map((id) => item(id)) });

test('touchItem：新的放最前并设为当前；用过的提到最前、只改时间，标题不变', () => {
  const added = touchItem(indexOf('a'), item('b', 5));
  assert.deepEqual(added, { version: 1, activeId: 'b', items: [item('b', 5), item('a')] });
  const used = touchItem(added, { id: 'a', title: '新标题', updatedAt: 9 });
  assert.deepEqual(used, { version: 1, activeId: 'a', items: [item('a', 9), item('b', 5)] });
});

test('renameItem：去掉首尾空白，空名称不改，顺序与当前对话不变', () => {
  const index = indexOf('a', 'b');
  assert.deepEqual(renameItem(index, 'b', ' 考试安排 ').items, [item('a'), { ...item('b'), title: '考试安排' }]);
  assert.equal(renameItem(index, 'b', '考试安排').activeId, 'a');
  assert.deepEqual(renameItem(index, 'b', '  '), index);
  assert.deepEqual(renameItem(index, 'x', '新'), index);
});

test('removeItem：删掉当前对话后停在新对话，删别的不影响当前', () => {
  assert.deepEqual(removeItem(indexOf('a', 'b'), 'a'), { version: 1, activeId: null, items: [item('b')] });
  assert.deepEqual(removeItem(indexOf('a', 'b'), 'b'), indexOf('a'));
});

test('parseIndex：坏项去掉，当前对话不在列表里时停在新对话，结构不对返回 null', () => {
  assert.deepEqual(parseIndex({ version: 1, activeId: 'a', items: [item('a'), null, { id: 'b' }, { ...item('c'), updatedAt: '1' }] }), indexOf('a'));
  assert.equal(parseIndex({ version: 1, activeId: 'x', items: [item('a')] })?.activeId, null);
  assert.equal(parseIndex({ version: 1, activeId: 3, items: [] })?.activeId, null);
  for (const value of [null, [], 'x', { version: 2, items: [] }, { version: 1, items: {} }]) assert.equal(parseIndex(value), null);
});

test('saveIndex：最多留 50 段，超出的旧对话连正文一起删', async () => {
  assert.equal(CONVERSATION_LIMIT, 50);
  const storage = createStorage();
  const ids = Array.from({ length: 52 }, (_, order) => `c${order}`);
  for (const id of ids) await saveConversation(storage, id, sampleChat());
  const saved = await saveIndex(storage, indexOf(...ids));
  assert.deepEqual(saved.items.map((one) => one.id), ids.slice(0, 50));
  assert.deepEqual(await loadIndex(storage, 'unused', 1), saved);
  assert.ok((await storage.readMeta(conversationKey('c49'))) !== undefined);
  assert.equal(await storage.readMeta(conversationKey('c50')), undefined);
  assert.equal(await storage.readMeta(conversationKey('c51')), undefined);
});

test('loadIndex：没存过或损坏时为空列表', async () => {
  const storage = createStorage();
  assert.deepEqual(await loadIndex(storage, 'new', 1), EMPTY_INDEX);
  for (const raw of ['{ 坏', '[]', '{"version":3}']) {
    await storage.writeMeta(ASSISTANT_CHAT_INDEX_META_KEY, raw);
    assert.deepEqual(await loadIndex(storage, 'new', 1), EMPTY_INDEX, raw);
  }
});

test('loadIndex：旧版的一段对话转进列表并设为当前，只转一次，旧键留空', async () => {
  const storage = createStorage();
  const legacy = toStored({ ...sampleChat(), entries: [{ ...entry(1, 'user', 1), text: '下周有考试吗' }] });
  await storage.writeMeta(ASSISTANT_CHAT_META_KEY, JSON.stringify(legacy));
  const first = await loadIndex(storage, 'legacy', 77);
  assert.deepEqual(first, { version: 1, activeId: 'legacy', items: [{ id: 'legacy', title: '下周有考试吗', updatedAt: 77 }] });
  assert.deepEqual(await loadConversation(storage, 'legacy'), legacy);
  assert.equal(await storage.readMeta(ASSISTANT_CHAT_META_KEY), '');
  assert.deepEqual(await loadIndex(storage, 'again', 99), first);
});

test('loadIndex：旧版存档为空或损坏时不进列表', async () => {
  for (const raw of [JSON.stringify(EMPTY_CHAT), '{ 坏', JSON.stringify({ version: 1 })]) {
    const storage = createStorage();
    await storage.writeMeta(ASSISTANT_CHAT_META_KEY, raw);
    assert.deepEqual(await loadIndex(storage, 'legacy', 1), EMPTY_INDEX, raw);
  }
});
