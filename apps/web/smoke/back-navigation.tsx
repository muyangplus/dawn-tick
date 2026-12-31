// Esc 与返回键：先取消操作，再退弹窗，最后退页面。
import { validatedStorage } from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { busySnapshot, runBusy } from '../src/lib/busy.ts';
import { uiCopy } from '../src/copy/ui.ts';
import { toast } from '../src/lib/toast.ts';
import { clearPendingRestart, pendingRestartSources } from '../src/pending-restart.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { PRESET_CONTENT_META_KEY, PRESET_SNAPSHOT_META_KEY } from '../src/preset-update.ts';
import {
  clickByText,
  fakePresetSnapshot,
  flush,
  mount,
  activeSettingsGroup,
  openAddAction,
  openImportFromAdd,
  openSettingsPage,
  openSettingsGroup,
  presetJsonResponse,
  settingsNav,
  settingsNavIsListOnly,
  settingsSubpageOpen,
  waitFor,
} from './kit.tsx';
import { seedForApp } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runBackNavigationCases(check: Check): Promise<void> {
  await seedForApp();
  // —— Esc / 返回键：进行中的操作先取消（写入不能中断），再退弹窗里的步骤、关弹窗，再退页面一级 ——
  {
    const pressEsc = async (rounds = 10): Promise<KeyboardEvent> => {
      const event = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      await flush(rounds);
      return event;
    };
    const currentNav = (container: HTMLElement): string =>
      (
        container.querySelector<HTMLElement>('[data-role="bottom-nav"] button[aria-current="true"]')?.textContent ?? ''
      ).trim();
    const onSettingsPage = (container: HTMLElement): boolean =>
      settingsNav(container) !== null;
    const onTimetable = (container: HTMLElement): boolean =>
      currentNav(container) === '课表' && container.querySelector('[data-role="help-view"]') === null;
    const openDialogs = (): number => document.querySelectorAll('[role="dialog"]').length;
    const toastTexts = (): string[] =>
      [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].map((item) => (item.textContent ?? '').trim());
    const hasToast = (text: string): boolean => toastTexts().some((item) => item.includes(text));
    const dismissToasts = async (): Promise<void> => {
      toast.dismiss();
      await flush(4);
    };
    const dismissChannelNotice = async (): Promise<void> => {
      if (
        clickByText(document.body, updateDialogCopy.noticeDevContinue) ||
        clickByText(document.body, updateDialogCopy.noticeBetaContinue)
      ) {
        await flush(8);
      }
    };

    const backApp = mount(<App />);
    await flush(24);
    await dismissChannelNotice();
    const backRoot = backApp.container;

    // 课表页没有可退的一级：Esc 不被吞（安卓据此退到后台）
    const idleEsc = await pressEsc();
    check(
      'Esc：课表页没有上一级，不拦截按键也不切页',
      onTimetable(backRoot) && idleEsc.defaultPrevented === false,
      `当前=${currentNav(backRoot)} defaultPrevented=${idleEsc.defaultPrevented}`,
    );

    // ① 移动端设置分组 → 分组清单 → 课表
    clickByText(backRoot, '设置');
    await flush(12);
    const enteredGroup = await openSettingsGroup(backRoot, '课表显示');
    const groupOpenBefore = settingsSubpageOpen(backRoot);
    const groupEsc = await pressEsc();
    check(
      'Esc：移动端设置分组退回分组清单，仍在设置页',
      enteredGroup &&
        groupOpenBefore &&
        settingsNavIsListOnly(backRoot) &&
        onSettingsPage(backRoot) &&
        currentNav(backRoot) === '设置' &&
        groupEsc.defaultPrevented,
      `进组=${enteredGroup}/${groupOpenBefore} 清单=${settingsNavIsListOnly(backRoot)} 当前=${currentNav(backRoot)}`,
    );
    await pressEsc(12);
    check(
      'Esc：设置分组清单再按一次回到课表',
      onTimetable(backRoot) && !onSettingsPage(backRoot),
      `当前=${currentNav(backRoot)}`,
    );

    // ② 日程页同样回课表
    clickByText(backRoot, '日程');
    await flush(12);
    const onSchedule = currentNav(backRoot) === '日程';
    await pressEsc(12);
    check('Esc：日程页回到课表', onSchedule && onTimetable(backRoot), `当前=${currentNav(backRoot)}`);

    // ③ 导入弹窗：Esc 先退一步，退到第一步再关弹窗，弹窗关掉仍在打开它的课表页
    await openImportFromAdd(backRoot);
    const compactStep = (): string =>
      document.querySelector('[role="dialog"] [data-role="step-compact"]')?.textContent?.trim() ?? '';
    const stepOne = compactStep();
    // 渠道卡按 data-channel 取：别处也可能有「粘贴文本」开头的按钮
    document
      .querySelector<HTMLElement>('[role="dialog"] [data-role="channel-card"][data-channel="paste"]')
      ?.click();
    await flush(10);
    const stepTwo = compactStep();
    await pressEsc();
    const steppedBack = compactStep();
    check(
      'Esc：导入弹窗在第 2 步时退回第 1 步，弹窗不关',
      stepOne.includes('第 1/4 步') &&
        stepTwo.includes('第 2/4 步') &&
        steppedBack.includes('第 1/4 步') &&
        openDialogs() === 1 &&
        onTimetable(backRoot),
      `${stepOne} → ${stepTwo} → ${steppedBack || '(无)'} 弹窗=${openDialogs()}`,
    );
    await pressEsc(12);
    check(
      'Esc：导入弹窗在第 1 步时关闭弹窗，仍留在课表页',
      openDialogs() === 0 && onTimetable(backRoot),
      `弹窗=${openDialogs()} 当前=${currentNav(backRoot)}`,
    );

    // ④ 普通弹窗（课程详情以外的确认/表单）：Esc 只关弹窗，不顺带离开页面
    await openImportFromAdd(backRoot);
    const reopened = openDialogs() === 1;
    await pressEsc(12);
    check(
      'Esc：打开的弹窗只关弹窗，不离开所在页面',
      reopened && openDialogs() === 0 && onTimetable(backRoot),
      `重开=${reopened} 弹窗=${openDialogs()} 当前=${currentNav(backRoot)}`,
    );

    // ⑤ 只读操作进行中：Esc 取消、提示「已取消」、蒙版收起，且不退分组
    await openSettingsPage(backRoot);
    await openSettingsGroup(backRoot, '课表显示');
    await dismissToasts();
    let readSignal: AbortSignal | null = null;
    const reading = runBusy(
      '正在测试连接…',
      (signal) => {
        readSignal = signal;
        return new Promise<never>(() => undefined);
      },
      { cancellable: true },
    );
    reading.catch(() => undefined);
    await flush(6);
    const readOverlay = document.querySelector('[data-role="busy-overlay"]') !== null;
    const readEsc = await pressEsc(8);
    const readCancelled = await reading.then(
      () => false,
      (cause: unknown) => cause instanceof Error && cause.name === 'BusyCancelledError',
    );
    check(
      'Esc：只读操作进行中按 Esc 取消并提示「已取消」，蒙版收起',
      readOverlay &&
        readEsc.defaultPrevented &&
        readCancelled &&
        (readSignal as AbortSignal | null)?.aborted === true &&
        hasToast(uiCopy.back.cancelled) &&
        busySnapshot() === null &&
        document.querySelector('[data-role="busy-overlay"]') === null,
      `蒙版前=${readOverlay} 取消=${readCancelled} toast=${toastTexts().join(' | ') || '(无)'}`,
    );
    check(
      'Esc：取消操作的这一下不顺带退出分组',
      settingsSubpageOpen(backRoot) && onSettingsPage(backRoot),
      `子页=${settingsSubpageOpen(backRoot)}`,
    );

    // ⑥ 写入进行中：Esc 只提示「正在写入数据，不能中断」，蒙版与页面都不动
    await dismissToasts();
    let releaseWrite: () => void = () => undefined;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let writeSignal: AbortSignal | null = null;
    const writing = runBusy('正在保存课程…', async (signal) => {
      writeSignal = signal;
      await writeGate;
      return 'saved';
    });
    await flush(6);
    const writeEsc = await pressEsc(8);
    check(
      'Esc：写入进行中提示「正在写入数据，不能中断」，蒙版与分组都还在',
      writeEsc.defaultPrevented &&
        hasToast(uiCopy.back.writing) &&
        !hasToast(uiCopy.back.cancelled) &&
        (writeSignal as AbortSignal | null)?.aborted === false &&
        document.querySelector('[data-role="busy-overlay"]') !== null &&
        settingsSubpageOpen(backRoot) &&
        onSettingsPage(backRoot),
      `toast=${toastTexts().join(' | ') || '(无)'} 蒙版=${
        document.querySelector('[data-role="busy-overlay"]') !== null
      } 子页=${settingsSubpageOpen(backRoot)}`,
    );
    releaseWrite();
    const written = await writing;
    await flush(6);
    check(
      '写入结束后蒙版照常收起，再按 Esc 回到正常的退一级',
      written === 'saved' && document.querySelector('[data-role="busy-overlay"]') === null,
      `结果=${written}`,
    );
    await pressEsc();
    check('写入结束后 Esc 退回分组清单', settingsNavIsListOnly(backRoot), '');
    await dismissToasts();

    // ⑥b 「学期与课程」里的「导入课表」折叠区：展开时 Esc 在流程里退一步；收起后不再接 Esc，直接回分组清单
    await openSettingsGroup(backRoot, '学期与课程');
    const courseImport = (): HTMLDetailsElement | null =>
      backRoot.querySelector<HTMLDetailsElement>('details[data-role="course-import"]');
    const courseImportStep = (): string =>
      courseImport()?.querySelector('[data-role="step-compact"]')?.textContent?.trim() ?? '';
    const toggleCourseImport = async (): Promise<void> => {
      courseImport()?.querySelector<HTMLElement>('summary')?.click();
      // toggle 事件排在任务队列里
      await flush(8);
    };
    const pickCoursePaste = async (): Promise<void> => {
      courseImport()?.querySelector<HTMLElement>('[data-role="channel-card"][data-channel="paste"]')?.click();
      await flush(10);
    };
    await toggleCourseImport();
    const expanded = courseImport()?.open === true;
    await pickCoursePaste();
    const expandedStepTwo = courseImportStep();
    await pressEsc();
    check(
      'Esc：展开的导入课表区在第 2 步时退回第 1 步，分组不退',
      expanded &&
        expandedStepTwo.includes('第 2/4 步') &&
        courseImportStep().includes('第 1/4 步') &&
        settingsSubpageOpen(backRoot),
      `展开=${expanded} ${expandedStepTwo || '(无)'} → ${courseImportStep() || '(无)'} 子页=${settingsSubpageOpen(backRoot)}`,
    );
    await pickCoursePaste();
    const beforeCollapse = courseImportStep();
    await toggleCourseImport();
    const collapsed = courseImport()?.open === false;
    await pressEsc();
    check(
      'Esc：导入课表区收起后不接 Esc，第一下直接回分组清单',
      beforeCollapse.includes('第 2/4 步') && collapsed && settingsNavIsListOnly(backRoot) && onSettingsPage(backRoot),
      `收起前=${beforeCollapse || '(无)'} 收起=${collapsed} 清单=${settingsNavIsListOnly(backRoot)}`,
    );
    // 回到组里，收起的导入区仍停在第 2 步（Esc 没有暗中退它一步）
    await openSettingsGroup(backRoot, '学期与课程');
    check(
      '收起的导入课表区没被 Esc 暗中退步',
      courseImport()?.open === false && courseImportStep().includes('第 2/4 步'),
      `open=${courseImport()?.open ?? '(无)'} 步骤=${courseImportStep() || '(无)'}`,
    );
    await pressEsc();

    // 展开的导入区停在第 2 步时用顶栏返回回到分组清单：藏起的流程不接 Esc，Esc 直接回课表
    await openSettingsGroup(backRoot, '学期与课程');
    if (courseImport()?.open !== true) await toggleCourseImport();
    if (!courseImportStep().includes('第 2/4 步')) await pickCoursePaste();
    const hiddenOpen = courseImport()?.open === true;
    const hiddenStep = courseImportStep();
    backRoot.querySelector<HTMLElement>('[data-role="settings-nav-back"]')?.click();
    await flush(10);
    const backedToList = settingsNavIsListOnly(backRoot) && onSettingsPage(backRoot);
    // 清单页上导入区仍挂着（只是藏起），停在第 2 步：Esc 若被它接走会退成第 1 步而不离开设置页
    const listStep = courseImportStep();
    const hiddenEsc = await pressEsc(12);
    check(
      'Esc：展开的导入区随分组藏起后不接 Esc，分组清单直接回课表',
      hiddenOpen &&
        hiddenStep.includes('第 2/4 步') &&
        backedToList &&
        listStep.includes('第 2/4 步') &&
        onTimetable(backRoot) &&
        hiddenEsc.defaultPrevented === true,
      `展开=${hiddenOpen} 步骤=${hiddenStep || '(无)'} 回清单=${backedToList} 清单页步骤=${listStep || '(未挂载)'} 当前=${currentNav(backRoot)}`,
    );

    // 「＋」→「导入课表」在日程页上也就地打开；关掉后换页，弹窗不再自行打开
    clickByText(backRoot, '日程');
    await flush(12);
    const importAction = await openAddAction(backRoot, '导入课表');
    const importOpened = currentNav(backRoot) === '日程' && openDialogs() > 0;
    for (let round = 0; round < 4 && openDialogs() > 0; round += 1) await pressEsc(10);
    const importClosed = openDialogs() === 0 && currentNav(backRoot) === '日程';
    check(
      '「＋」导入课表：在日程页就地打开导入弹窗，Esc 关掉后仍在日程页',
      importAction && importOpened && importClosed,
      `入口=${importAction} 打开=${importOpened} 关闭=${importClosed} 当前=${currentNav(backRoot)}`,
    );
    clickByText(backRoot, '设置');
    await flush(16);
    check(
      '导入弹窗关掉后，进设置页不会自行打开',
      onSettingsPage(backRoot) && openDialogs() === 0,
      `设置页=${onSettingsPage(backRoot)} 对话框=${openDialogs()}`,
    );
    clickByText(backRoot, '课表');
    await flush(16);
    check('导入弹窗关掉后，回课表页同样不会自行打开', onTimetable(backRoot) && openDialogs() === 0, `对话框=${openDialogs()}`);

    // ⑦ 帮助页从局域网分组进入：Esc 回到原分组，再退清单，再回课表
    await openSettingsPage(backRoot);
    await openSettingsGroup(backRoot, '局域网同步');
    await waitFor(() => backRoot.querySelector('[data-role="help-link"][data-help-target="lan-web"]') !== null, 30);
    backRoot.querySelector<HTMLElement>('[data-role="help-link"][data-help-target="lan-web"]')?.click();
    await flush(12);
    const helpShown = backRoot.querySelector('[data-role="help-view"]') !== null;
    await pressEsc(16);
    check(
      'Esc：从局域网分组进入的帮助页，返回到原来的分组',
      helpShown &&
        backRoot.querySelector('[data-role="help-view"]') === null &&
        currentNav(backRoot) === '设置' &&
        activeSettingsGroup(backRoot) === 'lan' &&
        settingsSubpageOpen(backRoot),
      `帮助=${helpShown} 当前=${currentNav(backRoot)} 组=${activeSettingsGroup(backRoot) || '(无)'}`,
    );
    await pressEsc();
    check('Esc：局域网分组退回分组清单', settingsNavIsListOnly(backRoot) && currentNav(backRoot) === '设置', '');
    // 从分组清单进帮助：返回分组清单，而不是课表
    backRoot.querySelector<HTMLElement>('[data-role="settings-nav-help"]')?.click();
    await flush(12);
    const helpFromList = backRoot.querySelector('[data-role="help-view"]') !== null;
    await pressEsc(16);
    check(
      'Esc：从设置分组清单进入的帮助页，返回分组清单',
      helpFromList && currentNav(backRoot) === '设置' && settingsNavIsListOnly(backRoot),
      `帮助=${helpFromList} 当前=${currentNav(backRoot)}`,
    );
    await pressEsc(12);
    check('Esc：从帮助返回后的分组清单再退回课表', onTimetable(backRoot), `当前=${currentNav(backRoot)}`);

    // ⑧ 课表顶部「?」进帮助：Esc 回课表
    backRoot.querySelector<HTMLElement>('button[aria-label="帮助"]')?.click();
    await flush(12);
    const helpFromToolbar = backRoot.querySelector('[data-role="help-view"]') !== null;
    await pressEsc(16);
    check('Esc：从课表进入的帮助页回到课表', helpFromToolbar && onTimetable(backRoot), `当前=${currentNav(backRoot)}`);
    backApp.root.unmount();

    // ⑨ 桌面：设置页分组常驻没有「清单」这一级；从设置分组进帮助，Esc 回到那一组，再按回课表
    const originalMatchMedia = globalThis.matchMedia;
    Object.defineProperty(globalThis, 'matchMedia', {
      value: (query: string) => ({
        matches: /min-width: (?:1024|1440)px/.test(query),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
      configurable: true,
      writable: true,
    });
    try {
      const desktopBack = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      const desk = desktopBack.container;
      const sidebarCurrent = (): string =>
        (desk.querySelector<HTMLElement>('[data-role="app-sidebar"] [aria-current="true"]')?.textContent ?? '').trim();
      clickByText(desk, '设置');
      await flush(12);
      await openSettingsGroup(desk, '提醒设置');
      const groupBefore =
        desk.querySelector<HTMLElement>('[data-role="settings-nav-item"][aria-current="page"]')?.getAttribute('data-group') ??
        '';
      desk.querySelector<HTMLElement>('[data-role="settings-nav-help"]')?.click();
      await flush(12);
      const deskHelp = desk.querySelector('[data-role="help-view"]') !== null;
      await pressEsc(16);
      const groupAfter =
        desk.querySelector<HTMLElement>('[data-role="settings-nav-item"][aria-current="page"]')?.getAttribute('data-group') ??
        '';
      check(
        'Esc：桌面从设置分组进入的帮助页，返回设置页的同一分组',
        groupBefore === 'reminders' &&
          deskHelp &&
          desk.querySelector('[data-role="help-view"]') === null &&
          onSettingsPage(desk) &&
          groupAfter === 'reminders',
        `进前=${groupBefore || '(无)'} 帮助=${deskHelp} 回来=${groupAfter || '(无)'} 侧栏=${sidebarCurrent()}`,
      );
      await pressEsc(12);
      check(
        'Esc：桌面设置页没有分组清单这一级，直接回课表',
        !onSettingsPage(desk) && sidebarCurrent() === '课表',
        `侧栏=${sidebarCurrent()}`,
      );
      desktopBack.root.unmount();
    } finally {
      Object.defineProperty(globalThis, 'matchMedia', {
        value: originalMatchMedia,
        configurable: true,
        writable: true,
      });
    }

    // ⑩ 检查预设更新：检查与下载可取消；落盘是另一次不可中断的写入
    {
      /** 非空时，写预设正文先等它放行：把操作卡在「落盘」这一步 */
      let presetWriteGate: Promise<void> | null = null;
      setStorageOpenerForTests(async () => {
        const inner = validatedStorage(await openIndexedDbStorage());
        return new Proxy(inner, {
          get(target, prop) {
            if (prop === 'writeMeta') {
              return async (key: string, value: string): Promise<void> => {
                if (key === PRESET_CONTENT_META_KEY && presetWriteGate !== null) await presetWriteGate;
                await target.writeMeta(key, value);
              };
            }
            const value: unknown = Reflect.get(target, prop, target);
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
          },
        });
      });
      const realFetch = globalThis.fetch;
      let presetTarget = '9.8.0';
      /** 快照请求是否挂起到取消为止 */
      let hangSnapshot = false;
      let snapshotRequests = 0;
      Object.defineProperty(globalThis, 'fetch', {
        value: (input: unknown, init?: RequestInit) => {
          const url = String(input);
          const versionMatch = /presets-([\d.]+)\.json$/.exec(url);
          if (!url.includes('api.github.com') && url.endsWith('/version.json')) {
            return Promise.resolve(
              presetJsonResponse({ version: presetTarget, schemaVersion: 1, generatedAt: '2026-02-01T00:00:00.000Z' }),
            );
          }
          if (!url.includes('api.github.com') && versionMatch !== null) {
            snapshotRequests += 1;
            if (!hangSnapshot) return Promise.resolve(presetJsonResponse(fakePresetSnapshot(versionMatch[1] ?? '')));
            return new Promise<Response>((_resolve, reject) => {
              const signal = init?.signal ?? null;
              const abort = (): void => reject(new DOMException('aborted', 'AbortError'));
              if (signal?.aborted === true) abort();
              else signal?.addEventListener('abort', abort, { once: true });
            });
          }
          return Promise.resolve(presetJsonResponse({}, false, 404));
        },
        configurable: true,
        writable: true,
      });
      const presetApp = mount(<App />);
      try {
        await flush(24);
        await dismissChannelNotice();
        const presetRoot = presetApp.container;
        await openSettingsPage(presetRoot);
        await openSettingsGroup(presetRoot, '诊断与维护');
        const presetButton = (): HTMLElement | null =>
          presetRoot.querySelector<HTMLElement>('button[aria-label="检查预设更新"]');
        const presetResult = (): string =>
          (presetRoot.querySelector('[data-role="preset-result"]')?.textContent ?? '').trim();
        const cachedVersion = async (): Promise<string> => {
          const store = validatedStorage(await openIndexedDbStorage());
          const snapshot = await store.readMeta(PRESET_SNAPSHOT_META_KEY);
          const content = await store.readMeta(PRESET_CONTENT_META_KEY);
          return `${snapshot?.includes(`"${presetTarget}"`) === true ? 'snapshot' : '-'}/${
            content?.includes(`"${presetTarget}"`) === true ? 'content' : '-'
          }`;
        };
        const overlay = (): boolean => document.querySelector('[data-role="busy-overlay"]') !== null;

        // 下载中按 Esc：取消，不落盘、不提示已下载、不登记待重启
        clearPendingRestart();
        await dismissToasts();
        hangSnapshot = true;
        presetButton()?.click();
        await waitFor(() => snapshotRequests > 0, 40);
        await flush(4);
        const downloadOverlay = overlay();
        const downloadEsc = await pressEsc(12);
        check(
          'Esc：预设下载中按 Esc 取消，提示「已取消」，不写缓存、不提示已下载、不登记待重启',
          snapshotRequests > 0 &&
            downloadOverlay &&
            downloadEsc.defaultPrevented &&
            hasToast(uiCopy.back.cancelled) &&
            !hasToast(`已下载预设 ${presetTarget}`) &&
            !presetResult().includes(`已下载预设 ${presetTarget}`) &&
            !pendingRestartSources().includes('preset-update') &&
            !overlay() &&
            (await cachedVersion()) === '-/-',
          `请求=${snapshotRequests} 蒙版前=${downloadOverlay} toast=${toastTexts().join(' | ') || '(无)'} 结果=${
            presetResult() || '(无)'
          } 待重启=${pendingRestartSources().join(',') || '(无)'} 缓存=${await cachedVersion()}`,
        );
        check(
          'Esc：取消预设下载不顺带退出「诊断与维护」分组',
          settingsSubpageOpen(presetRoot) && activeSettingsGroup(presetRoot) === 'maintenance',
          `组=${activeSettingsGroup(presetRoot) || '(无)'}`,
        );

        // 落盘中按 Esc：提示不能中断，写入照常完成并提示已下载、登记待重启
        presetTarget = '9.9.0';
        hangSnapshot = false;
        await dismissToasts();
        let releaseStore: () => void = () => undefined;
        presetWriteGate = new Promise<void>((resolve) => {
          releaseStore = resolve;
        });
        presetButton()?.click();
        await flush(12);
        const storeOverlay = overlay();
        const storeEsc = await pressEsc(8);
        const storeToasts = toastTexts().join(' | ');
        const storeWriting =
          hasToast(uiCopy.back.writing) && !hasToast(uiCopy.back.cancelled) && overlay() && storeEsc.defaultPrevented;
        const cachedWhileWriting = await cachedVersion();
        releaseStore();
        presetWriteGate = null;
        await flush(16);
        check(
          'Esc：预设落盘中按 Esc 提示「正在写入数据，不能中断」，蒙版不收',
          storeOverlay && storeWriting && cachedWhileWriting === '-/-',
          `蒙版前=${storeOverlay} toast=${storeToasts || '(无)'} 写入中缓存=${cachedWhileWriting}`,
        );
        check(
          '预设落盘不被 Esc 打断：写完提示已下载并登记待重启',
          presetResult().includes(`已下载预设 ${presetTarget}`) &&
            hasToast(`已下载预设 ${presetTarget}`) &&
            pendingRestartSources().includes('preset-update') &&
            !overlay() &&
            (await cachedVersion()) === 'snapshot/content' &&
            activeSettingsGroup(presetRoot) === 'maintenance',
          `结果=${presetResult() || '(无)'} 待重启=${pendingRestartSources().join(',') || '(无)'} 缓存=${await cachedVersion()}`,
        );
      } finally {
        presetApp.root.unmount();
        setStorageOpenerForTests(null);
        Object.defineProperty(globalThis, 'fetch', { value: realFetch, configurable: true, writable: true });
        await dismissToasts();
      }
    }
  }
}
