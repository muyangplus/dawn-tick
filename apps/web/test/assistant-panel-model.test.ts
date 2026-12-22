import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_QUERY_ACTIONS, AI_TIMETABLE_ACTIONS, type AiPlanStep, type PlanExecution } from '@dawn-tick/core';
import { AI_ADJUST_ACTIONS } from '../src/assistant/actions-adjust.ts';
import { AI_APP_ACTIONS } from '../src/assistant/actions-app.ts';
import { AI_EVENT_ACTIONS } from '../src/assistant/actions-events.ts';
import {
  ASSISTANT_ACTIONS,
  applyExecution,
  anchorOfTurn,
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
  resumeInterrupted,
  rewindTo,
  selectedSteps,
  titleOf,
  toggleCard,
  type ChatEntry,
  type PlanCard,
  type PlanCardStatus,
  type Rewindable,
} from '../src/assistant/panel-model.ts';
import { assistantPanelCopy as copy } from '../src/copy/assistant.ts';

function step(id: string, risk: AiPlanStep['risk'] = 'write'): AiPlanStep {
  return { id, action: risk === 'danger' ? 'delete_semester' : 'create_event', args: {}, params: null, preview: `预览 ${id}`, risk };
}

const ids = (cards: readonly PlanCard[]): string[] => cards.map((card) => card.step.id);

// ---- 动作清单 ----

test('助手动作名不重复', () => {
  const names = ASSISTANT_ACTIONS.map((action) => action.name);
  assert.equal(new Set(names).size, names.length);
});

test('助手动作含查询、课表、日程、调课与应用五组，且查询在前、应用在后', () => {
  const names = ASSISTANT_ACTIONS.map((action) => action.name);
  const groups = [AI_QUERY_ACTIONS, AI_TIMETABLE_ACTIONS, AI_EVENT_ACTIONS, AI_ADJUST_ACTIONS, AI_APP_ACTIONS];
  for (const group of groups) {
    assert.ok(group.length > 0);
    for (const action of group) assert.ok(names.includes(action.name), `缺少 ${action.name}`);
  }
  assert.equal(ASSISTANT_ACTIONS.length, groups.reduce((sum, group) => sum + group.length, 0));
  assert.equal(ASSISTANT_ACTIONS[0]?.name, AI_QUERY_ACTIONS[0]?.name);
  assert.equal(ASSISTANT_ACTIONS.at(-1)?.name, AI_APP_ACTIONS.at(-1)?.name);
  for (const name of ['get_lessons', 'create_course', 'create_event', 'move_lesson', 'update_settings', 'restore_snapshot']) {
    assert.ok(names.includes(name), `缺少 ${name}`);
  }
});

// ---- 上下文说明 ----

test('上下文说明：有学期时给出名称、id、开学日、总周数与当前周', () => {
  const note = contextNoteOf({
    today: '2026-03-09',
    todayOfWeek: 1,
    timeZone: 'Asia/Shanghai',
    semester: { id: 'sem-1', name: '2026 春', start_date: '2026-03-02', total_weeks: 20 },
    week: 2,
  });
  const lines = note.split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0], '今天是 2026-03-09（星期一），时区 Asia/Shanghai。');
  for (const part of ['「2026 春」', 'id sem-1', '2026-03-02 开学', '共 20 周', '第 2 周']) {
    assert.ok(lines[1]?.includes(part), `缺少 ${part}：${lines[1]}`);
  }
  assert.ok(!note.includes('还没有学期'));
});

test('上下文说明：星期 7 写作「日」，没有学期时写「还没有学期」', () => {
  const note = contextNoteOf({
    today: '2026-03-15',
    todayOfWeek: 7,
    timeZone: 'America/New_York',
    semester: null,
    week: 0,
  });
  assert.equal(note, '今天是 2026-03-15（星期日），时区 America/New_York。\n还没有学期。');
});

test('上下文说明：星期 1-7 依次为一至日', () => {
  const names = [1, 2, 3, 4, 5, 6, 7].map((day) => {
    const note = contextNoteOf({ today: '2026-03-09', todayOfWeek: day, timeZone: 'Asia/Shanghai', semester: null, week: 0 });
    return /星期(.)/.exec(note)?.[1];
  });
  assert.deepEqual(names, ['一', '二', '三', '四', '五', '六', '日']);
});

// ---- 卡片 ----

