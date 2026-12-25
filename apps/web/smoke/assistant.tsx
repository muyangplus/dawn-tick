// AI 助手面板的真实渲染用例：直接挂载面板，存储与模型都是假的，不经过整个应用。
import { useState } from 'react';
import {
  MemoryStorage,
  createSemester,
  readSettings,
  validatedStorage,
  writeSettings,
  type AiChatReply,
  type AiChatRequest,
  type AppSettings,
  type EventRow,
  type Storage,
} from '@dawn-tick/core';
import type { AssistantNavTarget } from '../src/assistant/host.ts';
import { conversationKey, loadIndex, saveConversation, saveIndex, toStored, EMPTY_CHAT } from '../src/assistant/chat-store.ts';
import { AssistantPanel } from '../src/components/assistant-panel.tsx';
import { ConfirmDialogHost } from '../src/components/ui/confirm-dialog.tsx';
import { assistantPanelCopy as copy } from '../src/copy/assistant.ts';
import { setAiClientForTests } from '../src/lib/ai.ts';
import { installBackHandlers } from '../src/lib/back-dispatch.ts';
import { ASSISTANT_CHAT_META_KEY } from '../src/lib/meta-keys.ts';
import { appDataOf } from '../test/kit/app-data.ts';
import { clickByText, flush, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Reply = (request: AiChatRequest) => Promise<AiChatReply> | AiChatReply;

const TODAY = '2026-10-18';

const say = (content: string): AiChatReply => ({ content, toolCalls: [] });

function callOf(name: string, args: unknown = {}, id = name): AiChatReply['toolCalls'][number] {
  return { id, name, arguments: JSON.stringify(args) };
}

/** 列一条新建待办的计划。 */
function planTodo(...titles: string[]): AiChatReply {
  return { content: '', toolCalls: titles.map((title) => callOf('create_event', { kind: 'todo', title, date: TODAY }, `todo-${title}`)) };
}

/** 按顺序应答的假模型；`requests` 记下每次收到的内容。 */
function scriptedModel(): { requests: AiChatRequest[]; next: (...replies: Reply[]) => void } {
  const requests: AiChatRequest[] = [];
  const queue: Reply[] = [];
  setAiClientForTests({
    complete: async () => {
      throw new Error('冒烟假模型只走函数调用');
    },
    chat: async (request) => {
      requests.push({ ...request, messages: structuredClone(request.messages) });
      const reply = queue.shift();
      if (reply === undefined) throw new Error('冒烟脚本已用完');
      return reply(request);
    },
  });
  return { requests, next: (...replies) => queue.push(...replies) };
}

/** 停在这里等用例放行的回复；不认 signal，模拟取消不掉的底层请求。 */
function gated(reply: AiChatReply, partial?: string): { reply: Reply; release: () => void } {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    release: () => release(),
    reply: async (request) => {
      if (partial !== undefined) request.onText?.(partial);
      await gate;
      return reply;
    },
  };
}

async function newStorage(): Promise<Storage> {
  const storage = validatedStorage(new MemoryStorage());
  await createSemester(storage, { userId: USER_ID, name: '测试学期', startDate: '2026-09-07', totalWeeks: 20, timeZone: 'Asia/Shanghai' });
  await writeSettings(storage, { aiBaseUrl: 'https://ai.example.test/v1', aiModel: 'smoke-model' });
  return storage;
}

interface HostOptions {
  /** 宽屏停靠在右侧；默认窄屏全屏 */
  docked?: boolean;
  onOpenAiSettings?: () => void;
  navigate?: (target: AssistantNavTarget) => void;
}

function Host({ storage, initial, docked = false, onOpenAiSettings, navigate }: HostOptions & { storage: Storage; initial: AppSettings }) {
  const [open, setOpen] = useState(true);
  const [wide, setWide] = useState(docked);
  return (
    <>
      <button type="button" data-role="reopen" onClick={() => setOpen(true)} />
      <button type="button" data-role="resize" onClick={() => setWide(!wide)} />
      <AssistantPanel
        open={open}
        docked={wide}
        onOpenChange={setOpen}
        onOpenAiSettings={() => onOpenAiSettings?.()}
        storage={storage}
        userId={USER_ID}
        settings={initial}
        data={appDataOf({ today: TODAY, todayOfWeek: 7, week: 6 })}
        guardWrite={() => true}
        patchSettings={async () => undefined}
        reloadSettings={async () => undefined}
        onDataChanged={() => undefined}
        navigate={(target) => navigate?.(target)}
        openImport={() => undefined}
      />
      <ConfirmDialogHost />
    </>
  );
}

const panel = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="assistant-panel"]');
const one = (role: string): HTMLElement | null => panel()?.querySelector<HTMLElement>(`[data-role="${role}"]`) ?? null;
const all = (role: string): HTMLElement[] => [...(panel()?.querySelectorAll<HTMLElement>(`[data-role="${role}"]`) ?? [])];
const inputBox = (): HTMLTextAreaElement | null => one('assistant-input') as HTMLTextAreaElement | null;
const bodyText = (): string => document.body.textContent ?? '';

