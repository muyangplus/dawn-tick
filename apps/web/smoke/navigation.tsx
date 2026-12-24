// 三个入口的导航与操作路线：设置分段、快捷键、导入弹窗、新日程默认日期、分享与扫一扫的去向；用独立的库，不影响其他用例。
import { registerPlugin } from '@capacitor/core';
import {
  BACKUP_MODULES,
  createCourse,
  createSchedule,
  createSemester,
  exportBackup,
  listSemesters,
  MemoryStorage,
  updateSemester,
  validatedStorage,
  type EventRow,
  type Storage,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { featureVisible } from '../src/channel.ts';
import { toast } from '../src/components/ui/toaster.tsx';
import { appShellCopy } from '../src/copy/app-shell.ts';
import { addMenuCopy } from '../src/copy/home-add-menu.ts';
import { scheduleCopy } from '../src/copy/home-schedule.ts';
import { importFlowCopy } from '../src/copy/import-flow.ts';
import { scanCopy } from '../src/copy/import-scan.ts';
import { searchCopy } from '../src/copy/home-search.ts';
import { transferCopy } from '../src/copy/backup-transfer.ts';
import { courseFormCopy } from '../src/copy/timetable-course-form.ts';
import { weekCopy } from '../src/copy/timetable-week.ts';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { setPairScannerForTests } from '../src/lan-pair-scan.ts';
import { UPDATE_RESUME_META_KEY } from '../src/lib/meta-keys.ts';
import type { ShareTargetPlugin } from '../src/lib/plugins.ts';
import { formatPairPayload } from '../src/lan-pair-payload.ts';
import {
  activeSettingsGroup,
  clickByText,
  clickMenu,
  clickTab,
  flush,
  mount,
  openAddAction,
  openSettingsPage,
  pressEnter,
  setInputValue,
  settingsNav,
  settingsNavItems,
  settingsSubpageOpen,
  USER_ID,
  waitFor,
} from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;
type View = ReturnType<typeof mount>;

/** 冒烟时钟停在 2026-10-18（周日） */
const TODAY = '2026-10-18';
const TIME_ZONE = 'Asia/Shanghai';
const SEMESTER = '导航学期';

/**
 * 接收分享插件的替身。插件头在首次注册时读取，之后不再更新，
 * 所以赶在其他安卓用例之前（模块载入时）注册；平时按「没有实现」处理。
 */
let sharePlugin: Pick<ShareTargetPlugin, 'take' | 'addListener'> | null = null;
const shareStub = (): Pick<ShareTargetPlugin, 'take' | 'addListener'> => {
  if (sharePlugin === null) throw new Error('冒烟没有实现 ShareTarget');
  return sharePlugin;
};
registerPlugin<ShareTargetPlugin>('ShareTarget', {
  web: {
    take: async () => shareStub().take(),
    addListener: async (name: 'shareReceived', listener: () => void) => shareStub().addListener(name, listener),
  },
});

async function newStorage(options: { course: boolean }): Promise<Storage> {
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: SEMESTER,
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });
  if (options.course) await addCourse(storage, String(semester['id']), '导航课', [7]);
  return storage;
}

async function addCourse(storage: Storage, semesterId: string, name: string, weeks: number[]): Promise<void> {
  const course = await createCourse(storage, { semesterId, name });
  await createSchedule(storage, { courseId: String(course['id']), dayOfWeek: 3, periodStart: 1, periodEnd: 2, weeks });
}

async function openApp(storage: Storage): Promise<View> {
  setStorageOpenerForTests(async () => storage);
  const app = mount(<App />);
  await waitFor(() => app.container.querySelector('[data-role="view-root"]') !== null, 80);
  await flush(4);
  if (clickByText(document.body, updateDialogCopy.noticeDevContinue) || clickByText(document.body, updateDialogCopy.noticeBetaContinue)) {
    await flush(8);
  }
  return app;
}

async function closeApp(app: View): Promise<void> {
  app.root.unmount();
  app.container.remove();
  setStorageOpenerForTests(null);
  toast.dismiss();
  await flush(4);
}

const byLabel = (label: string): HTMLElement | null => document.querySelector<HTMLElement>(`[aria-label="${label}"]`);

