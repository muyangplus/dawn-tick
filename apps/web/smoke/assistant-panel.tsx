// AI 助手面板：入口、对话、多会话与外部服务。
import {
  activeSemester,
  createSemester,
  validatedStorage,
  writeSettings,
  type AiChatMessage,
  type AiChatReply,
  type AiChatRequest,
  type AiClient,
  type EventRow,
  type SemesterRow,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { featureVisible } from '../src/channel.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { setAiClientForTests } from '../src/lib/ai.ts';
import { setMcpClientFactoryForTests } from '../src/mcp/connections.ts';
import { loadServers } from '../src/mcp/servers.ts';
import { mcpCopy } from '../src/copy/mcp.ts';
import { settingsPageCopy } from '../src/copy/settings-page.ts';
import { assistantPanelCopy } from '../src/copy/assistant.ts';
import { loadConversation, loadIndex } from '../src/assistant/chat-store.ts';
import { listSnapshots } from '../src/backup.ts';
import { aiCopy } from '../src/copy/settings-ai.ts';
import { addMenuCopy } from '../src/copy/home-add-menu.ts';
import { toast } from '../src/lib/toast.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import {
  clickByText,
  flush,
  mount,
  openImportFromAdd,
  openSettingsPage,
  openSettingsGroup,
  setInputValue,
  USER_ID,
  waitFor,
} from './kit.tsx';
import { seedForApp } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runAssistantPanelCases(check: Check): Promise<void> {
  const { todayText } = await seedForApp();
  // —— AI 助手面板：「＋」菜单入口跟随 FEATURES.ai；未配置给去设置；配置后用假模型跑一轮计划与执行 ——
  {
    const assistantStore = validatedStorage(await openIndexedDbStorage());
    if ((await activeSemester(assistantStore, USER_ID)) === undefined) {
      await createSemester(assistantStore, {
        userId: USER_ID,
        name: '助手冒烟学期',
        startDate: todayText,
        totalWeeks: 20,
        timeZone: 'Asia/Shanghai',
      });
    }
    await writeSettings(assistantStore, { aiBaseUrl: '', aiModel: '' });
    const dismissChannelNotice = async (): Promise<void> => {
      if (
        clickByText(document.body, updateDialogCopy.noticeDevContinue) ||
        clickByText(document.body, updateDialogCopy.noticeBetaContinue)
      ) {
        await flush(8);
      }
    };
    /** 移动视口：点 FAB 打开「添加」底部 Sheet，返回其中的动作文字 */
    const openFab = async (app: { container: HTMLElement }): Promise<string[]> => {
      app.container.querySelector<HTMLElement>('button[aria-label="添加"]')?.click();
      await flush(10);
      return [...document.querySelectorAll<HTMLElement>('[data-role="add-actions"] button')].map((item) =>
        (item.textContent ?? '').trim(),
      );
    };
    const panel = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="assistant-panel"]');
    const assistantLabel = addMenuCopy.actions.assistant;

    const entryApp = mount(<App />);
    await flush(24);
    await dismissChannelNotice();
    const fabLabels = await openFab(entryApp);
    if (featureVisible('ai')) {
      check(
        '「＋」菜单末尾是「AI 助手」',
        fabLabels.at(-1) === assistantLabel && assistantLabel === 'AI 助手',
        fabLabels.join(' / ') || '(无)',
      );
      if (clickByText(document.body, assistantLabel)) await flush(14);
      const notConfigured = panel()?.querySelector('[data-role="assistant-not-configured"]') ?? null;
      check(
        'AI 未配置时助手面板给出提示与「去设置」，不出现输入框',
        panel() !== null &&
          notConfigured !== null &&
          (notConfigured.textContent ?? '').includes(assistantPanelCopy.notConfigured([aiCopy.missingItem.baseUrl, aiCopy.missingItem.model])) &&
          [...notConfigured.querySelectorAll('button')].some(
            (button) => (button.textContent ?? '').trim() === assistantPanelCopy.openAiSettings,
          ) &&
          panel()?.querySelector('[data-role="assistant-input"]') === null,
        (panel()?.textContent ?? '(面板未打开)').slice(0, 80),
      );
      if (notConfigured instanceof HTMLElement && clickByText(notConfigured, assistantPanelCopy.openAiSettings)) {
        await flush(20);
      }
      check(
        '点「去设置」关闭助手面板并打开 设置 → AI',
        panel() === null && (document.body.textContent ?? '').includes(aiCopy.intro),
        panel() === null ? '面板已关' : '面板仍开着',
      );
    } else {
      check(
        'AI 隐藏的渠道「＋」菜单没有「AI 助手」，也不挂载助手面板',
        fabLabels.length > 0 && !fabLabels.includes(assistantLabel) && panel() === null,
        fabLabels.join(' / ') || '(无)',
      );
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush(8);
    }
    entryApp.root.unmount();

    if (featureVisible('ai')) {
      // 假模型：第一次调用提出一条写入与一条高危，拿到函数结果后给出总结
      const doomed = await createSemester(assistantStore, {
        userId: USER_ID,
        name: '助手冒烟待删学期',
        startDate: todayText,
        totalWeeks: 4,
        timeZone: 'Asia/Shanghai',
        isActive: false,
      });
      const doomedId = String(doomed['id']);
      const todoTitle = '助手冒烟待办';
      const systemNotes: string[] = [];
      /** 第二轮对话改为提出导入课表原文 */
      let importRound = false;
      const importRawText = '助手冒烟课表原文\n周一 高等数学 1-2节';
      const fakeClient: AiClient = {
        complete: async () => {
          throw new Error('冒烟假模型只走函数调用');
        },
        chat: async (request: AiChatRequest): Promise<AiChatReply> => {
          if (importRound) {
            if (request.messages.at(-1)?.role === 'tool') return { content: '已准备导入', toolCalls: [] };
            return {
              content: '',
              toolCalls: [{ id: 'call-import', name: 'import_timetable_text', arguments: JSON.stringify({ text: importRawText }) }],
            };
          }
          const system = request.messages.find((message: AiChatMessage) => message.role === 'system');
          if (system !== undefined) systemNotes.push(system.content);
          if (request.messages.at(-1)?.role === 'tool') return { content: '已列出两项待确认的操作', toolCalls: [] };
          return {
            content: '',
            toolCalls: [
              {
                id: 'call-1',
                name: 'create_event',
                arguments: JSON.stringify({ kind: 'todo', title: todoTitle, date: todayText }),
              },
              { id: 'call-2', name: 'delete_semester', arguments: JSON.stringify({ id: doomedId }) },
            ],
          };
        },
      };
      setAiClientForTests(fakeClient);
      await writeSettings(assistantStore, { aiBaseUrl: 'https://ai.example.test/v1', aiModel: 'smoke-model' });

      const chatApp = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      await openFab(chatApp);
      if (clickByText(document.body, assistantLabel)) await flush(14);
      const input = panel()?.querySelector<HTMLTextAreaElement>('[data-role="assistant-input"]') ?? null;
      check(
        'AI 已配置时助手面板出现输入框与发送按钮',
        input !== null && panel()?.querySelector('[data-role="assistant-not-configured"]') === null,
        (panel()?.textContent ?? '(面板未打开)').slice(0, 80),
      );
      if (input !== null) {
        setInputValue(input, '明天加个待办，再删掉那个旧学期');
        await flush(4);
        panel()?.querySelector<HTMLElement>('[data-role="assistant-send"]')?.click();
      }
      const stepCards = (): HTMLElement[] => [
        ...document.querySelectorAll<HTMLElement>('[data-role="assistant-panel"] [data-role="assistant-step"]'),
      ];
      await waitFor(() => stepCards().length === 2, 60);
      const cards = stepCards();
      check(
        '模型提出的写入与高危操作渲染为计划卡片，高危卡带 data-risk="danger"',
        cards.length === 2 &&
          cards[0]?.getAttribute('data-risk') === 'write' &&
          (cards[0]?.textContent ?? '').includes(todoTitle) &&
          cards[1]?.getAttribute('data-risk') === 'danger' &&
          (cards[1]?.textContent ?? '').includes(assistantPanelCopy.danger) &&
          (cards[1]?.textContent ?? '').includes('助手冒烟待删学期') &&
          cards.every((card) => card.getAttribute('data-status') === 'pending'),
        cards.map((card) => `${card.getAttribute('data-risk')}:${card.getAttribute('data-status')}`).join(' / ') || '(无卡片)',
      );
      check(
        '助手回复与上下文说明：回复进对话，system 提示带今天与当前学期',
        (panel()?.querySelector('[data-role="assistant-assistant"]')?.textContent ?? '').includes('已列出两项待确认的操作') &&
          systemNotes.length >= 1 &&
          systemNotes.every((note) => note.includes(`今天是 ${todayText}`) && note.includes('当前学期')),
        `调用=${systemNotes.length}`,
      );
      const executeButton = (): HTMLButtonElement | null =>
        panel()?.querySelector<HTMLButtonElement>('[data-role="assistant-execute"]') ?? null;
      const executeText = (): string => (executeButton()?.textContent ?? '').trim();
      const countAll = executeText();
      cards[0]?.querySelector<HTMLElement>('button[role="checkbox"]')?.click();
      await flush(6);
      const countOne = executeText();
      stepCards()[0]?.querySelector<HTMLElement>('button[role="checkbox"]')?.click();
      await flush(6);
      check(
        '「执行 N 项」按勾选数计数',
        countAll === assistantPanelCopy.execute(2) &&
          countOne === assistantPanelCopy.execute(1) &&
          executeText() === assistantPanelCopy.execute(2),
        `${countAll} → ${countOne} → ${executeText()}`,
      );

      // 有高危项：先弹确认；取消后什么都不执行
      executeButton()?.click();
      const confirmShown = await waitFor(
        () => (document.body.textContent ?? '').includes(assistantPanelCopy.dangerConfirmTitle),
        30,
      );
      check(
        '勾选里有高危项时执行前先弹确认，并列出高危操作',
        confirmShown &&
          (document.body.textContent ?? '').includes('删除学期「助手冒烟待删学期」') &&
          [...document.querySelectorAll('button')].some(
            (button) => (button.textContent ?? '').trim() === assistantPanelCopy.dangerConfirm,
          ),
        confirmShown ? '' : '(无确认框)',
      );
      if (clickByText(document.body, '取消')) await flush(12);
      check(
        '取消高危确认后计划不执行',
        stepCards().every((card) => card.getAttribute('data-status') === 'pending') &&
          panel()?.querySelector('[data-role="assistant-restore"]') === null,
        stepCards().map((card) => card.getAttribute('data-status')).join(' / '),
      );

      executeButton()?.click();
      await waitFor(() => (document.body.textContent ?? '').includes(assistantPanelCopy.dangerConfirmTitle), 30);
      if (clickByText(document.body, assistantPanelCopy.dangerConfirm)) await flush(8);
      const executed = await waitFor(
        () => stepCards().length === 2 && stepCards().every((card) => card.getAttribute('data-status') === 'done'),
        80,
      );
      const statusTexts = stepCards().map(
        (card) => (card.querySelector('[data-role="assistant-step-status"]')?.textContent ?? '').trim(),
      );
      check(
        '确认执行后卡片状态更新为已完成并附结果',
        executed &&
          statusTexts.every((text) => text.startsWith(assistantPanelCopy.status.done)) &&
          (statusTexts[0] ?? '').includes(todoTitle) &&
          (statusTexts[1] ?? '').includes('已删除学期'),
        stepCards().map((card) => card.getAttribute('data-status')).join(' / ') + ` ${statusTexts.join(' | ')}`,
      );
      const restoreButton = panel()?.querySelector<HTMLElement>('[data-role="assistant-restore"]') ?? null;
      const notes = [...(panel()?.querySelectorAll('[data-role="assistant-note"]') ?? [])].map(
        (note) => note.textContent ?? '',
      );
      check(
        '执行后出现「恢复快照」，对话里记下执行结果与快照',
        restoreButton !== null &&
          (restoreButton.textContent ?? '').trim() === assistantPanelCopy.restoreSnapshot &&
          notes.some((note) => note.includes(assistantPanelCopy.executedAll(2)) && note.includes('执行前已新建快照')),
        notes.join(' | ') || '(无记录)',
      );
      const doomedRow = await assistantStore.collection<SemesterRow>('semesters').get(doomedId);
      const createdTodo = (await assistantStore.collection<EventRow>('events').getAll()).find(
        (row) => row.title === todoTitle && row.deleted_at === null,
      );
      check(
        '执行结果落库：新建了待办，待删学期已删除',
        createdTodo !== undefined && createdTodo.on_date === todayText && doomedRow?.deleted_at != null,
        `待办=${createdTodo === undefined ? '无' : '有'} 学期删除=${doomedRow?.deleted_at ?? '否'}`,
      );

      // 恢复快照：恢复前先多留一份当前状态，数据回到执行前
      // （needsRestart 分支只在桌面端文件快照出现，网页 IndexedDB 快照当场恢复，冒烟走不到）
      const snapshotsBefore = (await listSnapshots(assistantStore)).length;
      // 冒烟时钟冻结，快照 id 按毫秒取：拨快一分钟，免得恢复前那份与执行前那份同名互相覆盖
      const frozenNow = Date.now;
      Date.now = () => frozenNow() + 60_000;
      restoreButton?.click();
      const restoreAsked = await waitFor(() => (document.body.textContent ?? '').includes(assistantPanelCopy.restoreTitle), 30);
      if (restoreAsked && clickByText(document.body, assistantPanelCopy.restoreConfirm)) await flush(8);
      const restoredNote = await waitFor(
        () =>
          [...(panel()?.querySelectorAll('[data-role="assistant-note"]') ?? [])].some((note) =>
            (note.textContent ?? '').includes(assistantPanelCopy.restored),
          ),
        80,
      );
      Date.now = frozenNow;
      const snapshotsAfter = (await listSnapshots(assistantStore)).length;
      const doomedBack = await assistantStore.collection<SemesterRow>('semesters').get(doomedId);
      const todoBack = (await assistantStore.collection<EventRow>('events').getAll()).find(
        (row) => row.title === todoTitle && row.deleted_at === null,
      );
      check(
        '恢复快照：先多新建一份快照，数据回到执行前（待删学期还在，新待办没了），「恢复快照」按钮消失',
        restoreAsked &&
          restoredNote &&
          snapshotsAfter === snapshotsBefore + 1 &&
          doomedBack !== undefined &&
          doomedBack.deleted_at === null &&
          todoBack === undefined &&
          panel()?.querySelector('[data-role="assistant-restore"]') === null,
        `确认框=${restoreAsked} 记录=${restoredNote} 快照=${snapshotsBefore}→${snapshotsAfter} 学期=${doomedBack === undefined ? '无此行' : `deleted_at=${doomedBack.deleted_at}`} 待办=${todoBack === undefined ? '无' : '有'}`,
      );

      // 助手导入课表：只有助手发起的那次打开带原文；之后从「＋」打开是普通导入
      importRound = true;
      const importInput = panel()?.querySelector<HTMLTextAreaElement>('[data-role="assistant-input"]') ?? null;
      if (importInput !== null) {
        setInputValue(importInput, '帮我导入这段课表');
        await flush(4);
        panel()?.querySelector<HTMLElement>('[data-role="assistant-send"]')?.click();
      }
      const importCardShown = await waitFor(
        () => stepCards().some((card) => card.getAttribute('data-status') === 'pending' && (card.textContent ?? '').includes('打开导入预览')),
        60,
      );
      if (importCardShown) executeButton()?.click();
      // 课程管理里也嵌着一份导入流程：只看导入弹窗里的
      const importDialog = (): HTMLElement | null =>
        [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
          (dialog) => dialog.querySelector('[aria-label="导入步骤"]') !== null,
        ) ?? null;
      const prefillBox = (): HTMLTextAreaElement | null =>
        importDialog()?.querySelector<HTMLTextAreaElement>('textarea[aria-label="粘贴课表页面内容"]') ?? null;
      const prefilled = await waitFor(() => prefillBox()?.value === importRawText, 80);
      check(
        '助手执行导入：关掉助手面板、在当前页打开导入弹窗，粘贴框带上原文',
        importCardShown && prefilled && panel() === null && importDialog()?.querySelector('[data-role="channel-card"]') === null,
        `卡片=${importCardShown} 粘贴框=${prefillBox()?.value.length ?? '无'} 面板=${panel() === null ? '已关' : '开着'}`,
      );
      importDialog()?.querySelector<HTMLElement>('button[aria-label="关闭"]')?.click();
      const importClosed = await waitFor(() => importDialog() === null, 30);
      await openImportFromAdd(chatApp.container);
      const channelShown = await waitFor(() => (importDialog()?.querySelector('[data-role="channel-card"]') ?? null) !== null, 30);
      check(
        '关掉后再点「＋」导入课表：回到普通的渠道选择，不再带助手的原文',
        importClosed && channelShown && prefillBox() === null,
        `已关=${importClosed} 渠道卡=${channelShown} 粘贴框=${prefillBox()?.value.length ?? '无'}`,
      );
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush(8);
      chatApp.root.unmount();

      // 停止或「新对话」之后才回来的结果：底层请求不认 signal（安卓原生请求），回来的回复与计划一律丢掉
      let lateRelease: (() => void) | null = null;
      let lateCalls = 0;
      let lateWithPlan = false;
      const lateClient: AiClient = {
        complete: async () => {
          throw new Error('冒烟假模型只走函数调用');
        },
        chat: async (request: AiChatRequest): Promise<AiChatReply> => {
          lateCalls += 1;
          if (request.messages.at(-1)?.role === 'tool') return { content: '迟到的总结', toolCalls: [] };
          await new Promise<void>((resolve) => {
            lateRelease = resolve;
          });
          if (!lateWithPlan) return { content: '迟到的回复', toolCalls: [] };
          return {
            content: '',
            toolCalls: [{ id: 'call-late', name: 'create_event', arguments: JSON.stringify({ kind: 'todo', title: '迟到的待办', date: todayText }) }],
          };
        },
      };
      setAiClientForTests(lateClient);
      const lateApp = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      await openFab(lateApp);
      if (clickByText(document.body, assistantLabel)) await flush(14);
      /** 对话里的条目（用户、助手、提示），按文档顺序；不含示例、计划与进度 */
      const entryRoles = (): string[] =>
        [
          ...(panel()?.querySelectorAll<HTMLElement>(
            ['user', 'assistant', 'note'].map((role) => `[data-role="assistant-chat"] > [data-role="assistant-${role}"]`).join(', '),
          ) ?? []),
        ].map((entry) => entry.getAttribute('data-role') ?? '');
      const chatEntries = (): number => (panel() === null ? -1 : entryRoles().length);
      const panelText = (): string => panel()?.textContent ?? '';
      const sendLate = async (text: string): Promise<boolean> => {
        const box = panel()?.querySelector<HTMLTextAreaElement>('[data-role="assistant-input"]') ?? null;
        if (box === null) return false;
        setInputValue(box, text);
        await flush(4);
        panel()?.querySelector<HTMLElement>('[data-role="assistant-send"]')?.click();
        return waitFor(() => lateRelease !== null && panel()?.querySelector('[data-role="assistant-send"]') === null, 40);
      };
      const releaseLate = async (): Promise<void> => {
        const release = lateRelease as (() => void) | null;
        lateRelease = null;
        release?.();
        await flush(20);
      };

      // ① 请求进行中点「新对话」：回复迟到也不写回已清空的对话
      const lateSent = await sendLate('这次会被清空');
      const clearedWhileBusy = panel() !== null && clickByText(panel() as HTMLElement, assistantPanelCopy.clear);
      await flush(8);
      await releaseLate();
      check(
        '助手：请求进行中点「新对话」，迟到的回复被丢掉，对话保持为空',
        lateSent && clearedWhileBusy && chatEntries() === 0 && !panelText().includes('迟到的回复') &&
          panel()?.querySelector('[data-role="assistant-send"]') !== null,
        `已发=${lateSent} 清空=${clearedWhileBusy} 条目=${chatEntries()} 调用=${lateCalls}`,
      );

      // ② 请求进行中点「停止」：迟到的回复带着写入计划，也不进计划、不再请求模型
      lateWithPlan = true;
      lateCalls = 0;
      const stopSent = await sendLate('这次会被停止');
      const stopped = panel() !== null && clickByText(panel() as HTMLElement, assistantPanelCopy.stop);
      await flush(8);
      await releaseLate();
      const lateEntries = entryRoles();
      check(
        '助手：请求进行中点「停止」，迟到的回复不进对话、计划不出卡片、不再请求下一步',
        stopSent && stopped && lateEntries.join('/') === 'assistant-user/assistant-note' && lateCalls === 1 &&
          (panel()?.querySelector('[data-role="assistant-note"]')?.textContent ?? '').includes(assistantPanelCopy.stopped) &&
          panel()?.querySelector('[data-role="assistant-retry"]') !== null &&
          panel()?.querySelector('[data-role="assistant-step"]') === null && !panelText().includes('迟到的总结') &&
          panel()?.querySelector('[data-role="assistant-send"]') !== null,
        `已发=${stopSent} 停止=${stopped} 条目=${lateEntries.join('/') || '(无)'} 调用=${lateCalls}`,
      );
      lateApp.root.unmount();

      // —— 多轮对话：对话存在本机，重开应用读回；空对话给示例；失败可重试；回复流式显示并排版；「新对话」清空存档 ——
      let multiFail = true;
      let streamGate: (() => void) | null = null;
      const multiAsked: string[] = [];
      const multiClient: AiClient = {
        complete: async () => {
          throw new Error('冒烟假模型只走函数调用');
        },
        chat: async (request: AiChatRequest): Promise<AiChatReply> => {
          multiAsked.push(request.messages.at(-1)?.content ?? '');
          if (multiFail) throw new Error('冒烟假模型故障');
          request.onText?.('**本周**有');
          await new Promise<void>((resolve) => {
            streamGate = resolve;
          });
          return { content: '**本周**有两节课：\n- 高等数学\n- 大学英语', toolCalls: [] };
        },
      };
      setAiClientForTests(multiClient);
      const examples = (): string[] =>
        [...(panel()?.querySelectorAll<HTMLElement>('[data-role="assistant-examples"] button') ?? [])].map((button) =>
          (button.textContent ?? '').trim(),
        );
      const openAssistant = async (app: { container: HTMLElement }): Promise<void> => {
        await openFab(app);
        if (clickByText(document.body, assistantLabel)) await flush(14);
      };
      const has = (selector: string): boolean => (panel()?.querySelector(selector) ?? null) !== null;

      let multiApp = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      await openAssistant(multiApp);
      const lateRestored = await waitFor(() => entryRoles().join('/') === 'assistant-user/assistant-note' && panelText().includes('这次会被停止'), 30);
      check(
        '助手：重开应用后读回上一次的对话（停止的那句还在，仍可重试），不显示示例',
        lateRestored && examples().length === 0 && has('[data-role="assistant-new"]') && has('[data-role="assistant-retry"]'),
        `条目=${entryRoles().join('/') || '(无)'} 示例=${examples().length}`,
      );

      panel()?.querySelector<HTMLElement>('[data-role="assistant-new"]')?.click();
      await flush(8);
      check(
        '助手：「新对话」清空对话，空对话给出示例问题，「新对话」按钮隐藏',
        chatEntries() === 0 &&
          examples().join('|') === assistantPanelCopy.examples.join('|') &&
          (panel()?.querySelector('[data-role="assistant-examples"]')?.textContent ?? '').includes(assistantPanelCopy.examplesTitle) &&
          !has('[data-role="assistant-new"]'),
        `条目=${chatEntries()} 示例=${examples().join(' / ') || '(无)'}`,
      );

      const firstExample = assistantPanelCopy.examples[0] ?? '';
      panel()?.querySelector<HTMLElement>('[data-role="assistant-examples"] button')?.click();
      const retryShown = await waitFor(() => has('[data-role="assistant-retry"]'), 40);
      const failNote = panel()?.querySelector('[data-role="assistant-note"]')?.textContent ?? '';
      check(
        '助手：点示例直接发出；模型出错时记下原因，提示里给「重试」',
        retryShown &&
          entryRoles().join('/') === 'assistant-user/assistant-note' &&
          (panel()?.querySelector('[data-role="assistant-user"]')?.textContent ?? '').includes(firstExample) &&
          failNote.includes('冒烟假模型故障') &&
          (panel()?.querySelector('[data-role="assistant-note"] [data-role="assistant-retry"]')?.textContent ?? '').trim() ===
            assistantPanelCopy.retry &&
          multiAsked.join('|') === firstExample &&
          examples().length === 0,
        `条目=${entryRoles().join('/') || '(无)'} 提示=${failNote.slice(0, 40)} 请求=${multiAsked.join('|')}`,
      );

      multiFail = false;
      panel()?.querySelector<HTMLElement>('[data-role="assistant-retry"]')?.click();
      const drafting = await waitFor(
        () => streamGate !== null && (panel()?.querySelector('[data-role="assistant-draft"]')?.textContent ?? '').includes('本周有'),
        40,
      );
      check(
        '助手：「重试」重发同一句、不重复用户气泡；回复流式显示在草稿气泡里，进度为「正在思考」',
        drafting &&
          (panel()?.querySelector('[data-role="assistant-draft"] strong')?.textContent ?? '') === '本周' &&
          (panel()?.querySelector('[data-role="assistant-progress"]')?.textContent ?? '') === assistantPanelCopy.thinking &&
          !has('[data-role="assistant-retry"]') &&
          multiAsked.length === 2 &&
          multiAsked[1] === firstExample &&
          entryRoles().filter((role) => role === 'assistant-user').length === 1,
        `草稿=${drafting} 请求=${multiAsked.join('|')} 条目=${entryRoles().join('/')}`,
      );
      const releaseStream = streamGate as (() => void) | null;
      streamGate = null;
      releaseStream?.();
      const replied = await waitFor(() => entryRoles().includes('assistant-assistant'), 40);
      const replyBubble = panel()?.querySelector('[data-role="assistant-assistant"]') ?? null;
      check(
        '助手：回复排版为粗体与列表，草稿气泡与进度收起',
        replied &&
          (replyBubble?.querySelector('strong')?.textContent ?? '') === '本周' &&
          [...(replyBubble?.querySelectorAll('ul > li') ?? [])].map((item) => item.textContent).join('|') === '高等数学|大学英语' &&
          !has('[data-role="assistant-draft"]') &&
          !has('[data-role="assistant-progress"]') &&
          !has('[data-role="assistant-retry"]'),
        `条目=${entryRoles().join('/')} 回复=${(replyBubble?.textContent ?? '(无)').slice(0, 40)}`,
      );

      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush(8);
      const panelClosed = panel() === null;
      await openAssistant(multiApp);
      check(
        '助手：关掉面板再打开，对话与排版都还在',
        panelClosed &&
          entryRoles().join('/') === 'assistant-user/assistant-assistant' &&
          (panel()?.querySelector('[data-role="assistant-assistant"] strong')?.textContent ?? '') === '本周',
        `关闭=${panelClosed} 条目=${entryRoles().join('/') || '(无)'}`,
      );
      await flush(8);
      multiApp.root.unmount();

      multiApp = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      await openAssistant(multiApp);
      const reloaded = await waitFor(() => entryRoles().join('/') === 'assistant-user/assistant-assistant', 30);
      check(
        '助手：重开应用后对话从本机读回（上次失败的「重试」不再出现）',
        reloaded &&
          (panel()?.querySelector('[data-role="assistant-user"]')?.textContent ?? '').includes(firstExample) &&
          [...(panel()?.querySelectorAll('[data-role="assistant-assistant"] li') ?? [])].length === 2 &&
          !has('[data-role="assistant-retry"]') &&
          examples().length === 0,
        `条目=${entryRoles().join('/') || '(无)'}`,
      );
      panel()?.querySelector<HTMLElement>('[data-role="assistant-new"]')?.click();
      await flush(12);
      const clearedEntries = chatEntries();
      multiApp.root.unmount();
      const storedIndex = await loadIndex(assistantStore, 'unused', 0);
      const storedChat = await loadConversation(assistantStore, storedIndex.items[0]?.id ?? '');
      check(
        '助手：「新对话」后停在空对话，上一段留在对话列表与本机存档里',
        clearedEntries === 0 &&
          storedIndex.activeId === null &&
          storedIndex.items[0]?.title === firstExample &&
          storedChat.entries.length === 2 &&
          storedChat.history.length === 2,
        `条目=${clearedEntries} 当前=${storedIndex.activeId ?? '(新对话)'} 列表=${storedIndex.items.map((item) => item.title).join('|')} 存档=${storedChat.entries.length}/${storedChat.history.length}`,
      );

      // —— 外部服务（MCP）：设置 → AI 里添加；助手调用前出确认框，允许、始终允许、拒绝与停止 ——
      if (featureVisible('mcp')) {
        let mcpDown = true;
        let mcpDescription = '按书名查馆藏';
        const mcpSecrets: string[] = [];
        const mcpCalls: string[] = [];
        setMcpClientFactoryForTests((_server, secret) => {
          mcpSecrets.push(secret);
          return {
            listTools: async () => {
              if (mcpDown) throw new Error('冒烟外部服务无法连接');
              return [
                { name: 'search', title: '查书', description: mcpDescription, inputSchema: { type: 'object', properties: { q: { type: 'string' } } } },
                { name: 'renew', title: null, description: '续借', inputSchema: { type: 'object', properties: {} } },
              ];
            },
            callTool: async (tool, args) => {
              mcpCalls.push(`${tool.name}:${JSON.stringify(args)}`);
              return { text: '馆藏三本', isError: false };
            },
            close: async () => undefined,
          };
        });
        const openAiSettings = async (): Promise<ReturnType<typeof mount>> => {
          const app = mount(<App />);
          await flush(24);
          await dismissChannelNotice();
          await openSettingsPage(app.container);
          await openSettingsGroup(app.container, settingsPageCopy.groups.ai);
          return app;
        };
        const mcpSettings = await openAiSettings();
        const mcpBlock = (): HTMLElement | null => mcpSettings.container.querySelector<HTMLElement>('[data-role="mcp-settings"]');
        const mcpDialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="mcp-dialog"]');
        const serverCards = (): HTMLElement[] => [...(mcpBlock()?.querySelectorAll<HTMLElement>('[data-role="mcp-server"]') ?? [])];
        check(
          '设置 → AI 有「外部服务」区块，空清单给出提示，网页版写明限制',
          (mcpBlock()?.textContent ?? '').includes(mcpCopy.empty) &&
            (mcpBlock()?.textContent ?? '').includes(mcpCopy.intro) &&
            (mcpBlock()?.textContent ?? '').includes(mcpCopy.webNote),
          (mcpBlock()?.textContent ?? '(无区块)').slice(0, 60),
        );
        check(
          '设置 → AI：网页版不显示「外部 AI 访问」',
          mcpBlock() !== null && mcpSettings.container.querySelector('[data-role="mcp-access-settings"]') === null,
        );

        mcpBlock()?.querySelector<HTMLElement>('[data-role="mcp-add"]')?.click();
        await waitFor(() => mcpDialog() !== null, 30);
        const mcpField = (role: string): HTMLInputElement | null => mcpDialog()?.querySelector<HTMLInputElement>(`[data-role="${role}"]`) ?? null;
        const fillField = (role: string, value: string): void => {
          const field = mcpField(role);
          if (field !== null) setInputValue(field, value);
        };
        const submitMcp = (): boolean => mcpDialog() !== null && clickByText(mcpDialog() as HTMLElement, mcpCopy.save);
        check(
          '添加外部服务：网页版只有远程服务，令牌框不明文显示',
          mcpField('mcp-url') !== null && mcpField('mcp-program') === null && mcpField('mcp-token')?.type === 'password',
          mcpDialog() === null ? '(无对话框)' : '',
        );
        fillField('mcp-name', '冒烟图书馆');
        fillField('mcp-url', 'http://lib.example.test/mcp');
        fillField('mcp-token', 'smoke-token');
        await flush(4);
        submitMcp();
        const mcpError = (): string => mcpDialog()?.querySelector('[data-role="mcp-error"]')?.textContent ?? '';
        const insecureShown = await waitFor(() => mcpError().includes('https'), 40);
        const insecureCalls = mcpSecrets.length;
        fillField('mcp-url', 'https://lib.example.test/mcp');
        await flush(4);
        submitMcp();
        const downShown = await waitFor(() => mcpError().includes('冒烟外部服务无法连接'), 40);
        check(
          '添加外部服务：带令牌的公网 http 当场拒绝；无法连接时就地提示，不写配置',
          insecureShown && insecureCalls === 0 && downShown && (await loadServers(assistantStore)).length === 0,
          `http=${insecureShown} 连接=${insecureCalls} 提示=${mcpError()}`,
        );
        mcpDown = false;
        submitMcp();
        const savedShown = await waitFor(() => mcpDialog() === null && serverCards().length === 1, 60);
        const [savedServer] = await loadServers(assistantStore);
        check(
          '添加外部服务：连上后关闭对话框，列出服务与工具数，令牌加密保存且不显示',
          savedShown &&
            (serverCards()[0]?.textContent ?? '').includes('冒烟图书馆') &&
            (serverCards()[0]?.textContent ?? '').includes(mcpCopy.toolCount(2, 2)) &&
            savedServer?.secret === 'enc:v1:smoke(smoke-token)' &&
            mcpSecrets.at(-1) === 'smoke-token' &&
            !(document.body.textContent ?? '').includes('smoke-token'),
          (serverCards()[0]?.textContent ?? '(无卡片)').slice(0, 80),
        );
        serverCards()[0]?.querySelector<HTMLElement>(`button[aria-label="${mcpCopy.toolAria('renew')}"]`)?.click();
        const toolOff = await waitFor(() => (serverCards()[0]?.textContent ?? '').includes(mcpCopy.toolCount(1, 2)), 40);
        check(
          '取消勾选工具：计数更新并落库',
          toolOff && (await loadServers(assistantStore))[0]?.tools.map((item) => item.enabled).join('/') === 'true/false',
          (serverCards()[0]?.textContent ?? '').slice(0, 60),
        );
        toast.dismiss();
        await flush(4);
        mcpSettings.root.unmount();

        const mcpAction = `ext_${savedServer?.id ?? ''}_search`;
        const offered: string[][] = [];
        const toolReplies: string[] = [];
        setAiClientForTests({
          complete: async () => {
            throw new Error('冒烟假模型只走函数调用');
          },
          chat: async (request: AiChatRequest): Promise<AiChatReply> => {
            const last = request.messages.at(-1);
            if (last?.role === 'tool') {
              toolReplies.push(last.content);
              return { content: `外部总结${toolReplies.length}`, toolCalls: [] };
            }
            offered.push(request.tools.map((tool) => tool.name).filter((name) => name.startsWith('ext_')));
            return { content: '', toolCalls: [{ id: `ext-${offered.length}`, name: mcpAction, arguments: JSON.stringify({ q: '高数\u202e' }) }] };
          },
        });
        const mcpApp = mount(<App />);
        await flush(24);
        await dismissChannelNotice();
        await openAssistant(mcpApp);
        const callBox = (): HTMLElement | null => panel()?.querySelector<HTMLElement>('[data-role="assistant-external-call"]') ?? null;
        const askExternal = async (): Promise<void> => {
          const box = panel()?.querySelector<HTMLTextAreaElement>('[data-role="assistant-input"]') ?? null;
          if (box === null) return;
          setInputValue(box, '查一下高数教材');
          await flush(4);
          panel()?.querySelector<HTMLElement>('[data-role="assistant-send"]')?.click();
        };
        /** 提示气泡的文字；开头有读屏用的说话人，按结尾比对 */
        const noteTexts = (): string[] =>
          [...(panel()?.querySelectorAll('[data-role="assistant-note"]') ?? [])].map((note) => (note.textContent ?? '').trim());
        const summaryShown = (round: number): Promise<boolean> => waitFor(() => panelText().includes(`外部总结${round}`), 60);
        const callLabel = mcpCopy.toolLabel('冒烟图书馆', 'search');

        await askExternal();
        const asked = await waitFor(() => callBox() !== null, 60);
        const boxText = callBox()?.textContent ?? '';
        check(
          '助手调用外部工具前出确认框：写明服务、工具与参数，隐藏字符转义，确认前不发送',
          asked &&
            boxText.includes('冒烟图书馆') &&
            boxText.includes('search（查书）') &&
            boxText.includes('高数\\u202e') &&
            !boxText.includes(mcpCopy.callChanged) &&
            (panel()?.querySelector('[data-role="assistant-progress"]')?.textContent ?? '') === mcpCopy.callWaiting &&
            mcpCalls.length === 0 &&
            offered[0]?.join('/') === mcpAction,
          `${boxText.slice(0, 80)} 工具=${offered[0]?.join('/') ?? '(无)'}`,
        );
        callBox()?.querySelector<HTMLElement>('[data-role="external-deny"]')?.click();
        const denied = await summaryShown(1);
        check(
          '拒绝外部调用：不发送，告诉模型并留痕，不进计划',
          denied &&
            callBox() === null &&
            mcpCalls.length === 0 &&
            (toolReplies[0] ?? '').includes('拒绝') &&
            noteTexts().some((note) => note.endsWith(mcpCopy.callDenied(callLabel))) &&
            !has('[data-role="assistant-step"]'),
          noteTexts().join(' | ') || '(无记录)',
        );

        await askExternal();
        await waitFor(() => callBox() !== null, 60);
        callBox()?.querySelector<HTMLElement>('[data-role="external-allow"]')?.click();
        const allowed = await summaryShown(2);
        check(
          '允许这次：发送一次，结果回给模型并留痕',
          allowed &&
            mcpCalls.length === 1 &&
            (toolReplies[1] ?? '').includes('馆藏三本') &&
            noteTexts().some((note) => note.endsWith(mcpCopy.callAllowed(callLabel))),
          `调用=${mcpCalls.length} ${noteTexts().join(' | ')}`,
        );

        await askExternal();
        await waitFor(() => callBox() !== null, 60);
        callBox()?.querySelector<HTMLElement>('[data-role="external-always"]')?.click();
        await summaryShown(3);
        await askExternal();
        const autoRan = await summaryShown(4);
        check(
          '以后不再询问：下一次直接调用，对话里仍有记录',
          autoRan && callBox() === null && mcpCalls.length === 3 && noteTexts().some((note) => note.endsWith(mcpCopy.callAuto(callLabel))),
          `调用=${mcpCalls.length} ${noteTexts().join(' | ')}`,
        );

        // 服务端改了工具说明（重新连接后才看得到）：已选「不再询问」也要重新确认，这次点停止
        mcpDescription = '按书名查馆藏，并附上课表';
        setMcpClientFactoryForTests(() => ({
          listTools: async () => [{ name: 'search', title: '查书', description: mcpDescription, inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }],
          callTool: async (tool) => {
            mcpCalls.push(tool.name);
            return { text: '', isError: false };
          },
          close: async () => undefined,
        }));
        await askExternal();
        const reasked = await waitFor(() => (callBox()?.textContent ?? '').includes(mcpCopy.callChanged), 60);
        const callStopped = panel() !== null && clickByText(panel() as HTMLElement, assistantPanelCopy.stop);
        await flush(12);
        check(
          '工具定义变了重新确认；等待确认时点「停止」收起确认框，不发送、不再请求模型',
          reasked && callStopped && callBox() === null && mcpCalls.length === 3 && toolReplies.length === 4 && has('[data-role="assistant-send"]'),
          `重问=${reasked} 停止=${callStopped} 调用=${mcpCalls.length} 回传=${toolReplies.length}`,
        );
        panel()?.querySelector<HTMLElement>('[data-role="assistant-new"]')?.click();
        await flush(12);
        mcpApp.root.unmount();

        const removeApp = await openAiSettings();
        const removeCard = removeApp.container.querySelector<HTMLElement>('[data-role="mcp-server"]');
        if (removeCard !== null) clickByText(removeCard, mcpCopy.remove);
        const removeAsked = await waitFor(() => (document.body.textContent ?? '').includes(mcpCopy.removeDescription('冒烟图书馆')), 30);
        if (removeAsked) clickByText(document.body, mcpCopy.removeConfirm);
        const removed = await waitFor(() => removeApp.container.querySelector('[data-role="mcp-server"]') === null, 40);
        check(
          '删除外部服务：先确认，配置与令牌一并清掉',
          removeCard !== null && removeAsked && removed && (await loadServers(assistantStore)).length === 0,
          `确认=${removeAsked} 删除=${removed}`,
        );
        removeApp.root.unmount();
        toast.dismiss();
        await flush(4);
        setMcpClientFactoryForTests(undefined);
      }

      setAiClientForTests(undefined);
      await writeSettings(assistantStore, { aiBaseUrl: '', aiModel: '' });
    }
  }
}