/** 对话里的条目，写成「角色:文字」；去掉读屏用的说话人与气泡里的按钮。 */
function entries(): string[] {
  return [
    ...(panel()?.querySelectorAll<HTMLElement>(
      ['user', 'assistant', 'note'].map((role) => `[data-role="assistant-chat"] > [data-role="assistant-${role}"]`).join(', '),
    ) ?? []),
  ].map((entry) => {
    const clone = entry.cloneNode(true) as HTMLElement;
    for (const node of clone.querySelectorAll('.sr-only, button')) node.remove();
    return `${(entry.dataset['role'] ?? '').replace('assistant-', '')}:${(clone.textContent ?? '').trim()}`;
  });
}

const statuses = (): string => all('assistant-step').map((step) => step.dataset['status']).join('/');
const sent = (request: AiChatRequest | undefined): string =>
  (request?.messages ?? []).filter((message) => message.role !== 'system').map((message) => `${message.role}:${message.content}`).join('|');
const systemOf = (request: AiChatRequest | undefined): string => request?.messages.find((message) => message.role === 'system')?.content ?? '';
const offersDiscard = (request: AiChatRequest | undefined): boolean => request?.tools.some((tool) => tool.name === 'discard_pending_plan') === true;

async function openPanel(storage: Storage, options: HostOptions = {}): Promise<{ close: () => void }> {
  const app = mount(<Host storage={storage} initial={await readSettings(storage)} {...options} />);
  // 存档读回之前发送按钮停用；没配置 AI 时没有输入框
  await waitFor(() => inputBox() !== null || one('assistant-not-configured') !== null, 40);
  await flush(6);
  return {
    close: () => {
      app.root.unmount();
      app.container.remove();
    },
  };
}

const idle = (): Promise<boolean> => waitFor(() => one('assistant-stop') === null && one('assistant-send') !== null, 80);

async function submit(text: string): Promise<void> {
  const box = inputBox();
  if (box === null) return;
  setInputValue(box, text);
  await flush(2);
  one('assistant-send')?.click();
  await flush(3);
}

async function ask(text: string): Promise<void> {
  await submit(text);
  await idle();
  await flush(2);
}

async function press(node: HTMLElement | null | undefined, rounds = 6): Promise<void> {
  node?.click();
  await flush(rounds);
}

