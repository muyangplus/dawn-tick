// 导入流程：入口、学校选择、粘贴识别与手动校正。
import {
  clickByText,
  clickByTextStart,
  clickContentBack,
  flush,
  openImportFromAdd,
  openSettingsGroup,
  PAGE_SAMPLE,
  PAGE_WEEKDAY_SAMPLE,
  setInputValue,
  settingsNav,
} from './kit.tsx';
import { registerPendingRestart } from '../src/pending-restart.ts';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runImportWizardCases(check: Check): Promise<void> {
  const { view, windowNav, gotoSettings } = await openSession();
  registerPendingRestart('preset-update');
  await flush(4);
  // 导入是课程管理的子项：导航里没有「导入」，设置页的课程管理分组里能展开
  clickByText(view.container, '设置');
  await flush(12);
  // 课程管理在「学期与课程」分组里：先点进该组
  await openSettingsGroup(view.container, '学期与课程');
  check(
    '设置页顶部没有快捷动作行，也没有「＋」',
    settingsNav(view.container) !== null &&
      view.container.querySelector('[data-role="settings-actions"]') === null &&
      view.container.querySelector('button[aria-label="添加"]') === null,
    (view.container.querySelector('[data-role="settings-actions"]')?.textContent ?? '').trim(),
  );
  const pendingOnSettings = view.container.querySelector<HTMLElement>('[data-role="pending-restart"]');
  check(
    '设置页顶部同样显示待重启条',
    pendingOnSettings !== null && (pendingOnSettings.textContent ?? '').includes('项改动待重启'),
    pendingOnSettings?.textContent?.trim() ?? '(无)',
  );
  await openImportFromAdd(view.container);
  check(
    '「＋」的导入课表直接打开导入向导，不离开课表页',
    document.querySelector('[role="dialog"] [aria-label="导入步骤"]') !== null && settingsNav(view.container) === null && windowNav() !== null,
    '',
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(8);
  await gotoSettings();
  await openSettingsGroup(view.container, '学期与课程');
  const courseImport = view.container.querySelector('[data-role="course-import"]');
  const importSummary = view.container.querySelector('[aria-label="导入课表"]');
  if (importSummary instanceof window.HTMLElement) importSummary.click();
  await flush(12);
  const importText = view.container.textContent ?? '';
  check(
    '导入作为课程管理的子项',
    courseImport !== null && importText.includes('导入课表') && importText.includes('网页课表'),
    courseImport === null ? '未找到导入子项' : '导入子项在课程管理里',
  );
  check('已移除程序代登录入口', !importText.includes('正方教务') && !importText.includes('程序代登录'), '');
  check(
    '底栏只有课表、日程、设置三个入口，不再有「设备与同步」和「我的」',
    [...view.container.querySelectorAll('[data-role="bottom-nav"] button')].map((node) => (node.textContent ?? '').trim()).join('/') ===
      '课表/日程/设置' &&
      ![...view.container.querySelectorAll('button')].some((node) => ['设备与同步', '我的'].includes((node.textContent ?? '').trim())),
    [...view.container.querySelectorAll('[data-role="bottom-nav"] button')].map((node) => (node.textContent ?? '').trim()).join('/'),
  );
  await gotoSettings();
  const devicesText = view.container.textContent ?? '';
  check(
    '设置页承载存储、同步、更新等七组，一级页面无「建设中」',
    ['本地存储', '备份与恢复', 'WebDAV 同步', '局域网同步', '更新', '诊断与维护', '关于'].every((title) =>
      devicesText.includes(title),
    ) &&
      !devicesText.includes('存储与同步') &&
      !devicesText.includes('更新与维护') &&
      !devicesText.includes('建设中'),
    devicesText.slice(0, 60),
  );
  const devicesActions = view.container.querySelector<HTMLElement>('[data-role="devices-actions"]');
  check(
    '设置页分组清单上方不放快捷动作行',
    devicesActions === null,
    devicesActions?.textContent?.trim() ?? '(无)',
  );
  const enteredStorage = await openSettingsGroup(view.container, '本地存储');
  const storageActions = view.container.querySelector<HTMLElement>('[data-role="storage-transfer-actions"]');
  check(
    '导出备份 / 导入备份 / ICS / 课表图片 PNG / 课表 PDF / 分享课表下沉到「本地存储」分组',
    enteredStorage &&
      storageActions !== null &&
      ['导出备份', '导入备份', '导出课表（ICS）', '导出课表图片（PNG）', '导出课表 PDF', '分享课表（只读文件）'].every((label) =>
        (storageActions.textContent ?? '').includes(label),
      ) &&
      storageActions.querySelector('[data-role="export-timetable-png"]') !== null &&
      storageActions.querySelector('[data-role="export-timetable-pdf"]') !== null &&
      storageActions.querySelector('[data-role="export-ics"]') !== null &&
      storageActions.querySelector('[data-role="export-share"]') !== null,
    (storageActions?.textContent ?? '(无)').trim(),
  );
  const enteredBackupGroup = await openSettingsGroup(view.container, '备份与恢复');
  const backupGroupText = view.container.textContent ?? '';
  check(
    '「备份与恢复」分组保留快照列表与「新建快照」，不再重复导出/导入入口',
    enteredBackupGroup &&
      view.container.querySelector('[data-role="backup-settings"]') !== null &&
      backupGroupText.includes('新建快照') &&
      view.container.querySelector('[data-role="snapshot-list"], [data-role="snapshot-empty"]') !== null &&
      !backupGroupText.includes('导出备份') &&
      !backupGroupText.includes('导出课表（ICS）'),
    backupGroupText.slice(0, 80),
  );
  const enteredUpdateGroup = await openSettingsGroup(view.container, '更新');
  const updateButtons = [
    ...view.container.querySelectorAll<HTMLButtonElement>('button[aria-label="检查更新"]'),
  ];
  check(
    '「更新」分组保留唯一的「检查更新」，页面顶部不再重复',
    enteredUpdateGroup &&
      updateButtons.length === 1 &&
      (view.container.querySelector('[data-role="release-page-link"]')?.getAttribute('href') ?? '').includes(
        'muyangplus/dawn-tick/releases',
      ),
    `检查更新按钮 ${updateButtons.length} 个`,
  );
  await gotoSettings();
  // 导入流程挂在「学期与课程」分组的课程管理里：先点进该组
  await openSettingsGroup(view.container, '学期与课程');

  // 渠道 ②：教务系统内嵌窗口承载选校与入口（Web 上明确给出「改用粘贴」的下一步）
  if (clickByTextStart(view.container, '教务系统内嵌窗口')) await flush(10);
  check(
    '教务渠道给出选校与教务网址',
    view.container.querySelector('[data-role="window-source"]') !== null &&
      view.container.querySelector('[data-role="school-picker"]') !== null &&
      view.container.querySelector('input[aria-label="教务网址"]') !== null,
    '',
  );

  const schoolInput = view.container.querySelector('input[aria-label="搜索学校"]');
  check('学校检索为可搜索下拉框', schoolInput instanceof window.HTMLInputElement, '');
  check('教务系统为下拉框', view.container.querySelector('[aria-label="教务系统"]') !== null, '');
  if (schoolInput instanceof window.HTMLInputElement) {
    setInputValue(schoolInput, '苏州');
    await flush(12);
    const options = [...view.container.querySelectorAll('[role="option"]')];
    check(
      '下拉候选含苏州的学校',
      options.some((item) => (item.textContent ?? '').includes('苏州科技大学')),
      '',
    );
    const target = options.find((item) => (item.textContent ?? '').includes('苏州科技大学'));
    if (target instanceof window.HTMLElement) target.click();
    await flush(10);
    const entryBox = view.container.querySelector('input[aria-label="教务网址"]');
    check(
      '选中学校后填入教务入口',
      entryBox instanceof window.HTMLInputElement && entryBox.value.includes('jwgl.usts.edu.cn'),
      entryBox instanceof window.HTMLInputElement ? entryBox.value : '',
    );
  }

  // —— 学校选择器（SchoolPicker）：筛选行、省份分组、搜索、985 筛选、适配徽标与请求适配入口 ——
  const picker = view.container.querySelector('[data-role="school-picker"]');
  const schoolRows = (): HTMLElement[] => [
    ...view.container.querySelectorAll<HTMLElement>('[data-role="school-row"]'),
  ];
  const schoolRowTexts = (): string[] => schoolRows().map((row) => (row.textContent ?? '').trim());
  const schoolCountText = (): string =>
    (view.container.querySelector('[data-role="school-count"]')?.textContent ?? '').trim();

  if (schoolInput instanceof window.HTMLInputElement) setInputValue(schoolInput, '');
  await flush(10);
  const provinceGroups = [...view.container.querySelectorAll('[data-role="school-group"]')].map(
    (group) => group.getAttribute('data-province') ?? '',
  );
  check(
    '学校选择器渲染筛选行与省份分组',
    picker !== null &&
      view.container.querySelector('button[aria-label="筛选 985"]') !== null &&
      view.container.querySelector('button[aria-label="筛选 211"]') !== null &&
      view.container.querySelector('button[aria-label="筛选 双一流"]') !== null &&
      view.container.querySelector('[aria-label="地区"]') !== null &&
      view.container.querySelector('[data-role="request-school-form"]') !== null &&
      provinceGroups.length >= 2,
    `分组 ${provinceGroups.length} 个：${provinceGroups.slice(0, 4).join(' / ')}`,
  );

  const searchBox = view.container.querySelector<HTMLInputElement>('input[aria-label="搜索学校"]');
  if (searchBox !== null) setInputValue(searchBox, '清华');
  await flush(12);
  const qinghuaRow = schoolRows().find((row) => (row.textContent ?? '').includes('清华大学'));
  check(
    '学校选择器搜索清华命中清华大学',
    qinghuaRow !== undefined && schoolRowTexts().length > 0 && schoolCountText().includes('共 2 所'),
    `${schoolCountText()} / ${schoolRowTexts()[0] ?? '(空)'}`,
  );
  const requestLink = qinghuaRow?.querySelector<HTMLAnchorElement>('[data-role="request-school"]');
  check(
    '未适配学校显示暂未适配并给出请求适配链接',
    qinghuaRow?.getAttribute('data-adapted') === 'false' &&
      (qinghuaRow?.textContent ?? '').includes('暂未适配') &&
      requestLink instanceof window.HTMLAnchorElement &&
      (requestLink.getAttribute('href') ?? '').includes('template=request-school.yml') &&
      decodeURIComponent(requestLink.getAttribute('href') ?? '').includes('清华大学'),
    requestLink?.getAttribute('href') ?? '(没有链接)',
  );

  // 内置链接：点击不在应用内打开，先弹确认框，确认后交默认浏览器或复制链接
  const openedUrls: string[] = [];
  const originalOpen = window.open;
  Object.defineProperty(window, 'open', {
    configurable: true,
    writable: true,
    value: ((...args: unknown[]) => {
      openedUrls.push(String(args[0] ?? ''));
      return { closed: false } as unknown as Window;
    }) as typeof window.open,
  });
  const linkUrlBox = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('[data-role="external-link-url"]');
  const requestLinkElement = requestLink as unknown as HTMLElement | null;
  requestLinkElement?.click();
  await flush(10);
  check(
    '内置链接点击先弹确认框而不直接打开',
    openedUrls.length === 0 &&
      linkUrlBox() !== null &&
      (document.body.textContent ?? '').includes('用默认浏览器打开') &&
      (document.body.textContent ?? '').includes('复制链接'),
    `已打开 ${openedUrls.length} 次 / 地址框=${linkUrlBox() === null ? '无' : '有'}`,
  );
  check(
    '确认框地址与链接一致',
    (linkUrlBox()?.value ?? '').includes('template=request-school.yml') &&
      decodeURIComponent(linkUrlBox()?.value ?? '').includes('清华大学'),
    linkUrlBox()?.value ?? '(无)',
  );
  let copiedLink = '';
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => { copiedLink = text; } },
  });
  document.querySelector<HTMLElement>('[data-role="external-link-copy"]')?.click();
  await flush(12);
  check(
    '复制链接写入剪贴板并关闭确认框',
    copiedLink.includes('template=request-school.yml') &&
      openedUrls.length === 0 &&
      linkUrlBox() === null &&
      (document.body.textContent ?? '').includes('已复制链接'),
    `剪贴板=${copiedLink === '' ? '(空)' : '已写入'} / 已打开 ${openedUrls.length} 次`,
  );
  requestLinkElement?.click();
  await flush(10);
  document.querySelector<HTMLElement>('[data-role="external-link-open"]')?.click();
  await flush(12);
  check(
    '确认后交给浏览器打开并关闭确认框',
    openedUrls.length === 1 &&
      openedUrls[0]!.includes('template=request-school.yml') &&
      linkUrlBox() === null &&
      (document.body.textContent ?? '').includes('已在默认浏览器打开'),
    `已打开 ${openedUrls.join('、') || '(无)'}`,
  );
  Object.defineProperty(window, 'open', { configurable: true, writable: true, value: originalOpen });

  const qinghuaBadge = (qinghuaRow?.querySelector('[data-role="school-badge"]')?.textContent ?? '').trim();
  const qinghuaLabel = qinghuaRow?.getAttribute('aria-label') ?? '';
  check(
    '未适配徽标为文字态且不含符号',
    qinghuaBadge === '暂未适配' && /^[^\p{Emoji_Presentation}]*$/u.test(qinghuaBadge) && qinghuaLabel.endsWith('，暂未适配'),
    `徽标=${qinghuaBadge} / aria-label=${qinghuaLabel}`,
  );

  if (searchBox !== null) setInputValue(searchBox, '');
  await flush(10);
  view.container.querySelector<HTMLElement>('button[aria-label="筛选 985"]')?.click();
  await flush(10);
  check(
    '985 筛选只保留 985 院校',
    schoolCountText().includes('共 39 所') &&
      schoolRows().some((row) => (row.textContent ?? '').includes('清华大学')) &&
      !schoolRows().some((row) => (row.textContent ?? '').includes('苏州大学')),
    schoolCountText(),
  );

  view.container.querySelector<HTMLElement>('button[aria-label="筛选 全部"]')?.click();
  await flush(8);
  view.container.querySelector<HTMLElement>('[aria-label="地区"]')?.click();
  await flush(10);
  const provinceOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => (item.textContent ?? '').trim() === '江苏省',
  );
  check(
    '地区下拉按 listProvinces 列出省份',
    provinceOption !== undefined && (document.body.textContent ?? '').includes('北京市'),
    provinceOption?.textContent ?? '(没有省份选项)',
  );
  if (provinceOption !== undefined) {
    provinceOption.click();
    await flush(12);
  }
  check(
    '地区筛选生效（江苏省）',
    schoolCountText().includes('共 167 所') && schoolCountText().includes('江苏省'),
    schoolCountText(),
  );

  if (searchBox !== null) setInputValue(searchBox, '苏州');
  await flush(12);
  schoolRows()
    .find((row) => (row.textContent ?? '').includes('苏州科技大学'))
    ?.click();
  await flush(16);
  const pickedRow = schoolRows().find((row) => (row.textContent ?? '').includes('苏州科技大学'));
  const entryBoxAgain = view.container.querySelector<HTMLInputElement>('input[aria-label="教务网址"]');
  check(
    '选中学校后导入入口 URL 反映该校',
    (view.container.querySelector('[data-role="school-picked"]')?.textContent ?? '').includes('苏州科技大学') &&
      entryBoxAgain?.value.includes('jwgl.usts.edu.cn') === true &&
      pickedRow?.getAttribute('data-adapted') === 'true' &&
      pickedRow?.getAttribute('data-picked') === 'true' &&
      (pickedRow?.textContent ?? '').includes('已适配'),
    `${(view.container.querySelector('[data-role="school-picked"]')?.textContent ?? '').trim()} / ${
      entryBoxAgain?.value ?? ''
    }`,
  );

  check(
    'Web 上教务渠道给出改用粘贴的下一步',
    (view.container.textContent ?? '').includes('当前平台没有内嵌教务窗口') &&
      [...view.container.querySelectorAll('button')].some(
        (node) => (node.textContent ?? '').trim() === '改用粘贴文本',
      ),
    '',
  );
  if (clickByText(view.container, '改用粘贴文本')) await flush(10);
  check(
    '网页导入提供书签与粘贴',
    view.container.querySelector('textarea[aria-label="书签小工具代码"]') !== null &&
      view.container.querySelector('textarea[aria-label="粘贴课表页面内容"]') !== null &&
      (view.container.textContent ?? '').includes('识别并预览') &&
      (view.container.textContent ?? '').includes('1. 安装书签'),
    '',
  );

  const pasteBox = view.container.querySelector('textarea[aria-label="粘贴课表页面内容"]');
  if (pasteBox instanceof window.HTMLTextAreaElement) {
    setInputValue(pasteBox, PAGE_SAMPLE);
    await flush(6);
    if (clickByText(view.container, '识别并预览')) await flush(22);
  }
  check('网页识别进入预览', (view.container.textContent ?? '').includes('解析到'), '');

  // 手动校正映射：换成星期表头样例，指定表头行与星期列
  if (clickContentBack(view.container)) await flush(10);
  const pasteBoxSecond = view.container.querySelector('textarea[aria-label="粘贴课表页面内容"]');
  if (pasteBoxSecond instanceof window.HTMLTextAreaElement) {
    setInputValue(pasteBoxSecond, PAGE_WEEKDAY_SAMPLE);
    await flush(6);
  }
  const mappingButton = [...view.container.querySelectorAll('button')].find(
    (item) => (item.textContent ?? '').trim() === '手动指定表格',
  );
  check('提供手动校正映射入口', mappingButton !== undefined, '');
  mappingButton?.click();
  await flush(10);
  check(
    '手动映射在抽屉里打开',
    document.querySelector('[data-role="manual-mapping"]') !== null &&
      document.querySelector('[data-role="manual-mapping"]')?.getAttribute('data-container') === 'sheet',
    '',
  );
  if (clickByText(document.body, '读取页面表格')) await flush(10);
  check('页面表格预览可读', (document.body.textContent ?? '').includes('星期一'), '');
  if (clickByText(document.body, '按此映射识别')) await flush(22);
  check('按手动映射识别成功', (view.container.textContent ?? '').includes('解析到'), '');

  if (clickByText(document.body, '取消') === false) {
    // 弹窗没有取消按钮时直接继续，不影响后续断言
  }
  await flush(4);

  clickByText(view.container, '设置');
  await flush(10);
}
