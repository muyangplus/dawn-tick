// 桌面与移动布局：添加菜单、短表单容器与设置分组导航。
import { activeSemester, createSemester, validatedStorage, writeSettings } from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { appVersion, CHANNEL, CHANNEL_LABEL, featureVisible } from '../src/channel.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import {
  clickByLabel,
  clickByText,
  clickMenu,
  flush,
  mount,
  openSettingsPage,
  openSettingsGroup,
  settingsNav,
  settingsPanel,
  USER_ID,
  EXPECTED_ADD_ACTIONS,
} from './kit.tsx';
import { seedForApp } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runDesktopLayoutCases(check: Check): Promise<void> {
  const { todayText } = await seedForApp();
  // P1-01：桌面工具栏是统一「＋」主按钮 + 下拉，四项与移动端、日程页同源
  {
    const toolbarStore = validatedStorage(await openIndexedDbStorage());
    if ((await activeSemester(toolbarStore, USER_ID)) === undefined) {
      await createSemester(toolbarStore, {
        userId: USER_ID,
        name: '工具栏冒烟学期',
        startDate: todayText,
        totalWeeks: 20,
        timeZone: 'Asia/Shanghai',
      });
      await writeSettings(toolbarStore, { viewDays: 7 });
    }
    // 冒烟默认是移动端断点：这一段临时把 matchMedia 报成桌面，验证完再还原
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
    const desktopApp = mount(<App />);
    await flush(24);
    const desktopAddLabels = [
      ...desktopApp.container.querySelectorAll('[role="menu"][aria-label="添加"] [role="menuitem"]'),
    ].map((item) => (item.textContent ?? '').trim());
    check(
      'P1-01 桌面工具栏「＋」菜单与日程「添加」菜单同一份清单',
      desktopApp.container.querySelector('[data-role="app-sidebar"]') !== null &&
        desktopAddLabels.join('/') === EXPECTED_ADD_ACTIONS.join('/'),
      desktopAddLabels.join(' / ') || '(无工具栏菜单)',
    );
    if (clickMenu(desktopApp.container, '添加', '添加考试')) await flush(14);
    const desktopExamKind = document.querySelector('[aria-label="待办类型：考试"]');
    check(
      'P1-01 桌面「＋」点添加考试打开考试表单且类型选中',
      desktopExamKind?.getAttribute('aria-pressed') === 'true' &&
        document.querySelector('[aria-label="开考时间"]') !== null,
      `类型选中=${desktopExamKind?.getAttribute('aria-pressed') ?? '(无表单)'}`,
    );
    const todoAiButton = document.querySelector('[data-role="todo-form"] [data-role="todo-ai"]');
    check(
      featureVisible('ai') ? '新建表单出现「用 AI 生成」' : 'AI 隐藏的渠道新建表单不出现「用 AI 生成」',
      featureVisible('ai') ? (todoAiButton?.textContent ?? '').includes('用 AI 生成') : todoAiButton === null,
      todoAiButton?.textContent?.trim() ?? '(无按钮)',
    );
    if (clickByText(document.body, '取消')) await flush(10);
    if (clickByText(desktopApp.container, '日程')) await flush(16);
    const desktopScheduleLabels = [
      ...desktopApp.container.querySelectorAll('[role="menu"][aria-label="添加"] [role="menuitem"]'),
    ].map((item) => (item.textContent ?? '').trim());
    check(
      'P1-01 日程「添加」菜单与桌面工具栏同源',
      desktopScheduleLabels.join('/') === EXPECTED_ADD_ACTIONS.join('/'),
      desktopScheduleLabels.join(' / ') || '(无)',
    );
    desktopApp.root.unmount();
    Object.defineProperty(globalThis, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
      writable: true,
    });
  }

  // P2-17：加课 / 加待办 / 调课三个高频短表单按断点换容器 —— 移动端底部 Sheet，桌面仍居中 Dialog
  {
    const originalMatchMedia = globalThis.matchMedia;
    const setViewport = (desktop: boolean): void => {
      Object.defineProperty(globalThis, 'matchMedia', {
        value: (query: string) => ({
          matches: desktop && /min-width: (?:1024|1440)px/.test(query),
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
    };
    const surfaceOf = (role: string): Element | null => document.querySelector(`[data-role="${role}"]`);
    const asSheet = (role: string): boolean => {
      const element = surfaceOf(role);
      return (
        element instanceof HTMLElement &&
        element.dataset.container === 'sheet' &&
        element.className.includes('dt-sheet')
      );
    };
    const asDialog = (role: string): boolean => {
      const element = surfaceOf(role);
      return (
        element instanceof HTMLElement &&
        element.dataset.container === 'dialog' &&
        element.className.includes('dt-panel')
      );
    };
    const closeByCancel = async (): Promise<void> => {
      if (clickByText(document.body, '取消')) await flush(10);
    };
    const openFromAddMenu = async (app: { container: HTMLElement }, desktop: boolean, label: string): Promise<void> => {
      if (desktop) {
        clickMenu(app.container, '添加', label);
      } else {
        const fab = app.container.querySelector<HTMLElement>('button[aria-label="添加"]');
        fab?.click();
        await flush(8);
        clickByText(document.body, label);
      }
      await flush(14);
    };
    // 与用户路径一致：课表点课程卡开详情，再从详情点「调课」
    const openAdjustFromDetail = async (app: { container: HTMLElement }): Promise<boolean> => {
      const card = app.container.querySelector<HTMLElement>('[data-role="course-card"]');
      if (card === null) return false;
      card.click();
      await flush(14);
      if (!clickByLabel(document.body, '调课')) return false;
      await flush(14);
      return surfaceOf('adjust-dialog') !== null;
    };

    // 移动视口：冒烟默认 matchMedia 全 false，与底部导航同口径（非桌面即移动形态）
    setViewport(false);
    const mobileFormApp = mount(<App />);
    await flush(24);
    await openFromAddMenu(mobileFormApp, false, '添加课程');
    const mobileCourseSheet = asSheet('course-form');
    await closeByCancel();
    await openFromAddMenu(mobileFormApp, false, '添加待办');
    const mobileTodoSheet = asSheet('todo-form');
    await closeByCancel();
    const mobileAdjustOpened = await openAdjustFromDetail(mobileFormApp);
    const mobileAdjustSheet = asSheet('adjust-dialog');
    await closeByCancel();
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(8);
    check(
      'P2-17 移动视口加课/添加待办/调课渲染为底部 Sheet',
      mobileCourseSheet && mobileTodoSheet && mobileAdjustOpened && mobileAdjustSheet,
      `加课=${mobileCourseSheet ? 'sheet' : '非 sheet'} / 添加待办=${mobileTodoSheet ? 'sheet' : '非 sheet'} / 调课=${
        mobileAdjustOpened ? (mobileAdjustSheet ? 'sheet' : '非 sheet') : '未打开'
      }`,
    );
    mobileFormApp.root.unmount();

    // 桌面视口：三个表单仍是居中 Dialog
    setViewport(true);
    const desktopFormApp = mount(<App />);
    await flush(24);
    await openFromAddMenu(desktopFormApp, true, '添加课程');
    const desktopCourseDialog = asDialog('course-form');
    await closeByCancel();
    await openFromAddMenu(desktopFormApp, true, '添加待办');
    const desktopTodoDialog = asDialog('todo-form');
    await closeByCancel();
    const desktopAdjustOpened = await openAdjustFromDetail(desktopFormApp);
    const desktopAdjustDialog = asDialog('adjust-dialog');
    await closeByCancel();
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(8);
    check(
      'P2-17 桌面视口加课/添加待办/调课仍为居中 Dialog',
      desktopCourseDialog && desktopTodoDialog && desktopAdjustOpened && desktopAdjustDialog,
      `加课=${desktopCourseDialog ? 'dialog' : '非 dialog'} / 添加待办=${
        desktopTodoDialog ? 'dialog' : '非 dialog'
      } / 调课=${desktopAdjustOpened ? (desktopAdjustDialog ? 'dialog' : '非 dialog') : '未打开'}`,
    );
    desktopFormApp.root.unmount();

    Object.defineProperty(globalThis, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
      writable: true,
    });
  }

  // 设置页的分组导航：桌面左列清单 + 右栏内容；移动端清单 → 子页 → 返回。
  // 冒烟默认是移动断点，这一段先验移动形态，再按 P2-07 的方式临时报成桌面验左列常驻。
  {
    const originalMatchMedia = globalThis.matchMedia;
    const setViewport = (desktop: boolean): void => {
      Object.defineProperty(globalThis, 'matchMedia', {
        value: (query: string) => ({
          matches: desktop && /min-width: (?:1024|1440)px/.test(query),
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
    };
    const navItemOf = (container: HTMLElement, group: string): HTMLElement | null =>
      container.querySelector<HTMLElement>(`[data-role="settings-nav-item"][data-group="${group}"]`);
    const navText = (container: HTMLElement, group: string): string =>
      (navItemOf(container, group)?.textContent ?? '').trim();

    // 移动视口：先清单，点进子页，再返回清单
    setViewport(false);
    const mobileApp = mount(<App />);
    await flush(24);
    await openSettingsPage(mobileApp.container);
    check(
      '移动端设置页先显示分组清单（内容区隐藏）',
      settingsNav(mobileApp.container) !== null &&
        !settingsNav(mobileApp.container)?.classList.contains('hidden') &&
        settingsPanel(mobileApp.container) !== null &&
        settingsPanel(mobileApp.container)?.classList.contains('hidden') === true &&
        navItemOf(mobileApp.container, 'semesters')?.getAttribute('aria-current') === 'page',
      `nav=${settingsNav(mobileApp.container)?.className ?? '(无)'} / panel=${settingsPanel(mobileApp.container)?.className ?? '(无)'}`,
    );
    const mobileEnteredBackup = await openSettingsGroup(mobileApp.container, '备份与恢复');
    check(
      '移动端点分组进入子页：清单隐藏且只挂当前组',
      mobileEnteredBackup &&
        settingsNav(mobileApp.container)?.classList.contains('hidden') === true &&
        settingsPanel(mobileApp.container)?.classList.contains('hidden') === false &&
        mobileApp.container.querySelector('[data-role="backup-settings"]') !== null &&
        mobileApp.container.querySelector('[data-role="settings-nav-back"]') !== null,
      `nav=${settingsNav(mobileApp.container)?.className ?? '(无)'} / 备份块=${
        mobileApp.container.querySelector('[data-role="backup-settings"]') === null ? '无' : '有'
      }`,
    );
    if (clickByLabel(mobileApp.container, '返回设置列表')) await flush(12);
    check(
      '移动端从子页返回后回到分组清单并卸载子页内容',
      settingsNav(mobileApp.container) !== null &&
        !settingsNav(mobileApp.container)?.classList.contains('hidden') &&
        settingsPanel(mobileApp.container)?.classList.contains('hidden') === true &&
        mobileApp.container.querySelector('[data-role="backup-settings"]') === null,
      `nav=${settingsNav(mobileApp.container)?.className ?? '(无)'}`,
    );
    // 顶部快捷动作行已整体移除：入口都在各分组内
    check(
      '移动端设置页顶部同样没有快捷动作行',
      mobileApp.container.querySelector('[data-role="devices-actions"]') === null,
      '',
    );
    const mobileStorageEntered = await openSettingsGroup(mobileApp.container, '本地存储');
    const mobileStorageActions = mobileApp.container.querySelector<HTMLElement>(
      '[data-role="storage-transfer-actions"]',
    );
    check(
      '移动端在「本地存储」分组内找到导出备份 / 导入备份 / ICS 入口',
      mobileStorageEntered &&
        mobileStorageActions !== null &&
        ['导出备份', '导入备份', '导出课表（ICS）'].every((label) =>
          (mobileStorageActions.textContent ?? '').includes(label),
        ),
      (mobileStorageActions?.textContent ?? '(无)').trim(),
    );
    const mobileBackupEntered = await openSettingsGroup(mobileApp.container, '备份与恢复');
    check(
      '移动端「备份与恢复」分组保留新建快照与快照列表',
      mobileBackupEntered &&
        (mobileApp.container.querySelector('[data-role="backup-settings"]')?.textContent ?? '').includes('新建快照') &&
        mobileApp.container.querySelector('[data-role="snapshot-list"], [data-role="snapshot-empty"]') !== null,
      mobileApp.container.querySelector('[data-role="backup-settings"]')?.textContent?.slice(0, 50) ?? '(无)',
    );
    // 移动端从设置列表进入帮助页（底栏不占帮助位）
    const mobileHelpButton = mobileApp.container.querySelector<HTMLElement>('[data-role="settings-nav-help"]');
    mobileHelpButton?.click();
    await flush(12);
    check(
      '移动端从设置列表进入帮助页',
      mobileApp.container.querySelector('[data-role="help-view"]') !== null,
      mobileHelpButton?.textContent?.trim() ?? '(无入口)',
    );
    mobileApp.root.unmount();

    // 桌面视口：左列常驻，点分组只换右栏内容
    setViewport(true);
    const desktopApp = mount(<App />);
    await flush(24);
    await openSettingsPage(desktopApp.container);
    check(
      '桌面设置页左列分组清单常驻、右侧显示默认组内容',
      settingsNav(desktopApp.container) !== null &&
        !settingsNav(desktopApp.container)?.classList.contains('hidden') &&
        navItemOf(desktopApp.container, 'semesters')?.getAttribute('aria-current') === 'page' &&
        settingsPanel(desktopApp.container) !== null &&
        settingsPanel(desktopApp.container)?.className.includes('desktop:block') === true &&
        (settingsPanel(desktopApp.container)?.textContent ?? '').includes('课程管理'),
      `清单=${settingsNav(desktopApp.container)?.querySelectorAll('[data-role="settings-nav-item"]').length ?? 0} 组`,
    );
    const desktopEnteredUpdate = await openSettingsGroup(desktopApp.container, '更新');
    check(
      '桌面点「更新」后右侧出现检查更新并卸载上一组',
      desktopEnteredUpdate &&
        navItemOf(desktopApp.container, 'update')?.getAttribute('aria-current') === 'page' &&
        desktopApp.container.querySelector('button[aria-label="检查更新"]') !== null &&
        !(settingsPanel(desktopApp.container)?.textContent ?? '').includes('课程管理'),
      `当前=${navItemOf(desktopApp.container, 'update')?.getAttribute('aria-current') ?? '(无)'}`,
    );
    check(
      '分组清单摘要行随当前状态更新',
      navText(desktopApp.container, 'update').includes(`${appVersion()} · ${CHANNEL_LABEL[CHANNEL]}`) &&
        navText(desktopApp.container, 'webdav').includes('未配置') &&
        navText(desktopApp.container, 'lan').includes('同局域网直传') &&
        navText(desktopApp.container, 'maintenance').includes('日志级别 ') &&
        navText(desktopApp.container, 'about').includes(`v${appVersion()}`) &&
        navText(desktopApp.container, 'backup').includes('快照'),
      `更新=${navText(desktopApp.container, 'update')} / 备份=${navText(desktopApp.container, 'backup')} / 关于=${navText(
        desktopApp.container,
        'about',
      )}`,
    );
    desktopApp.root.unmount();

    Object.defineProperty(globalThis, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
      writable: true,
    });
  }
}