async function planCases(check: Check): Promise<void> {
  const storage = await newStorage();
  const model = scriptedModel();
  const view = await openPanel(storage);

  model.next(() => planTodo('甲', '乙'), () => say('列好了'));
  await ask('加两个待办');
  await press(all('assistant-step')[1]?.querySelector<HTMLElement>('button[role="checkbox"]'));
  await press(one('assistant-execute'), 12);
  await waitFor(() => statuses() === 'done/pending', 80);
  model.next(() => say('还有什么要做的'));
  await ask('然后呢');
  check(
    '助手计划：执行后没勾选的项留着，两项的最新状态都写进下一轮的 system 提示',
    statuses() === 'done/pending' && /甲.*：已执行/.test(systemOf(model.requests[2])) && /乙.*：等用户确认，还没执行/.test(systemOf(model.requests[2])),
    `状态=${statuses()} 提示=${systemOf(model.requests[2]).split('\n').slice(-3).join(' / ')}`,
  );
  check(
    '助手计划：没有待执行计划时不给「放弃旧计划」，有时才给',
    !offersDiscard(model.requests[0]) && offersDiscard(model.requests[2]),
    `第一轮=${offersDiscard(model.requests[0])} 第二轮=${offersDiscard(model.requests[2])}`,
  );

  // 放弃旧计划的那一轮失败：旧计划不动
  model.next(
    () => ({ content: '', toolCalls: [callOf('discard_pending_plan')] }),
    () => {
      throw new Error('冒烟断线');
    },
  );
  await ask('改成别的');
  check(
    '助手计划：调用放弃后这一轮失败，旧计划仍是待执行',
    statuses() === 'done/pending' && entries().at(-1)?.includes('冒烟断线') === true,
    `状态=${statuses()} 末条=${entries().at(-1) ?? '(无)'}`,
  );

  // 放弃成功：旧的标为已放弃，新计划按轮另成一组
  model.next(
    () => ({ content: '', toolCalls: [callOf('discard_pending_plan'), ...planTodo('丙').toolCalls] }),
    () => say('换成新的了'),
  );
  await ask('换一个');
  const failedKept = sent(model.requests[5]);
  check(
    '助手：失败的一轮留在历史里，下一轮模型看得到',
    failedKept.includes(`user:改成别的|assistant:${copy.historyFailed}|user:换一个`),
    failedKept.slice(-80),
  );
  const groups = all('assistant-plan');
  const users = all('assistant-user');
  const after = (left: Node | undefined, right: Node | undefined): boolean =>
    left !== undefined && right !== undefined && (left.compareDocumentPosition(right) & 4) !== 0;
  check(
    '助手计划：放弃成功后旧项标为已放弃；计划按轮分组，各跟在自己那一轮后面，只有新的一组能执行',
    statuses() === 'done/dismissed/pending' &&
      groups.length === 2 &&
      groups[0]?.querySelectorAll('[data-role="assistant-step"]').length === 2 &&
      after(groups[0], users[1]) &&
      after(users.at(-1), groups[1]) &&
      groups[0]?.querySelector('[data-role="assistant-execute"]') === null &&
      groups[1]?.querySelector('[data-role="assistant-execute"]') !== null,
    `状态=${statuses()} 组=${groups.length}`,
  );

  // 用户自己放弃，再撤回第一组
  await press(groups[1]?.querySelector<HTMLElement>('[data-role="assistant-dismiss"]'));
  // 冒烟时钟冻结，快照 id 按毫秒取：拨快一分钟，免得与执行前那份同名
  const frozenNow = Date.now;
  Date.now = () => frozenNow() + 60_000;
  await press(all('assistant-plan')[0]?.querySelector<HTMLElement>('[data-role="assistant-restore"]'));
  clickByText(document.body, copy.restoreConfirm);
  await waitFor(() => statuses() === 'restored/dismissed/dismissed', 80);
  Date.now = frozenNow;
  model.next(() => say('知道了'));
  await ask('现在呢');
  const settled = systemOf(model.requests.at(-1));
  const rows = (await storage.collection<EventRow>('events').getAll()).filter((row) => row.deleted_at === null);
  check(
    '助手计划：放弃与撤回也写进 system 提示，数据回到执行前，不再给「放弃旧计划」',
    statuses() === 'restored/dismissed/dismissed' &&
      /甲.*：执行后已撤回，等于没有执行/.test(settled) &&
      /丙.*：用户已放弃，没有执行/.test(settled) &&
      rows.length === 0 &&
      !offersDiscard(model.requests.at(-1)),
    `状态=${statuses()} 日程=${rows.length} 提示=${settled.split('\n').slice(-3).join(' / ')}`,
  );
  view.close();

  // 执行失败：原因写进提示，其后的项标为未执行
  const failStore = await newStorage();
  const failModel = scriptedModel();
  const failView = await openPanel(failStore);
  failModel.next(() => planTodo('丁', '戊'), () => say('列好了'));
  await ask('加两个');
  const collection = failStore.collection.bind(failStore);
  failStore.collection = ((name: Parameters<Storage['collection']>[0]) => {
    const inner = collection(name);
    if (name !== 'events') return inner;
    const broken = Object.create(inner) as typeof inner;
    broken.put = async () => {
      throw new Error('磁盘已满');
    };
    return broken;
  }) as Storage['collection'];
  await press(one('assistant-execute'), 12);
  await waitFor(() => statuses() === 'failed/skipped', 80);
  failModel.next(() => say('磁盘满了'));
  await ask('怎么样了');
  check(
    '助手计划：执行失败的原因与其后未执行的项写进下一轮提示',
    statuses() === 'failed/skipped' &&
      /丁.*：执行失败（.*磁盘已满.*）/.test(systemOf(failModel.requests.at(-1))) &&
      /戊.*：没有执行/.test(systemOf(failModel.requests.at(-1))),
    `状态=${statuses()} 提示=${systemOf(failModel.requests.at(-1)).split('\n').slice(-2).join(' / ')}`,
  );
  failView.close();
}

