// 空库引导、首次启动提示、设置分组清单与课表窗口。
import { addDays } from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { featureVisible } from '../src/channel.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import {
  clickByLabel,
  clickByText,
  flush,
  mount,
  openSettingsGroup,
  seed,
  settingsNav,
  settingsNavIsListOnly,
  settingsNavItem,
  settingsNavItems,
  settingsPanel,
  settingsSubpageOpen,
  waitFor,
  settingsGroupTitles,
} from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runFirstRunCases(check: Check): Promise<void> {
  const empty = mount(<App />);
  await flush(10);
  check(
    '空库渲染引导页',
    (empty.container.textContent ?? '').includes('欢迎使用晓刻 DawnTick'),
    (empty.container.textContent ?? '').slice(0, 60),
  );
  const onboardingLabel = [...empty.container.querySelectorAll('label')].find(
    (item) => (item.textContent ?? '').trim() === '开学日期',
  );
  const onboardingControl =
    onboardingLabel?.htmlFor === undefined || onboardingLabel.htmlFor === ''
      ? null
      : document.getElementById(onboardingLabel.htmlFor);
  const onboardingHintId = onboardingControl?.getAttribute('aria-describedby') ?? '';
  const onboardingHint = onboardingHintId === '' ? null : document.getElementById(onboardingHintId);
  check(
    'Field 的 label 通过 for/id 关联控件并带上说明',
    onboardingLabel !== null &&
      onboardingControl instanceof window.HTMLInputElement &&
      onboardingHint !== null &&
      (onboardingHint.textContent ?? '').includes('该周记为第 1 周'),
    `for=${onboardingLabel?.htmlFor ?? '(无)'}`,
  );
  empty.root.unmount();

  const seeded = await seed();
  const todayText = seeded.today;
  const view = mount(<App />);
  await flush(20);
  // 渠道提示：dev 构建首次进入会弹一次开发版提醒，按掉后不再显示
  check(
    'dev 构建首次提示开发版并引导安装正式版',
    (document.body.textContent ?? '').includes(updateDialogCopy.noticeDevTitle) &&
      (document.body.textContent ?? '').includes(updateDialogCopy.noticeDevDescription) &&
      (document.body.textContent ?? '').includes(updateDialogCopy.noticeDownloadRelease),
    (document.body.textContent ?? '').slice(0, 60),
  );
  if (clickByText(document.body, updateDialogCopy.noticeDevContinue)) await flush(10);
  check('提示按掉后不再显示', !(document.body.textContent ?? '').includes('开发版提示'), '');
  // I-05：新装默认「今天为第一天」与「始终不显示周末」都开。冒烟固定时钟是周日，
  // 窗口断言要从周日铺满 7 个自然日，所以先核对默认值，再用界面关掉隐藏周末。
  clickByText(view.container, '设置');
  await flush(12);
  await waitFor(() => settingsNavItems(view.container).length === settingsGroupTitles.length, 20);
  const listedGroupTitles = (): string[] =>
    settingsGroupTitles.filter((title) => settingsNavItem(view.container, title) !== null);
  check(
    `设置页改为分组导航：${settingsGroupTitles.length} 组清单一次列全`,
    settingsNavItems(view.container).length === settingsGroupTitles.length &&
      listedGroupTitles().length === settingsGroupTitles.length,
    `分组=${listedGroupTitles().join(' / ') || '(无)'}`,
  );
  /** 每行摘要都来自 summarizeSettings：按分组取行文本，缺哪条一眼能看出来 */
  const summaryChecks = [
    ['提醒设置', '课前 20 分钟'],
    ['外观与动效', '清爽学院 · 跟随系统'],
    ['课表显示', '7 天 · 隐藏周末'],
    ['悬浮窗与小组件', '条形 · 浅色'],
    ['时间与日程', 'Asia/Shanghai · 按开始时间'],
    ...(featureVisible('ai') ? ([['AI', '未配置']] as const) : []),
  ] as const;
  const missingSummaries = summaryChecks.filter(
    ([title, summary]) => !(settingsNavItem(view.container, title)?.textContent ?? '').includes(summary),
  );
  check(
    '分组清单每行带当前设置摘要',
    missingSummaries.length === 0,
    missingSummaries.length === 0
      ? ''
      : `缺：${missingSummaries.map(([title, summary]) => `${title}→${summary}`).join(' / ')}`,
  );
  check(
    '移动端默认只显示分组清单',
    settingsNavIsListOnly(view.container),
    `nav=${settingsNav(view.container)?.className ?? '(无)'} / panel=${settingsPanel(view.container)?.className ?? '(无)'}`,
  );
  const enteredTimetableGroup = await openSettingsGroup(view.container, '课表显示');
  const groupPanelText = (): string => settingsPanel(view.container)?.textContent ?? '';
  check(
    '点分组进入子页：只挂载当前分组内容',
    enteredTimetableGroup &&
      settingsSubpageOpen(view.container) &&
      groupPanelText().includes('周视图天数') &&
      !groupPanelText().includes('课程管理'),
    `内容=${groupPanelText().slice(0, 40) || '(空)'}`,
  );
  check(
    '子页顶部有返回设置列表',
    view.container.querySelector('[data-role="settings-nav-back"]') !== null,
    '',
  );
  if (clickByLabel(view.container, '返回设置列表')) await flush(10);
  check(
    '返回后回到分组清单',
    settingsNavIsListOnly(view.container),
    `nav=${settingsNav(view.container)?.className ?? '(无)'}`,
  );
  // 桌面（≥1024px）左列常驻：点哪组只换右侧内容，非当前组不挂载
  const switchedToAppearance = await openSettingsGroup(view.container, '外观与动效');
  const switchedBackToTimetable = await openSettingsGroup(view.container, '课表显示');
  check(
    '桌面左列切换分组：右侧只渲染当前组内容',
    switchedToAppearance &&
      switchedBackToTimetable &&
      settingsSubpageOpen(view.container) &&
      groupPanelText().includes('周视图天数') &&
      !groupPanelText().includes('主题风格'),
    `内容=${groupPanelText().slice(0, 40) || '(空)'}`,
  );
  const switchByAria = (label: string): HTMLElement | null =>
    view.container.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`);
  check(
    '新安装默认：今天为第一天、隐藏周末都开',
    switchByAria('今天为第一天')?.getAttribute('aria-checked') === 'true' &&
      switchByAria('始终不显示周末')?.getAttribute('aria-checked') === 'true',
    `今天为第一天=${switchByAria('今天为第一天')?.getAttribute('aria-checked')} / 隐藏周末=${switchByAria('始终不显示周末')?.getAttribute('aria-checked')}`,
  );
  switchByAria('始终不显示周末')?.click();
  await flush(16);
  clickByText(view.container, '课表');
  await flush(16);
  check(
    '关掉隐藏周末后周日列回到窗口',
    view.container.querySelector(`[data-date="${todayText}"]`) !== null,
    view.container.querySelector(`[data-date="${todayText}"]`) === null ? '仍无周日列' : '',
  );
  const text = view.container.textContent ?? '';
  check('课表渲染课程', text.includes('高数'), text.slice(0, 80));
  const firstColumn = view.container.querySelector<HTMLElement>('[data-date]');
  check(
    '周视图每列带日期分组标签',
    firstColumn !== null &&
      firstColumn.getAttribute('role') === 'group' &&
      /^周[一二三四五六日] \d{1,2}\/\d{1,2}$/.test(firstColumn.getAttribute('aria-label') ?? ''),
    firstColumn?.getAttribute('aria-label') ?? '(无)',
  );
  const namedLessonCard = [
    ...view.container.querySelectorAll<HTMLElement>('[data-role="course-card"][aria-label]'),
  ].find((item) => (item.getAttribute('aria-label') ?? '').includes('第 1–2 节'));
  check(
    '课程卡播报星期、节次、课程名与周次',
    namedLessonCard !== null &&
      /^周[一二三四五六日] 第 \d+(?:–\d+)? 节 .+ 第 \d+ 周/.test(namedLessonCard!.getAttribute('aria-label') ?? ''),
    namedLessonCard?.getAttribute('aria-label') ?? '(无)',
  );
  // 卡片无论是可点击的 button 还是只读 div，都要带 data-role：行高自适应靠它量布局
  check(
    '课表卡片带可测量的 data-role',
    view.container.querySelectorAll('[data-role="course-card"]').length > 0,
    `${view.container.querySelectorAll('[data-role="course-card"]').length} 张`,
  );
  check('工具栏渲染周次', /第\s*\d+\s*周/.test(text), '');
  check('渲染当前时间指示线', view.container.querySelector('[aria-hidden="true"]') !== null, '');
  check('高亮当天列', view.container.querySelector('[data-today="true"]') !== null, '');
  check(
    '非本周课程用虚线框显示',
    text.includes('大物') && view.container.querySelector('[data-dashed="true"]') !== null,
    '',
  );
  // 20:00 的组会晚于最后一节课：网格要按真实分钟向下扩展，而不是把卡片夹回来
  const gridPadBottom = view.container.querySelector<HTMLElement>('[data-role="grid-pad-bottom"]');
  const customCard = view.container.querySelector<HTMLElement>('[data-custom-time="true"]');
  const gridBox = view.container.querySelector<HTMLElement>('[data-role="app-main"]');
  check(
    '晚于最后一节的条目把网格尾部按分钟扩展',
    gridPadBottom !== null &&
      customCard !== null &&
      /^\d{2}:\d{2}–\d{2}:\d{2}$/.test((gridPadBottom.textContent ?? '').trim()) &&
      Number.parseFloat(customCard.style.top) > 0 &&
      gridBox !== null,
    gridPadBottom === null ? '没有尾部补白' : `补白 ${gridPadBottom.textContent?.trim() ?? ''}`,
  );

  const roomField = view.container.querySelector('[data-field="room"]');
  const teacherField = view.container.querySelector('[data-field="teacher"]');
  check(
    '地点与老师分两行且可换行',
    roomField !== null &&
      teacherField !== null &&
      !roomField.contains(teacherField) &&
      !teacherField.contains(roomField) &&
      roomField.className.includes('break-words') &&
      teacherField.className.includes('break-words'),
    '',
  );
  check('表头显示月日', /\d+\/\d+/.test(text), '');
  check(
    '非本周课程标注更浅并写明非本周',
    text.includes('非本周') && view.container.querySelector('[data-tone="ghost"]') !== null,
    '',
  );

  // 周视图 = 从今天开始的 N 天窗口：列数 = 设置天数，第一列是今天，前后切换按 N 天平移
  const windowNav = (): HTMLElement | null => view.container.querySelector('[data-role="window-nav"]');
  const windowStartOf = (): string => windowNav()?.getAttribute('data-window-start') ?? '(无)';
  const windowDaysOf = (): string => windowNav()?.getAttribute('data-window-days') ?? '(无)';
  check(
    '窗口从今天开始且列数等于设置天数',
    windowStartOf() === todayText &&
      windowDaysOf() === '7' &&
      view.container.querySelectorAll('[data-date]').length === 7 &&
      view.container.querySelector(`[data-date="${todayText}"]`) !== null,
    `起=${windowStartOf()} 天=${windowDaysOf()} 列=${view.container.querySelectorAll('[data-date]').length}`,
  );
  if (clickByLabel(view.container, '下一屏')) await flush(20);
  check('下一屏按设置天数平移', windowStartOf() === addDays(todayText, 7), windowStartOf());
  if (clickByLabel(view.container, '上一屏')) await flush(20);
  check('上一屏回到今天', windowStartOf() === todayText, windowStartOf());
  if (clickByLabel(view.container, '上一屏')) await flush(20);
  check('上一屏可以退到今天之前', windowStartOf() === addDays(todayText, -7), windowStartOf());
  if (clickByLabel(view.container, '回到今天')) await flush(30);
  check('「回到今天」回到以今天开头的窗口', windowStartOf() === todayText, windowStartOf());
  // 快捷键在输入框里会被忽略：先失焦再按，避免日期输入框吃掉按键
  if (document.activeElement instanceof window.HTMLElement) document.activeElement.blur();
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await flush(30);
  check('快捷键 → 平移一屏', windowStartOf() === addDays(todayText, 7), windowStartOf());
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 't', bubbles: true }));
  await flush(30);
}