test('新计划默认全选（高危也勾上），状态为待执行，记下所属轮次', () => {
  const cards = cardsOf([step('a'), step('b', 'danger')], 3);
  assert.deepEqual(ids(cards), ['a', 'b']);
  for (const card of cards) {
    assert.equal(card.turn, 3);
    assert.equal(card.checked, true);
    assert.equal(card.status, 'pending');
    assert.equal(card.message, null);
  }
});

test('勾选切换只作用于待执行的那张卡', () => {
  const cards = cardsOf([step('a'), step('b')], 1);
  const toggled = toggleCard(cards, 'a');
  assert.deepEqual(toggled.map((card) => card.checked), [false, true]);
  assert.deepEqual(toggleCard(toggled, 'a').map((card) => card.checked), [true, true]);
  assert.equal(cards[0]?.checked, true, '不改原数组');
  assert.deepEqual(toggleCard(cards, 'missing'), cards);
});

test('非待执行的卡不能切换勾选', () => {
  const base = cardsOf(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => step(id)), 1);
  const statuses: PlanCard['status'][] = ['running', 'done', 'failed', 'skipped', 'dismissed', 'restored'];
  const cards = base.map((card, index) => ({ ...card, status: statuses[index]! }));
  for (const card of cards) {
    assert.deepEqual(toggleCard(cards, card.step.id), cards, card.status);
  }
});

test('待执行步骤按计划顺序，去掉未勾选与非待执行的', () => {
  let cards = cardsOf([step('a'), step('b'), step('c'), step('d'), step('e')], 1);
  cards = toggleCard(cards, 'b');
  cards = cards.map((card) => (card.step.id === 'd' ? { ...card, status: 'done' } : card));
  assert.deepEqual(
    selectedSteps(cards).map((item) => item.id),
    ['a', 'c', 'e'],
  );
  assert.deepEqual(selectedSteps([]), []);
});

test('hasDanger 只看传入的步骤', () => {
  assert.equal(hasDanger([]), false);
  assert.equal(hasDanger([step('a'), step('b')]), false);
  assert.equal(hasDanger([step('a'), step('b', 'danger')]), true);
});

test('markRunning 只把传入的步骤标为执行中', () => {
  const cards = cardsOf([step('a'), step('b'), step('c')], 1);
  const running = markRunning(cards, [step('a'), step('c')]);
  assert.deepEqual(running.map((card) => card.status), ['running', 'pending', 'running']);
  assert.deepEqual(running.map((card) => card.checked), [true, true, true]);
});

// ---- 执行结果 ----

test('执行结果：成功记摘要，失败记原因，其后的勾选项标为未执行，没跑的卡不变', () => {
  const plan = [step('a'), step('b'), step('c', 'danger'), step('d'), step('e')];
  let cards = toggleCard(cardsOf(plan, 1), 'e');
  const steps = selectedSteps(cards);
  assert.deepEqual(steps.map((item) => item.id), ['a', 'b', 'c', 'd']);
  cards = markRunning(cards, steps);
  const execution: PlanExecution = {
    done: [{ step: steps[0]!, summary: '已新建待办「甲」' }],
    failed: { step: steps[1]!, message: '找不到学期' },
  };
  const result = applyExecution(cards, steps, execution);
  assert.deepEqual(
    result.map((card) => [card.step.id, card.status, card.message]),
    [
      ['a', 'done', '已新建待办「甲」'],
      ['b', 'failed', '找不到学期'],
      ['c', 'skipped', null],
      ['d', 'skipped', null],
      ['e', 'pending', null],
    ],
  );
  assert.equal(result[4], cards[4], '没跑的卡原样保留');
  assert.equal(result[4]?.checked, false);
});

test('执行结果：全部成功时都标为已完成', () => {
  const steps = [step('a'), step('b')];
  const cards = markRunning(cardsOf(steps, 1), steps);
  const result = applyExecution(cards, steps, {
    done: steps.map((item) => ({ step: item, summary: `完成 ${item.id}` })),
    failed: null,
  });
  assert.deepEqual(result.map((card) => [card.status, card.message]), [
    ['done', '完成 a'],
    ['done', '完成 b'],
  ]);
});

test('执行结果：第一步就失败时其余勾选项都未执行', () => {
  const steps = [step('a'), step('b')];
  const cards = markRunning(cardsOf(steps, 1), steps);
  const result = applyExecution(cards, steps, { done: [], failed: { step: steps[0]!, message: '失败了' } });
  assert.deepEqual(result.map((card) => [card.status, card.message]), [
    ['failed', '失败了'],
    ['skipped', null],
  ]);
});