async function interruptCases(check: Check): Promise<void> {
  const storage = await newStorage();
  const model = scriptedModel();
  let view = await openPanel(storage);
  const late = gated(planTodo('迟到'), '周一有**高数**');
  model.next(late.reply);
  await submit('周一有什么课');
  await waitFor(() => (one('assistant-draft')?.textContent ?? '').includes('高数'), 40);
  await press(one('assistant-stop'));
  late.release();
  await flush(8);
  const stoppedEntry = all('assistant-assistant').at(-1);
  check(
    '助手停止：已收到的部分留在对话里并标「已停止」，之后返回的结果丢弃',
    entries().join('|') === `user:周一有什么课|assistant:周一有高数${copy.stopped}` &&
      stoppedEntry?.dataset['state'] === 'stopped' &&
      statuses() === '' &&
      one('assistant-draft') === null &&
      one('assistant-retry') !== null &&
      model.requests.length === 1,
    `${entries().join('|')} 请求=${model.requests.length}`,
  );
  await flush(8);
  view.close();

  view = await openPanel(storage);
  await waitFor(() => entries().length === 2, 40);
  const retryAfterReload = one('assistant-retry') !== null;
  model.next(() => say('接着说'));
  await ask('继续说');
  check(
    '助手停止：重载后仍可重试；直接接着问时模型看得到已收到的部分',
    retryAfterReload &&
      sent(model.requests[1]) === `user:周一有什么课|assistant:周一有**高数**\n${copy.historyStopped}|user:继续说` &&
      one('assistant-retry') === null,
    `重试=${retryAfterReload} 请求=${sent(model.requests[1])}`,
  );

  // 停止后重试：那一轮从对话和历史里去掉再来
  const again = gated(say('不会出现'), '半句');
  model.next(again.reply);
  await submit('再问一句');
  await waitFor(() => one('assistant-draft') !== null, 40);
  await press(one('assistant-stop'));
  model.next(() => say('完整的回答'));
  await press(one('assistant-retry'));
  await idle();
  // 重试进行中，之前停掉的那次才返回
  again.release();
  await flush(6);
  check(
    '助手重试：重发同一句，停掉的那次不留在对话与历史里',
    entries().slice(-2).join('|') === 'user:再问一句|assistant:完整的回答' &&
      entries().length === 6 &&
      sent(model.requests.at(-1)).endsWith('assistant:接着说|user:再问一句'),
    `${entries().join('|')} 请求=${sent(model.requests.at(-1)).slice(-40)}`,
  );
  view.close();

  // 回复途中应用被关掉：存档停在用户那句话
  const cutStore = await newStorage();
  await saveConversation(cutStore, 'cut', {
    ...EMPTY_CHAT,
    turn: 2,
    entries: [
      { id: 1, role: 'user', text: '关掉前的问题', turn: 1 },
      { id: 2, role: 'assistant', text: '关掉前的回答', turn: 1 },
      { id: 3, role: 'user', text: '没等到回复', turn: 2 },
    ],
    history: [
      { role: 'user', content: '关掉前的问题' },
      { role: 'assistant', content: '关掉前的回答' },
    ],
  });
  await saveIndex(cutStore, { version: 1, activeId: 'cut', items: [{ id: 'cut', title: '关掉前的问题', updatedAt: 1 }] });
  const cutModel = scriptedModel();
  view = await openPanel(cutStore);
  await waitFor(() => entries().length === 4, 40);
  const reopened = entries().join('|');
  const cutState = all('assistant-note').at(-1)?.dataset['state'];
  const cutRetry = one('assistant-retry');
  cutModel.next(() => say('这次答完了'));
  await press(cutRetry);
  await idle();
  await flush(2);
  check(
    '助手中断：存档停在用户那句话，打开后标「已停止」并可重试，重试只发一遍那句话',
    reopened === `user:关掉前的问题|assistant:关掉前的回答|user:没等到回复|note:${copy.stopped}` &&
      cutState === 'stopped' &&
      cutRetry !== null &&
      cutModel.requests.length === 1 &&
      sent(cutModel.requests[0]) === 'user:关掉前的问题|assistant:关掉前的回答|user:没等到回复' &&
      entries().join('|') === 'user:关掉前的问题|assistant:关掉前的回答|user:没等到回复|assistant:这次答完了' &&
      one('assistant-retry') === null,
    `打开=${reopened} 重试=${cutRetry !== null} 之后=${entries().join('|')} 请求=${sent(cutModel.requests[0])}`,
  );
  view.close();

  // 步骤用完
  const longStore = await newStorage();
  const longModel = scriptedModel();
  const longView = await openPanel(longStore);
  longModel.next(...Array.from({ length: 40 }, (): Reply => () => ({ content: '', toolCalls: [callOf('get_lessons')] })));
  await ask('查很多东西');
  const exhausted = all('assistant-assistant').at(-1);
  const resume = one('assistant-continue');
  const used = longModel.requests.length;
  const continued = scriptedModel();
  continued.next(() => say('做完了'));
  await press(resume);
  await idle();
  check(
    '助手步骤用完：说明还没做完并给「继续」，继续后接着之前的历史，按钮收起',
    exhausted?.dataset['state'] === 'exhausted' &&
      (exhausted.textContent ?? '').includes(copy.exhausted) &&
      resume !== null &&
      used < 40 &&
      sent(continued.requests[0]).startsWith('user:查很多东西|') &&
      sent(continued.requests[0]).endsWith(`|user:${copy.continueText}`) &&
      entries().at(-1) === 'assistant:做完了' &&
      one('assistant-continue') === null,
    `步数=${used} ${entries().join('|')}`,
  );
  longView.close();
}