const currentNav = (app: View): string =>
  (
    app.container.querySelector<HTMLElement>('[data-role="bottom-nav"] [aria-current="true"], [data-role="app-sidebar"] nav [aria-current="true"]')
      ?.textContent ?? ''
  ).trim();

const dialogs = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const importDialog = (): HTMLElement | null =>
  dialogs().find((item) => item.querySelector(`[aria-label="${importFlowCopy.stepsAria}"]`) !== null) ?? null;
const importStep = (): string => importDialog()?.querySelector('[data-role="step-compact"]')?.textContent?.trim() ?? '';
const stepText = (step: number): string => importFlowCopy.compactStep(step, importFlowCopy.steps.length, importFlowCopy.steps[step - 1] ?? '');
const pasteBox = (): HTMLTextAreaElement | null => importDialog()?.querySelector<HTMLTextAreaElement>('textarea[aria-label="粘贴课表页面内容"]') ?? null;

async function pickChannel(channel: 'paste' | 'manual'): Promise<void> {
  importDialog()?.querySelector<HTMLElement>(`[data-role="channel-card"][data-channel="${channel}"]`)?.click();
  await flush(10);
}

async function closeImport(): Promise<void> {
  importDialog()?.querySelector<HTMLElement>('button[aria-label="关闭"]')?.click();
  await waitFor(() => importDialog() === null);
  await flush(4);
}

async function pressKey(init: KeyboardEventInit): Promise<void> {
  document.body.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  await flush(12);
}

const emptyState = (app: View): HTMLElement | null => app.container.querySelector<HTMLElement>('[data-role="week-empty"]');
const buttonTexts = (root: HTMLElement | null): string[] =>
  [...(root?.querySelectorAll('button') ?? [])].map((item) => (item.textContent ?? '').trim());

/** 临时把视口报成桌面，返回还原函数。 */
function installDesktopViewport(): () => void {
  const original = globalThis.matchMedia;
  const install = (value: typeof globalThis.matchMedia): void => {
    Object.defineProperty(globalThis, 'matchMedia', { value, configurable: true, writable: true });
  };
  install(((query: string) => ({ ...original(query), matches: /min-width: (?:768|1024|1440)px/.test(query) })) as typeof globalThis.matchMedia);
  return () => install(original);
}

/** 清单里按分段列出的分组 id。 */
const listedSections = (root: HTMLElement): string =>
  [...root.querySelectorAll<HTMLElement>('[data-role="settings-nav-section"]')]
    .map((section) => {
      const ids = [...section.querySelectorAll<HTMLElement>('[data-role="settings-nav-item"]')].map((item) => item.dataset['group'] ?? '');
      return `${section.getAttribute('role') ?? ''}:${section.getAttribute('aria-label') ?? ''}=${ids.join(',')}`;
    })
    .join(' | ');

const EXPECTED_SECTIONS = [
  'group:课程=semesters,slots',
  'group:提醒与显示=reminders,appearance,timetable,widget,time',
  'group:数据与同步=storage,backup,webdav,lan',
  `group:其他=${featureVisible('ai') ? 'ai,' : ''}update,maintenance,about`,
].join(' | ');