test('多轮计划叠在一起时，只改这次执行的卡', () => {
  const earlier = applyExecution(cardsOf([step('t1-1')], 1), [step('t1-1')], {
    done: [{ step: step('t1-1'), summary: '旧结果' }],
    failed: null,
  });
  const cards = [...earlier, ...cardsOf([step('t2-1')], 2)];
  const steps = selectedSteps(cards);
  assert.deepEqual(steps.map((item) => item.id), ['t2-1']);
  const result = applyExecution(cards, steps, { done: [{ step: steps[0]!, summary: '新结果' }], failed: null });
  assert.deepEqual(result.map((card) => card.message), ['旧结果', '新结果']);
});

test('未执行的卡恢复为待执行且不勾选，其余不变', () => {
  const cards: PlanCard[] = [
    { step: step('a'), turn: 1, checked: true, status: 'done', message: '好了' },
    { step: step('b'), turn: 1, checked: true, status: 'failed', message: '坏了' },
    { step: step('c'), turn: 1, checked: true, status: 'skipped', message: null },
    { step: step('d'), turn: 1, checked: false, status: 'pending', message: null },
  ];
  const reset = resetSkipped(cards);
  assert.deepEqual(reset.map((card) => [card.status, card.checked]), [
    ['done', true],
    ['failed', true],
    ['pending', false],
    ['pending', false],
  ]);
  assert.equal(reset[0], cards[0]);
  // 恢复后可以重新勾选执行
  assert.deepEqual(selectedSteps(toggleCard(reset, 'c')).map((item) => item.id), ['c']);
});

test('多轮计划：卡片的轮次不随执行结果改变', () => {
  const steps = [step('a')];
  const result = applyExecution(markRunning(cardsOf(steps, 4), steps), steps, {
    done: [{ step: steps[0]!, summary: '好了' }],
    failed: null,
  });
  assert.equal(result[0]?.turn, 4);
  assert.equal(resetSkipped(result)[0]?.turn, 4);
});

// ---- 卡片挂靠位置 ----

function entry(id: number, role: ChatEntry['role'], turn: number): ChatEntry {
  return { id, role, text: `第 ${id} 条`, turn };
}

test('卡片挂在那一轮最后一条助手回复后面，没有回复时挂在提示后面', () => {
  const entries = [
    entry(1, 'user', 1),
    entry(2, 'assistant', 1),
    entry(3, 'user', 2),
    entry(4, 'assistant', 2),
    entry(5, 'note', 2),
    entry(6, 'user', 3),
  ];
  assert.equal(anchorOfTurn(entries, 1), 2);
  assert.equal(anchorOfTurn(entries, 2), 4, '执行结果的提示在卡片之后，不把卡片往下推');
  assert.equal(anchorOfTurn([entry(1, 'user', 1), entry(2, 'note', 1), entry(3, 'note', 1)], 1), 3);
});

test('那一轮只有用户的话或不存在时返回 null（放到末尾）', () => {
  const entries = [entry(1, 'user', 1), entry(2, 'assistant', 1), entry(3, 'user', 2)];
  assert.equal(anchorOfTurn(entries, 2), null);
  assert.equal(anchorOfTurn(entries, 9), null);
  assert.equal(anchorOfTurn([], 1), null);
});

// ---- 按轮放弃、恢复与撤回 ----

function cardIn(id: string, turn: number, status: PlanCardStatus, patch: Partial<PlanCard> = {}): PlanCard {
  return { step: step(id), turn, checked: true, status, message: null, ...patch };
}

test('放弃与重新勾选：给出轮次时只处理那一轮', () => {
  const cards = [cardIn('a', 1, 'pending'), cardIn('b', 2, 'pending'), cardIn('c', 2, 'skipped'), cardIn('d', 2, 'done')];
  assert.deepEqual(dismissPending(cards, 2).map((card) => card.status), ['pending', 'dismissed', 'dismissed', 'done']);
  assert.deepEqual(dismissPending(cards, 2).map((card) => card.checked), [true, false, false, true]);
  assert.deepEqual(dismissPending(cards).map((card) => card.status), ['dismissed', 'dismissed', 'dismissed', 'done']);
  const skipped = [cardIn('a', 1, 'skipped'), cardIn('b', 2, 'skipped')];
  assert.deepEqual(resetSkipped(skipped, 2).map((card) => card.status), ['skipped', 'pending']);
});