async function conversationCases(check: Check): Promise<void> {
  const storage = await newStorage();
  const legacy = toStored({
    ...EMPTY_CHAT,
    turn: 1,
    entries: [
      { id: 1, role: 'user', text: '旧版的问题', turn: 1 },
      { id: 2, role: 'assistant', text: '旧版的回答', turn: 1 },
    ],
    history: [
      { role: 'user', content: '旧版的问题' },
      { role: 'assistant', content: '旧版的回答' },
    ],
  });
  await storage.writeMeta(ASSISTANT_CHAT_META_KEY, JSON.stringify(legacy));
  const model = scriptedModel();
  let view = await openPanel(storage);
  await waitFor(() => entries().length === 2, 40);
  check(
    '助手对话：旧版的一段对话转进列表并直接打开',
    entries().join('|') === 'user:旧版的问题|assistant:旧版的回答' &&
      (one('assistant-list')?.textContent ?? '').trim() === '旧版的问题' &&
      (await storage.readMeta(ASSISTANT_CHAT_META_KEY)) === '',
    entries().join('|'),
  );

  await press(one('assistant-new'));
  model.next(() => say('第二段的回答'));
  await ask('第二段的问题');
  check('助手对话：新对话不带上一段的历史', sent(model.requests[0]) === 'user:第二段的问题', sent(model.requests[0]));

  const items = (): HTMLElement[] => all('assistant-conversation');
  const titles = (): string => items().map((item) => (item.textContent ?? '').trim()).join('|');
  const openItem = async (title: string): Promise<void> => {
    await press(one('assistant-list'));
    await press(items().find((item) => (item.textContent ?? '').includes(title))?.querySelector<HTMLElement>('button'), 10);
  };

  // 切换时正在回复：先停下，部分回复留在原来那段
  const late = gated(say('迟到的回答'), '说到一半');
  model.next(late.reply);
  await submit('第二段再问');
  await waitFor(() => one('assistant-draft') !== null, 40);
  await openItem('旧版的问题');
  late.release();
  await flush(8);
  const switched = entries().join('|');
  const activeTitle = (one('assistant-list')?.textContent ?? '').trim();
  await openItem('第二段的问题');
  check(
    '助手对话：切换时先停下正在进行的回复，部分回复留在原来那段，迟到的结果不串到别处',
    switched === 'user:旧版的问题|assistant:旧版的回答' &&
      activeTitle === '旧版的问题' &&
      entries().slice(-2).join('|') === `user:第二段再问|assistant:说到一半${copy.stopped}` &&
      model.requests.length === 2,
    `切到=${switched} 切回=${entries().join('|')}`,
  );

  // 重命名
  await press(one('assistant-list'));
  const listed = titles();
  await press(one('assistant-rename'));
  const renameInput = one('assistant-rename-input');
  if (renameInput !== null) setInputValue(renameInput, ' 考试安排 ');
  await flush(2);
  clickByText(panel() as HTMLElement, copy.renameSave);
  await flush(6);
  check('助手对话：列表最近用过的在前，重命名后去掉首尾空白', listed === '第二段的问题|旧版的问题' && titles() === '考试安排|旧版的问题', `${listed} → ${titles()}`);

  // 删除：先确认；删掉当前这段后停在新对话
  await press(one('assistant-remove'));
  const asked = bodyText().includes(copy.removeTitle);
  clickByText(document.body, '取消');
  await flush(6);
  const kept = titles();
  await press(one('assistant-remove'));
  document.querySelector<HTMLElement>('[data-role="confirm-action"]')?.click();
  await flush(8);
  const left = titles();
  await press(one('assistant-conversations-back'));
  const index = await loadIndex(storage, 'unused', 0);
  check(
    '助手对话：删除要确认，取消不删；删掉当前这段后停在新对话',
    asked && kept === '考试安排|旧版的问题' && left === '旧版的问题' && entries().length === 0 && index.activeId === null && index.items.length === 1,
    `确认=${asked} ${kept} → ${left} 当前=${index.activeId ?? '(新对话)'}`,
  );
  view.close();

  // 改过的名称与列表读得回来；正文损坏的那段打开是空的，仍能继续用
  const broken = index.items[0]!.id;
  await storage.writeMeta(conversationKey(broken), '{ 坏');
  view = await openPanel(storage);
  await openItem('旧版的问题');
  const empty = entries().length;
  model.next(() => say('还能用'));
  await ask('再试一次');
  check(
    '助手对话：正文损坏的一段打开为空，不影响继续对话',
    empty === 0 && entries().join('|') === 'user:再试一次|assistant:还能用' && sent(model.requests.at(-1)) === 'user:再试一次',
    `条目=${empty} ${entries().join('|')}`,
  );
  view.close();

  // 连着切换两段：后一段读回来之前不能发送，免得盖掉它的存档
  const slow = await newStorage();
  await saveConversation(slow, 'a', legacy);
  await saveConversation(slow, 'b', legacy);
  await saveIndex(slow, { version: 1, activeId: null, items: ['a', 'b'].map((id) => ({ id, title: `对话 ${id}`, updatedAt: 1 })) });
  const gates = new Map<string, () => void>();
  const readMeta = slow.readMeta.bind(slow);
  slow.readMeta = async (key) => {
    if (key === conversationKey('a') || key === conversationKey('b')) await new Promise<void>((resolve) => gates.set(key, resolve));
    return readMeta(key);
  };
  const slowModel = scriptedModel();
  view = await openPanel(slow);
  await openItem('对话 a');
  await openItem('对话 b');
  gates.get(conversationKey('a'))?.();
  await flush(6);
  slowModel.next(() => say('不该发出'));
  await submit('抢先发送');
  const early = slowModel.requests.length;
  gates.get(conversationKey('b'))?.();
  await flush(10);
  const raw = JSON.parse((await readMeta(conversationKey('b'))) ?? '{}') as { entries?: Array<{ text: string }> };
  check(
    '助手对话：连着切换两段，后一段读回之前不能发送，它的存档不丢',
    early === 0 && raw.entries?.[0]?.text === '旧版的问题',
    `请求=${early} 存档=${raw.entries?.map((entry) => entry.text).join('|') ?? '(无)'}`,
  );
  view.close();

  // 第 51 段：最久没用的连正文一起删掉
  const full = await newStorage();
  const ids = Array.from({ length: 50 }, (_, order) => `c${order}`);
  for (const id of ids) await saveConversation(full, id, legacy);
  await saveIndex(full, { version: 1, activeId: null, items: ids.map((id) => ({ id, title: id, updatedAt: 1 })) });
  const fullModel = scriptedModel();
  view = await openPanel(full);
  fullModel.next(() => say('好'));
  await ask('第五十一段');
  await flush(6);
  await press(one('assistant-list'));
  check(
    '助手对话：最多 50 段，新开一段时删掉最久没用的，连正文一起',
    items().length === 50 &&
      titles().startsWith('第五十一段|c0|') &&
      (await full.readMeta(conversationKey('c49'))) === undefined &&
      (await full.readMeta(conversationKey('c48'))) !== undefined,
    `列表=${items().length} 最后=${titles().split('|').at(-1) ?? ''}`,
  );
  view.close();
}

