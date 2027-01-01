// 存储回退与恢复：条目删除、只读、损坏与初始化失败。
import { activeSemester, createEvent, validatedStorage } from '@dawn-tick/core';
import { App, LOADING_SLOW_MS, LoadingScreen } from '../src/App.tsx';
import { onboardingCopy } from '../src/copy/onboarding.ts';
import { appRecoveryCopy } from '../src/copy/app-recovery.ts';
import { toast } from '../src/lib/toast.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { markStorageFallback } from '../src/db/fallback.ts';
import { isCorruptLocked, reportCorrupt, resetCorruptGuardForTests } from '../src/db/corrupt-guard.ts';
import { DatabaseCorruptDialog } from '../src/components/database-corrupt-dialog.tsx';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { clickByText, flush, mount, openSettingsPage, openSettingsGroup, waitFor } from './kit.tsx';
import { seedForApp } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runStorageRecoveryCases(check: Check): Promise<void> {
  await seedForApp();
  // P0-01：条目删除入口（详情页删除 → 确认 → 时间线消失）
  {
    // 补一条今天的待办供删除使用
    const todoStorage = validatedStorage(await openIndexedDbStorage());
    const semesterRows = await todoStorage.collection<Record<string, unknown>>('semesters').getAll();
    const smokeUserId = String(semesterRows[0]?.['user_id'] ?? 'u1');
    const activeSemesterRow = (await activeSemester(todoStorage, smokeUserId)) ?? semesterRows[0];
    if (activeSemesterRow !== undefined) {
      await createEvent(todoStorage, {
        userId: String(activeSemesterRow['user_id']),
        semesterId: String(activeSemesterRow['id']),
        type: 'todo',
        title: '删除入口验证',
        onDate: new Date().toISOString().slice(0, 10),
      });
    }
    const todoApp = mount(<App />);
    await flush(12);
    const scheduleTab = [...todoApp.container.querySelectorAll<HTMLElement>('[data-role="bottom-nav"] button')]
      .find((node) => (node.textContent ?? '').trim() === '日程');
    scheduleTab?.click();
    await flush(12);
    let firstEvent = todoApp.container.querySelector<HTMLElement>('[data-role="timeline-event"]');
    for (let step = 0; step < 4 && firstEvent === null; step += 1) {
      todoApp.container.querySelector<HTMLElement>('[aria-label="后一天"]')?.click();
      await flush(10);
      firstEvent = todoApp.container.querySelector<HTMLElement>('[data-role="timeline-event"]');
    }
    for (let step = 0; step < 6 && firstEvent === null; step += 1) {
      todoApp.container.querySelector<HTMLElement>('[aria-label="前一天"]')?.click();
      await flush(10);
      firstEvent = todoApp.container.querySelector<HTMLElement>('[data-role="timeline-event"]');
    }
    const eventLabel = firstEvent?.getAttribute('aria-label') ?? '';
    const eventTitle = eventLabel.replace('编辑待办：', '');
    check(
      '时间线行可进入条目详情',
      firstEvent !== null && eventTitle.length > 0,
      eventLabel,
    );
    firstEvent?.click();
    await flush(8);
    const deleteEntry = document.querySelector<HTMLElement>('[aria-label^="删除待办 "]');
    check(
      '条目详情提供删除入口',
      deleteEntry !== null,
      deleteEntry?.getAttribute('aria-label') ?? '(无)',
    );
    deleteEntry?.click();
    await flush(8);
    check('删除待办前先弹确认', (document.body.textContent ?? '').includes('将删除'), '');
    if (clickByText(document.body, '取消')) await flush(8);
    check(
      '取消删除后条目仍在',
      [...todoApp.container.querySelectorAll('[data-role="timeline-event"]')].some((node) =>
        (node.getAttribute('aria-label') ?? '').includes(eventTitle),
      ),
      '',
    );
    firstEvent?.click();
    await flush(8);
    const deleteAgain = document.querySelector<HTMLElement>('[aria-label^="删除待办 "]');
    deleteAgain?.click();
    await flush(8);
    if (clickByText(document.body, '确认删除')) await flush(20);
    check(
      '确认删除后条目从时间线消失',
      ![...(todoApp.container.querySelectorAll('[data-role="timeline-event"]'))].some((node) =>
        (node.getAttribute('aria-label') ?? '').includes(eventTitle),
      ),
      '',
    );
    // 点提示里的「撤销」条目回到时间线；随后再删一次，后面的用例仍从已删除的状态开始
    const deletedRow = (): HTMLElement | undefined =>
      [...todoApp.container.querySelectorAll<HTMLElement>('[data-role="timeline-event"]')].find((node) =>
        (node.getAttribute('aria-label') ?? '').includes(eventTitle),
      );
    const deletedToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
      (item.textContent ?? '').includes(`已删除「${eventTitle}」`),
    );
    const undone = deletedToast !== undefined && clickByText(deletedToast, '撤销');
    const restored = await waitFor(() => deletedRow() !== undefined);
    check('点「撤销」后条目回到时间线', undone && restored, `按钮=${undone} 恢复=${restored}`);
    deletedRow()?.click();
    await flush(8);
    document.querySelector<HTMLElement>('[aria-label^="删除待办 "]')?.click();
    await flush(8);
    if (clickByText(document.body, '确认删除')) await flush(20);
    check('撤销后可以再次删除', deletedRow() === undefined, '');
    toast.dismiss();
    todoApp.root.unmount();
  }

  /** 恢复入口的「打开日志」：弹诊断日志弹窗（可看可复制），非安卓不给「分享」；断言后关掉弹窗 */
  const checkRecoveryLogDialog = async (name: string, scope: HTMLElement | null): Promise<void> => {
    const clicked = scope !== null && clickByText(scope, '打开日志');
    const opened = clicked && (await waitFor(() => document.querySelector('[data-role="diagnostics-log-dialog"]') !== null, 20));
    const dialog = document.querySelector<HTMLElement>('[data-role="diagnostics-log-dialog"]');
    check(
      name,
      opened &&
        dialog !== null &&
        dialog.querySelector('[data-role="diagnostics-log-copy"]') !== null &&
        dialog.querySelector('[data-role="diagnostics-log-text"]') !== null &&
        dialog.querySelector('[data-role="diagnostics-log-share"]') === null,
      !clicked ? '(没找到「打开日志」)' : dialog === null ? '(未打开弹窗)' : (dialog.textContent ?? '').trim().slice(0, 60),
    );
    if (dialog !== null && clickByText(dialog, '关闭')) await flush(8);
  };

  // 首次使用就回退（库里没有学期）：不给建学期表单，改给原因与重试/打开日志
  {
    // 独立的空库，默认库留给下面的回退检查
    setStorageOpenerForTests(async () =>
      markStorageFallback(
        validatedStorage(await openIndexedDbStorage('dawn-tick-smoke-fallback-empty')),
        'smoke 模拟首次使用时原生库无法打开',
      ),
    );
    const firstRunApp = mount(<App />);
    await flush(20);
    const firstRun = firstRunApp.container.querySelector('[data-role="storage-fallback-first-run"]');
    const firstRunButtons = [...(firstRun?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      '回退且无学期：显示「数据库无法打开」页，含原因与重试/打开日志两个按钮',
      firstRun !== null &&
        (firstRun.querySelector('h1')?.textContent ?? '') === appRecoveryCopy.fallbackFirstRun.title &&
        (firstRun.textContent ?? '').includes(appRecoveryCopy.fallbackFirstRun.body) &&
        (firstRun.textContent ?? '').includes(appRecoveryCopy.fallbackFirstRun.next) &&
        firstRunButtons.join('|') === '重试|打开日志',
      firstRun?.textContent?.trim().slice(0, 80) ?? '(无回退首屏)',
    );
    check(
      '回退且无学期：不渲染建学期表单，也不叠警告条',
      firstRunApp.container.querySelector('[data-role="onboarding-scroll"]') === null &&
        firstRunApp.container.querySelector('[data-role="storage-fallback-banner"]') === null &&
        !(firstRunApp.container.textContent ?? '').includes(onboardingCopy.importFormats),
      (firstRunApp.container.textContent ?? '').slice(0, 80),
    );
    await checkRecoveryLogDialog(
      '回退且无学期：「打开日志」弹出诊断日志弹窗（可复制，非 Android 无分享）',
      firstRun instanceof window.HTMLElement ? firstRun : null,
    );
    firstRunApp.root.unmount();
    setStorageOpenerForTests(null);
  }

  // P1-07：原生库失败 → 回退可见、设置页标「临时回退」、写入口只读拦截
  {
    setStorageOpenerForTests(async () =>
      markStorageFallback(
        validatedStorage(await openIndexedDbStorage()),
        'smoke 模拟原生库无法打开',
      ),
    );
    const fallbackApp = mount(<App />);
    await flush(20);
    const banner = fallbackApp.container.querySelector('[data-role="storage-fallback-banner"]');
    const bannerButtons = [...(banner?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      'P1-07 回退时首屏出现常驻警告条（含重试/打开日志）',
      banner !== null &&
        (banner.textContent ?? '').includes(appRecoveryCopy.fallback.banner) &&
        bannerButtons.includes('重试') &&
        bannerButtons.includes('打开日志'),
      banner?.textContent?.trim().slice(0, 80) ?? '(无警告条)',
    );
    // 窄屏上说明曾被按钮挤成一字一行：说明须独占一段，按钮不在其中
    const bannerMessage = banner?.querySelector(':scope > p') ?? null;
    check(
      '回退警告条：说明独占一段，徽标与按钮在另一行',
      bannerMessage !== null &&
        (bannerMessage.textContent ?? '').trim() === appRecoveryCopy.fallback.banner &&
        bannerMessage.querySelector('button') === null &&
        (banner?.querySelectorAll(':scope > :not(p) button').length ?? 0) === 2 &&
        !(bannerMessage.textContent ?? '').includes(appRecoveryCopy.fallback.badge),
      `说明=${bannerMessage?.textContent?.trim().slice(0, 40) ?? '(无)'}`,
    );
    check(
      '有学期时回退：主界面照常显示，不出现回退首屏',
      fallbackApp.container.querySelector('[data-role="storage-fallback-first-run"]') === null &&
        fallbackApp.container.querySelector('[data-role="onboarding-scroll"]') === null,
      '',
    );
    await checkRecoveryLogDialog(
      'P1-07 回退警告条「打开日志」弹出诊断日志弹窗（可复制，非 Android 无分享）',
      banner instanceof window.HTMLElement ? banner : null,
    );

    await openSettingsPage(fallbackApp.container);
    // 分组内容按需挂载：先点进「本地存储」组再断言存储类型
    await openSettingsGroup(fallbackApp.container, '本地存储');
    await flush(12);
    check(
      'P1-07 设置页存储类型标「临时回退」',
      (fallbackApp.container.textContent ?? '').includes('本地存储：浏览器 IndexedDB · 临时回退'),
      (fallbackApp.container.textContent ?? '').slice(-60),
    );

    clickByText(fallbackApp.container, '课表');
    await flush(12);
    const fab = fallbackApp.container.querySelector<HTMLElement>('button[aria-label="添加"]');
    fab?.click();
    await flush(10);
    if (clickByText(document.body, '添加课程')) await flush(8);
    check(
      'P1-07 回退期间写入口被拦截并提示只读',
      (document.body.textContent ?? '').includes('临时只读，修复存储后再改') &&
        document.querySelector('[aria-label="起始节"]') === null,
      (document.body.textContent ?? '').slice(-60),
    );
    fallbackApp.root.unmount();
    setStorageOpenerForTests(null);
  }

  // P1-09：初始化失败页按损坏/其它给不同按钮组
  {
    setStorageOpenerForTests(async () => {
      throw new Error('database disk image is malformed');
    });
    const corruptApp = mount(<App />);
    await flush(20);
    const corruptScreen = corruptApp.container.querySelector('[data-role="error-screen"]');
    const corruptButtons = [...(corruptScreen?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      'P1-09 损坏错误页渲染恢复按钮组',
      corruptScreen !== null &&
        (corruptScreen.textContent ?? '').includes('载入失败') &&
        corruptButtons.includes('从备份文件恢复') &&
        corruptButtons.includes('打开备份目录'),
      corruptScreen?.textContent?.trim().slice(0, 80) ?? '(无错误页)',
    );
    corruptApp.root.unmount();

    setStorageOpenerForTests(async () => {
      throw new Error('native storage unavailable');
    });
    const failedApp = mount(<App />);
    await flush(20);
    const errorScreen = failedApp.container.querySelector('[data-role="error-screen"]');
    const errorButtons = [...(errorScreen?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      'P1-09 初始化失败页渲染「重试」与「打开日志」',
      errorScreen !== null &&
        (errorScreen.textContent ?? '').includes('载入失败') &&
        errorButtons.includes('重试') &&
        errorButtons.includes('打开日志'),
      errorScreen?.textContent?.trim().slice(0, 80) ?? '(无错误页)',
    );
    await checkRecoveryLogDialog(
      'P1-09 初始化失败页「打开日志」弹出诊断日志弹窗（可复制，非 Android 无分享）',
      errorScreen instanceof window.HTMLElement ? errorScreen : null,
    );
    failedApp.root.unmount();
    setStorageOpenerForTests(null);
  }

  // 运行中数据库损坏：恢复对话框只弹一次、三个动作齐全，恢复失败给可读原因
  {
    resetCorruptGuardForTests();
    const corruptDialog = mount(<DatabaseCorruptDialog />);
    await flush(4);
    check(
      '损坏恢复对话框初始不显示',
      document.querySelector('[data-role="corrupt-dialog"]') === null,
      '',
    );

    reportCorrupt(
      new Error('error returned from database: (code: 11) database disk image is malformed'),
    );
    await flush(8);
    const dialog = document.querySelector('[data-role="corrupt-dialog"]');
    const dialogButtons = [...(dialog?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      '运行中损坏弹出恢复对话框（含三个动作）',
      dialog !== null &&
        isCorruptLocked() &&
        (dialog.textContent ?? '').includes('数据库文件损坏') &&
        (dialog.textContent ?? '').includes('已停止写入') &&
        dialogButtons.includes('立即恢复并重启') &&
        dialogButtons.includes('打开数据目录') &&
        dialogButtons.includes('稍后'),
      dialog?.textContent?.trim().slice(0, 80) ?? '(无对话框)',
    );

    // 「稍后」只关闭对话框；同一会话再报损坏不会重弹
    if (clickByText(document.body, '稍后')) await flush(8);
    check(
      '损坏对话框「稍后」关闭后不再自动重弹',
      document.querySelector('[data-role="corrupt-dialog"]') === null,
      '',
    );
    reportCorrupt(new Error('(code: 26) file is not a database'));
    await flush(8);
    check(
      '同一会话只触发一次恢复对话框',
      document.querySelector('[data-role="corrupt-dialog"]') === null,
      '',
    );
    corruptDialog.root.unmount();

    // 重新挂载会立即拿到已损坏状态；冒烟环境没有原生桥，恢复失败必须给可读原因
    const retryDialog = mount(<DatabaseCorruptDialog />);
    await flush(8);
    if (clickByText(document.body, '立即恢复并重启')) await flush(12);
    const failure = document.querySelector('[data-role="corrupt-dialog-failure"]');
    check(
      '恢复失败在对话框里给出可读原因',
      failure !== null && (failure.textContent ?? '').includes('当前平台不支持自动恢复'),
      failure?.textContent?.trim().slice(0, 80) ?? '(无失败提示)',
    );
    retryDialog.root.unmount();
    resetCorruptGuardForTests();
  }

  // P1-09：加载页 3 秒后追加进度文案
  {
    const loading = mount(<LoadingScreen slowAfterMs={120} />);
    await flush(3);
    const initialLoadingText = loading.container.textContent ?? '';
    await new Promise((resolve) => setTimeout(resolve, 220));
    await flush(2);
    const slowLoadingText = loading.container.textContent ?? '';
    check(
      'P1-09 加载 3 秒后追加「仍在载入…」',
      LOADING_SLOW_MS === 3000 &&
        initialLoadingText.includes('正在载入…') &&
        !initialLoadingText.includes('仍在载入…') &&
        slowLoadingText.includes('仍在载入…'),
      `阈值=${LOADING_SLOW_MS}ms 初=${initialLoadingText.trim()} 后=${slowLoadingText.trim()}`,
    );
    loading.root.unmount();
  }
}