test('恢复快照：只把那次执行完成的项标为已撤回', () => {
  const cards = [
    cardIn('a', 1, 'done', { snapshotId: 's1', message: '好了' }),
    cardIn('b', 1, 'failed', { snapshotId: 's1', message: '坏了' }),
    cardIn('c', 2, 'done', { snapshotId: 's2' }),
    cardIn('d', 2, 'done'),
  ];
  const restored = markRestored(cards, 's1');
  assert.deepEqual(restored.map((card) => card.status), ['restored', 'failed', 'done', 'done']);
  assert.equal(restored[0]?.message, null);
  assert.equal(restored[0]?.checked, false);
});

// ---- 告诉模型计划的最新状态 ----

test('计划状态说明：每种状态都写明有没有执行，失败的带原因', () => {
  const statuses: PlanCardStatus[] = ['pending', 'running', 'done', 'failed', 'skipped', 'dismissed', 'restored'];
  const note = planStateNote(statuses.map((status) => cardIn(status, 1, status, { message: status === 'failed' ? '找不到学期' : null })));
  const lines = note.split('\n');
  assert.equal(lines.length, statuses.length + 1);
  assert.match(lines[0]!, /以这里为准/);
  assert.deepEqual(lines.slice(1), [
    '- 预览 pending：等用户确认，还没执行',
    '- 预览 running：正在执行',
    '- 预览 done：已执行',
    '- 预览 failed：执行失败（找不到学期）',
    '- 预览 skipped：没有执行',
    '- 预览 dismissed：用户已放弃，没有执行',
    '- 预览 restored：执行后已撤回，等于没有执行',
  ]);
});

test('计划状态说明：没勾选、没跑的项仍写明还没执行', () => {
  const steps = [step('a')];
  const cards = applyExecution(toggleCard(cardsOf([step('a'), step('b')], 1), 'b'), steps, { done: [{ step: steps[0]!, summary: '好了' }], failed: null });
  assert.match(planStateNote(cards), /预览 a：已执行\n- 预览 b：等用户确认，还没执行$/);
});

test('计划状态说明：没有计划时为空，只列最近 20 项', () => {
  assert.equal(planStateNote([]), '');
  const note = planStateNote(Array.from({ length: 25 }, (_, index) => cardIn(`n${index}`, 1, 'done')));
  assert.equal(note.split('\n').length, 21);
  assert.equal(note.includes('预览 n4：'), false);
  assert.ok(note.includes('预览 n5：') && note.includes('预览 n24：'));
});

// ---- 标题与回到某句话 ----

test('标题取第一句话，空白合并，超过 24 字截断', () => {
  const user = (text: string): ChatEntry => ({ id: 1, role: 'user', text, turn: 1 });
  assert.equal(titleOf([entry(1, 'note', 1), { ...user('  下周\n有考试吗 '), id: 2 }]), '下周 有考试吗');
  assert.equal(titleOf([user('字'.repeat(24))]), '字'.repeat(24));
  assert.equal(titleOf([user('字'.repeat(25))]), `${'字'.repeat(24)}…`);
  assert.equal(titleOf([]), '');
});

function threeTurns(): Rewindable & { mode: string } {
  return {
    mode: 'tools',
    entries: [1, 2, 3].flatMap((turn) => [entry(turn * 2 - 1, 'user', turn), entry(turn * 2, 'assistant', turn)]),
    cards: [cardIn('t1', 1, 'done'), cardIn('t2', 2, 'done'), cardIn('t3', 3, 'pending')],
    history: [1, 2, 3].flatMap((turn) => [
      { role: 'user' as const, content: `第 ${turn * 2 - 1} 条` },
      { role: 'assistant' as const, content: `第 ${turn * 2} 条` },
    ]),
  };
}

test('回到某句话：从它起的对话、计划与模型历史一起去掉，其余原样', () => {
  const chat = threeTurns();
  const back = rewindTo(chat, 3);
  assert.deepEqual(back.entries.map((item) => item.id), [1, 2]);
  assert.deepEqual(ids(back.cards), ['t1']);
  assert.deepEqual(back.history, chat.history.slice(0, 2));
  assert.equal(back.mode, 'tools');
  assert.equal(chat.entries.length, 6, '不改传入的对话');
  assert.deepEqual(rewindTo(chat, 1), { mode: 'tools', entries: [], cards: [], history: [] });
});

test('回到某句话：找不到或不是用户的话时原样返回', () => {
  const chat = threeTurns();
  assert.equal(rewindTo(chat, 99), chat);
  assert.equal(rewindTo(chat, 2), chat);
});