async function rewindCases(check: Check): Promise<void> {
  const storage = await newStorage();
  const model = scriptedModel();
  const view = await openPanel(storage);
  model.next(() => say('第一答'), () => planTodo('己'), () => say('列好了'), () => say('第三答'));
  await ask('第一问');
  await ask('第二问');
  await ask('第三问');

  // 重新生成：没有已执行的操作时直接重来
  model.next(() => say('第三答改'));
  await press(one('assistant-regenerate'));
  await idle();
  check(
    '助手重新生成：只换掉最后一轮，不弹确认，历史里没有旧回答',
    entries().join('|') === 'user:第一问|assistant:第一答|user:第二问|assistant:列好了|user:第三问|assistant:第三答改' &&
      !sent(model.requests.at(-1)).includes('第三答') &&
      sent(model.requests.at(-1)).endsWith('user:第三问') &&
      statuses() === 'pending' &&
      all('assistant-regenerate').length === 1,
    entries().join('|'),
  );

  await press(one('assistant-execute'), 12);
  await waitFor(() => statuses() === 'done', 80);
  const before = entries().join('|');
  const requests = model.requests.length;

  // 改第二问：涉及已执行的操作，先确认
  await press(all('assistant-edit')[1]);
  const filled = inputBox()?.value ?? '';
  const editing = one('assistant-editing') !== null;
  await submit('第二问改');
  const asked = bodyText().includes(copy.resendTitle);
  clickByText(document.body, '取消');
  await flush(8);
  check(
    '助手修改后重发：原话填进输入框；之后有已执行的操作时先确认，取消后内容与对话都还在',
    filled === '第二问' &&
      editing &&
      asked &&
      inputBox()?.value === '第二问改' &&
      one('assistant-editing') !== null &&
      entries().join('|') === before &&
      statuses() === 'done' &&
      model.requests.length === requests,
    `填入=${filled} 确认=${asked} 输入框=${inputBox()?.value ?? '(无)'}`,
  );

  model.next(() => say('第二答改'));
  await press(one('assistant-send'));
  clickByText(document.body, copy.resendConfirm);
  await waitFor(() => entries().at(-1) === 'assistant:第二答改', 80);
  check(
    '助手修改后重发：确认后从那句话起的对话、计划与历史去掉，输入框清空',
    entries().join('|') === 'user:第一问|assistant:第一答|user:第二问改|assistant:第二答改' &&
      statuses() === '' &&
      sent(model.requests.at(-1)) === 'user:第一问|assistant:第一答|user:第二问改' &&
      !systemOf(model.requests.at(-1)).includes('己') &&
      inputBox()?.value === '' &&
      one('assistant-editing') === null,
    `${entries().join('|')} 请求=${sent(model.requests.at(-1))}`,
  );

  // 取消修改：输入框清空，之后发送接在末尾
  await press(all('assistant-edit')[0]);
  clickByText(panel() as HTMLElement, copy.editCancel);
  await flush(4);
  const cancelled = inputBox()?.value === '' && one('assistant-editing') === null;
  model.next(() => say('第四答'));
  await ask('第四问');
  check('助手取消修改：之后发送的话接在末尾，前面的对话不动', cancelled && entries().length === 6, entries().join('|'));

  // 没有已执行的操作时，修改后重发不弹确认
  model.next(() => say('从头来'));
  await press(all('assistant-edit')[0]);
  await submit('换个问题');
  await idle();
  check(
    '助手修改第一句：没有已执行的操作时直接从头开始',
    !bodyText().includes(copy.resendTitle) && entries().join('|') === 'user:换个问题|assistant:从头来' && sent(model.requests.at(-1)) === 'user:换个问题',
    entries().join('|'),
  );
  view.close();
}

