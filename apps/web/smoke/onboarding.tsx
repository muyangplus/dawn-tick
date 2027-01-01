// 按学校套用作息、删除学期与引导页。
import {
  activeSemester,
  createCourse,
  createSchedule,
  readSettings,
  toBase64Utf8,
  updateSemester,
  validatedStorage,
  resetReadCacheForTests,
} from '@dawn-tick/core';
import { countdownCopy } from '../src/copy/home-countdown.ts';
import { timelineCopy } from '../src/copy/home-timeline.ts';
import { onboardingCopy } from '../src/copy/onboarding.ts';
import { transferCopy } from '../src/copy/backup-transfer.ts';
import { weekCopy } from '../src/copy/timetable-week.ts';
import { semestersCopy } from '../src/copy/settings-semesters.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { clickByLabel, clickByText, flush, openSettingsGroup, setInputValue, USER_ID, startInputs } from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runOnboardingCases(check: Check): Promise<void> {
  const { view: remounted } = await openSession();
  if (clickByText(remounted.container, '设置')) await flush(14);
  await openSettingsGroup(remounted.container, '作息与选校');
  // —— 按学校套用作息：与导入流程共用 SchoolPicker，专属作息优先、否则通用作息 ——
  const applySchoolButton = (): HTMLElement | null =>
    remounted.container.querySelector<HTMLElement>('button[aria-label="按学校套用作息"]');
  const schoolTimetableStatus = (): string =>
    (remounted.container.querySelector('[data-role="school-timetable-status"]')?.textContent ?? '').trim();
  const schoolTimetableMessage = (): string =>
    (remounted.container.querySelector('[data-role="school-timetable-message"]')?.textContent ?? '').trim();
  /** 在弹出的作息选校对话框里搜关键词并点中某一行；返回那一行（没找到时为 null）。 */
  const pickSchoolInDialog = async (keyword: string, name: string): Promise<HTMLElement | null> => {
    applySchoolButton()?.click();
    await flush(16);
    const box = document.querySelector<HTMLInputElement>('input[aria-label="搜索学校"]');
    if (box !== null) setInputValue(box, keyword);
    await flush(14);
    const row = [...document.querySelectorAll<HTMLElement>('[data-role="school-row"]')].find((item) =>
      (item.textContent ?? '').includes(name),
    );
    row?.click();
    await flush(24);
    return row ?? null;
  };

  check('作息设置提供按学校套用作息入口', applySchoolButton() !== null, '');
  applySchoolButton()?.click();
  await flush(16);
  check(
    '作息设置可打开学校选择器',
    document.querySelector('[data-role="school-picker"]') !== null &&
      document.querySelector('input[aria-label="搜索学校"]') !== null,
    '',
  );
  // 关掉这次打开的对话框，下面用统一入口重开
  if (clickByText(document.body, '取消')) await flush(10);

  const genericPicked = await pickSchoolInDialog('清华', '清华大学');
  check(
    '该校没有专属作息时套用通用作息并提示',
    genericPicked?.getAttribute('data-adapted') === 'false' &&
      schoolTimetableMessage().includes('该校没有专属作息，已套用通用作息') &&
      schoolTimetableStatus().includes('当前 12 个节次'),
    `${schoolTimetableMessage()} / ${schoolTimetableStatus()}`,
  );

  const exclusivePicked = await pickSchoolInDialog('苏州', '苏州科技大学');
  check(
    '已适配学校套用该校专属作息',
    exclusivePicked?.getAttribute('data-adapted') === 'true' &&
      schoolTimetableMessage().includes('已套用 苏州科技大学 的作息（14 节）') &&
      schoolTimetableStatus().includes('当前 14 个节次'),
    `${schoolTimetableMessage()} / ${schoolTimetableStatus()}`,
  );

  // 上次选的学校：卡片上给一键套用入口，选择器里置顶成「最近使用」一组
  const recentApply = remounted.container.querySelector<HTMLElement>('[data-role="recent-school-apply"]');
  check(
    '作息设置记住上次选的学校并可一键套用',
    recentApply !== null && (recentApply.textContent ?? '').includes('苏州科技大学'),
    recentApply?.textContent?.trim() ?? '(无)',
  );
  applySchoolButton()?.click();
  await flush(16);
  const pinnedGroup = [...document.querySelectorAll('[data-role="school-group"]')].find(
    (group) => group.getAttribute('data-province') === '最近使用',
  );
  check(
    '学校选择器把上次选的学校置顶',
    pinnedGroup !== undefined && (pinnedGroup.textContent ?? '').includes('苏州科技大学'),
    pinnedGroup?.textContent?.trim().slice(0, 40) ?? '(无)',
  );
  if (clickByText(document.body, '取消')) await flush(10);

  await openSettingsGroup(remounted.container, '学期与课程');
  check('学期设置显示编辑与删除入口', clickByLabel(remounted.container, '编辑学期'), '');
  await flush(6);
  const editDialogText = document.body.textContent ?? '';
  check('打开学期编辑弹窗', editDialogText.includes('开学日期') && editDialogText.includes('总周数'), '');

  const nameInput = [...document.querySelectorAll('input')].find(
    (item) => item.value === '2026-2027 第一学期',
  );
  if (nameInput !== undefined) setInputValue(nameInput, '改名后的学期');
  await flush(6);
  if (clickByText(document.body, '保存')) {
    await flush(20);
  }
  check('保存后学期名更新', (remounted.container.textContent ?? '').includes('改名后的学期'), '');

  clickByLabel(remounted.container, '删除学期');
  await flush(8);
  const deleteDialogText = document.body.textContent ?? '';
  check('删除确认说明后果', deleteDialogText.includes('不可撤销'), deleteDialogText.slice(-40));
  // 确认框标题仍是「删除学期」，主按钮统一为「确认删除」：只点确认框里的按钮
  const semesterDeleteConfirm =
    [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(
      (item) => (item.textContent ?? '').trim() === semestersCopy.deleteConfirm,
    ) ?? null;
  check(
    '删除学期确认按钮为确认删除',
    semestersCopy.deleteConfirm === '确认删除' && semesterDeleteConfirm !== null,
    semesterDeleteConfirm?.textContent?.trim() ?? '(无)',
  );
  semesterDeleteConfirm?.click();
  await flush(24);
  check('删除后回到引导页', (remounted.container.textContent ?? '').includes('欢迎使用晓刻 DawnTick'), '');

  // 引导页可跳过：用默认值直接建学期进应用
  check(
    '引导页提供跳过入口',
    remounted.container.querySelector('button[aria-label="跳过引导"]') !== null,
    '',
  );
  if (clickByLabel(remounted.container, '跳过引导')) await flush(26);
  check(
    '跳过引导会建默认学期并进入应用',
    (remounted.container.textContent ?? '').includes('我的学期') &&
      !(remounted.container.textContent ?? '').includes('欢迎使用晓刻 DawnTick'),
    (remounted.container.textContent ?? '').slice(0, 60),
  );
  // 空态：学期里还没有课程时给三种开始方式；「有课但这段时间没有」在 navigation.tsx 里核对
  const vacuumEmpty = remounted.container.querySelector<HTMLElement>('[data-role="week-empty"]');
  const vacuumButtons = [...(vacuumEmpty?.querySelectorAll('button') ?? [])].map((item) => (item.textContent ?? '').trim());
  check(
    '暂无课程的空态：依次给出导入课表、手动添加、恢复备份',
    vacuumEmpty?.getAttribute('data-empty-state') === 'vacuum' &&
      (vacuumEmpty.textContent ?? '').includes(weekCopy.firstTitle) &&
      !(vacuumEmpty.textContent ?? '').includes(weekCopy.vacuumTitle) &&
      vacuumButtons.join('/') === '导入课表/手动添加/恢复备份' &&
      !(remounted.container.textContent ?? '').includes('导入页'),
    `空态=${vacuumEmpty?.getAttribute('data-empty-state') ?? '(无)'} 按钮=${vacuumButtons.join('/') || '(无)'}`,
  );

  // 日程页的空态也要给下一步：倒计时卡固定分区，空条目区给「加考试」；时间线空态给「添加待办」
  if (clickByText(remounted.container, '日程')) await flush(20);
  const countdownEntries = remounted.container.querySelector<HTMLElement>('[data-role="countdown-entries"]');
  const countdownBadges = remounted.container.querySelector<HTMLElement>('[data-role="countdown-badges"]');
  check(
    '倒计时卡徽标区与条目区固定分区，空条目区给「添加考试」',
    countdownBadges !== null &&
      countdownEntries !== null &&
      (countdownEntries.textContent ?? '').includes(countdownCopy.emptyTitle) &&
      countdownEntries.querySelectorAll('button').length === 1 &&
      (countdownEntries.querySelector('button')?.textContent ?? '').trim() === '添加考试',
    `徽标区=${countdownBadges === null ? '无' : '有'} 条目区=${countdownEntries?.textContent?.trim().slice(0, 40) ?? '(无)'}`,
  );
  // 倒计时空态按钮与打开的表单类型一致：点「加考试」后类型按钮必须是考试
  [...(countdownEntries?.querySelectorAll('button') ?? [])][0]?.click();
  await flush(14);
  const countdownExamKind = document.querySelector('[aria-label="待办类型：考试"]');
  check(
    'P1-01 倒计时空态「添加考试」打开考试表单',
    countdownExamKind?.getAttribute('aria-pressed') === 'true' &&
      document.querySelector('[aria-label="开考时间"]') !== null,
    `类型选中=${countdownExamKind?.getAttribute('aria-pressed') ?? '(无表单)'}`,
  );
  if (clickByText(document.body, '取消')) await flush(10);
  const timelineEmpty = remounted.container.querySelector<HTMLElement>('[data-role="timeline-empty"]');
  check(
    '日程时间线空态给「添加待办」主行动',
    timelineEmpty !== null &&
      (timelineEmpty.textContent ?? '').includes(timelineCopy.emptyTitle) &&
      timelineEmpty.querySelectorAll('button').length === 1 &&
      (timelineEmpty.querySelector('button')?.textContent ?? '').trim() === '添加待办',
    timelineEmpty?.textContent?.trim().slice(0, 40) ?? '(无空态)',
  );
  if (clickByText(remounted.container, '课表')) await flush(20);

  // 把学期挪到过去：Q6 决定停在学期边界 —— 窗口被夹回最后一周，不再出现「学期外」状态
  const emptyStore = validatedStorage(await openIndexedDbStorage());
  const emptySemester = await activeSemester(emptyStore, USER_ID);
  if (emptySemester !== undefined) {
    await updateSemester(emptyStore, String(emptySemester['id']), { start_date: '2025-01-01' });
  }
  // 直接改库不会推送给应用，也不会让读缓存失效：清掉缓存再点一次「下一屏」触发重载，重载时窗口按新学期的边界重新夹
  resetReadCacheForTests();
  if (clickByLabel(remounted.container, '下一屏')) await flush(40);
  const pastNav = remounted.container.querySelector('[data-role="window-nav"]');
  const pastPrev = remounted.container.querySelector<HTMLButtonElement>('button[aria-label="上一屏"]');
  const pastNext = remounted.container.querySelector<HTMLButtonElement>('button[aria-label="下一屏"]');
  const pastEmpty = remounted.container.querySelector<HTMLElement>('[data-role="week-empty"]');
  check(
    '学期整体过去后窗口停在最后一周（不越过学期边界）',
    pastNav?.getAttribute('data-window-week') === '20' &&
      pastPrev !== null &&
      pastPrev.disabled === false &&
      pastNext !== null &&
      pastNext.disabled === true,
    `起=${pastNav?.getAttribute('data-window-start') ?? '(无)'} 周=${pastNav?.getAttribute('data-window-week') ?? '(无)'} 上一屏=${
      pastPrev?.disabled === true ? '置灰' : '可点'
    } 下一屏=${pastNext?.disabled === true ? '置灰' : '可点'}`,
  );
  check(
    '学期外不再出现「学期外」空态（Q6：不加学期外水印）',
    pastEmpty?.getAttribute('data-empty-state') !== 'outside-semester' &&
      !(remounted.container.textContent ?? '').includes('学期外没有课程'),
    `空态=${pastEmpty?.getAttribute('data-empty-state') ?? '(无)'}`,
  );

  // 恢复学期起始日，再造「只有非本周」：只排第 1、3 周，翻到第 2 周后非本周课卡可见时不得再报「没有课程」；另一门第 1 周就结课
  if (emptySemester !== undefined) {
    await updateSemester(emptyStore, String(emptySemester['id']), {
      start_date: String(emptySemester['start_date']),
    });
    const ghostCourse = await createCourse(emptyStore, {
      semesterId: String(emptySemester['id']),
      name: '隔周再上',
    });
    await createSchedule(emptyStore, {
      courseId: String(ghostCourse['id']),
      dayOfWeek: 1,
      periodStart: 5,
      periodEnd: 6,
      weeks: [1, 3],
    });
    const endedCourse = await createCourse(emptyStore, {
      semesterId: String(emptySemester['id']),
      name: '首周结课',
    });
    await createSchedule(emptyStore, {
      courseId: String(endedCourse['id']),
      dayOfWeek: 2,
      periodStart: 5,
      periodEnd: 6,
      weeks: [1],
    });
  }
  // 直接改库同样不会刷新：清掉缓存，先用「上一屏」触发重载（窗口被夹回第 1 周），再翻到第 2 周看非本周课
  resetReadCacheForTests();
  if (clickByLabel(remounted.container, '上一屏')) await flush(40);
  const endedShownInWeekOne = (remounted.container.textContent ?? '').includes('首周结课');
  if (clickByLabel(remounted.container, '下一屏')) await flush(40);
  check(
    '只有非本周课时不再出现「没有课程」空态',
    (remounted.container.textContent ?? '').includes('隔周再上') &&
      remounted.container.querySelector('[data-role="week-empty"]') === null &&
      remounted.container.querySelector('[data-tone="ghost"]') !== null,
    `周=${remounted.container.querySelector('[data-role="window-nav"]')?.getAttribute('data-window-week') ?? '(无)'} 空态=${
      remounted.container.querySelector('[data-role="week-empty"]')?.getAttribute('data-empty-state') ?? '无'
    }`,
  );

  const otherWeeksOn = (await readSettings(emptyStore)).showOtherWeeks;
  check(
    '显示非本周课程打开时，已结课的课不出现',
    otherWeeksOn && endedShownInWeekOne && !(remounted.container.textContent ?? '').includes('首周结课'),
    `开关=${otherWeeksOn ? '开' : '关'} 第 1 周=${endedShownInWeekOne ? '有' : '无'} 第 2 周=${
      (remounted.container.textContent ?? '').includes('首周结课') ? '有' : '无'
    }`,
  );

  // 删掉这个默认学期，后面的「选校建学期」用例仍从引导页开始
  if (clickByText(remounted.container, '设置')) await flush(16);
  await openSettingsGroup(remounted.container, '学期与课程');
  clickByLabel(remounted.container, '删除学期');
  await flush(10);
  const defaultSemesterDeleteConfirm = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(
    (item) => (item.textContent ?? '').trim() === semestersCopy.deleteConfirm,
  );
  if (defaultSemesterDeleteConfirm !== undefined) {
    defaultSemesterDeleteConfirm.click();
    await flush(24);
  }
  check(
    '删掉默认学期后回到引导页',
    (remounted.container.textContent ?? '').includes('欢迎使用晓刻 DawnTick'),
    '',
  );

  // 引导页导入与设置页对齐：文件接受 JSON / Base64 文本 / ZIP 整包，提示同一句话
  const onboardFileInput = remounted.container.querySelector<HTMLInputElement>('input[aria-label="选择备份文件"]');
  const onboardImportText = remounted.container.querySelector<HTMLTextAreaElement>(
    '[data-role="onboarding-import-text"]',
  );
  const onboardFormats =
    remounted.container.querySelector('[data-role="onboarding-import-formats"]')?.textContent?.trim() ?? '';
  check(
    '引导页导入支持 ZIP 整包且格式提示与设置页一致',
    onboardFileInput !== null &&
      onboardFileInput.accept.includes('.zip') &&
      onboardFileInput.accept.includes('.json') &&
      onboardImportText !== null &&
      onboardFormats === onboardingCopy.importFormats &&
      ['JSON', 'Base64', 'ZIP'].every((format) => transferCopy.importFormatsHint.includes(format)),
    `accept=${onboardFileInput?.accept ?? '(无)'} 提示=${onboardFormats || '(无)'}`,
  );
  // 粘贴 Base64 走同一套解析：解析成功后先出现覆盖后果，再让用户确认
  if (onboardImportText !== null) {
    setInputValue(
      onboardImportText,
      toBase64Utf8(
        JSON.stringify({ format: 'dawn-tick-backup', version: 1, exportedAt: 0, stores: {}, meta: {} }),
      ),
    );
  }
  await flush(8);
  if (clickByLabel(remounted.container, '从文本导入')) await flush(12);
  check(
    '引导页粘贴 Base64 后提示覆盖后果',
    (remounted.container.textContent ?? '').includes(onboardingCopy.overwriteWarning) &&
      remounted.container.querySelector('button[aria-label="确认导入"]') !== null,
    (remounted.container.textContent ?? '').slice(-120),
  );
  // 取消解析结果，后面的选校建学期用例仍从干净引导页开始
  if (clickByLabel(remounted.container, '取消导入')) await flush(8);

  // 外部链接确认弹窗在引导页也要能弹出（曾经没挂，点了没反应）
  // —— 首次引导：先选学校，创建学期时即按该校作息排好节次 ——
  const onboardScroll = remounted.container.querySelector<HTMLElement>('[data-role="onboarding-scroll"]');
  const onboardAdvanced = remounted.container.querySelector<HTMLDetailsElement>('[data-role="onboarding-advanced"]');
  check(
    '引导页自身可滚动，学校选择收进默认收起的高级设置',
    onboardScroll !== null &&
      (onboardScroll.className ?? '').includes('overflow-y-auto') &&
      onboardAdvanced !== null &&
      onboardAdvanced.open === false &&
      (onboardAdvanced.querySelector('summary')?.textContent ?? '').includes('高级设置'),
    `scroll=${(onboardScroll?.className ?? '?').slice(0, 40)} open=${onboardAdvanced?.open ?? '?'}`,
  );
  // 选校改成弹窗：点「选择学校」后列表在弹窗里，选中即关闭
  const schoolOpened = clickByLabel(remounted.container, '选择学校');
  await flush(12);
  const onboardSearch = document.querySelector<HTMLInputElement>('input[aria-label="搜索学校"]');
  check(
    '引导页用弹窗选校',
    schoolOpened && onboardSearch !== null && onboardAdvanced !== null,
    '',
  );
  if (onboardSearch !== null) setInputValue(onboardSearch, '苏州');
  await flush(26);
  const onboardRows = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>('[data-role="school-row"]'),
  ];
  // 选校弹窗里的「请求适配」是外部链接（<a data-role="request-school">）：引导页也挂了确认弹窗
  const onboardRequestLink = [...document.querySelectorAll<HTMLElement>('[data-role="request-school"]')].find(
    (item) => (item.getAttribute('aria-label') ?? '').includes('苏州科技大学'),
  );
  onboardRequestLink?.click();
  await flush(12);
  const externalUrl = document.querySelector<HTMLInputElement>('[data-role="external-link-url"]');
  check(
    '引导页的外部链接确认弹窗能弹出',
    onboardRequestLink !== undefined && externalUrl !== null,
    `学校行 ${onboardRows().length} 条；确认框=${externalUrl === null ? '无' : '有'}`,
  );
  // 关掉确认框时只点它自己的「取消」：选校弹窗里也有一个「取消」，按文本取会点错
  const confirmBody = externalUrl?.closest('[data-role="dialog-body"]');
  const confirmCancel = [...(confirmBody?.querySelectorAll('button') ?? [])].find(
    (item) => (item.textContent ?? '').trim() === '取消',
  );
  confirmCancel?.click();
  await flush(10);
  const onboardRow = onboardRows().find((item) => (item.textContent ?? '').includes('苏州科技大学'));
  onboardRow?.click();
  await flush(12);
  check(
    '引导页选校后给出已选提示',
    (remounted.container.querySelector('[data-role="onboarding-school-picked"]')?.textContent ?? '').includes(
      '苏州科技大学',
    ),
    remounted.container.querySelector('[data-role="onboarding-school-picked"]')?.textContent?.trim() ?? '(无)',
  );
  if (clickByText(remounted.container, '新建并开始')) await flush(30);
  if (clickByText(remounted.container, '设置')) await flush(16);
  await openSettingsGroup(remounted.container, '作息与选校');
  const onboardClock = (period: number, field: '开始' | '结束'): string =>
    remounted.container.querySelector<HTMLInputElement>(`input[aria-label="第 ${period} 节${field}时间"]`)?.value ?? '';
  check(
    '引导页所选学校在新建学期时套用为该校作息',
    startInputs(remounted.container).length === 14 &&
      onboardClock(3, '开始') === '09:55' &&
      onboardClock(3, '结束') === '10:40',
    `共 ${startInputs(remounted.container).length} 节，第 3 节 ${onboardClock(3, '开始') || '?'}–${onboardClock(3, '结束') || '?'}`,
  );

  remounted.root.unmount();
}