async function settingsAndShortcutCases(check: Check): Promise<void> {
  const app = await openApp(await newStorage({ course: true }));
  try {
    await openSettingsPage(app.container);
    const ids = settingsNavItems(app.container).map((item) => item.dataset['group'] ?? '');
    check(
      '设置清单分成四段，每个分组只出现一次',
      listedSections(app.container) === EXPECTED_SECTIONS && new Set(ids).size === ids.length,
      listedSections(app.container),
    );
    check(
      '设置清单首组叫「学期与课程」，没有「设备与同步」',
      (settingsNavItems(app.container)[0]?.textContent ?? '').startsWith('学期与课程') &&
        !(app.container.textContent ?? '').includes('设备与同步'),
      settingsNavItems(app.container)[0]?.textContent ?? '(无)',
    );

    await pressKey({ key: '1', code: 'Digit1', altKey: true });
    await pressKey({ key: '3', code: 'Digit3', altKey: true });
    const third = currentNav(app);
    await pressKey({ key: '4', code: 'Digit4', altKey: true });
    const help = app.container.querySelector('[data-role="help-view"]') !== null;
    await pressKey({ key: '2', code: 'Digit2', altKey: true });
    const second = currentNav(app);
    await pressKey({ key: '5', code: 'Digit5', altKey: true });
    check(
      'Alt+3 进设置、Alt+4 进帮助，Alt+5 不切页',
      third === '设置' && help && second === '日程' && currentNav(app) === '日程',
      `Alt+3=${third} Alt+4=${help ? '帮助' : '(不是帮助)'} Alt+5 前后=${second}/${currentNav(app)}`,
    );
  } finally {
    await closeApp(app);
  }

  const restore = installDesktopViewport();
  const desktop = await openApp(await newStorage({ course: true }));
  try {
    const entries = buttonTexts(desktop.container.querySelector<HTMLElement>('[data-role="app-sidebar"] nav'));
    const expected = ['课表', '日程', '设置', '帮助', ...(featureVisible('ai') ? ['AI 助手'] : [])];
    check('桌面侧栏：课表、日程、设置、帮助与 AI 助手', entries.join('/') === expected.join('/'), entries.join('/'));
  } finally {
    await closeApp(desktop);
    restore();
  }
}

const windowStartOf = (app: View): string => app.container.querySelector('[data-role="window-nav"]')?.getAttribute('data-window-start') ?? '(无)';

/** ←/→ 与 T 只在课表页翻页；停在离开今天的一屏，按 T 也看得出有没有动。 */
async function arrowKeyCases(check: Check): Promise<void> {
  const app = await openApp(await newStorage({ course: true }));
  const show = async (label: string): Promise<void> => {
    clickByText(app.container, label);
    await waitFor(() => currentNav(app) === label);
    await flush(12);
  };
  try {
    const home = windowStartOf(app);
    await pressKey({ key: 'ArrowRight' });
    const parked = windowStartOf(app);
    for (const page of ['日程', '设置']) {
      const after: string[] = [];
      for (const key of ['ArrowRight', 'ArrowLeft', 't']) {
        await show(page);
        const reached = currentNav(app) === page;
        await pressKey({ key });
        await show('课表');
        after.push(reached ? windowStartOf(app) : `没进${page}页`);
      }
      check(
        `${page}页按 ←/→ 与 T：课表停在原来的一屏`,
        parked > home && after.every((start) => start === parked),
        `原来=${parked} 按 →/←/T 后=${after.join('/')}`,
      );
    }
    await pressKey({ key: 'ArrowRight' });
    const next = windowStartOf(app);
    await pressKey({ key: 't' });
    check('回到课表页按 → 仍翻一屏，按 T 回到今天', next > parked && windowStartOf(app) === home, `→ ${next}，T ${windowStartOf(app)}`);
  } finally {
    await closeApp(app);
  }

  const tabs = await openApp(await newStorage({ course: true }));
  const tab = (label: string): HTMLElement | undefined =>
    [...tabs.container.querySelectorAll<HTMLElement>('[role="tab"]')].find((item) => (item.textContent ?? '').trim() === label);
  const selected = (): string => (tabs.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? '').trim();
  const pressOn = async (label: string, key: string): Promise<boolean> => {
    const target = tab(label);
    target?.focus();
    const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target?.dispatchEvent(event);
    await flush(12);
    return event.defaultPrevented;
  };
  const { weekTab, dayTab } = appShellCopy.toolbar;
  try {
    const start = windowStartOf(tabs);
    const usedRight = await pressOn(weekTab, 'ArrowRight');
    const toDay = `${selected()} ${windowStartOf(tabs)}`;
    const day = (tabs.container.querySelector('[data-role="day-date"]')?.textContent ?? '').trim();
    check(
      '焦点在「周」标签上按 →：切到日视图，课表不翻页',
      usedRight && start !== '(无)' && toDay === `${dayTab} ${start}` && day !== '',
      `已处理=${usedRight} ${toDay} 日期=${day}`,
    );
    const usedLeft = await pressOn(dayTab, 'ArrowLeft');
    const toWeek = `${selected()} ${windowStartOf(tabs)}`;
    clickTab(tabs.container, dayTab);
    await flush(12);
    const dayAfter = (tabs.container.querySelector('[data-role="day-date"]')?.textContent ?? '').trim();
    check(
      '焦点在「日」标签上按 ←：切回周视图，日期与课表都不翻',
      usedLeft && toWeek === `${weekTab} ${start}` && dayAfter === day,
      `已处理=${usedLeft} ${toWeek} 日期=${day}→${dayAfter}`,
    );
  } finally {
    await closeApp(tabs);
  }
}