async function richTextCases(check: Check): Promise<void> {
  const storage = await newStorage();
  const model = scriptedModel();
  const view = await openPanel(storage);
  model.next(() =>
    say('| 课程 | 链接 |\n| --- | --- |\n| 高数 | [资料](https://a.example/x) |\n\n见 https://b.example/y。[别点](javascript:alert(1))\n\n```\n<b>没收尾'),
  );
  await ask('给我资料');
  const reply = all('assistant-assistant').at(-1);
  const links = [...(reply?.querySelectorAll('a') ?? [])].map((anchor) => `${anchor.textContent}=${anchor.getAttribute('href')}`).join('|');
  check(
    '助手排版：表格、代码块与链接渲染成元素，非 http(s) 地址按原文显示',
    links === '资料=https://a.example/x|https://b.example/y=https://b.example/y' &&
      reply?.querySelectorAll('th').length === 2 &&
      reply.querySelectorAll('td').length === 2 &&
      reply.querySelector('pre')?.textContent === '<b>没收尾' &&
      (reply.textContent ?? '').includes('[别点](javascript:alert(1))'),
    links,
  );
  view.close();
}

/** 在当前焦点（或指定节点）上按 Esc。 */
async function pressEscape(target: Element = document.activeElement ?? document.body, init: KeyboardEventInit = {}): Promise<void> {
  target.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init }));
  await flush(6);
}

const hostButton = (role: string): HTMLElement | null => document.querySelector<HTMLElement>(`button[data-role="${role}"]`);
const reopen = (): Promise<void> => press(hostButton('reopen'), 10);
const listing = (): boolean => one('assistant-conversations') !== null;
const inputFocused = (): boolean => inputBox() !== null && document.activeElement === inputBox();

/** 让助手打开日程页，返回跳转目标。 */
async function askToNavigate(docked: boolean): Promise<{ targets: AssistantNavTarget[]; close: () => void }> {
  const targets: AssistantNavTarget[] = [];
  const model = scriptedModel();
  const view = await openPanel(await newStorage(), { docked, navigate: (target) => targets.push(target) });
  model.next(() => ({ content: '', toolCalls: [callOf('open_page', { page: 'schedule' })] }), () => say('打开了'));
  await submit('打开日程');
  await waitFor(() => targets.length > 0 && model.requests.length === 2, 80);
  await flush(6);
  return { targets, close: view.close };
}

/** 没配置 AI 时点「去设置」，返回点击次数。 */
async function clickOpenSettings(docked: boolean): Promise<{ offered: boolean; clicks: () => number; close: () => void }> {
  const storage = await newStorage();
  await writeSettings(storage, { aiBaseUrl: '', aiModel: '' });
  let clicks = 0;
  const view = await openPanel(storage, { docked, onOpenAiSettings: () => (clicks += 1) });
  const box = one('assistant-not-configured');
  const offered = box !== null && clickByText(box, copy.openAiSettings);
  await flush(6);
  return { offered, clicks: () => clicks, close: view.close };
}

