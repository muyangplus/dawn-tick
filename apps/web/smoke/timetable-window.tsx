// 课表页：侧栏、快捷键、翻页边界、放假、拖动改期与课程详情。
import { adjustCopy } from '../src/copy/timetable-adjust.ts';
import { courseReminderCopy } from '../src/copy/home-reminder.ts';
import { appShellCopy } from '../src/copy/app-shell.ts';
import { assistantPanelCopy } from '../src/copy/assistant.ts';
import { AppSidebar, DESKTOP_NAV } from '../src/components/nav.tsx';
import { PAGE_SHORTCUTS, pageShortcut, shortcutGroups } from '../src/lib/shortcuts.ts';
import { shortcutsCopy } from '../src/copy/shortcuts.ts';
import {
  clickByLabel,
  clickByText,
  clickLessonCard,
  dragLesson,
  flush,
  mount,
  quickDragLesson,
  tapLessonCard,
  triggerText,
} from './kit.tsx';
import { courseReminderCases, savedAdvances, waitForAsync } from './reminder-cases.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runTimetableWindowCases(check: Check): Promise<void> {
  const { view, windowNav, windowStartOf, todayText, holidayStartText, holidaySecondText } = await openSession();
  const text = view.container.textContent ?? '';
  check('快捷键 T 回到以今天开头的窗口', windowStartOf() === todayText, windowStartOf());
  // 冒烟跑在移动端断点（不渲染侧栏），这里单独挂一次侧栏核对入口
  let sidebarAssistant = 0;
  let sidebarShortcuts = 0;
  const sidebar = mount(
    <AppSidebar current="timetable" onSelect={() => {}} appName="晓刻 DawnTick" subtitle="第 1 周" onAssistant={() => (sidebarAssistant += 1)} onShortcuts={() => (sidebarShortcuts += 1)} />,
  );
  await flush(4);
  const sidebarText = sidebar.container.querySelector('[data-role="app-sidebar"]')?.textContent ?? '';
  const shortcutEntries = [...sidebar.container.querySelectorAll<HTMLElement>('[data-role="open-shortcuts"]')];
  shortcutEntries[0]?.click();
  check(
    '侧栏底部有唯一的快捷键入口，点击打开快捷键',
    shortcutEntries.length === 1 &&
      (shortcutEntries[0]?.textContent ?? '').includes(shortcutsCopy.title) &&
      sidebarShortcuts === 1,
    `入口 ${shortcutEntries.length} 处，点击=${sidebarShortcuts}`,
  );
  const sidebarKeys = [...sidebar.container.querySelectorAll('nav [aria-keyshortcuts]')].map(
    (item) => `${(item.textContent ?? '').trim()}=${item.getAttribute('aria-keyshortcuts') ?? ''}`,
  );
  check(
    'Alt + 数字的顺序与桌面侧栏一致',
    DESKTOP_NAV.map((item) => item.id).join('/') === PAGE_SHORTCUTS.join('/') &&
      sidebarKeys.join('/') === DESKTOP_NAV.map((item) => `${item.label}=${pageShortcut(item.id)}`).join('/'),
    sidebarKeys.join(' / ') || '(无)',
  );
  const sidebarHelp = [...sidebar.container.querySelectorAll('button')].find(
    (item) => (item.textContent ?? '').trim() === '帮助',
  );
  check('桌面侧栏在设置/设备同一导航体系内提供「帮助」', sidebarHelp !== undefined, sidebarText.slice(0, 60));
  const sidebarEntry = sidebar.container.querySelector<HTMLElement>('[data-role="open-assistant"]');
  sidebarEntry?.click();
  check(
    '桌面侧栏有 AI 助手入口，点击打开助手',
    (sidebarEntry?.textContent ?? '').trim() === assistantPanelCopy.title && sidebarAssistant === 1,
    `${sidebarEntry?.textContent ?? '(无)'} 点击=${sidebarAssistant}`,
  );
  const sidebarView = (props: { assistantOpen?: boolean; tight?: boolean }): void =>
    sidebar.root.render(
      <AppSidebar current="timetable" onSelect={() => {}} appName="晓刻 DawnTick" subtitle="第 1 周" onAssistant={() => {}} onShortcuts={() => {}} {...props} />,
    );
  const sidebarState = (): string => {
    const entry = sidebar.container.querySelector<HTMLElement>('[data-role="open-assistant"]');
    const toggle = sidebar.container.querySelector(
      `button[aria-label="${appShellCopy.nav.collapseSidebar}"], button[aria-label="${appShellCopy.nav.expandSidebar}"]`,
    );
    const folded = (entry?.textContent ?? '').trim() === '' && entry?.getAttribute('aria-label') === appShellCopy.nav.assistant;
    return `${folded ? '折叠' : '展开'}/${toggle === null ? '无按钮' : '有按钮'}/${entry?.getAttribute('aria-expanded') ?? '(无)'}`;
  };
  const storedFold = (): string | null => globalThis.localStorage.getItem('dt.settings.collapsed');
  const foldBefore = storedFold();
  const sidebarClosed = sidebarState();
  sidebarView({ assistantOpen: true });
  await flush(4);
  const sidebarOpened = sidebarState();
  check(
    '侧栏助手入口的 aria-expanded 跟随面板开合',
    sidebarClosed === '展开/有按钮/false' && sidebarOpened === '展开/有按钮/true',
    `关=${sidebarClosed} 开=${sidebarOpened}`,
  );
  sidebarView({ assistantOpen: true, tight: true });
  await flush(4);
  const sidebarTight = sidebarState();
  const foldTight = storedFold();
  sidebarView({});
  await flush(4);
  check(
    '侧栏空间不够时临时折叠并隐藏折叠按钮，不改本地记录，空间够了恢复展开',
    sidebarTight === '折叠/无按钮/true' && sidebarState() === '展开/有按钮/false' && foldTight === foldBefore && storedFold() === foldBefore,
    `临时=${sidebarTight} 恢复=${sidebarState()} 记录=${foldBefore ?? '(无)'} → ${storedFold() ?? '(无)'}`,
  );
  sidebar.root.render(<AppSidebar current="timetable" onSelect={() => {}} appName="晓刻 DawnTick" subtitle="第 1 周" onAssistant={null} onShortcuts={() => {}} />);
  await flush(4);
  check('渠道不提供 AI 时侧栏没有助手入口', sidebar.container.querySelector('[data-role="open-assistant"]') === null, '');
  sidebar.root.unmount();
  sidebar.container.remove();

  // 全局快捷键：Alt + 数字切页，? 打开快捷键弹窗，弹窗打开时背景不切页
  const pressKey = async (init: KeyboardEventInit): Promise<void> => {
    document.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    await flush(16);
  };
  const currentPage = (): string =>
    (view.container.querySelector('[data-role="bottom-nav"] [aria-current="true"]')?.textContent ?? '').trim();
  const shortcutsDialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="shortcuts-dialog"]');
  await pressKey({ key: '2', code: 'Digit2', altKey: true });
  check('Alt+2 切到日程', currentPage() === '日程' && windowNav() === null, currentPage());
  await pressKey({ key: '1', code: 'Digit1', altKey: true });
  check('Alt+1 切回课表', currentPage() === '课表' && windowNav() !== null, currentPage());
  await pressKey({ key: '?', code: 'Slash', shiftKey: true });
  const shortcutRows = shortcutsDialog()?.querySelectorAll('[data-role="shortcut-row"]').length ?? 0;
  check(
    '按 ? 打开快捷键弹窗并列出全部快捷键',
    shortcutRows === shortcutGroups().reduce((sum, group) => sum + group.rows.length, 0),
    `${shortcutRows} 行`,
  );
  await pressKey({ key: '2', code: 'Digit2', altKey: true });
  check('快捷键弹窗打开时 Alt+2 不切页', shortcutsDialog() !== null && currentPage() === '课表', currentPage());
  await pressKey({ key: 'Escape', code: 'Escape' });
  check('Esc 关闭快捷键弹窗，仍在课表页', shortcutsDialog() === null && currentPage() === '课表', currentPage());

  // P2-06：周模式与日模式同一份边界口径 —— 第 1 周的「上一屏」置灰、窗口不再越过学期边界
  const navButton = (label: '上一屏' | '下一屏'): HTMLButtonElement | null =>
    view.container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const stepWindowBy = async (label: '上一屏' | '下一屏'): Promise<void> => {
    const before = windowStartOf();
    if (clickByLabel(view.container, label)) await flush(12);
    // 重载还没落地时窗口不动：再等一轮，避免把慢一拍的渲染当成翻不动
    if (windowStartOf() === before) await flush(20);
  };
  for (let index = 0; index < 12 && navButton('上一屏')?.disabled === false; index += 1) {
    await stepWindowBy('上一屏');
  }
  check(
    '第 1 周的「上一屏」置灰',
    navButton('上一屏')?.disabled === true && windowNav()?.getAttribute('data-window-week') === '1',
    `起=${windowStartOf()} 周=${windowNav()?.getAttribute('data-window-week') ?? '(无)'}`,
  );
  if (clickByLabel(view.container, '下一屏')) await flush(24);
  check(
    '第 1 周仍能往后翻一屏',
    windowNav()?.getAttribute('data-window-week') === '2',
    `周=${windowNav()?.getAttribute('data-window-week') ?? '(无)'}`,
  );
  if (clickByLabel(view.container, '回到今天')) await flush(30);
  check('边界用例后回到今天的窗口', windowStartOf() === todayText, windowStartOf());
  check(
    '放假日课程灰显',
    text.includes('放假') && view.container.querySelector('[data-tone="holiday"]') !== null,
    '',
  );
  check(
    '课表不再依赖左右滑动',
    view.container.querySelector('.overflow-x-auto') === null &&
      view.container.querySelector('[class*="min-w-[40rem]"]') === null,
    '',
  );
  const timetableLabels = [...view.container.querySelectorAll('[data-role="lab-label"]')].map((node) =>
    (node.textContent ?? '').trim(),
  );
  check(
    '日程按开关显示在课表上，实验默认显示',
    timetableLabels.includes('实验') && timetableLabels.includes('日程'),
    timetableLabels.join(' / ') || '(无课表条目)',
  );
  // 课表里的待办条目要显示所属课程
  const eventCell = [...view.container.querySelectorAll('[data-role="lab-label"]')]
    .map((node) => node.closest('div[data-tone]') ?? node.parentElement?.parentElement ?? null)
    .find((node) => (node?.textContent ?? '').includes('组会'));
  check(
    '课表里的待办显示所属课程',
    (eventCell?.textContent ?? '').includes('概率论'),
    (eventCell?.textContent ?? '(未找到条目)').slice(0, 40),
  );

  // ③ 放假优先于非本周：今天既放假、又不在上课周的「概率论」必须按放假渲染；组会条目也带「概率论」，要排除
  const holidayGhostCard = [
    ...view.container.querySelectorAll(`[data-date="${todayText}"] [data-role="course-card"]`),
  ].find((item) => (item.textContent ?? '').includes('概率') && item.querySelector('[data-role="lab-label"]') === null);
  const holidayGhostTone = holidayGhostCard?.getAttribute('data-tone') ?? '(未找到)';
  check(
    '放假与非本周同时成立时按放假渲染',
    holidayGhostTone === 'holiday' && holidayGhostCard?.getAttribute('data-dashed') === null,
    `${holidayGhostTone} / dashed=${holidayGhostCard?.getAttribute('data-dashed') ?? 'null'}`,
  );

  // ④ 多天假期：第一天卡片上显示假期名称，第二天起只显示「放假」
  // 用每天都有的「往期课」取卡片，否则这条断言只在假期第一天恰好有课时才成立
  const holidayLabelAt = (date: string, name: string): string | undefined =>
    [...(view.container.querySelector(`[data-date="${date}"]`)?.querySelectorAll('[data-tone="holiday"]') ?? [])]
      .find((item) => (item.textContent ?? '').includes(name))
      ?.querySelector('[data-role="holiday-label"]')
      ?.textContent?.trim();
  const firstDayLabel = holidayLabelAt(holidayStartText, '往期');
  const laterDayLabel = holidayLabelAt(holidaySecondText, '往期');
  check('多天假期第一天卡片显示假期名称', firstDayLabel === '国庆节', firstDayLabel ?? '(未找到)');
  check('假期第二天起只显示放假', laterDayLabel === '放假', laterDayLabel ?? '(未找到)');

  // C1：长按拖动 + 吸附后选生效范围（四选一，主按钮「改期」）
  const heldWithoutMove = await dragLesson(view.container, '高数');
  await flush(6);
  check(
    '原地长按松手不弹调课弹窗',
    heldWithoutMove && document.querySelector('[data-role="adjust-dialog"]') === null,
    '',
  );
  // 落点日期就是目标列（data-day=4 那一列）的日期：从 DOM 读，避免按种子推算
  const dropColumnDate = view.container.querySelector('[data-day="4"]')?.getAttribute('data-date') ?? '';
  const heldAndMoved = await dragLesson(view.container, '高数', { day: 4 });
  await flush(6);
  const moveDialogText = document.body.textContent ?? '';
  const moveDialog = document.querySelector('[data-role="adjust-dialog"]');
  const moveDateInput = document.querySelector<HTMLInputElement>('input[aria-label="调整后日期"]');
  check(
    '长按拖到别列后打开同一个调课弹窗并预填落点',
    heldAndMoved &&
      moveDialog !== null &&
      moveDialogText.includes('调课') &&
      moveDialogText.includes('这一次') &&
      moveDialogText.includes('每周') &&
      moveDialogText.includes('指定周') &&
      moveDialogText.includes('指定日期') &&
      moveDialogText.includes('第 1–2 节') &&
      moveDateInput instanceof window.HTMLInputElement &&
      dropColumnDate !== '' &&
      moveDateInput.value === dropColumnDate,
    `${moveDialogText.slice(-60)} / 落点=${dropColumnDate} / 弹窗=${moveDateInput instanceof window.HTMLInputElement ? moveDateInput.value : '(无日期)'}`,
  );
  const adjustPeriods = [adjustCopy.periodStartLabel, adjustCopy.periodEndLabel].map((label) =>
    moveDialog?.querySelector<HTMLElement>(`[aria-label="${label}"]`) ?? null,
  );
  check(
    '调课弹窗的节次是下拉框，带上课时间',
    adjustPeriods.every((item) => item?.tagName === 'BUTTON' && item.getAttribute('role') === 'combobox') &&
      /^第 1 节 \d{2}:\d{2}$/.test(triggerText(adjustCopy.periodStartLabel)) &&
      /^第 2 节 \d{2}:\d{2}$/.test(triggerText(adjustCopy.periodEndLabel)),
    adjustPeriods.map((item) => (item === null ? '(无)' : `${item.tagName} ${item.textContent ?? ''}`)).join(' / '),
  );
  if (clickByText(document.body, '取消')) await flush(6);
  check('取消调课弹窗后课表不变', (view.container.textContent ?? '').includes('高数'), '');

  // I-10 回归：普通课程卡按住直接拖（不先长按等待）也要打开同一个调课弹窗
  const quickDragged = await quickDragLesson(view.container, '高数', { day: 3 });
  await flush(6);
  check(
    'I-10 课程卡按住直接拖即可打开调课弹窗',
    quickDragged && document.querySelector('[data-role="adjust-dialog"]') !== null,
    quickDragged ? '已拖到第 3 列' : '没找到可拖的课程卡',
  );
  if (clickByText(document.body, '取消')) await flush(6);

  // I-09：课程卡一律留纵向滚动（回归：Android 手指按在正常课程上滚不动页面）
  const lessonTouchActionOf = (selector: string): string => {
    const cell = view.container
      .querySelector<HTMLElement>(selector)
      ?.closest<HTMLElement>('[data-role="lesson-cell"]');
    return cell?.style.touchAction ?? '(无)';
  };
  check(
    'I-09 本周课程卡留纵向滚动',
    lessonTouchActionOf('[data-tone="solid"]') === 'pan-y',
    lessonTouchActionOf('[data-tone="solid"]'),
  );
  check(
    'I-09 非本周卡片留纵向滚动',
    lessonTouchActionOf('[data-dashed="true"]') === 'pan-y',
    lessonTouchActionOf('[data-dashed="true"]'),
  );

  // C1b：单击课程卡打开详情。拖动收尾只抑制紧随的那一次 click，且 pointerdown 会复位抑制标记。
  await dragLesson(view.container, '高数');
  await flush(4);
  const tailClick = clickLessonCard(view.container, '高数');
  await flush(6);
  check(
    '拖动收尾的那次点击不打开详情',
    tailClick && document.querySelector('[data-role="reminder-section"]') === null,
    '',
  );
  // 再拖一次但不补 click（模拟抬手落在卡片外，抑制标记会残留），随后普通单击必须仍能打开详情
  await dragLesson(view.container, '高数');
  await flush(4);
  const tapped = await tapLessonCard(view.container, '高数');
  const detailText = document.body.textContent ?? '';
  check(
    '点课程卡打开详情',
    tapped &&
      document.querySelector('[data-role="reminder-section"]') !== null &&
      detailText.includes('删除整门课'),
    detailText.slice(-60),
  );
  // P0-02：删除排课先弹确认，取消后数据仍在
  const removeScheduleButton = document.querySelector<HTMLElement>('[aria-label="删除该排课"]');
  check(
    '课程详情提供删除排课入口',
    removeScheduleButton !== null,
    removeScheduleButton?.tagName ?? '(无)',
  );
  removeScheduleButton?.click();
  await flush(8);
  const confirmText = document.body.textContent ?? '';
  check(
    '删除排课先弹确认并说明后果',
    confirmText.includes('将删除') && confirmText.includes('8 秒内可撤销'),
    confirmText.slice(-80),
  );
  if (clickByText(document.body, '取消')) await flush(8);
  check(
    '取消删除后排课仍在',
    document.querySelector('[data-role="reminder-section"]') !== null &&
      (view.container.textContent ?? '').includes('高数'),
    '',
  );

  // 课前提醒：区块标题 + 「使用全局配置」子项开关（不再是标题态的复选框）
  const reminderSection = document.querySelector('[data-role="reminder-section"]');
  const globalSwitch = reminderSection?.querySelector<HTMLElement>('[role="switch"][aria-label="使用全局配置"]');
  check(
    '课前提醒为区块标题且全局配置是子项开关',
    reminderSection !== null &&
      (reminderSection.textContent ?? '').includes('课前提醒') &&
      globalSwitch != null &&
      globalSwitch.getAttribute('aria-checked') === 'true' &&
      reminderSection.querySelector('input[type="checkbox"][aria-label="使用全局配置"]') === null &&
      !(reminderSection.textContent ?? '').includes('本课程单独设置'),
    `switch=${globalSwitch?.getAttribute('aria-checked') ?? '(无)'}`,
  );
  if (globalSwitch != null) {
    globalSwitch.click();
    await flush(8);
    check(
      '关掉全局配置后出现本课程单独设置',
      (reminderSection?.textContent ?? '').includes('本课程单独设置') &&
        (reminderSection?.textContent ?? '').includes('保存提醒'),
      (reminderSection?.textContent ?? '').slice(-40),
    );
    await courseReminderCases(check);
    const section = document.querySelector('[data-role="reminder-section"]');
    section?.querySelector<HTMLElement>('[role="switch"][aria-label="使用全局配置"]')?.click();
    await flush(8);
    clickByText(document.body, courseReminderCopy.deleteConfirmButton);
    const cleared = await waitForAsync(async () => (await savedAdvances('course')).length === 0);
    check('切回全局配置：确认后删除本课程的各次提醒', cleared, (await savedAdvances('course')).join('、'));
  }
  // P0-03：详情关闭出口（✕ / Esc / 切页清空）
  const closeDetailButton = document.querySelector<HTMLElement>('[aria-label="关闭课程详情"]');
  check('课程详情有关闭按钮', closeDetailButton !== null, closeDetailButton?.tagName ?? '(无)');
  closeDetailButton?.click();
  await flush(8);
  check('点关闭按钮收起课程详情', document.querySelector('[data-role="reminder-section"]') === null, '');

  await tapLessonCard(view.container, '高数');
  await flush(6);
  check('重新打开详情后可再次关闭', document.querySelector('[data-role="reminder-section"]') !== null, '');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(8);
  check('Esc 关闭课程详情', document.querySelector('[data-role="reminder-section"]') === null, '');

  await tapLessonCard(view.container, '高数');
  await flush(6);
  clickByText(document.body, '设置');
  await flush(10);
  clickByText(document.body, '课表');
  await flush(10);
  check(
    '切到设置再回课表不残留详情',
    document.querySelector('[data-role="reminder-section"]') === null,
    '',
  );
}