async function resumeCase(check: Check): Promise<void> {
  const storage = await newStorage({ course: true });
  await storage.writeMeta(UPDATE_RESUME_META_KEY, JSON.stringify({ view: 'devices', at: Date.now() }));
  const app = await openApp(storage);
  try {
    const resumed = await waitFor(() => settingsNav(app.container) !== null);
    check('旧版本更新前停在「设备与同步」：重启后进设置页', resumed && currentNav(app) === '设置', currentNav(app));
  } finally {
    await closeApp(app);
  }
}

async function importCases(check: Check): Promise<void> {
  const storage = await newStorage({ course: false });
  const app = await openApp(storage);
  try {
    const first = emptyState(app);
    check(
      '学期里没有课程：周视图给出导入课表、手动添加、恢复备份',
      (first?.textContent ?? '').includes(weekCopy.firstTitle) &&
        buttonTexts(first).join('/') === [weekCopy.importAction, weekCopy.firstManual, weekCopy.firstRestore].join('/'),
      first?.textContent ?? '(无空态)',
    );

    // 空态 → 导入：弹窗开在课表页上，关掉仍在课表页
    const openFromEmpty = async (): Promise<void> => {
      const empty = emptyState(app);
      if (empty !== null) clickByText(empty, weekCopy.importAction);
      await waitFor(() => importDialog() !== null);
      await flush(4);
    };
    await openFromEmpty();
    const openedOn = currentNav(app);
    const openedStep = importStep();
    await pickChannel('paste');
    const box = pasteBox();
    if (box !== null) setInputValue(box, '上一次粘贴的课表');
    await flush(4);
    const typed = pasteBox()?.value === '上一次粘贴的课表' && importStep() === stepText(2);
    await closeImport();
    check(
      '空态的导入课表：在课表页上打开弹窗，关掉仍在课表页',
      openedOn === '课表' && openedStep === stepText(1) && importDialog() === null && currentNav(app) === '课表' && emptyState(app) !== null,
      `打开时=${openedOn} ${openedStep} 关掉后=${currentNav(app)}`,
    );
    await openFromEmpty();
    const reopenedStep = importStep();
    await pickChannel('paste');
    check(
      '再次打开导入课表：从第一步开始，不带上一次的文字',
      typed && reopenedStep === stepText(1) && pasteBox() !== null && pasteBox()?.value === '',
      `填过=${typed} 重开=${reopenedStep} 文字=${pasteBox()?.value ?? '(无输入框)'}`,
    );

    // 导入里的「查看帮助」：收起弹窗进帮助，Esc 回来源页
    importDialog()?.querySelector<HTMLElement>('[data-role="help-link"][data-help-target="import-paste-page"]')?.click();
    await flush(12);
    const helped =
      importDialog() === null &&
      app.container.querySelector<HTMLDetailsElement>('[data-role="help-entry"][data-help-id="import-paste-page"]')?.open === true;
    await pressKey({ key: 'Escape' });
    check(
      '导入弹窗里的「查看帮助」：关掉弹窗并展开对应条目，Esc 回到课表',
      helped && currentNav(app) === '课表' && app.container.querySelector('[data-role="help-view"]') === null && importDialog() === null,
      `帮助=${helped} 回到=${currentNav(app)}`,
    );

    // 日程页的「＋」同样就地打开；从那里进帮助，Esc 回日程页
    clickByText(app.container, '日程');
    await flush(12);
    await openAddAction(app.container, addMenuCopy.actions.import);
    const onSchedule = importDialog() !== null && currentNav(app) === '日程';
    await pickChannel('paste');
    importDialog()?.querySelector<HTMLElement>('[data-role="help-link"]')?.click();
    await flush(12);
    const helpFromSchedule = app.container.querySelector('[data-role="help-view"]') !== null;
    await pressKey({ key: 'Escape' });
    check(
      '日程页打开的导入弹窗进帮助后，Esc 回到日程页',
      onSchedule && helpFromSchedule && currentNav(app) === '日程',
      `日程页打开=${onSchedule} 帮助=${helpFromSchedule} 回到=${currentNav(app)}`,
    );

    const courseForm = (): HTMLElement | null =>
      dialogs().find((item) => (item.textContent ?? '').includes(courseFormCopy.createTitle) && item.querySelector('input') !== null) ?? null;
    const cancelCourseForm = async (): Promise<void> => {
      const form = courseForm();
      if (form !== null) clickByText(form, '取消');
      await waitFor(() => courseForm() === null);
      await flush(4);
    };
    await openAddAction(app.container, addMenuCopy.actions.import);
    await pickChannel('manual');
    await waitFor(() => courseForm() !== null);
    check(
      '导入弹窗选「手动添加」：关掉导入并打开课程表单，仍在原来的页面',
      importDialog() === null && courseForm() !== null && currentNav(app) === '日程',
      `导入=${importDialog() === null ? '已关' : '还在'} 表单=${courseForm() === null ? '无' : '有'} 当前=${currentNav(app)}`,
    );
    await cancelCourseForm();

    clickByText(app.container, '课表');
    await flush(12);
    const manualEmpty = emptyState(app);
    if (manualEmpty !== null) clickByText(manualEmpty, weekCopy.firstManual);
    const manualOpened = await waitFor(() => courseForm() !== null);
    check('空态的「手动添加」直接打开课程表单', manualOpened && importDialog() === null && currentNav(app) === '课表');
    await cancelCourseForm();

    const restoreEmpty = emptyState(app);
    if (restoreEmpty !== null) clickByText(restoreEmpty, weekCopy.firstRestore);
    await waitFor(() => settingsNav(app.container) !== null);
    await flush(8);
    check(
      '空态的「恢复备份」打开设置里的本地存储分组',
      settingsSubpageOpen(app.container) &&
        activeSettingsGroup(app.container) === 'storage' &&
        buttonTexts(app.container).includes(transferCopy.importBackup),
      `当前=${currentNav(app)}/${activeSettingsGroup(app.container)}`,
    );
  } finally {
    await closeApp(app);
  }

  // 有课程、只是没有排课：回到原来的空态，只给「导入课表」
  const unscheduled = await newStorage({ course: false });
  const [semester] = await listSemesters(unscheduled, USER_ID);
  await createCourse(unscheduled, { semesterId: String(semester?.['id'] ?? ''), name: '还没排课的课' });
  const quiet = await openApp(unscheduled);
  try {
    const text = emptyState(quiet)?.textContent ?? '';
    check(
      '学期里有课、这一屏没有：显示原来的空态，只给导入课表',
      text.includes(weekCopy.vacuumTitle) && !text.includes(weekCopy.firstTitle) && buttonTexts(emptyState(quiet)).join('/') === weekCopy.importAction,
      text || '(无空态)',
    );
  } finally {
    await closeApp(quiet);
  }
}

