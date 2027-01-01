// 日程页：学期概览、时间线、倒计时卡片与条目详情。
import { addDays, builtinHolidays, validatedStorage } from '@dawn-tick/core';
import type { AppData } from '../src/data.ts';
import { SemesterStatsCard } from '../src/screens/cards/semester-stats-card.tsx';
import { countdownCopy } from '../src/copy/home-countdown.ts';
import { adjustCopy } from '../src/copy/timetable-adjust.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import {
  clickByLabel,
  clickByText,
  clickMenu,
  flush,
  hasLabel,
  mount,
  openAddAction,
  openSettingsGroup,
  setInputValue,
  setNotifyPermission,
  settingsNav,
  settingsNavIsListOnly,
  settingsNavItems,
  settingsPanel,
  triggerText,
  waitFor,
  EXPECTED_ADD_ACTIONS,
  settingsGroupTitles,
} from './kit.tsx';
import { todoAdvanceCases } from './reminder-cases.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runScheduleTimelineCases(check: Check): Promise<void> {
  const { view, todayText, holidayStartText, holidaySecondText, seededMonday, overdueTodoId, gotoSettings } = await openSession();
  const switchedToSchedule = clickByText(view.container, '日程');
  await flush(10);
  const scheduleText = view.container.textContent ?? '';
  check('切到日程页', switchedToSchedule && scheduleText.includes('倒计时'), scheduleText.slice(0, 60));
  // 学期概览卡片：周次、课时、每周分布、课程进度与考试都由本机数据算出；不显示任何出勤信息
  const statsRoot = view.container.querySelector<HTMLElement>('[data-role="semester-stats"]');
  const statsText = statsRoot?.textContent ?? '';
  check(
    '学期概览卡片显示学期周次与已上过 / 待上节数',
    statsRoot !== null &&
      statsText.includes('学期概览') &&
      /第 \d+ 周 \/ 共 20 周/.test(statsText) &&
      /已上 \d+ 节/.test(statsText) &&
      /待上 \d+ 节/.test(statsText),
    statsText.slice(0, 80),
  );
  check(
    '学期概览卡片显示每周课时、课程进度与考试，不显示出勤',
    !statsText.includes('出勤') &&
      (statsRoot?.querySelectorAll('[data-role="semester-stats-weeks-chart"] [role="listitem"]').length ?? 0) === 20 &&
      (statsRoot?.querySelector('[data-role="semester-stats-exams"]')?.textContent ?? '').includes('期末模拟考') &&
      (statsRoot?.querySelector('[data-role="semester-stats-courses"]')?.textContent ?? '').includes('往期课') &&
      (statsRoot?.querySelector('[data-role="semester-stats-export"]')?.textContent ?? '').includes('导出报表'),
    [
      statsRoot?.querySelector('[data-role="semester-stats-courses"]')?.textContent?.trim(),
      statsRoot?.querySelector('[data-role="semester-stats-exams"]')?.textContent?.trim(),
    ].join(' | '),
  );
  // 空学期：直接挂卡片正文，断言空态与「去添加课程」入口
  const emptyStatsData = {
    timeZone: 'Asia/Shanghai',
    today: todayText,
    lessonsByDate: new Map(),
    reschedules: [],
    exams: [],
    todos: [],
    courses: [],
    semester: null,
  } as unknown as AppData;
  const emptyStats = mount(<SemesterStatsCard data={emptyStatsData} onAddTodo={() => {}} />);
  await flush(4);
  check(
    '学期概览：空学期显示空态与去添加课程入口',
    emptyStats.container.querySelector('[data-role="semester-stats-empty"]') !== null &&
      [...emptyStats.container.querySelectorAll('button')].some(
        (item) => (item.textContent ?? '').trim() === '添加课程',
      ),
    (emptyStats.container.textContent ?? '').slice(0, 60),
  );
  emptyStats.root.unmount();
  emptyStats.container.remove();
  // 视图进入过渡：切页后视图根节点带 dt-view-enter，且根节点的 data-motion 同时存在
  const viewRoot = view.container.querySelector('[data-role="view-root"]');
  check(
    '切页后视图根节点带进入过渡类',
    viewRoot !== null &&
      viewRoot.classList.contains('dt-view-enter') &&
      (document.documentElement.dataset.motion ?? '') !== '',
    `class=${viewRoot?.className ?? '(无)'} motion=${document.documentElement.dataset.motion ?? '(无)'}`,
  );
  // 日程页收敛为「顶部一行 + 时间线 + 侧栏卡片」：新增动作在悬浮「＋」，调课等收进「⋯」
  check(
    '日程页默认只剩顶部一行与时间线',
    view.container.querySelector('button[aria-label="搜索"]') !== null &&
      view.container.querySelector('summary[aria-label="添加"]') === null &&
      view.container.querySelector('summary[aria-label="更多操作"]') !== null &&
      view.container.querySelector('[aria-label="日程侧栏"]') !== null,
    '',
  );
  // P1-01：新增动作清单各处同源；「AI 助手」跟随 FEATURES.ai（三个渠道均可见）。桌面宽度的日程「添加」菜单在 desktop-layout.tsx 里核对
  // 移动端 FAB → 底部 Sheet，与菜单同一份清单，且必须含「加考试」
  const mobileFab = view.container.querySelector<HTMLElement>('button[aria-label="添加"]');
  mobileFab?.click();
  await flush(10);
  const fabActions = [...document.querySelectorAll<HTMLElement>('[data-role="add-actions"] button')].map((item) =>
    (item.textContent ?? '').trim(),
  );
  check(
    'P1-01 移动 FAB 底部 Sheet 与菜单同一份清单且含「添加考试」',
    mobileFab !== null &&
      fabActions.join('/') === EXPECTED_ADD_ACTIONS.join('/') &&
      fabActions.includes('添加考试'),
    fabActions.join(' / ') || '(无)',
  );
  if (clickByText(document.body, '添加考试')) await flush(14);
  const fabExamKind = document.querySelector('[aria-label="待办类型：考试"]');
  check(
    'P1-01 移动 FAB 点「添加考试」打开考试表单且类型选中',
    fabExamKind?.getAttribute('aria-pressed') === 'true' &&
      document.querySelector('[aria-label="开考时间"]') !== null,
    `类型选中=${fabExamKind?.getAttribute('aria-pressed') ?? '(无表单)'}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);
  // ① 时间线课程显示开始–结束；② 行内「调课」按钮移除，改为点课程进详情再调课
  const seededHolidays = new Set<string>(builtinHolidays());
  seededHolidays.delete(addDays(holidayStartText, -1));
  seededHolidays.add(holidayStartText);
  seededHolidays.add(holidaySecondText);
  // 拖动测试会改高数的排课，这里只挑没被动过的线代：周二 14:00–15:40 与周四 16:00–17:40
  const timelinePicks = [
    { date: addDays(seededMonday, 8), range: '14:00–15:40', course: '线性代数' },
    { date: addDays(seededMonday, 10), range: '16:00–17:40', course: '线性代数' },
    { date: addDays(seededMonday, 7), range: '08:00–09:40', course: '高等数学' },
  ];
  const picked = timelinePicks.find((item) => !seededHolidays.has(item.date)) ?? timelinePicks[0]!;
  const dateBox = view.container.querySelector('input[aria-label="查看日期"]');
  if (dateBox instanceof window.HTMLInputElement) setInputValue(dateBox, picked.date);
  await flush(10);
  const rangeText = (view.container.querySelector('[data-role="lesson-time"]')?.textContent ?? '').trim();
  check('日程时间线课程显示开始–结束', rangeText === picked.range, `${rangeText} @ ${picked.date}`);
  check('时间线行不再有行内调课按钮', !hasLabel(view.container, '调课：'), '');
  // 课程条目不再显示「第 X 节」：左侧时间列、性质标签与标题都还在，只是不再有节次文案
  const timelineLessonRowSample = view.container.querySelector('[data-role="timeline-row"][data-kind="lesson"]');
  const lessonRowText = (timelineLessonRowSample?.textContent ?? '').trim();
  check(
    '日程课程条目不显示第 X 节',
    timelineLessonRowSample !== null &&
      rangeText === picked.range &&
      !/第\s*\d+(\s*[-–]\s*\d+)?\s*节/.test(lessonRowText) &&
      lessonRowText.includes(picked.course) &&
      (timelineLessonRowSample.querySelector('[data-role="timeline-nature"]')?.textContent ?? '').trim() ===
        '课程',
    `${rangeText} | ${lessonRowText}`,
  );

  const timelineLessonRow = view.container.querySelector('[data-role="timeline-lesson"]');
  let rowClicked = false;
  if (timelineLessonRow instanceof window.HTMLElement) {
    timelineLessonRow.click();
    rowClicked = true;
  }
  await flush(14);
  check(
    '点时间线课程打开课程详情',
    rowClicked &&
      document.querySelector('[aria-label="调课"]') !== null &&
      (document.body.textContent ?? '').includes('删除整门课'),
    (document.body.textContent ?? '').slice(-60),
  );
  if (clickByLabel(document.body, '调课')) await flush(14);
  const adjustFromDate = document.querySelector<HTMLInputElement>('input[aria-label="原日期"]');
  check(
    '详情页调课入口打开同一个调课弹窗并预填课次',
    document.querySelector('[data-role="adjust-dialog"]') !== null &&
      (document.body.textContent ?? '').includes('临时加课') &&
      triggerText('课程') === picked.course &&
      adjustFromDate instanceof window.HTMLInputElement &&
      adjustFromDate.value === picked.date,
    `${triggerText('课程')} / ${adjustFromDate instanceof window.HTMLInputElement ? adjustFromDate.value : '(无)'}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);

  // —— 日程时间线（重做后）：按结束时间自动完成、已完成分组、性质标签、地点与颜色条 ——
  const setViewDate = async (date: string): Promise<void> => {
    const box = view.container.querySelector('input[aria-label="查看日期"]');
    if (box instanceof window.HTMLInputElement) setInputValue(box, date);
    await flush(10);
  };
  const rowsIn = (role: string): Element[] => [
    ...view.container.querySelectorAll(`[data-role="${role}"] [data-role="timeline-row"]`),
  ];
  const rowIn = (role: string, text: string): Element | undefined =>
    rowsIn(role).find((row) => (row.textContent ?? '').includes(text));
  const rowsText = (role: string): string =>
    rowsIn(role)
      .map((row) => (row.textContent ?? '').trim())
      .join(' | ');
  const natureOf = (row: Element | null | undefined): string =>
    row?.querySelector('[data-role="timeline-nature"]')?.textContent?.trim() ?? '(无)';
  const doneGroup = (): Element | null => view.container.querySelector('[data-role="timeline-completed"]');
  const doneToggle = (): Element | null => view.container.querySelector('[data-role="timeline-completed-toggle"]');
  const doneList = (): Element | null => view.container.querySelector('[data-role="timeline-completed-list"]');
  const mainList = (): Element | null => view.container.querySelector('[data-role="timeline-main"]');

  // ① 上一天（周日的第 9-10 节晚课已经结束）：没人勾选也自动完成；
  //    同一天「没有时间」的待办不受影响，仍然留在主列表里。
  const pastDate = addDays(seededMonday, -1);
  await setViewDate(pastDate);
  const pastCourseRow = rowIn('timeline-completed', '往期课');
  const noTimeRow = rowIn('timeline-main', '无时间待办');
  const courseNature = natureOf(pastCourseRow);
  const todoNature = natureOf(noTimeRow);
  check(
    '日程时间线：过期的课自动归入已完成',
    pastCourseRow !== undefined &&
      pastCourseRow.getAttribute('data-auto') === 'true' &&
      !rowsText('timeline-main').includes('往期课'),
    `已完成=${rowsText('timeline-completed').slice(0, 40)} / 主=${rowsText('timeline-main').slice(0, 40)}`,
  );
  check(
    '日程时间线：没有时间的条目永不自动完成',
    noTimeRow !== undefined &&
      noTimeRow.getAttribute('data-auto') === null &&
      !rowsText('timeline-completed').includes('无时间待办'),
    `主=${rowsText('timeline-main').slice(0, 40)}`,
  );
  const colorBar = pastCourseRow?.querySelector('[data-role="timeline-color"]');
  const locationLine = pastCourseRow?.querySelector('[data-role="timeline-location"]');
  const plainColor = noTimeRow?.querySelector('[data-role="timeline-color"]')?.getAttribute('data-color') ?? '';
  check(
    '日程时间线：条目有定位图标的地点行与颜色条',
    (locationLine?.textContent ?? '').includes('实验楼-501') &&
      locationLine?.querySelector('[aria-hidden="true"]') !== null &&
      (colorBar?.getAttribute('data-color') ?? '') !== '' &&
      plainColor === 'var(--dt-primary)',
    `地点=${locationLine?.textContent?.trim() ?? '(无)'} 色=${colorBar?.getAttribute('data-color') ?? '(无)'} 无颜色=${plainColor}`,
  );
  const groupNode = doneGroup();
  const mainNode = mainList();
  check(
    '日程时间线：已完成分组置顶且标题带条数',
    groupNode !== null &&
      mainNode !== null &&
      (groupNode.compareDocumentPosition(mainNode) & window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      (doneToggle()?.textContent ?? '').includes(`已完成 ${rowsIn('timeline-completed').length}`) &&
      groupNode.getAttribute('data-count') === String(rowsIn('timeline-completed').length) &&
      rowsIn('timeline-completed').length === 1,
    `count=${groupNode?.getAttribute('data-count')} 行=${rowsIn('timeline-completed').length}`,
  );
  check(
    '日程时间线：还有未完成条目时已完成分组默认收起',
    (mainList()?.textContent ?? '').includes('无时间待办') &&
      doneToggle()?.getAttribute('aria-expanded') === 'false' &&
      doneList()?.hasAttribute('hidden') === true,
    `aria=${doneToggle()?.getAttribute('aria-expanded') ?? '(无)'}`,
  );
  const collapsedToggle = doneToggle();
  if (collapsedToggle instanceof window.HTMLElement) collapsedToggle.click();
  await flush(6);
  check(
    '日程时间线：点标题可手动展开已完成分组',
    doneToggle()?.getAttribute('aria-expanded') === 'true' && doneList()?.hasAttribute('hidden') === false,
    `aria=${doneToggle()?.getAttribute('aria-expanded') ?? '(无)'}`,
  );

  // ② 再往前挑一个非假日的过去日期：那天只剩已经结束的课 → 已完成分组自动展开
  let allDoneDate = addDays(seededMonday, -2);
  for (let step = 3; step <= 14 && seededHolidays.has(allDoneDate); step += 1) {
    allDoneDate = addDays(seededMonday, -step);
  }
  await setViewDate(allDoneDate);
  const allDoneToggle = doneToggle();
  const allDoneList = doneList();
  check(
    '日程时间线：全部完成时已完成分组自动展开',
    doneGroup() !== null &&
      rowsIn('timeline-main').length === 0 &&
      rowsIn('timeline-completed').length > 0 &&
      allDoneToggle?.getAttribute('aria-expanded') === 'true' &&
      allDoneList?.hasAttribute('hidden') === false,
    `${allDoneDate}：主 ${rowsIn('timeline-main').length} / 已完成 ${rowsIn('timeline-completed').length} / aria=${allDoneToggle?.getAttribute('aria-expanded') ?? '(无)'}`,
  );

  // ③ 过期待办在线代那天（+8）：自动完成但不回写数据库
  await setViewDate(addDays(seededMonday, 8));
  const probe = validatedStorage(await openIndexedDbStorage());
  const overdueRow = await probe.collection<Record<string, unknown>>('events').get(overdueTodoId);
  check(
    '日程时间线：过期待办自动完成且不回写数据库',
    rowIn('timeline-completed', '过期待办') !== undefined &&
      rowIn('timeline-main', '过期待办') === undefined &&
      overdueRow !== undefined &&
      overdueRow['done'] === 0,
    `done=${overdueRow === undefined ? '(未找到)' : String(overdueRow['done'])}`,
  );
  // 再切到窗口内的周一（调课落点与另外两条种子在那天）核对四种性质标签
  await setViewDate(addDays(seededMonday, 7));
  const adjustNature = natureOf(view.container.querySelector('[data-kind="adjust"]'));
  const examNature = natureOf(rowIn('timeline-main', '期末模拟考'));
  check(
    '日程时间线：显示条目性质标签（课程/调整/日程/考试）',
    courseNature === '课程' && adjustNature === '调整' && todoNature === '日程' && examNature === '考试',
    `课程=${courseNature} 调整=${adjustNature} 日程=${todoNature} 考试=${examNature}`,
  );

  // ④ 停课：日程里默认已完成（进已完成分组、不计入未完成），课表里灰显并标注「停课」
  const cancelDate = addDays(seededMonday, 9);
  await setViewDate(cancelDate);
  if (clickMenu(view.container, '更多操作', '当天全部停课')) await flush(18);
  // 「显示停课课程」默认关：时间线不列停课条目，课表也不画停课课次
  check(
    '显示停课课程默认关：日程时间线不列停课条目',
    rowIn('timeline-completed', '往期课') === undefined && rowIn('timeline-main', '往期课') === undefined,
    `已完成=${rowsText('timeline-completed').slice(0, 40)} / 主=${rowsText('timeline-main').slice(0, 40)}`,
  );
  if (clickByText(view.container, '课表')) await flush(16);
  const hiddenCancelledCards = view.container.querySelectorAll('[data-tone="cancelled"]').length;
  check(
    '显示停课课程默认关：课表不画停课课次',
    hiddenCancelledCards === 0 && view.container.querySelector('[data-role="cancelled-label"]') === null,
    `停课卡 ${hiddenCancelledCards} 张`,
  );
  // 设置 · 课表显示：「显示停课课程」开关默认关，打开后继续核对停课的显示
  await gotoSettings();
  await openSettingsGroup(view.container, '课表显示');
  const showCancelledSwitch = (): HTMLElement | null =>
    view.container.querySelector<HTMLElement>('[role="switch"][aria-label="显示停课课程"]');
  check(
    '课表显示卡有「显示停课课程」开关，默认关',
    showCancelledSwitch()?.getAttribute('aria-checked') === 'false' &&
      (settingsPanel(view.container)?.textContent ?? '').includes('显示停课课程'),
    `aria-checked=${showCancelledSwitch()?.getAttribute('aria-checked') ?? '(无开关)'}`,
  );
  showCancelledSwitch()?.click();
  await flush(16);
  check(
    '打开「显示停课课程」后开关为开',
    showCancelledSwitch()?.getAttribute('aria-checked') === 'true',
    `aria-checked=${showCancelledSwitch()?.getAttribute('aria-checked') ?? '(无开关)'}`,
  );
  if (clickByText(view.container, '日程')) await flush(12);
  await setViewDate(cancelDate);
  const cancelledRow = rowIn('timeline-completed', '往期课');
  check(
    '日程时间线：停课默认已完成并进已完成分组',
    cancelledRow !== undefined &&
      cancelledRow.getAttribute('data-done') === 'true' &&
      cancelledRow.getAttribute('data-completed') === 'true' &&
      !rowsText('timeline-main').includes('往期课'),
    `已完成=${rowsText('timeline-completed').slice(0, 40)} / 主=${rowsText('timeline-main').slice(0, 40)}`,
  );
  check(
    '日程时间线：停课条目写明停课',
    (cancelledRow?.textContent ?? '').includes('停课'),
    cancelledRow?.textContent?.trim() ?? '(无)',
  );
  // 停课条目的时间列只写「停课」，原节次与时间挪到副标题
  const cancelledStatus = cancelledRow?.querySelector('[data-role="timeline-status"]')?.textContent?.trim() ?? '(无)';
  check(
    '日程时间线：停课条目时间列显示停课，副标题是原节次',
    cancelledRow?.getAttribute('data-kind') === 'adjust' &&
      cancelledStatus === '停课' &&
      (cancelledRow?.textContent ?? '').includes('第 9–10 节'),
    `${cancelledStatus} / ${cancelledRow?.textContent?.trim() ?? '(无)'}`,
  );
  if (clickByText(view.container, '课表')) await flush(16);
  const cancelledCard = view.container.querySelector('[data-tone="cancelled"]');
  check(
    '停课的这节课在课表里灰显并标注',
    cancelledCard !== null &&
      (cancelledCard.querySelector('[data-role="cancelled-label"]')?.textContent ?? '').trim() === '停课' &&
      cancelledCard.className.includes('opacity-45') &&
      (cancelledCard.textContent ?? '').includes('往期'),
    cancelledCard?.textContent?.trim() ?? '(无)',
  );
  // I-09：停课卡不参与拖动，但也不能吃掉页面滚动（touch-action 只留纵向滚动）
  const cancelledCell = cancelledCard?.closest('[data-role="lesson-cell"]');
  check(
    'I-09 停课卡不参与拖动也不吃滚动',
    cancelledCell instanceof window.HTMLElement &&
      cancelledCell.style.touchAction === 'pan-y' &&
      !(cancelledCard?.className ?? '').includes('cursor-grab'),
    `touch-action=${cancelledCell instanceof window.HTMLElement ? cancelledCell.style.touchAction : '(无)'} / grab=${
      (cancelledCard?.className ?? '').includes('cursor-grab') ? '有' : '无'
    }`,
  );
  // 单击停课的课次：详情顶部写明已停课，并给出修改 / 删除调整
  cancelledCard?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await flush(10);
  const adjustSection = document.querySelector('[data-role="lesson-adjustment"]');
  const adjustSectionText = adjustSection?.textContent ?? '';
  check(
    '单击停课课次：详情显示停课说明与修改、删除调课记录',
    adjustSectionText.includes(`${cancelDate} 这一次已停课`) &&
      adjustSectionText.includes('编辑调课记录') &&
      adjustSectionText.includes('删除调课记录'),
    adjustSectionText.trim() || '(无)',
  );
  document.querySelector<HTMLElement>('[aria-label="关闭课程详情"]')?.click();
  await flush(6);
  if (clickByText(view.container, '日程')) await flush(12);

  await openAddAction(view.container, '添加待办');
  const examKindButton = document.querySelector<HTMLElement>('[aria-label="待办类型：考试"]');
  examKindButton?.click();
  await flush(8);
  check(
    '添加待办入口可选考试类型',
    document.body.textContent?.includes('添加待办') === true &&
      examKindButton !== null &&
      document.querySelector('[aria-label="开考时间"]') !== null &&
      (document.querySelector('[aria-label="显示倒计时"]')?.getAttribute('aria-checked') ?? '') === 'true',
    `类型按钮=${examKindButton === null ? '无' : '有'}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);

  await openAddAction(view.container, '添加待办');
  check(
    '添加待办可关联课程并带提醒',
    document.querySelector('[aria-label="关联课程"]') !== null &&
      document.querySelector('[aria-label="待办提前提醒"]') !== null &&
      document.querySelector('[aria-label="显示倒计时"]') !== null &&
      document.querySelector('[aria-label="需要手动确认完成"]') !== null &&
      document.querySelector('[aria-label="自定义时间"]') !== null &&
      document.querySelector('[aria-label="显示在课表上"]') !== null,
    '',
  );
  await todoAdvanceCases(check);
  // 打开「自定义时间」：给出真实起止时间，不再填节次
  const customSwitch = document.querySelector<HTMLElement>('[aria-label="自定义时间"]');
  customSwitch?.click();
  await flush(8);
  check(
    '自定义时间给出起止时间',
    document.querySelector('[aria-label="开始时间"]') !== null &&
      document.querySelector('[aria-label="结束时间"]') !== null,
    '',
  );
  if (clickByText(document.body, '取消')) await flush(6);
  check('日程与作业合并为一个入口', !scheduleText.includes('添加作业/汇报'), '');

  // 改实验：单击时间线里的实验进详情，改名保存后必须写回
  const labRow = [...view.container.querySelectorAll('[data-role="timeline-row"]')].find((row) =>
    (row.textContent ?? '').includes('物理实验'),
  );
  const labOpen = labRow?.querySelector('[data-role="timeline-event"]');
  if (labOpen instanceof window.HTMLElement) labOpen.click();
  await flush(14);
  const labTitleInput = document.querySelector('[aria-label="实验名称"]');
  if (labTitleInput instanceof window.HTMLInputElement) setInputValue(labTitleInput, '物理实验（改）');
  await flush(6);
  const labSaved = clickByText(document.body, '保存');
  await flush(24);
  check(
    '改实验保存后写回时间线',
    labOpen !== null &&
      labSaved &&
      (view.container.textContent ?? '').includes('物理实验（改）'),
    `入口=${labOpen === null ? '无' : '有'}；保存=${labSaved ? '已点' : '未找到'}`,
  );

  // 倒计时卡片：显示类型与所属课程
  check(
    '倒计时条目显示类型与所属课程',
    (view.container.querySelector('[data-role="countdown-type"]')?.textContent ?? '').trim() === '日程' &&
      (view.container.querySelector('[data-role="countdown-course"]')?.textContent ?? '').includes('概率论'),
    `${view.container.querySelector('[data-role="countdown-type"]')?.textContent ?? '(无类型)'} / ${
      view.container.querySelector('[data-role="countdown-course"]')?.textContent ?? '(无课程)'
    }`,
  );

  // 原来的「倒计时」与「日期与倒计时」已合并成一张卡：桌上不再有第二个标题
  const countdownHeading = [...view.container.querySelectorAll<HTMLElement>('span')].find(
    (item) => (item.textContent ?? '').trim() === '倒计时' && item.className.includes('font-semibold'),
  );
  const countdownCardRoot = countdownHeading?.parentElement ?? null;
  check(
    '开学假期徽标与条目倒计时合并在一张卡片里',
    (document.body.textContent ?? '').includes('日期与倒计时') === false &&
      countdownCardRoot !== null &&
      countdownCardRoot.querySelector('[data-role="countdown-row"]') !== null,
    `卡片根=${countdownCardRoot === null ? '无' : '有'}`,
  );

  // 长标题不能撑宽条目：jsdom 没有布局，只查类名
  const layoutRow = view.container.querySelector('[data-role="countdown-row"]');
  const layoutTitle = [...(layoutRow?.querySelectorAll('span') ?? [])].find((item) => (item.textContent ?? '').trim() === '组会');
  const autoGrids: string[] = [];
  for (let node = layoutRow?.parentElement ?? null; node !== null && node !== countdownCardRoot; node = node.parentElement) {
    const names = [...node.classList];
    if (names.includes('grid') && !names.some((name) => name.startsWith('grid-cols-'))) autoGrids.push(node.className);
  }
  const unshrinkable: string[] = [];
  for (let node = layoutTitle?.parentElement ?? null; node !== null; node = node === layoutRow ? null : node.parentElement) {
    if (!node.classList.contains('min-w-0')) unshrinkable.push(node.className);
  }
  const titleTruncates = layoutTitle?.classList.contains('truncate') === true;
  check(
    '倒计时条目不会被长标题撑出页边',
    titleTruncates && autoGrids.length === 0 && unshrinkable.length === 0,
    `标题截断=${titleTruncates ? '有' : '无'}；没写列宽的 grid=${autoGrids.join(' | ') || '无'}；缺 min-w-0=${unshrinkable.join(' | ') || '无'}`,
  );

  // 倒计时卡片：可以直接勾完成，也可以点进详情
  const countdownDone = [...view.container.querySelectorAll('input[type="checkbox"]')].find(
    (box) => box.getAttribute('aria-label') === '标记完成：组会',
  );
  if (countdownDone instanceof window.HTMLInputElement) {
    countdownDone.click();
    await flush(18);
  }
  check(
    '倒计时条目可直接勾选完成',
    countdownDone !== undefined &&
      [...view.container.querySelectorAll('[data-role="countdown-row"]')].some(
        (node) => (node.textContent ?? '').includes('组会') && node.querySelector('.line-through') !== null,
      ),
    countdownDone === undefined ? '倒计时里没有勾选框' : '已勾选',
  );
  // 勾回来，后面的「已完成待办」用例仍从「未完成」开始
  const countdownUndo = [...view.container.querySelectorAll('input[type="checkbox"]')].find(
    (box) => box.getAttribute('aria-label') === '标记完成：组会',
  );
  if (countdownUndo instanceof window.HTMLInputElement) {
    countdownUndo.click();
    await flush(18);
  }

  // 倒计时卡片：点条目进同一条待办的详情编辑
  const countdownRow = view.container.querySelector('[data-role="countdown-row"]');
  if (countdownRow instanceof window.HTMLElement) countdownRow.click();
  await flush(14);
  check(
    '倒计时条目单击可编辑',
    countdownRow !== null &&
      (document.body.textContent ?? '').includes('编辑待办') &&
      (document.querySelector('[aria-label="标题"]') as HTMLInputElement | null)?.value === '组会',
    `卡片=${countdownRow === null ? '无' : '有'}；详情=${(document.body.textContent ?? '').includes('编辑待办') ? '已开' : '未开'}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);

  // 已完成的待办：勾掉之后展开已完成分组，点整行仍要能编辑
  const meetingCheckbox = [...view.container.querySelectorAll('input[type="checkbox"]')].find(
    (box) => box.getAttribute('aria-label') === '标记完成：组会',
  );
  if (meetingCheckbox instanceof window.HTMLInputElement) {
    meetingCheckbox.click();
    await flush(18);
  }
  const completedToggle = [...view.container.querySelectorAll('button')].find((node) =>
    (node.textContent ?? '').includes('已完成'),
  );
  if (completedToggle instanceof window.HTMLElement && completedToggle.getAttribute('aria-expanded') !== 'true') {
    completedToggle.click();
    await flush(12);
  }
  const completedRow = [...view.container.querySelectorAll('[data-role="timeline-completed-list"] [data-role="timeline-row"]')].find(
    (row) => (row.textContent ?? '').includes('组会'),
  );
  if (completedRow instanceof window.HTMLElement) completedRow.click();
  await flush(14);
  check(
    '已完成的待办点击也能编辑',
    completedRow !== undefined &&
      (document.body.textContent ?? '').includes('编辑待办') &&
      (document.querySelector('[aria-label="标题"]') as HTMLInputElement | null)?.value === '组会',
    `已完成行=${completedRow === undefined ? '未找到' : '已点击'}；详情=${(document.body.textContent ?? '').includes('编辑待办') ? '已开' : '未开'}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);

  check(
    '日程可切换日期与设置假日',
    view.container.querySelector('[aria-label="前一天"]') !== null &&
      view.container.querySelector('[aria-label="查看日期"]') !== null &&
      view.container.querySelector('[aria-label="后一天"]') !== null &&
      view.container.querySelector('summary[aria-label="更多操作"]') !== null &&
      [...view.container.querySelectorAll('[role="menu"][aria-label="更多操作"] [role="menuitem"]')].some((item) =>
        ['设为假日', '设为非假日'].includes((item.textContent ?? '').trim()),
      ),
    '',
  );
  // 页脚的「刷新」按钮与统计已收进顶部日期行：没有手动刷新，统计常驻
  const scheduleStats = view.container.querySelector('[data-role="schedule-stats"]');
  const scheduleRefresh = [...view.container.querySelectorAll('button')].find(
    (node) => (node.textContent ?? '').trim() === '刷新',
  );
  check(
    '日程页统计并入顶部日期行且不再提供「刷新」',
    scheduleStats !== null &&
      (scheduleStats.textContent ?? '').includes('条待办') &&
      scheduleRefresh === undefined,
    `统计=${scheduleStats?.textContent?.trim() ?? '(无)'} 刷新=${scheduleRefresh === undefined ? '无' : '有'}`,
  );
  const openAdjustTrimmed = clickMenu(view.container, '更多操作', '调课');
  if (openAdjustTrimmed) await flush(12);
  const adjustText = document.body.textContent ?? '';
  const adjustDialogOpened = document.querySelector('[data-role="adjust-dialog"]') !== null;
  // 模式按钮与主按钮同名（改期 / 停课 / 调休 / 改为考试）：主按钮取弹窗里最后一个按钮
  const adjustSubmitLabel = (): string =>
    (
      [...(document.querySelector('[data-role="adjust-dialog"]')?.querySelectorAll('button') ?? [])].at(-1)
        ?.textContent ?? ''
    ).trim();
  check(
    '调课弹窗含五个主操作',
    openAdjustTrimmed &&
      adjustDialogOpened &&
      ['改期', '停课', '调休', '临时加课', '改为考试'].every((label) => adjustText.includes(label)),
    '',
  );
  check('改期可直接选课与课次', document.querySelector('[aria-label="课程"]') !== null, '');
  check(
    '改期有四个生效范围',
    ['这一次', '每周', '指定周', '指定日期'].every((label) => adjustText.includes(label)),
    '',
  );
  check('改期主按钮为「改期」', adjustSubmitLabel() === adjustCopy.submit.move, adjustSubmitLabel());
  if (clickByText(document.body, '调休')) await flush(8);
  check(
    '调休为指定两天且主按钮为「调休」',
    document.querySelector('[aria-label="原日期课表"]') !== null &&
      document.querySelector('[aria-label="目标上课日"]') !== null &&
      adjustSubmitLabel() === adjustCopy.submit.swap,
    adjustSubmitLabel(),
  );
  if (clickByText(document.body, '停课')) await flush(8);
  check(
    '停课主按钮为「停课」',
    adjustSubmitLabel() === adjustCopy.submit.cancel,
    adjustSubmitLabel(),
  );
  if (clickByText(document.body, '临时加课')) await flush(8);
  check('临时加课可自定义名称', document.querySelector('[aria-label="或自定义课程名称"]') !== null, '');
  check('临时加课主按钮为「加课」', adjustSubmitLabel() === adjustCopy.submit.extra, adjustSubmitLabel());
  // I-11：把这次课改成考试 —— 日期取调整后日期、节次换钟点、可写备注，主按钮随之变化
  if (clickByText(document.body, '改为考试')) await flush(8);
  check(
    'I-11 改为考试给出日期、节次与备注',
    document.querySelector('[aria-label="考试日期"]') !== null &&
      document.querySelector('[aria-label="考试起始节"]') !== null &&
      document.querySelector('[aria-label="考试结束节"]') !== null &&
      document.querySelector('[aria-label="考试备注"]') !== null &&
      (document.body.textContent ?? '').includes('原课次从课表移除'),
    `主按钮=${adjustSubmitLabel()}`,
  );
  check(
    'I-11 改为考试主按钮随之变化',
    adjustSubmitLabel() === adjustCopy.submit.exam,
    adjustSubmitLabel(),
  );
  if (clickByText(document.body, '取消')) await flush(6);

  setNotifyPermission('granted');
  const switchedToSettings = clickByText(view.container, '设置');
  await flush(10);
  await waitFor(() => settingsNavItems(view.container).length === settingsGroupTitles.length, 20);
  const settingsText = view.container.textContent ?? '';
  check(
    '重进设置页回到分组清单（不记忆上次分组）',
    switchedToSettings &&
      settingsNavIsListOnly(view.container) &&
      settingsGroupTitles.every((title) => settingsText.includes(title)),
    `nav=${settingsNav(view.container)?.className ?? '(无)'}`,
  );
  await openSettingsGroup(view.container, '悬浮窗与小组件');
  const widgetSettingsText = view.container.textContent ?? '';
  check(
    '切到设置页',
    switchedToSettings &&
      settingsGroupTitles.every((title) => settingsText.includes(title)) &&
      widgetSettingsText.includes('小组件背景') &&
      !widgetSettingsText.includes('导出日志'),
    settingsText.slice(0, 60),
  );

  // 假期徽标：时钟拨到元旦当天，回到前台补一次时刻。会重载数据，放在最后
  clickByText(view.container, '日程');
  const badgesText = (): string => view.container.querySelector('[data-role="countdown-badges"]')?.textContent ?? '';
  await waitFor(() => badgesText() !== '');
  const frozenNow = Date.now;
  let newYearBadges = '';
  try {
    Date.now = () => Date.parse('2027-01-01T09:00:00+08:00');
    document.dispatchEvent(new window.Event('visibilitychange'));
    await waitFor(() => badgesText().includes(countdownCopy.onHoliday('元旦')));
    await flush(12);
    newYearBadges = badgesText();
  } finally {
    Date.now = frozenNow;
    document.dispatchEvent(new window.Event('visibilitychange'));
    await flush(12);
  }
  check(
    '元旦当天倒计时卡片显示今天放假，不再倒数元旦',
    newYearBadges.includes('今天放假：元旦') && !newYearBadges.includes('距元旦还有') && newYearBadges.includes('距春节还有 35 天'),
    newYearBadges || '(无徽标)',
  );
}