async function dockedCases(check: Check): Promise<void> {
  scriptedModel();
  const view = await openPanel(await newStorage(), { docked: true });
  const dock = panel();
  check(
    '助手停靠：右侧栏不是弹窗，不遮挡页面，打开后焦点在输入框',
    dock?.tagName === 'ASIDE' &&
      dock.dataset['container'] === 'dock' &&
      dock.closest('[role="dialog"]') === null &&
      hostButton('reopen')?.closest('[aria-hidden="true"], [inert]') === null &&
      inputFocused(),
    `标签=${dock?.tagName ?? '(无)'} 形态=${dock?.dataset['container'] ?? '(无)'} 焦点=${document.activeElement?.getAttribute('data-role') ?? '(无)'}`,
  );

  // 面板内按 Esc：输入法选词不算；列表里先退回对话
  if (inputBox() !== null) setInputValue(inputBox() as HTMLTextAreaElement, '没发出的话');
  await flush(2);
  await pressEscape(inputBox() ?? undefined, { isComposing: true });
  const composingKept = panel() !== null;
  await press(one('assistant-list'));
  const listed = listing();
  const back = one('assistant-conversations-back');
  back?.focus();
  await pressEscape();
  const backToChat = panel() !== null && !listing() && inputFocused();
  await pressEscape();
  check(
    '助手停靠：面板内按 Esc 先从列表退回对话，再按才关闭；输入法选词时不关',
    composingKept && listed && backToChat && panel() === null,
    `选词后=${composingKept} 列表=${listed} 退回=${backToChat} 关闭=${panel() === null}`,
  );
  await reopen();
  check(
    '助手停靠：关闭再开，没发出的文字还在，焦点回到输入框',
    inputBox()?.value === '没发出的话' && inputFocused(),
    `文字=${inputBox()?.value ?? '(无)'}`,
  );

  // 焦点在页面上：走页面返回栈
  await press(one('assistant-list'));
  const pageListed = listing();
  hostButton('reopen')?.focus();
  await pressEscape();
  const pageBack = panel() !== null && !listing();
  hostButton('reopen')?.focus();
  await pressEscape();
  check(
    '助手停靠：焦点在面板外按 Esc 同样先退列表、再关闭',
    pageListed && pageBack && panel() === null,
    `列表=${pageListed} 退回=${pageBack} 关闭=${panel() === null}`,
  );

  await reopen();
  await press(one('assistant-close'));
  const closed = panel() === null;
  await reopen();
  await press(hostButton('resize'), 10);
  const narrow = `${panel()?.dataset['container'] ?? '(无)'}:${inputBox()?.value ?? '(无)'}`;
  await press(hostButton('resize'), 10);
  const wide = `${panel()?.dataset['container'] ?? '(无)'}:${inputBox()?.value ?? '(无)'}`;
  check(
    '助手停靠：关闭按钮可用；窗口变窄再变宽时切换形态，面板与没发出的文字保留',
    closed && narrow === 'screen:没发出的话' && wide === 'dock:没发出的话',
    `关闭=${closed} 变窄=${narrow} 变宽=${wide}`,
  );
  view.close();

  const nav = await askToNavigate(true);
  check(
    '助手停靠：助手跳转页面后面板保持打开',
    JSON.stringify(nav.targets) === '[{"kind":"page","page":"schedule"}]' && panel() !== null && entries().at(-1) === 'assistant:打开了',
    `跳转=${JSON.stringify(nav.targets)} ${entries().join('|')}`,
  );
  nav.close();

  const settings = await clickOpenSettings(true);
  check('助手停靠：点「去设置」后面板保持打开', settings.offered && settings.clicks() === 1 && panel() !== null, `点击=${settings.clicks()}`);
  settings.close();
}

async function fullScreenCases(check: Check): Promise<void> {
  scriptedModel();
  const view = await openPanel(await newStorage());
  const screen = panel();
  check(
    '助手全屏：是弹窗，焦点在面板内但不在输入框',
    screen?.getAttribute('role') === 'dialog' &&
      screen.dataset['container'] === 'screen' &&
      screen.contains(document.activeElement) &&
      inputBox() !== null &&
      !inputFocused(),
    `形态=${screen?.dataset['container'] ?? '(无)'} 焦点=${document.activeElement?.getAttribute('data-role') ?? '(无)'}`,
  );

  if (inputBox() !== null) setInputValue(inputBox() as HTMLTextAreaElement, '没发出的话');
  await flush(2);
  const first = one('assistant-bar')?.querySelector<HTMLElement>('button');
  const leading = first?.dataset['role'] === 'assistant-close';
  await press(one('assistant-close'));
  const closed = panel() === null;
  await reopen();
  check(
    '助手全屏：左上角返回按钮关闭面板，再开时没发出的文字还在',
    leading && closed && inputBox()?.value === '没发出的话',
    `首个按钮=${first?.dataset['role'] ?? '(无)'} 关闭=${closed} 文字=${inputBox()?.value ?? '(无)'}`,
  );

  await press(one('assistant-list'));
  const listed = listing();
  await pressEscape();
  const backToChat = panel() !== null && !listing() && inputBox() !== null;
  await pressEscape();
  check(
    '助手全屏：Esc 先从列表退回对话，再按才关闭',
    listed && backToChat && panel() === null,
    `列表=${listed} 退回=${backToChat} 关闭=${panel() === null}`,
  );
  view.close();

  const nav = await askToNavigate(false);
  check('助手全屏：助手跳转页面时关闭面板', nav.targets.length === 1 && panel() === null, `跳转=${JSON.stringify(nav.targets)}`);
  nav.close();

  const settings = await clickOpenSettings(false);
  check('助手全屏：点「去设置」关闭面板', settings.offered && settings.clicks() === 1 && panel() === null, `点击=${settings.clicks()}`);
  settings.close();
}

export async function runAssistantCases(check: Check): Promise<void> {
  try {
    await planCases(check);
    await interruptCases(check);
    await conversationCases(check);
    await rewindCases(check);
    await richTextCases(check);
    const uninstall = installBackHandlers();
    try {
      await dockedCases(check);
      await fullScreenCases(check);
    } finally {
      uninstall();
    }
  } finally {
    setAiClientForTests(undefined);
  }
}