const formDate = (): string => (byLabel(todoFormCopy.dateLabel.todo) as HTMLInputElement | null)?.value ?? '(无)';

async function newTodo(app: View): Promise<string> {
  await openAddAction(app.container, addMenuCopy.actions.todo);
  await waitFor(() => document.querySelector('[data-role="todo-form"]') !== null);
  return formDate();
}

async function closeTodo(): Promise<void> {
  const form = document.querySelector<HTMLElement>('[data-role="todo-form"]');
  if (form !== null) clickByText(form, todoFormCopy.cancel);
  await waitFor(() => document.querySelector('[data-role="todo-form"]') === null);
  await flush(4);
}

async function defaultDateCases(check: Check): Promise<void> {
  const storage = await newStorage({ course: true });
  const app = await openApp(storage);
  const viewDay = async (date: string): Promise<void> => {
    if (currentNav(app) !== '日程') {
      clickByText(app.container, '日程');
      await flush(12);
    }
    const input = byLabel(scheduleCopy.viewDateLabel);
    if (input !== null) setInputValue(input, date);
    await flush(8);
  };
  try {
    const weekDate = await newTodo(app);
    await closeTodo();
    check('周视图新建日程：默认今天', weekDate === TODAY, weekDate);

    await viewDay('2026-10-21');
    const viewed = await newTodo(app);
    await closeTodo();
    await viewDay('2026-10-22');
    const followed = await newTodo(app);
    check('日程页新建日程：默认正在看的那天，换一天跟着换', viewed === '2026-10-21' && followed === '2026-10-22', `${viewed} → ${followed}`);

    const date = byLabel(todoFormCopy.dateLabel.todo);
    if (date !== null) setInputValue(date, '2026-10-30');
    await flush(2);
    await closeTodo();
    await viewDay('2026-10-23');
    const kept = await newTodo(app);
    check('手动改过日期的草稿：换一天再打开仍是改过的日期', kept === '2026-10-30', kept);

    const title = byLabel(todoFormCopy.titleLabel.todo);
    if (title !== null) setInputValue(title, '改过日期的日程');
    await flush(2);
    const form = document.querySelector<HTMLElement>('[data-role="todo-form"]');
    if (form !== null) clickByText(form, todoFormCopy.saveButton);
    await waitFor(() => document.querySelector('[data-role="todo-form"]') === null, 80);
    await flush(8);
    const saved = (await storage.collection<EventRow>('events').getAll()).find((row) => row.title === '改过日期的日程');
    await viewDay('2026-10-24');
    const next = await newTodo(app);
    await closeTodo();
    check(
      '保存后再新建：不沿用上一条改过的日期，默认正在看的那天',
      saved?.on_date === '2026-10-30' && next === '2026-10-24',
      `上一条=${saved?.on_date ?? '(没存上)'} 新建=${next}`,
    );
  } finally {
    await closeApp(app);
  }

  const day = await openApp(await newStorage({ course: true }));
  try {
    clickTab(day.container, appShellCopy.toolbar.dayTab);
    await waitFor(() => day.container.querySelector('[data-role="day-date"]') !== null);
    byLabel(appShellCopy.toolbar.nextDayAria)?.click();
    await flush(8);
    byLabel(appShellCopy.toolbar.nextDayAria)?.click();
    await flush(8);
    const shown = (day.container.querySelector('[data-role="day-date"]')?.textContent ?? '').trim();
    const date = await newTodo(day);
    await closeTodo();
    const [, month = '', dayOfMonth = ''] = date.split('-');
    check(
      '日视图新建日程：默认日视图里的那天',
      date !== TODAY && shown.startsWith(`${Number(month)}/${Number(dayOfMonth)} `),
      `日视图=${shown} 表单=${date}`,
    );
  } finally {
    await closeApp(day);
  }
}