test('回到某句话：只有会被去掉的计划里有已执行的操作时才要确认', () => {
  const chat = threeTurns();
  assert.equal(executedSince(chat, 5), false, '第三轮还没执行；前两轮的留着');
  assert.equal(executedSince(chat, 3), true);
  const undone = { ...chat, cards: chat.cards.map((card) => ({ ...card, status: 'restored' as const })) };
  assert.equal(executedSince(undone, 1), false, '已撤回的等于没执行');
});

test('最后一句用户的话：跳过后面的回复与提示', () => {
  assert.equal(lastUserEntry(threeTurns().entries)?.id, 5);
  assert.equal(lastUserEntry([entry(1, 'note', 1)]), undefined);
});

// ---- 回复途中应用被关掉 ----

/** 前两轮正常，第三轮只存下用户的话；`tail` 接在它后面。 */
function interrupted(...tail: ChatEntry[]): Rewindable & { mode: string } {
  const chat = threeTurns();
  return { ...chat, entries: [...chat.entries.slice(0, 5), ...tail], cards: chat.cards.slice(0, 2), history: chat.history.slice(0, 4) };
}

test('中断的一轮：没有用户的话时原样返回', () => {
  const empty: Rewindable = { entries: [], cards: [], history: [] };
  assert.equal(resumeInterrupted(empty), empty);
  const notes: Rewindable = { ...empty, entries: [entry(1, 'note', 1)] };
  assert.equal(resumeInterrupted(notes), notes);
});

test('中断的一轮：最后一轮已有回复、失败或停止过时原样返回', () => {
  const answered = threeTurns();
  assert.equal(resumeInterrupted(answered), answered);
  const executed = { ...answered, entries: [...answered.entries, entry(7, 'note', 3)] };
  assert.equal(resumeInterrupted(executed), executed, '回复之后还有执行结果的提示');
  for (const state of ['failed', 'stopped'] as const) {
    const chat = interrupted({ ...entry(6, 'note', 3), state });
    assert.equal(resumeInterrupted(chat), chat, state);
  }
  for (const state of ['stopped', 'exhausted'] as const) {
    const chat = interrupted({ ...entry(6, 'assistant', 3), state });
    assert.equal(resumeInterrupted(chat), chat, state);
  }
});

test('中断的一轮：停在用户的话时补上「已停止」，那句话写进模型历史', () => {
  const chat = interrupted();
  const resumed = resumeInterrupted(chat);
  assert.deepEqual(resumed.entries, [...chat.entries, { id: 6, role: 'note', text: copy.stopped, turn: 3, state: 'stopped' }]);
  assert.deepEqual(resumed.history, [
    ...chat.history,
    { role: 'user', content: '第 5 条' },
    { role: 'assistant', content: copy.historyStopped },
  ]);
  assert.equal(resumed.cards, chat.cards);
  assert.equal(resumed.mode, 'tools');
  assert.equal(chat.entries.length, 5, '不改传入的对话');
  assert.equal(chat.history.length, 4, '不改传入的历史');
  assert.equal(resumeInterrupted(resumed), resumed, '再打开一次不重复补');
});

test('中断的一轮：只有外部调用的提示、没有回复时也补上，编号接在提示之后', () => {
  const chat = interrupted(entry(6, 'note', 3), entry(7, 'note', 3));
  const resumed = resumeInterrupted(chat);
  assert.deepEqual(resumed.entries.slice(0, 7), chat.entries);
  assert.deepEqual(resumed.entries.slice(7), [{ id: 8, role: 'note', text: copy.stopped, turn: 3, state: 'stopped' }]);
  assert.deepEqual(resumed.history.slice(-2), [
    { role: 'user', content: '第 5 条' },
    { role: 'assistant', content: copy.historyStopped },
  ]);
});

test('中断的一轮：更早的轮次失败过不影响最后一轮', () => {
  const chat = interrupted();
  chat.entries[3] = { ...entry(4, 'note', 2), state: 'failed' };
  assert.equal(resumeInterrupted(chat).entries.at(-1)?.state, 'stopped');
});

test('中断的一轮：补上后重试，那句话从对话与历史里一起去掉', () => {
  const chat = interrupted(entry(6, 'note', 3));
  const back = rewindTo(resumeInterrupted(chat), 5);
  assert.deepEqual(back.entries, chat.entries.slice(0, 4));
  assert.deepEqual(back.history, chat.history);
});
