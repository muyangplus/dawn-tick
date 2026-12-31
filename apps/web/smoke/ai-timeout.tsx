// 导入预填与 AI 请求超时。
import { activeSemester, validatedStorage, readSettings, type AiClient } from '@dawn-tick/core';
import { featureVisible } from '../src/channel.ts';
import { setAiClientForTests } from '../src/lib/ai.ts';
import { aiCopy } from '../src/copy/settings-ai.ts';
import { ImportFlow } from '../src/screens/import/import-flow-view.tsx';
import { BUSY_TIMEOUT_MS, busySnapshot } from '../src/lib/busy.ts';
import { AiCard } from '../src/screens/settings/ai-card.tsx';
import { installBackHandlers } from '../src/lib/back-dispatch.ts';
import { AiEventDialog } from '../src/screens/todo-form/ai-event-dialog.tsx';
import { toast } from '../src/lib/toast.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { clickByText, flush, mount, PAGE_SAMPLE, setInputValue, USER_ID, waitFor } from './kit.tsx';
import { seedForApp } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runAiTimeoutCases(check: Check): Promise<void> {
  await seedForApp();
  // —— 导入预填：initialText 直接进「网页文本」一步，粘贴框带上原文 ——
  {
    const prefillStore = validatedStorage(await openIndexedDbStorage());
    const prefillSemester = await activeSemester(prefillStore, USER_ID);
    const prefillText = PAGE_SAMPLE;
    const prefillApp = mount(
      <ImportFlow
        storage={prefillStore}
        semesterId={prefillSemester === undefined ? '' : String(prefillSemester['id'])}
        initialText={prefillText}
        onDone={() => {}}
        onClose={() => {}}
      />,
    );
    await flush(16);
    const prefillBox = prefillApp.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="粘贴课表页面内容"]');
    check(
      '导入流程带 initialText 打开：直接停在网页文本一步，粘贴框已填好原文',
      prefillBox !== null &&
        prefillBox.value === prefillText &&
        prefillApp.container.querySelector('[data-role="channel-card"]') === null,
      prefillBox === null ? '(无粘贴框)' : `长度=${prefillBox.value.length}`,
    );
    prefillApp.root.unmount();
  }

  // —— AI 请求超时：蒙版超时后中止 signal，识别、测试连接与生成都就地给出超时提示 ——
  // 默认超时 60 秒：只把 busy 的那一个计时器缩短；假模型不理会 signal（安卓原生请求就是这样），一直挂着
  {
    const timeoutStore = validatedStorage(await openIndexedDbStorage());
    const timeoutSemester = await activeSemester(timeoutStore, USER_ID);
    const timeoutSemesterId = timeoutSemester === undefined ? '' : String(timeoutSemester['id']);
    const hangingSignals: Array<AbortSignal | undefined> = [];
    const hangingClient: AiClient = {
      complete: (request) => {
        hangingSignals.push(request.signal);
        return new Promise<string>(() => undefined);
      },
    };
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) =>
      realSetTimeout(handler as () => void, ms === BUSY_TIMEOUT_MS ? 40 : ms, ...rest)) as typeof setTimeout;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    // 单独挂载的组件没有 App：Esc 取消蒙版的处理装在这里
    const uninstallBack = installBackHandlers();
    setAiClientForTests(hangingClient);
    const timedOut = (text: string): boolean => text.includes('操作超时');
    try {
      // 设置 → AI「测试连接」
      const aiSettings = { ...(await readSettings(timeoutStore)), aiBaseUrl: 'https://ai.example.test/v1', aiModel: 'smoke-model' };
      const cardApp = mount(<AiCard storage={timeoutStore} settings={aiSettings} onPatch={async () => {}} />);
      await flush(10);
      clickByText(cardApp.container, aiCopy.testButton);
      const cardTimedOut = await waitFor(
        () => timedOut(cardApp.container.querySelector('[data-role="ai-status"]')?.textContent ?? ''),
        80,
      );
      check(
        'AI 测试连接超时：状态行给出超时提示，请求的 signal 已中止，蒙版收起',
        cardTimedOut && hangingSignals.length === 1 && hangingSignals[0]?.aborted === true && busySnapshot() === null,
        `${(cardApp.container.querySelector('[data-role="ai-status"]')?.textContent ?? '(无)').trim()} 中止=${hangingSignals[0]?.aborted ?? '无'}`,
      );
      cardApp.root.unmount();

      // 新建待办 →「用 AI 生成」
      hangingSignals.length = 0;
      let eventDialogOpen = true;
      const dialogApp = mount(
        <AiEventDialog
          open
          onOpenChange={(next) => {
            eventDialogOpen = next;
          }}
          storage={timeoutStore}
          userId={USER_ID}
          semesterId={timeoutSemesterId}
          timeZone="Asia/Shanghai"
          onCreated={() => {}}
        />,
      );
      await flush(10);
      const eventInput = document.querySelector<HTMLTextAreaElement>('[data-role="ai-event-input"]');
      if (eventInput !== null) setInputValue(eventInput, '下周二 9 点期中考试');
      await flush(4);
      const eventDialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="ai-event-dialog"]');
      const eventError = (): string => eventDialog()?.querySelector('[role="alert"]')?.textContent ?? '';
      const generateOnce = (): boolean => eventDialog() !== null && clickByText(eventDialog() as HTMLElement, aiCopy.generate);
      const generateClicked = generateOnce();
      const eventTimedOut = await waitFor(() => timedOut(eventError()), 80);
      check(
        'AI 生成日程超时：对话框里给出超时提示，signal 已中止，对话框仍开着',
        generateClicked && eventTimedOut && hangingSignals[0]?.aborted === true && eventDialogOpen && busySnapshot() === null,
        `点击=${generateClicked} 提示=${eventError().trim() || '(无)'} 中止=${hangingSignals[0]?.aborted ?? '无'}`,
      );
      // 生成可取消：Esc 取消后不报错、不留未处理的 Promise 拒绝
      globalThis.setTimeout = realSetTimeout;
      hangingSignals.length = 0;
      generateOnce();
      await flush(8);
      const cancellableNow = busySnapshot()?.cancellable === true;
      document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flush(16);
      check(
        'AI 生成日程可用 Esc 取消：signal 中止、不显示错误、对话框仍开着',
        cancellableNow && hangingSignals[0]?.aborted === true && eventError() === '' && eventDialogOpen && busySnapshot() === null,
        `可取消=${cancellableNow} 中止=${hangingSignals[0]?.aborted ?? '无'} 提示=${eventError().trim() || '(无)'} 开着=${eventDialogOpen}`,
      );
      dialogApp.root.unmount();
      toast.dismiss();
      await flush(4);

      // 导入 → 粘贴网页课表 →「用 AI 识别」
      if (featureVisible('ai')) {
        globalThis.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) =>
          realSetTimeout(handler as () => void, ms === BUSY_TIMEOUT_MS ? 40 : ms, ...rest)) as typeof setTimeout;
        hangingSignals.length = 0;
        const recognizeApp = mount(
          <ImportFlow storage={timeoutStore} semesterId={timeoutSemesterId} initialText={PAGE_SAMPLE} onDone={() => {}} onClose={() => {}} />,
        );
        await flush(16);
        recognizeApp.container.querySelector<HTMLButtonElement>('[data-role="import-ai"]')?.click();
        const aiError = (): string => recognizeApp.container.querySelector('[data-role="import-ai-error"]')?.textContent ?? '';
        const recognizeTimedOut = await waitFor(() => timedOut(aiError()), 80);
        check(
          'AI 识别课表超时：粘贴步骤就地给出超时提示，signal 已中止',
          recognizeTimedOut && hangingSignals.length >= 1 && hangingSignals.every((signal) => signal?.aborted === true) && busySnapshot() === null,
          `${aiError().trim() || '(无提示)'} 请求=${hangingSignals.length}`,
        );
        recognizeApp.root.unmount();
      }
      await flush(4);
      check('AI 超时与取消没有留下未处理的 Promise 拒绝', unhandled.length === 0, unhandled.map(String).join(' | '));
    } finally {
      globalThis.setTimeout = realSetTimeout;
      uninstallBack();
      process.off('unhandledRejection', onUnhandled);
      setAiClientForTests(undefined);
      toast.dismiss();
      await flush(4);
    }
  }
}