async function scheduleBarCases(check: Check): Promise<void> {
  const addMenu = (app: View): Element | null => app.container.querySelector(`summary[aria-label="${scheduleCopy.addMenu}"]`);
  const phone = await openApp(await newStorage({ course: true }));
  try {
    clickByText(phone.container, '日程');
    await flush(12);
    const fab = phone.container.querySelector(`button[aria-label="${addMenuCopy.menuLabel}"]`) !== null;
    phone.container.querySelector<HTMLElement>(`button[aria-label="${appShellCopy.toolbar.searchAria}"]`)?.click();
    const searching = await waitFor(() => byLabel(searchCopy.inputLabel) !== null);
    check(
      '手机日程页：顶部有搜索，没有「添加」菜单，悬浮「＋」还在',
      searching && addMenu(phone) === null && fab,
      `搜索=${searching} 菜单=${addMenu(phone) !== null} 「＋」=${fab}`,
    );
    await pressKey({ key: 'Escape' });
  } finally {
    await closeApp(phone);
  }

  const restore = installDesktopViewport();
  const desktop = await openApp(await newStorage({ course: true }));
  try {
    clickByText(desktop.container, '日程');
    await flush(12);
    const labels = [...desktop.container.querySelectorAll(`[role="menu"][aria-label="${scheduleCopy.addMenu}"] [role="menuitem"]`)].map((item) =>
      (item.textContent ?? '').trim(),
    );
    const { course, todo, exam, import: importLabel, assistant } = addMenuCopy.actions;
    const expected = [course, todo, exam, importLabel, ...(featureVisible('ai') ? [assistant] : [])];
    check('桌面日程页：「添加」菜单含四项新增动作与 AI 助手', addMenu(desktop) !== null && labels.join('/') === expected.join('/'), labels.join('/'));
    const hasSearch = desktop.container.querySelector(`button[aria-label="${appShellCopy.toolbar.searchAria}"]`) !== null;
    clickMenu(desktop.container, scheduleCopy.addMenu, importLabel);
    await waitFor(() => importDialog() !== null);
    check(
      '桌面日程页：有搜索按钮，「添加 → 导入课表」就地打开',
      hasSearch && importDialog() !== null && currentNav(desktop) === '日程',
      `搜索=${hasSearch} 当前=${currentNav(desktop)}`,
    );
  } finally {
    await closeApp(desktop);
    restore();
  }
}

