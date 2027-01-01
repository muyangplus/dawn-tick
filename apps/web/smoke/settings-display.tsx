// 设置页：时区、日志、课表显示、作息、外观与各分组内容。
import {
  BUILTIN_TIMETABLES,
  DEFAULT_TIMETABLE_ID,
  findTimetable,
  WIDGET_VARIANT_LABEL,
  WIDGET_VARIANTS,
} from '@dawn-tick/core';
import { remindersCopy } from '../src/copy/settings-reminders.ts';
import { classSessionCopy } from '../src/copy/class-session.ts';
import { appDiagnosticsCopy } from '../src/copy/app-diagnostics.ts';
import { diagnosticsInfoCopy } from '../src/copy/diagnostics-info.ts';
import { MOBILE_WIDGETS, hasMobileWidgets, pinWidget } from '../src/widget-pin.ts';
import {
  clickByLabel,
  clickByText,
  clickTab,
  flush,
  openSettingsGroup,
  pointerEvent,
  setInputValue,
  settingsNav,
  settingsPanel,
  waitFor,
  startInputs,
} from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runSettingsDisplayCases(check: Check): Promise<void> {
  const { view, gotoSettings, copyDiagnostics, windowStartOf, seededMonday, todayText, groupPanelText } = await openSession();
  await gotoSettings();
  // 时区与待办排序在「时间与日程」分组里：先点进该组
  await openSettingsGroup(view.container, '时间与日程');
  // I-06：时区改为可搜索列表，常用候选带 UTC 偏移，输入即筛选全部 IANA 时区
  const zoneTrigger = view.container.querySelector<HTMLInputElement>('[aria-label="时区"]');
  zoneTrigger?.focus();
  await flush(10);
  const zoneOptionsIn = (): string[] =>
    [...document.querySelectorAll('[aria-label="时区候选"] [role="option"]')].map((item) =>
      (item.textContent ?? '').trim(),
    );
  const zoneOptions = zoneOptionsIn();
  check(
    '时区候选是可搜索列表且带 UTC 偏移',
    zoneTrigger !== null &&
      zoneOptions.some((item) => item.startsWith('Asia/Shanghai') && item.includes('(UTC+8)')) &&
      zoneOptions.some((item) => item.startsWith('UTC') && item.includes('(UTC+0)')),
    `候选 ${zoneOptions.length} 项：${zoneOptions.slice(0, 3).join(' / ')}`,
  );
  check(
    '时区默认上海并显示为「Asia/Shanghai (UTC+8)」',
    zoneTrigger?.placeholder === 'Asia/Shanghai (UTC+8)',
    zoneTrigger?.placeholder ?? '(无)',
  );
  if (zoneTrigger !== null) {
    setInputValue(zoneTrigger, 'kolkata');
    await flush(10);
    const searched = zoneOptionsIn();
    check(
      '时区搜索命中全部 IANA 时区（含别名 Asia/Kolkata）',
      searched.some((item) => item.startsWith('Asia/Kolkata') && item.includes('(UTC+5:30)')),
      searched.join(' / ') || '(无候选)',
    );
    setInputValue(zoneTrigger, '');
    zoneTrigger.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(6);
  }
  const sortTrigger = view.container.querySelector('[aria-label="待办排序"]');
  if (sortTrigger instanceof window.HTMLElement) sortTrigger.click();
  await flush(10);
  const sortOptions = [...document.querySelectorAll('[role="option"]')].map((item) => (item.textContent ?? '').trim());
  check(
    '待办排序可选按开始时间、按类型与按优先级',
    sortTrigger !== null &&
      sortOptions.some((item) => item.includes('按开始时间')) &&
      sortOptions.some((item) => item.includes('按类型')) &&
      sortOptions.some((item) => item.includes('按优先级')),
    sortOptions.join(' / ') || '(无候选)',
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);
  // 应用诊断日志：开关 + 级别（dev 默认最详细）；日志区块在「诊断与维护」卡
  await gotoSettings();
  await openSettingsGroup(view.container, 'WebDAV 同步');
  // I-08：WebDAV 地址旁的「?」与其它说明共用同一个浮层：限宽 + 断词，长 URL 不会横向溢出
  const davHelp = view.container.querySelector<HTMLElement>('[aria-label="说明：WebDAV 地址"]');
  davHelp?.click();
  await flush(10);
  const davHelpBody = document.querySelector('[data-role="help-body"]');
  check(
    'WebDAV 地址的「?」浮层限宽可断词',
    davHelp !== null &&
      davHelpBody !== null &&
      davHelpBody.className.includes('max-w-[min(20rem,calc(100vw-2rem))]') &&
      davHelpBody.className.includes('break-words') &&
      (davHelpBody.textContent ?? '').includes('https://dav.example.com'),
    (davHelpBody?.textContent ?? '(未打开)').slice(0, 40),
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);
  await openSettingsGroup(view.container, '诊断与维护');
  const logBlock = view.container.querySelector('[data-role="log-settings"]');
  const maintenanceInfo = await copyDiagnostics();
  check('诊断与维护可复制诊断信息', maintenanceInfo.startsWith(diagnosticsInfoCopy.heading), maintenanceInfo.slice(0, 40) || '(空)');
  // 诊断日志弹窗：直接查看/复制，不依赖文件导出（安卓导出失败时的兜底）
  const diagnosticsOpen = view.container.querySelector<HTMLElement>('[data-role="diagnostics-open"]');
  diagnosticsOpen?.click();
  await flush(10);
  const diagnosticsDialog = document.querySelector<HTMLElement>('[data-role="diagnostics-log-dialog"]');
  check(
    '诊断日志弹窗可查看与复制',
    diagnosticsDialog !== null &&
      diagnosticsDialog.querySelector('[data-role="diagnostics-log-copy"]') !== null &&
      diagnosticsDialog.querySelector('[data-role="diagnostics-log-text"]') !== null,
    diagnosticsDialog === null ? '(未打开弹窗)' : '',
  );
  // 弹窗打开时的提示：挂在 body 才不会被蒙版盖住，点它也不算点了弹窗外面
  diagnosticsDialog?.querySelector<HTMLElement>('[data-role="diagnostics-log-copy"]')?.click();
  const copyToast = (): HTMLElement | null =>
    [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
      [appDiagnosticsCopy.copiedToast, appDiagnosticsCopy.copyFailed].some((text) => (item.textContent ?? '').includes(text)),
    ) ?? null;
  await waitFor(() => copyToast() !== null);
  const toaster = copyToast()?.closest<HTMLElement>('[data-sonner-toaster]') ?? null;
  check(
    '弹窗打开时提示挂在应用外壳之外',
    toaster !== null && document.querySelector('[data-role="app-shell"]') !== null && toaster.closest('[data-role="app-shell"]') === null,
    toaster === null ? '(没有提示)' : '',
  );
  check('弹窗打开时提示可接收指针', toaster?.style.pointerEvents === 'auto', toaster?.style.pointerEvents ?? '(没有提示)');
  // Radix 等到随后的 click 才判定「点了外面」：只发 pointerdown 断言不出问题
  const pressTarget = copyToast();
  pressTarget?.dispatchEvent(pointerEvent('pointerdown', { pointerId: 61, button: 0 }));
  pressTarget?.dispatchEvent(pointerEvent('pointerup', { pointerId: 61, button: 0 }));
  pressTarget?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await flush(8);
  check(
    '点提示不关闭诊断日志弹窗',
    toaster !== null && document.querySelector('[data-role="diagnostics-log-dialog"]') !== null,
    toaster === null ? '(没有提示)' : '',
  );
  const diagnosticsClose = [...(diagnosticsDialog?.querySelectorAll<HTMLElement>('button') ?? [])].find((item) =>
    (item.textContent ?? '').includes('关闭'),
  );
  diagnosticsClose?.click();
  await flush(8);

  const logLevelTrigger = view.container.querySelector('[aria-label="日志级别"]');
  if (logLevelTrigger instanceof window.HTMLElement) logLevelTrigger.click();
  await flush(10);
  const logLevels = [...document.querySelectorAll('[role="option"]')].map((item) => (item.textContent ?? '').trim());
  check(
    '诊断日志：开关、级别五档且 dev 默认 trace',
    logBlock !== null &&
      view.container.querySelector('[aria-label="写入诊断日志"]')?.getAttribute('aria-checked') === 'true' &&
      view.container.querySelector('[aria-label="查看诊断日志"]') !== null &&
      logLevels.length === 5 &&
      logLevels.some((item) => item.startsWith('trace')) &&
      (logLevelTrigger?.textContent ?? '').trim() === 'trace',
    `级别候选 ${logLevels.length} 项，当前 ${(logLevelTrigger?.textContent ?? '').trim()}`,
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);
  await gotoSettings();
  await openSettingsGroup(view.container, '学期与课程');
  check('课程管理提供复制课程', view.container.querySelector('[aria-label^="复制课程"]') !== null, '');
  // 周视图天数在「课表显示」分组里：先点进该组
  await openSettingsGroup(view.container, '课表显示');
  // 周视图天数：1–7 天都可选
  const dayTrigger = view.container.querySelector('[aria-label="周视图天数"]');  if (dayTrigger instanceof window.HTMLElement) dayTrigger.click();
  await flush(10);
  const dayOptions = [...document.querySelectorAll('[role="option"]')].map((item) => (item.textContent ?? '').trim());
  const dayOptionSet = new Set(dayOptions.filter((item) => item.endsWith(' 天')));
  check(
    '周视图天数可选 1–7 天',
    dayTrigger !== null &&
      dayOptions.length >= 7 &&
      ['1 天', '4 天', '7 天'].every((label) => dayOptionSet.has(label)),
    dayOptions.join(' / ') || '(无候选)',
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);
  // 字号：选中后根节点的 data-font-size 跟着变；测完改回标准
  await openSettingsGroup(view.container, '外观与动效');
  const pickFontSize = async (label: string): Promise<string> => {
    view.container.querySelector<HTMLElement>('[aria-label="字号"]')?.click();
    await flush(10);
    [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((item) => (item.textContent ?? '').trim() === label)
      ?.click();
    await flush(12);
    return document.documentElement.dataset['fontSize'] ?? '(无)';
  };
  const fontSizes = [document.documentElement.dataset['fontSize'] ?? '(无)'];
  for (const label of ['较大', '特大', '标准']) fontSizes.push(await pickFontSize(label));
  check('改字号后根节点的 data-font-size 跟着变', fontSizes.join('/') === 'standard/large/xlarge/standard', fontSizes.join('/'));
  await openSettingsGroup(view.container, '课表显示');
  // 课表视图开关：今天为第一天（默认开）、始终不显示周末（默认关）
  const switchOf = (label: string): HTMLElement | null =>
    view.container.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`);
  check(
    '课表视图开关与已保存设置一致：今天为第一天开、隐藏周末关',
    switchOf('今天为第一天')?.getAttribute('aria-checked') === 'true' &&
      switchOf('始终不显示周末')?.getAttribute('aria-checked') === 'false',
    `${switchOf('今天为第一天')?.getAttribute('aria-checked')} / ${switchOf('始终不显示周末')?.getAttribute('aria-checked')}`,
  );
  // 打开「始终不显示周末」：列数仍按天数，但列里不再出现周六/周日
  switchOf('始终不显示周末')?.click();
  await flush(16);
  clickByText(view.container, '课表');
  await flush(16);
  const columnDays = [...view.container.querySelectorAll('[data-day]')].map((node) =>
    node.getAttribute('data-day'),
  );
  check(
    '不显示周末后课表列里没有周六日',
    columnDays.length === 7 && !columnDays.includes('6') && !columnDays.includes('7'),
    `列=${columnDays.join(',')}`,
  );
  clickByText(view.container, '设置');
  await flush(16);
  await openSettingsGroup(view.container, '课表显示');
  check(
    '回到设置页可见两个视图开关',
    switchOf('始终不显示周末') !== null && switchOf('今天为第一天') !== null,
    `${switchOf('始终不显示周末') === null ? '无周末开关' : '有'} / ${switchOf('今天为第一天') === null ? '无首日开关' : '有'}`,
  );
  switchOf('始终不显示周末')?.click();
  await flush(16);
  check(
    '关掉不显示周末后开关状态回关',
    switchOf('始终不显示周末')?.getAttribute('aria-checked') === 'false',
    `${switchOf('始终不显示周末')?.getAttribute('aria-checked')}`,
  );
  // 关掉「今天为第一天」：窗口从本周周一开头
  switchOf('今天为第一天')?.click();
  await flush(16);
  check(
    '关掉今天为第一天后开关状态回关',
    switchOf('今天为第一天')?.getAttribute('aria-checked') === 'false',
    `${switchOf('今天为第一天')?.getAttribute('aria-checked')}`,
  );
  clickByText(view.container, '课表');
  await flush(16);
  check(
    '关掉今天为第一天后窗口从本周周一开头',
    windowStartOf() === seededMonday,
    `${windowStartOf()} / 本周周一 ${seededMonday}`,
  );
  clickByText(view.container, '设置');
  await flush(16);
  await openSettingsGroup(view.container, '课表显示');
  switchOf('今天为第一天')?.click();
  await flush(16);
  clickByText(view.container, '课表');
  await flush(16);
  check(
    '恢复默认后窗口重新从今天开头',
    windowStartOf() === todayText,
    windowStartOf(),
  );
  // 顶部栏只属于课表页；日模式把「第 N 周」换成日期翻页
  check('课表页顶部栏是周次翻页', view.container.querySelector('[data-role="week-nav"]') !== null, '');
  // 课程标签跟在课程名后面：同一个文本容器里既有课名又有「非本周」
  const ghostNameLine = view.container.querySelector('[data-tone="ghost"]')?.firstElementChild ?? null;
  check(
    '课程卡标签紧跟课程名',
    ghostNameLine !== null &&
      ghostNameLine.tagName === 'SPAN' &&
      (ghostNameLine.textContent ?? '').includes('大物') &&
      (ghostNameLine.textContent ?? '').includes('非本周') &&
      ghostNameLine.querySelector('span') !== null &&
      !ghostNameLine.className.includes('justify-between'),
    (ghostNameLine?.textContent ?? '(无)').trim(),
  );
  // 行高按卡片内容一次定高：卡片要带节次数，行高才量得出来
  const lessonCells = [...view.container.querySelectorAll('[data-role="lesson-cell"]')];
  check(
    '课表卡片带节次数供行高换算',
    lessonCells.length > 0 &&
      lessonCells.every((cell) => Number(cell.getAttribute('data-span') ?? '0') >= 1),
    `${lessonCells.length} 张`,
  );
  clickTab(view.container, '日');
  await flush(12);
  const dayDateText = (): string => (view.container.querySelector('[data-role="day-date"]')?.textContent ?? '').trim();
  // 今天（周日）没有课：空态要给出下一步（文案），而不是只报「没有课」
  const dayEmpty = view.container.querySelector<HTMLElement>('[data-role="day-empty"]');
  check(
    '日视图空态文案给出下一步',
    dayEmpty !== null &&
      (dayEmpty.textContent ?? '').includes('今天没有课') &&
      (dayEmpty.textContent ?? '').includes('查看周视图'),
    dayEmpty?.textContent?.trim().slice(0, 40) ?? '(无空态)',
  );
  check(
    '日模式换成日期翻页',
    view.container.querySelector('[data-role="day-nav"]') !== null &&
      view.container.querySelector('[data-role="week-nav"]') === null &&
      dayDateText() === '10/18 周日',
    dayDateText(),
  );
  // 空态的主行动要真能切回周模式，不能是死按钮
  const openWeekButton = view.container.querySelector<HTMLButtonElement>('[aria-label="查看周视图"]');
  check('日视图空态提供「查看周视图」按钮', openWeekButton !== null, openWeekButton ? '有' : '无');
  if (openWeekButton !== null) {
    openWeekButton.click();
    await flush(12);
    check(
      '点「查看周视图」切回周模式',
      view.container.querySelector('[data-role="week-nav"]') !== null &&
        view.container.querySelector('[data-role="day-nav"]') === null,
      view.container.querySelector('[data-role="week-nav"]') !== null ? '已切回周' : '仍在日',
    );
    clickTab(view.container, '日');
    await flush(12);
  }
  if (clickByLabel(view.container, '后一天')) await flush(12);
  check('日模式翻到下一天', dayDateText() === '10/19 周一', dayDateText());
  if (clickByLabel(view.container, '前一天')) await flush(12);
  check('日模式翻回前一天', dayDateText() === '10/18 周日', dayDateText());

  // P2-06：日视图课程行可点、可键盘打开详情（与周视图「点课程卡 → 调课」同一条路径）
  // 周一（10/19）放假没有课：再翻一天到周二（线代第 5–6 节）
  if (clickByLabel(view.container, '后一天')) await flush(12);
  if (clickByLabel(view.container, '后一天')) await flush(12);
  check('日视图翻到有课的一天', dayDateText() === '10/20 周二', dayDateText());
  const dayRow = view.container.querySelector<HTMLElement>('[data-role="day-lesson"]');
  check(
    '日视图课程行是 role=button 且可聚焦',
    dayRow !== null && dayRow.getAttribute('role') === 'button' && dayRow.tabIndex === 0,
    `role=${dayRow?.getAttribute('role') ?? '(无)'} tabindex=${dayRow?.tabIndex ?? '(无)'}`,
  );
  if (dayRow !== null) {
    dayRow.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flush(12);
    const dayDetailOpen = document.querySelector('[data-role="reminder-section"]') !== null;
    check('日视图课程行回车打开课程详情', dayDetailOpen, dayDetailOpen ? '已打开' : '未打开');
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(12);
    check(
      'Esc 收起日视图打开的详情',
      document.querySelector('[data-role="reminder-section"]') === null,
      '',
    );
  }
  if (clickByLabel(view.container, '前一天')) await flush(12);
  if (clickByLabel(view.container, '前一天')) await flush(12);
  check('日视图键盘用例后回到今天', dayDateText() === '10/18 周日', dayDateText());
  check(
    '日视图按查看日期显示课表',
    (view.container.querySelector('[aria-label="日视图"]')?.textContent ?? '').includes('节课'),
    (view.container.querySelector('[aria-label="日视图"]')?.textContent ?? '(无)').slice(0, 40),
  );
  if (clickByLabel(view.container, '回到今天')) await flush(12);
  check('日模式回到今天', dayDateText() === '10/18 周日', dayDateText());
  clickTab(view.container, '周');
  await flush(12);
  check(
    '切回周模式恢复周次翻页',
    view.container.querySelector('[data-role="week-nav"]') !== null &&
      view.container.querySelector('[data-role="day-nav"]') === null,
    '',
  );
  clickByText(view.container, '日程');
  await flush(12);
  check('日程页不显示课表顶部栏', view.container.querySelector('[data-role="window-nav"]') === null, '');
  clickByText(view.container, '设置');
  await flush(12);
  check('设置页不显示课表顶部栏', view.container.querySelector('[data-role="window-nav"]') === null, '');
  clickByText(view.container, '课表');
  await flush(12);
  clickByText(view.container, '设置');
  await flush(16);
  // 节次时间表在「作息与选校」卡里：先展开它
  await openSettingsGroup(view.container, '作息与选校');
  check(
    '节次时间可逐节编辑',
    view.container.querySelector('input[aria-label="第 1 节开始时间"]') !== null &&
      view.container.querySelector('input[aria-label="第 1 节结束时间"]') !== null,
    '',
  );
  // 每节时长 / 课间 恢复为可见设置：它们是「从这一节起顺延重排」用的时长与课间
  const timetableHeader = view.container.querySelector('button[aria-label^="时间表"]');
  const timetableCard: Element = timetableHeader?.parentElement ?? view.container;
  const durationInput = view.container.querySelector<HTMLInputElement>('input[aria-label="每节时长（分钟）"]');
  const breakInput = view.container.querySelector<HTMLInputElement>('input[aria-label="课间（分钟）"]');
  check(
    '时间表恢复每节时长与课间输入',
    durationInput !== null &&
      breakInput !== null &&
      durationInput.value === '45' &&
      breakInput.value === '10' &&
      durationInput.min === '10' &&
      durationInput.max === '240' &&
      breakInput.min === '0' &&
      breakInput.max === '120' &&
      timetableCard.contains(durationInput) &&
      timetableCard.contains(breakInput) &&
      (timetableCard.textContent ?? '').includes('课间'),
    `时长=${durationInput?.value}（${durationInput?.min}-${durationInput?.max}）课间=${breakInput?.value}（${breakInput?.min}-${breakInput?.max}）`,
  );

  // 作息预设：默认选中内置默认作息，下拉是可搜索的列表（输入即筛选）
  const defaultPreset = findTimetable(DEFAULT_TIMETABLE_ID);
  const presetInput = view.container.querySelector<HTMLInputElement>('input[aria-label="作息预设"]');
  check(
    '作息预设默认选中内置默认作息',
    defaultPreset !== undefined &&
      defaultPreset.periods.length > 0 &&
      presetInput !== null &&
      presetInput.placeholder === defaultPreset.name &&
      BUILTIN_TIMETABLES.length >= 1 &&
      BUILTIN_TIMETABLES.some((preset) => preset.periods.length >= 10),
    `占位=${presetInput?.placeholder ?? '(无)'} / 内置 ${BUILTIN_TIMETABLES.length} 套`,
  );

  // 套用苏科大作息：时间表照抄预设节次，时长/课间同步成预设里最常见的 45 / 10
  const periodClock = (period: number, field: '开始' | '结束'): string =>
    view.container.querySelector<HTMLInputElement>(`input[aria-label="第 ${period} 节${field}时间"]`)?.value ?? '';
  // 先把两个输入改成别的值，才能证明套用预设时确实把它们同步了回来
  if (durationInput !== null) setInputValue(durationInput, '50');
  if (breakInput !== null) setInputValue(breakInput, '5');
  await flush(8);
  const presetOptionTexts = (): string[] =>
    [...document.querySelectorAll('[role="option"]')].map((item) => (item.textContent ?? '').trim());
  let presetPicked = false;
  if (presetInput !== null) {
    // 搜索框聚焦即展开候选；先按关键词收敛，再点中那一行
    presetInput.focus();
    setInputValue(presetInput, '苏州');
    await flush(8);
    const filtered = presetOptionTexts();
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
      (item.textContent ?? '').includes('苏州科技大学'),
    );
    check(
      '作息预设可按关键词搜索',
      filtered.length > 0 && filtered.every((item) => item.includes('苏州')) && option !== undefined,
      filtered.join(' / ') || '(无候选)',
    );
    if (option !== undefined) {
      option.click();
      presetPicked = true;
    }
    await flush(8);
  }
  const presetApplied = clickByText(view.container, '套用此作息');
  await flush(24);
  const presetSummary = (view.container.querySelector('[data-role="preset-summary"]')?.textContent ?? '').trim();
  check(
    '作息预设可套用为苏州科技大学 14 节',
    presetPicked &&
      presetApplied &&
      startInputs(view.container).length === 14 &&
      periodClock(3, '开始') === '09:55' &&
      periodClock(3, '结束') === '10:40' &&
      durationInput?.value === '45' &&
      breakInput?.value === '10' &&
      presetSummary.includes('预设：') &&
      presetSummary.includes('（14 节）'),
    `第 3 节 ${periodClock(3, '开始')}–${periodClock(3, '结束')}，共 ${startInputs(view.container).length} 节，${presetSummary}`,
  );

  // 外观与动效分组：点进后只挂载本组内容，切到别组后上一组卸载
  await openSettingsGroup(view.container, '外观与动效');
  const hadAppearance = groupPanelText().includes('主题风格');
  await openSettingsGroup(view.container, '提醒设置');
  check(
    '切换分组后上一组内容卸载（按需挂载）',
    hadAppearance && !groupPanelText().includes('主题风格'),
    `外观=${hadAppearance ? '有' : '无'} / 切到提醒后=${groupPanelText().includes('主题风格') ? '仍挂载' : '已卸载'}`,
  );
  await openSettingsGroup(view.container, '外观与动效');
  check('再点回外观分组仍能看到主题风格', groupPanelText().includes('主题风格'), '');
  // 课表显示卡：非本周课程开关
  await openSettingsGroup(view.container, '课表显示');
  check(
    '非本周课程开关存在',
    view.container.querySelector('[aria-label="周视图显示非本周课程"]') !== null,
    '',
  );
  // 提醒设置卡：课前提醒默认值
  await openSettingsGroup(view.container, '提醒设置');
  check(
    '课前提醒默认提前 20 分钟',
    view.container.querySelector('[aria-label="课前提醒"]') !== null &&
      view.container.querySelector('[aria-label="提前 20 分钟"]') !== null,
    '',
  );
  check('网页版提醒设置不显示每晚预告', !groupPanelText().includes(remindersCopy.nightlySwitch), '');
  check(
    '网页版提醒设置不显示上课静音与进度',
    !groupPanelText().includes(classSessionCopy.muteLabel) && !groupPanelText().includes(classSessionCopy.progressLabel),
    '',
  );
  // 勿扰时段：打开后出现默认时段（每天 23:00–次日 07:00），检查完关回去
  const quietSwitch = view.container.querySelector<HTMLElement>('[role="switch"][aria-label="勿扰时段"]');
  quietSwitch?.click();
  const quietShown = await waitFor(() => view.container.querySelector('[data-role="quiet-hours-rule"]') !== null);
  const quietRuleLabel = view.container.querySelector('[data-role="quiet-hours-rule"]')?.getAttribute('aria-label') ?? '';
  view.container.querySelector<HTMLElement>('[role="switch"][aria-label="勿扰时段"]')?.click();
  const quietHidden = await waitFor(() => view.container.querySelector('[data-role="quiet-hours-rule"]') === null);
  check(
    '勿扰时段可开关，默认每天 23:00 到次日 07:00',
    quietSwitch !== null && quietShown && quietRuleLabel === '每天 23:00–次日 07:00' && quietHidden,
    quietRuleLabel,
  );
  // 悬浮窗与小组件卡：倒计时开关、悬浮窗样式与安卓小组件清单
  await openSettingsGroup(view.container, '悬浮窗与小组件');
  check(
    '倒计时可开关',
    view.container.querySelector('[aria-label="开学倒计时"]') !== null &&
      view.container.querySelector('[aria-label="假期倒计时"]') !== null,
    '',
  );
  check(
    '设置页悬浮窗样式含考试倒计时',
    WIDGET_VARIANTS.length === 5 &&
      WIDGET_VARIANTS.includes('exam') &&
      WIDGET_VARIANT_LABEL.exam.includes('考试倒计时') &&
      view.container.querySelector('[aria-label="悬浮窗样式"]') !== null,
    `样式 ${WIDGET_VARIANTS.join(' / ')}`,
  );
  check(
    '手机端小组件清单与引导只在 Android 出现',
    MOBILE_WIDGETS.map((item) => item.id).join() === 'next,today,week,exam,todo' &&
      MOBILE_WIDGETS.every((item) => item.size.length > 0 && item.description.length > 0) &&
      hasMobileWidgets() === false &&
      view.container.querySelector('[data-role="mobile-widget-guide"]') === null &&
      view.container.querySelector('[aria-label="悬浮窗样式"]') !== null,
    `组件 ${MOBILE_WIDGETS.map((item) => item.size).join(' / ')}；Web 平台=${hasMobileWidgets() ? '手机' : '桌面/浏览器'}`,
  );
  const desktopPin = await pinWidget('next');
  check(
    '非 Android 平台请求小组件按不支持处理',
    desktopPin.status === 'unsupported',
    desktopPin.status,
  );
  // 设置页改成分组导航后不再有卡片布局入口：显隐 / 排序 / 主侧列属于仍用卡片注册表的页面
  const layoutEntryButtons = (): HTMLElement[] =>
    [...view.container.querySelectorAll<HTMLElement>('button')].filter((item) =>
      (item.getAttribute('aria-label') ?? '').includes('卡片布局'),
    );
  const settingsEntries = layoutEntryButtons();
  check(
    '设置页不再提供卡片布局入口',
    settingsEntries.length === 0,
    `${settingsEntries.length} 处：${settingsEntries.map((item) => item.getAttribute('aria-label')).join(' / ') || '(无)'}`,
  );
  await openSettingsGroup(view.container, '悬浮窗与小组件');
  check(
    '小组件分组不再提示设置页卡片显隐',
    !(view.container.textContent ?? '').includes('卡片显隐'),
    '',
  );
  // I-15：分组内容仍走 Card 外壳（dt-surface）；手风琴的折叠内容不再出现在设置页
  const settingsPanelElement = settingsPanel(view.container);
  check(
    '分组内容沿用卡片外壳',
    settingsPanelElement?.querySelector('.dt-surface') !== null,
    `panel=${settingsPanelElement?.className ?? '(无)'}`,
  );
  check(
    '设置页不再渲染折叠卡内容',
    settingsPanelElement?.querySelector('.dt-collapse') === null &&
      view.container.querySelector('.dt-collapse') === null,
    '',
  );
  // 存储与同步类的分组同样走「分组导航 + 下钻」：不再有卡片布局入口与两列卡片网格
  await gotoSettings();
  const deviceLayoutEntries = [...view.container.querySelectorAll<HTMLElement>('button')].filter(
    (item) => (item.getAttribute('aria-label') ?? '').includes('卡片布局'),
  );
  await openSettingsGroup(view.container, '本地存储');
  const deviceNav = settingsNav(view.container);
  const devicePanel = settingsPanel(view.container);
  check(
    '存储分组不再有卡片布局入口',
    deviceLayoutEntries.length === 0,
    `${deviceLayoutEntries.length} 处：${deviceLayoutEntries.map((item) => item.getAttribute('aria-label')).join(' / ') || '(无)'}`,
  );
  check(
    '设置页分组导航：存储与同步类七组各出现一次 + Card 外壳内容',
    deviceNav !== null &&
      ['storage', 'backup', 'update', 'webdav', 'lan', 'maintenance', 'about'].every(
        (id) => deviceNav.querySelectorAll(`[data-role="settings-nav-item"][data-group="${id}"]`).length === 1,
      ) &&
      devicePanel !== null &&
      devicePanel.querySelector('.dt-surface') !== null,
    `清单=${deviceNav?.querySelectorAll('[data-role="settings-nav-item"]').length ?? 0} 组 / 内容=${
      devicePanel?.querySelector('.dt-surface') === null ? '无' : '有'
    }`,
  );
  // 诊断与维护卡：预设版本与仓库；更新卡：检查更新与发布页入口
  await openSettingsGroup(view.container, '诊断与维护');
  const presetRepoLink = view.container.querySelector('[data-role="preset-repo-link"]');
  const presetRepoHref = presetRepoLink instanceof window.HTMLAnchorElement ? presetRepoLink.href : '';
  const presetRepoOpensOutside =
    presetRepoLink instanceof window.HTMLAnchorElement &&
    presetRepoLink.target === '_blank' &&
    /\bnoopener\b/.test(presetRepoLink.rel);
  check(
    '诊断与维护卡：预设仓库外部链接与预设版本并列',
    presetRepoHref.includes('muyangplus/dawn-tick-presets') &&
      presetRepoOpensOutside &&
      presetRepoLink.parentElement?.querySelector('[data-role="preset-version"]') !== null,
    `${presetRepoHref} target=${presetRepoLink?.getAttribute('target') ?? '(无)'} rel=${presetRepoLink?.getAttribute('rel') ?? '(无)'}`,
  );
  await openSettingsGroup(view.container, '更新');
  const releaseLink = view.container.querySelector('[data-role="release-page-link"]');
  check(
    '更新卡：检查更新与发布页入口',
    view.container.querySelector('button[aria-label="检查更新"]') !== null &&
      releaseLink instanceof window.HTMLAnchorElement &&
      releaseLink.href.includes('muyangplus/dawn-tick/releases'),
    releaseLink?.getAttribute('href') ?? '(无)',
  );
}
