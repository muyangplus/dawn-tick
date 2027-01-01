// 帮助：入口、分类、搜索与「查看帮助」。
import { App } from '../src/App.tsx';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { helpCopy } from '../src/copy/help.ts';
import { HELP_CATEGORIES, HELP_ENTRY_COUNT, findHelpEntry } from '../src/help/help-content.ts';
import {
  clickByText,
  flush,
  mount,
  activeSettingsGroup,
  openSettingsPage,
  openSettingsGroup,
  setInputValue,
  settingsSubpageOpen,
  waitFor,
} from './kit.tsx';
import { seedForApp } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runHelpCases(check: Check): Promise<void> {
  await seedForApp();
  // —— 帮助模块：顶部「?」入口、分类卡片、搜索过滤/空态、展开步骤与「去设置」——
  const helpApp = mount(<App />);
  await flush(24);
  if (
    clickByText(document.body, updateDialogCopy.noticeDevContinue) ||
    clickByText(document.body, updateDialogCopy.noticeBetaContinue)
  ) {
    await flush(8);
  }
  const helpToolbarButton = helpApp.container.querySelector<HTMLElement>('button[aria-label="帮助"]');
  helpToolbarButton?.click();
  await flush(12);
  const helpView = helpApp.container.querySelector<HTMLElement>('[data-role="help-view"]');
  const helpSearch = helpApp.container.querySelector<HTMLInputElement>('[data-role="help-search"]');
  const helpCategoryCards = [
    ...helpApp.container.querySelectorAll<HTMLElement>('[data-role="help-category"]'),
  ];
  const helpEntries = [...helpApp.container.querySelectorAll<HTMLElement>('[data-role="help-entry"]')];
  check(
    '主界面顶部「?」打开帮助：引导式分类卡片与条目齐全',
    helpToolbarButton !== null &&
      helpView !== null &&
      helpSearch !== null &&
      helpCategoryCards.length === HELP_CATEGORIES.length &&
      HELP_CATEGORIES.length === 9 &&
      helpEntries.length === HELP_ENTRY_COUNT &&
      (helpView?.textContent ?? '').includes('帮助与使用指引'),
    `分类=${helpCategoryCards.length} 条目=${helpEntries.length} 工具栏=${
      helpToolbarButton !== null ? '有' : '无'
    } 帮助页=${helpView !== null ? '有' : '无'} 当前=${(
      helpApp.container.querySelector('[data-role="view-root"]')?.textContent ?? ''
    ).slice(0, 50)}`,
  );
  if (helpSearch !== null) setInputValue(helpSearch, '更新来源');
  await flush(8);
  const filteredEntries = [...helpApp.container.querySelectorAll<HTMLElement>('[data-role="help-entry"]')];
  const filteredCount = helpApp.container.querySelector<HTMLElement>('[data-role="help-result-count"]')?.textContent ?? '';
  check(
    '帮助搜索按关键词过滤并实时显示结果计数',
    filteredEntries.length >= 1 &&
      filteredEntries.length < helpEntries.length &&
      filteredCount.includes('找到') &&
      filteredEntries.some((entry) => (entry.textContent ?? '').includes('更新来源与镜像')),
    `${filteredCount.trim()} / 命中 ${filteredEntries.length} 条`,
  );
  if (helpSearch !== null) setInputValue(helpSearch, '绝对不存在的帮助关键词zzz');
  await flush(8);
  check(
    '帮助搜索无结果时给出空态',
    helpApp.container.querySelector('[data-role="help-empty"]') !== null &&
      (helpApp.container.querySelector('[data-role="help-result-count"]')?.textContent ?? '').includes('找到 0 条'),
    helpApp.container.querySelector('[data-role="help-result-count"]')?.textContent?.trim() ?? '(无)',
  );
  if (helpSearch !== null) setInputValue(helpSearch, '');
  await flush(8);
  const firstHelpEntry = helpApp.container.querySelector<HTMLDetailsElement>('[data-role="help-entry"]');
  firstHelpEntry?.querySelector('summary')?.click();
  await flush(6);
  const firstHelpSteps = firstHelpEntry?.querySelectorAll('[data-role="help-steps"] li') ?? [];
  check(
    '帮助条目可展开，按 1/2/3 显示有序步骤',
    firstHelpEntry !== null &&
      firstHelpEntry.open === true &&
      firstHelpSteps.length >= 2 &&
      firstHelpEntry.querySelector('[data-role="help-goto"]') !== null,
    `${firstHelpEntry?.querySelector('[data-role="help-steps"]')?.textContent?.slice(0, 40) ?? '(无)'} / 步骤 ${firstHelpSteps.length} 条`,
  );
  const gotoUpdate = helpApp.container.querySelector<HTMLElement>(
    '[data-role="help-goto"][data-goto-group="update"]',
  );
  gotoUpdate?.click();
  await flush(16);
  check(
    '帮助「去设置」跳转到设置页并直接打开「更新」分组',
    settingsSubpageOpen(helpApp.container) &&
      helpApp.container.querySelector('button[aria-label="检查更新"]') !== null &&
      activeSettingsGroup(helpApp.container) === 'update',
    `当前组=${activeSettingsGroup(helpApp.container) || '(无)'}`,
  );
  await openSettingsPage(helpApp.container);
  const settingsHelpButton = helpApp.container.querySelector<HTMLElement>('[data-role="settings-nav-help"]');
  settingsHelpButton?.click();
  await flush(12);
  check(
    '移动端也可从设置列表进入帮助页',
    settingsHelpButton !== null && helpApp.container.querySelector('[data-role="help-view"]') !== null,
    settingsHelpButton?.textContent?.trim() ?? '(无入口)',
  );

  // 界面上的「查看帮助」入口（HelpLink）：跳到帮助页并只展开对应条目
  await openSettingsPage(helpApp.container);
  await openSettingsGroup(helpApp.container, '局域网同步');
  const lanHelpLink = await waitFor(
    () => helpApp.container.querySelector('[data-role="help-link"][data-help-target="lan-web"]') !== null,
    30,
  );
  const lanHelpButton = helpApp.container.querySelector<HTMLElement>(
    '[data-role="help-link"][data-help-target="lan-web"]',
  );
  check(
    'HelpLink：局域网分组给出「查看帮助」入口，无障碍名称带条目标题',
    lanHelpLink &&
      lanHelpButton !== null &&
      (lanHelpButton.textContent ?? '').trim() === helpCopy.viewHelp &&
      lanHelpButton.getAttribute('aria-label') === helpCopy.viewHelpAria(findHelpEntry('lan-web')?.title ?? '(无条目)'),
    lanHelpButton?.getAttribute('aria-label') ?? '(无入口)',
  );
  lanHelpButton?.click();
  await flush(12);
  const focusedHelpEntry = helpApp.container.querySelector<HTMLDetailsElement>(
    '[data-role="help-entry"][data-help-id="lan-web"]',
  );
  const openHelpEntries = [
    ...helpApp.container.querySelectorAll<HTMLDetailsElement>('[data-role="help-entry"]'),
  ].filter((entry) => entry.open);
  check(
    'HelpLink：点击后打开帮助页并只展开对应条目',
    helpApp.container.querySelector('[data-role="help-view"]') !== null &&
      focusedHelpEntry !== null &&
      focusedHelpEntry.open &&
      openHelpEntries.length === 1 &&
      (focusedHelpEntry.querySelectorAll('[data-role="help-steps"] li').length ?? 0) >= 2,
    `展开=${openHelpEntries.map((entry) => entry.getAttribute('data-help-id')).join(',') || '(无)'}`,
  );
  helpApp.root.unmount();
}