async function semesterMenuCase(check: Check): Promise<void> {
  const storage = await newStorage({ course: true });
  const [current] = await listSemesters(storage, USER_ID);
  const currentId = String(current?.['id'] ?? '');
  const other = await createSemester(storage, { userId: USER_ID, name: '另一个学期', startDate: '2027-03-01', totalWeeks: 18, timeZone: TIME_ZONE });
  await updateSemester(storage, String(other['id']), { is_active: 0 });
  await updateSemester(storage, currentId, { is_active: 1 });
  const activeIds = async (): Promise<string> =>
    (await listSemesters(storage, USER_ID)).filter((row) => row.is_active === 1).map((row) => row.id).join(',');
  const app = await openApp(storage);
  try {
    const trigger = app.container.querySelector<HTMLElement>(`[aria-label="${appShellCopy.toolbar.semesterAria}"]`);
    if (trigger !== null) pressEnter(trigger);
    await waitFor(() => document.querySelector('[role="option"]') !== null);
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    const texts = options.map((item) => (item.textContent ?? '').trim());
    const last = options.at(-1);
    if (last !== undefined) pressEnter(last);
    await waitFor(() => settingsNav(app.container) !== null);
    await flush(8);
    const active = await activeIds();
    check(
      '学期菜单末尾是「管理学期与课程」，点了进设置的学期与课程，不切换学期',
      texts.join('/') === `${SEMESTER}/另一个学期/管理学期与课程` &&
        currentNav(app) === '设置' &&
        settingsSubpageOpen(app.container) &&
        activeSettingsGroup(app.container) === 'semesters' &&
        active === currentId,
      `选项=${texts.join('/')} 当前=${currentNav(app)}/${activeSettingsGroup(app.container)} 学期未变=${active === currentId}`,
    );
  } finally {
    await closeApp(app);
  }
}

/** 装成安卓壳，只实现接收分享；返回还原函数。 */
function installShareTarget(): { send: (raw: Awaited<ReturnType<ShareTargetPlugin['take']>>) => void; restore: () => void } {
  const scope = globalThis as { Capacitor?: unknown };
  const capacitor = scope.Capacitor;
  let pending: Awaited<ReturnType<ShareTargetPlugin['take']>> = {};
  let notify: () => void = () => {};
  sharePlugin = {
    take: async () => {
      const taken = pending;
      pending = {};
      return taken;
    },
    addListener: async (_name, listener) => {
      notify = listener;
      return { remove: async () => {} };
    },
  };
  // 安卓壳启动时会申请通知权限，通知插件的网页实现只看 window 上有没有 Notification
  Object.defineProperty(window, 'Notification', { value: globalThis.Notification, configurable: true, writable: true });
  scope.Capacitor = Object.defineProperty({}, 'isNativePlatform', { get: () => () => true, set: () => {} });
  return {
    send: (raw) => {
      pending = raw;
      notify();
    },
    restore: () => {
      scope.Capacitor = capacitor;
      Reflect.deleteProperty(window, 'Notification');
      sharePlugin = null;
    },
  };
}

const base64 = (text: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

async function shareCases(check: Check): Promise<void> {
  const source = await newStorage({ course: true });
  const backup = JSON.stringify(await exportBackup(source, { modules: BACKUP_MODULES }));
  const share = installShareTarget();
  const app = await openApp(await newStorage({ course: true }));
  try {
    clickByText(app.container, '日程');
    await flush(12);
    share.send({ type: 'file', name: '课表.html', mimeType: 'text/html', data: base64('<table><tr><td>分享来的网页</td></tr></table>') });
    const shown = await waitFor(() => (pasteBox()?.value ?? '').includes('分享来的网页'), 80);
    const page = currentNav(app);
    await closeImport();
    check(
      '分享课表网页：在当前页打开导入弹窗并填好原文，关掉仍在这一页',
      shown && page === '日程' && importDialog() === null && currentNav(app) === '日程',
      `弹窗=${shown} 当时=${page} 关掉后=${currentNav(app)}`,
    );
    await openAddAction(app.container, addMenuCopy.actions.import);
    const step = importStep();
    await pickChannel('paste');
    check('分享过后再点「＋」导入课表：从第一步开始，不带分享的内容', step === stepText(1) && pasteBox()?.value === '', `${step} 文字=${pasteBox()?.value ?? '(无输入框)'}`);
    await closeImport();

    share.send({ type: 'file', name: '备份.json', mimeType: 'application/json', data: base64(backup) });
    const choosing = (): boolean => dialogs().some((item) => item.querySelector('input[aria-label^="导入 "]') !== null);
    const asked = await waitFor(choosing, 80);
    check(
      '分享备份文件：打开设置里的本地存储分组与导入对话框',
      asked && currentNav(app) === '设置' && activeSettingsGroup(app.container) === 'storage' && settingsSubpageOpen(app.container),
      `对话框=${asked} 当前=${currentNav(app)}/${activeSettingsGroup(app.container)}`,
    );
  } finally {
    await closeApp(app);
    share.restore();
  }
}

async function scanCase(check: Check): Promise<void> {
  const PAIRINGS = 'dt.lan.pairings.v1';
  globalThis.localStorage?.removeItem(PAIRINGS);
  const realFetch = globalThis.fetch;
  let pairs = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const { pathname } = new URL(typeof input === 'string' ? input : String(input), 'http://localhost');
    if (pathname === '/pair') pairs += 1;
    const body = pathname === '/ping' ? { ok: true } : { token: 'd'.repeat(32), expiresAt: Date.now() + 86_400_000, schemaVersion: 1 };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  setPairScannerForTests({ scan: async () => formatPairPayload({ host: '192.168.1.80', port: 8765, code: '333333', name: '扫到的电脑' }), available: true });
  const app = await openApp(await newStorage({ course: true }));
  try {
    byLabel(scanCopy.entryAria)?.click();
    const paired = await waitFor(() => app.container.querySelector('[data-role="lan-paired-item"]') !== null, 80);
    const place = `${currentNav(app)}/${activeSettingsGroup(app.container)}`;
    const first = pairs;
    // 离开再回来：请求已经用过，不会再配对一次
    await openSettingsPage(app.container);
    settingsNavItems(app.container).find((item) => item.dataset['group'] === 'lan')?.click();
    await flush(16);
    check(
      '扫到配对信息：打开设置里的局域网同步并配对，离开再回来不重复配对',
      paired && place === '设置/lan' && first === 1 && pairs === 1,
      `已配对=${paired} 当前=${place} 配对请求=${first}/${pairs}`,
    );
  } finally {
    await closeApp(app);
    setPairScannerForTests(null);
    globalThis.fetch = realFetch;
    globalThis.localStorage?.removeItem(PAIRINGS);
  }
}

export async function runNavigationCases(check: Check): Promise<void> {
  await settingsAndShortcutCases(check);
  await arrowKeyCases(check);
  await resumeCase(check);
  await importCases(check);
  await defaultDateCases(check);
  await scheduleBarCases(check);
  await semesterMenuCase(check);
  await shareCases(check);
  await scanCase(check);
}
