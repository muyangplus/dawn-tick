// 节次时间：调整范围、顺延与本次不再询问；课次改为考试。
import {
  activeSemester,
  addDays,
  listTimeSlots,
  maskToWeeks,
  validatedStorage,
  WEEKDAY_LABELS,
  weekStart,
  type CourseRow,
  type CourseScheduleRow,
  type SemesterRow,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { formatPeriodRange } from '../src/lib/format.ts';
import {
  blurInput,
  clickByText,
  clickMenu,
  flush,
  mount,
  openSettingsGroup,
  pressEnter,
  setInputValue,
  USER_ID,
  startInputs,
} from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runPeriodSettingsCases(check: Check): Promise<void> {
  const { view, gotoSettings } = await openSession();
  await gotoSettings();
  // 节次时间表在「作息与选校」卡里：先展开它
  await openSettingsGroup(view.container, '作息与选校');
  const beforePeriods = startInputs(view.container).length;
  const clockInput = (period: number, field: '开始' | '结束'): HTMLInputElement | null => {
    const found = view.container.querySelector(`input[aria-label="第 ${period} 节${field}时间"]`);
    return found instanceof window.HTMLInputElement ? found : null;
  };
  const storedThird = async (): Promise<string> => {
    const storage = validatedStorage(await openIndexedDbStorage());
    const semester = await activeSemester(storage, USER_ID);
    const row = (await listTimeSlots(storage, semester?.id ?? '')).find((item) => item.period_no === 3);
    return `${row?.start_time ?? '?'}–${row?.end_time ?? '?'}`;
  };
  const shownThird = (): string => `${clockInput(3, '开始')?.value ?? '?'}–${clockInput(3, '结束')?.value ?? '?'}`;
  const clockWarned = (): boolean =>
    [...view.container.querySelectorAll('[role="alert"]')].some(
      (item) => item.textContent === '结束时间要晚于开始时间，改好后自动保存',
    );
  const editThird = async (field: '开始' | '结束', value: string): Promise<void> => {
    const input = clockInput(3, field);
    if (input !== null) setInputValue(input, value);
    await flush(10);
  };

  // 先留一份先后颠倒、没写库的草稿，再重新生成：草稿作废，输入框显示新写入的时间
  const thirdBeforeGenerate = await storedThird();
  await editThird('开始', '23:30');
  const draftShown = shownThird();
  const draftHeld = clockWarned() && draftShown.startsWith('23:30–') && (await storedThird()) === thirdBeforeGenerate;
  if (clickByText(view.container, '自动生成节次')) await flush(26);
  const generated = startInputs(view.container);
  const thirdGenerated = await storedThird();
  check(
    '重新生成节次后未保存的起止时间作废，显示新写入的时间',
    draftHeld && !clockWarned() && thirdGenerated === '09:50–10:35' && shownThird() === thirdGenerated,
    `草稿=${draftShown}（库 ${thirdBeforeGenerate}）→ 界面=${shownThird()} 库=${thirdGenerated} 提示=${clockWarned()}`,
  );
  check(
    '自动生成节次按固定时长重算',
    generated.length >= 10 && generated[2]?.value === '09:50',
    `生成后 ${generated.length} 节，第三节课 ${generated[2]?.value ?? '?'} 起`,
  );

  if (clickByText(view.container, '添加一节')) await flush(22);
  const appended = startInputs(view.container).length;
  check('添加一节生效', appended === generated.length + 1, `${generated.length} → ${appended}（原 ${beforePeriods}）`);

  // —— 「调整范围」对话框：输入过程中不弹，失焦或回车才弹 ——
  // 锚点：时间表卡片里第 1/2 节的开始、结束时间输入框
  const scopeDialog = (): HTMLElement | null =>
    document.querySelector<HTMLElement>('[data-role="scope-dialog"]');
  const scopeDialogCount = (): number => document.querySelectorAll('[data-role="scope-dialog"]').length;
  const scopeText = (): string => (scopeDialog()?.textContent ?? '').trim();

  // 场景一：改第 1 节开始时间 → 输入过程中只有落库，没有对话框；失焦才弹一个
  const firstStart = clockInput(1, '开始');
  const firstStartBefore = firstStart?.value ?? '';
  if (firstStart !== null) setInputValue(firstStart, '08:10');
  await flush(10);
  check(
    '输入过程中不弹出调整范围对话框',
    scopeDialog() === null && firstStart?.value === '08:10',
    `对话框=${scopeDialog() === null ? '未弹出' : '已弹出'}，输入框=${firstStart?.value ?? '?'}（原 ${firstStartBefore}）`,
  );

  if (firstStart !== null) blurInput(firstStart);
  await flush(10);
  check(
    '失焦后弹出调整范围对话框',
    scopeDialogCount() === 1 && scopeText().includes('这次改动要应用到哪些节次'),
    `对话框 ${scopeDialogCount()} 个：${scopeText().slice(0, 30)}`,
  );
  check(
    '调整范围对话框给出顺延重排与取消',
    ['只改这一节', '从这一节起顺延重排', '取消'].every((label) => scopeText().includes(label)),
    scopeText().slice(-60),
  );

  if (clickByText(document.body, '只改这一节')) await flush(8);
  check(
    '只改这一节关掉对话框且单节改动保留',
    scopeDialog() === null && firstStart?.value === '08:10',
    `对话框=${scopeDialog() === null ? '已关闭' : '仍在'}，输入框=${firstStart?.value ?? '?'}`,
  );

  // 同一次编辑只问一次：失焦/回车已经消费掉这次编辑，再失焦不会重新弹
  if (firstStart !== null) blurInput(firstStart);
  await flush(8);
  check('同一次编辑不再重复弹窗', scopeDialogCount() === 0, `对话框 ${scopeDialogCount()} 个`);

  // 没有编辑过的字段失焦也不该弹窗
  const secondEnd = clockInput(2, '结束');
  if (secondEnd !== null) blurInput(secondEnd);
  await flush(8);
  check('未改动字段失焦不弹窗', scopeDialogCount() === 0, `对话框 ${scopeDialogCount()} 个`);

  // 场景二：半成品时间（HH:MM 不完整）失焦不弹窗
  const secondStart = clockInput(2, '开始');
  const secondStartBefore = secondStart?.value ?? '';
  if (secondStart !== null) setInputValue(secondStart, '9:9');
  await flush(6);
  if (secondStart !== null) blurInput(secondStart);
  await flush(8);
  check(
    '时间半成品失焦不弹出调整范围对话框',
    scopeDialog() === null,
    `对话框=${scopeDialog() === null ? '未弹出' : '已弹出'}，值=${secondStart?.value ?? '?'}（原 ${secondStartBefore}）`,
  );

  // 场景三：改第 1 节的结束时间 → 输入过程中不弹，按回车才弹，且对话框讲明时长与课间
  const firstEnd = clockInput(1, '结束');
  const firstEndBefore = firstEnd?.value ?? '';
  if (firstEnd !== null) setInputValue(firstEnd, '09:05');
  await flush(10);
  check(
    '改结束时间输入过程中不弹窗且已落库',
    scopeDialog() === null && firstEnd?.value === '09:05',
    `对话框=${scopeDialog() === null ? '未弹出' : '已弹出'}，结束时间=${firstEnd?.value ?? '?'}（原 ${firstEndBefore}）`,
  );

  if (firstEnd !== null) pressEnter(firstEnd);
  await flush(10);
  check(
    '回车只弹一个调整范围对话框并给出顺延时长与课间',
    scopeDialogCount() === 1 &&
      scopeText().includes('顺延按每节 55 分钟、课间 10 分钟'),
    scopeText().slice(-60),
  );
  if (clickByText(document.body, '取消')) await flush(8);
  check('取消关掉对话框', scopeDialogCount() === 0, `对话框 ${scopeDialogCount()} 个`);

  // 场景四：对话框底部的会话级勾选框。这里只确认它存在且默认未勾选（不点击），
  // 所以不会影响后面「锚点顺延」等既有断言；勾选后的行为放在所有调整范围断言之后验证。
  const optOutBox = (): HTMLInputElement | null => {
    const found = scopeDialog()?.querySelector('input[aria-label="本次启动期间不再询问"]');
    return found instanceof window.HTMLInputElement ? found : null;
  };
  {
    // 再改一次第 1 节开始时间，只为把对话框重新打开
    const optInDialogStart = clockInput(1, '开始');
    if (optInDialogStart !== null) setInputValue(optInDialogStart, '08:20');
    await flush(10);
    if (optInDialogStart !== null) blurInput(optInDialogStart);
    await flush(10);
    const box = optOutBox();
    check(
      '调整范围对话框有本次启动不再询问勾选框',
      box !== null && box.type === 'checkbox' && box.checked === false,
      box === null
        ? '未找到 input[aria-label="本次启动期间不再询问"]'
        : `type=${box.type}，勾选=${String(box.checked)}`,
    );
    if (clickByText(document.body, '只改这一节')) await flush(8);
  }

  // —— 锚点顺延：把第 3 节开始时间改成 09:55 → 从这一节起按每节 45 分钟、课间 10 分钟顺延 ——
  // 中途切过别的分组，设置页已重挂，这里按当前 DOM 重新取时长/课间输入框
  const durationInputNow = view.container.querySelector<HTMLInputElement>('input[aria-label="每节时长（分钟）"]');
  const breakInputNow = view.container.querySelector<HTMLInputElement>('input[aria-label="课间（分钟）"]');
  if (durationInputNow !== null) setInputValue(durationInputNow, '45');
  if (breakInputNow !== null) setInputValue(breakInputNow, '10');
  await flush(8);
  const anchorStart = clockInput(3, '开始');
  const anchorBefore = anchorStart?.value ?? '';
  if (anchorStart !== null) setInputValue(anchorStart, '09:55');
  await flush(8);
  if (anchorStart !== null) blurInput(anchorStart);
  await flush(10);
  const anchorDialogText = scopeText();
  const anchorReordered = clickByText(document.body, '从这一节起顺延重排');
  await flush(24);
  const thirdStart = clockInput(3, '开始')?.value ?? '';
  const thirdEnd = clockInput(3, '结束')?.value ?? '';
  const fourthStart = clockInput(4, '开始')?.value ?? '';
  const fourthEnd = clockInput(4, '结束')?.value ?? '';
  check(
    '锚点顺延重排后第 4 节顺延到 10:50–11:35',
    anchorReordered &&
      anchorDialogText.includes('顺延按每节 45 分钟、课间 10 分钟') &&
      thirdStart === '09:55' &&
      thirdEnd === '10:40' &&
      fourthStart === '10:50' &&
      fourthEnd === '11:35',
    `锚点第 3 节 ${anchorBefore} → ${thirdStart}–${thirdEnd}，第 4 节 ${fourthStart}–${fourthEnd}`,
  );

  // —— 把上午的一节挪到晚上：先改开始时先后颠倒，留住草稿不写库，改好结束后两端一起写 ——
  const blurThird = async (): Promise<void> => {
    const input = clockInput(3, '结束');
    if (input !== null) blurInput(input);
    await flush(10);
  };

  const warnedBefore = clockWarned();
  await editThird('开始', '19:30');
  await blurThird();
  const storedDraft = await storedThird();
  check(
    '开始晚于结束时留住草稿并提示，不写库也不弹范围对话框',
    !warnedBefore && clockWarned() && shownThird() === '19:30–10:40' && storedDraft === '09:55–10:40' && scopeDialogCount() === 0,
    `界面=${shownThird()} 库=${storedDraft} 提示=${clockWarned()} 对话框 ${scopeDialogCount()} 个`,
  );

  await editThird('结束', '20:15');
  const storedMoved = await storedThird();
  check(
    '改好结束后两端一起写库，提示消失，失焦前不弹窗',
    !clockWarned() && shownThird() === '19:30–20:15' && storedMoved === '19:30–20:15' && scopeDialogCount() === 0,
    `界面=${shownThird()} 库=${storedMoved} 提示=${clockWarned()} 对话框 ${scopeDialogCount()} 个`,
  );
  await blurThird();
  check('两端改好后失焦弹出调整范围对话框', scopeDialogCount() === 1, `对话框 ${scopeDialogCount()} 个`);
  if (clickByText(document.body, '只改这一节')) await flush(8);

  // 改回原来的时间，后面的用例照旧
  await editThird('开始', '09:55');
  await editThird('结束', '10:40');
  await blurThird();
  if (clickByText(document.body, '只改这一节')) await flush(8);

  // —— 场景五：勾选「本次启动期间不再询问」之后，本次会话内不再弹「调整范围」 ——
  // 放在所有既有「调整范围」断言之后：勾选是会话级（模块级变量）的，会影响后续改动，
  // 所以先把既有断言全部跑完再验证；此刻仍在设置页，用的就是前面那张时间表卡片。
  const optInEnd = clockInput(2, '结束');
  if (optInEnd !== null) setInputValue(optInEnd, '10:45');
  await flush(10);
  if (optInEnd !== null) blurInput(optInEnd);
  await flush(10);
  const optInBox = optOutBox();
  let optInClicked = false;
  if (optInBox !== null) {
    optInBox.click();
    optInClicked = optInBox.checked;
  }
  await flush(8);
  check(
    '勾选本次启动不再询问后给出提示并保持单节改动',
    optInBox !== null &&
      optInClicked &&
      (document.body.textContent ?? '').includes('本次启动期间不再询问调整范围') &&
      clockInput(2, '结束')?.value === '10:45',
    `勾选=${String(optInBox?.checked)}，结束时间=${clockInput(2, '结束')?.value ?? '?'}（原 10:40）`,
  );

  if (clickByText(document.body, '只改这一节')) await flush(8);
  const quietEnd = clockInput(2, '结束');
  if (quietEnd !== null) setInputValue(quietEnd, '10:50');
  await flush(10);
  if (quietEnd !== null) blurInput(quietEnd);
  await flush(10);
  check(
    '勾选后本次会话不再弹出调整范围对话框',
    scopeDialogCount() === 0 && clockInput(2, '结束')?.value === '10:50',
    `对话框 ${scopeDialogCount()} 个，结束时间=${clockInput(2, '结束')?.value ?? '?'}（原 10:45）`,
  );
  check(
    '勾选状态不写入本地存储',
    (globalThis.localStorage?.length ?? 0) > 0 &&
      [...Array(globalThis.localStorage?.length ?? 0).keys()].every((index) => {
        const key = globalThis.localStorage?.key(index) ?? '';
        return !key.includes('scope') && !key.includes('不再询问');
      }),
    [...Array(globalThis.localStorage?.length ?? 0).keys()]
      .map((index) => globalThis.localStorage?.key(index) ?? '')
      .join(' / '),
  );

  // I-11 端到端：把一次课改成考试 → 写一条考试（进课表、开倒计时）并把原课次按停课移除。
  {
    const switched = clickByText(view.container, '日程');
    await flush(14);
    const adjustOpened = clickMenu(view.container, '更多操作', '调课');
    await flush(14);
    const openedSurface = document.querySelector('[data-role="adjust-dialog"]');
    const switchedExam = clickByText(document.body, '改为考试');
    await flush(10);
    // 原日期要落在这节课真正上课的那天：默认的今天（周日）没有课，按选中课次的星期与周次取第一次课
    const probeStorage = validatedStorage(await openIndexedDbStorage());
    const lessonText = document.querySelector('[data-role="adjust-dialog"] [aria-label="课次"]')?.textContent ?? '';
    const activeSemester = (await probeStorage.collection<SemesterRow>('semesters').getAll()).find(
      (row) => row.deleted_at === null && row.is_active === 1,
    );
    const courseText = document.querySelector('[data-role="adjust-dialog"] [aria-label="课程"]')?.textContent ?? '';
    const pickedCourses = (await probeStorage.collection<CourseRow>('courses').getAll()).filter(
      (row) => row.deleted_at === null && row.semester_id === activeSemester?.id && row.name === courseText.trim(),
    );
    const pickedSchedule = (await probeStorage.collection<CourseScheduleRow>('course_schedules').getAll()).find(
      (row) =>
        row.deleted_at === null &&
        pickedCourses.some((course) => course.id === row.course_id) &&
        lessonText.trim() === `${WEEKDAY_LABELS[row.day_of_week - 1]} ${formatPeriodRange(row.period_start, row.period_end)}`,
    );
    const firstWeek = pickedSchedule === undefined ? 1 : (maskToWeeks(pickedSchedule.weeks_mask)[0] ?? 1);
    const sourceDay =
      activeSemester === undefined || pickedSchedule === undefined
        ? ''
        : addDays(weekStart(activeSemester.start_date), (firstWeek - 1) * 7 + pickedSchedule.day_of_week - 1);
    const sourceInput = document.querySelector<HTMLInputElement>('input[aria-label="原日期"]');
    if (sourceInput !== null && sourceDay !== '') setInputValue(sourceInput, sourceDay);
    await flush(8);
    const examDateInput = document.querySelector<HTMLInputElement>('input[aria-label="考试日期"]');
    const examDate = examDateInput?.value ?? '';
    // 模式按钮带 aria-pressed，页脚主按钮没有：按这个差异点主按钮，避免又点回模式切换
    const adjustSurface = document.querySelector('[data-role="adjust-dialog"]');
    const submitExam = [...(adjustSurface?.querySelectorAll('button') ?? [])].find(
      (item) => (item.textContent ?? '').trim() === '改为考试' && item.getAttribute('aria-pressed') === null,
    );
    submitExam?.click();
    await flush(24);
    const toasts = document.body.textContent ?? '';
    const rows = await probeStorage.collection<Record<string, unknown>>('events').getAll();
    const examRow = rows.find((row) => row['type'] === 'exam' && row['on_date'] === examDate && row['deleted_at'] === null);
    const removedRow = rows.find(
      (row) =>
        row['type'] === 'reschedule' &&
        row['action'] === 'cancel' &&
        String(row['title'] ?? '').startsWith('改为考试：') &&
        row['deleted_at'] === null,
    );
    check(
      'I-11 端到端：日程页调课弹窗可切到改为考试',
      switched && adjustOpened && openedSurface !== null && switchedExam && examDate !== '',
      `课表→日程=${switched ? 'ok' : '无'} / 弹窗=${openedSurface === null ? '无' : '有'} / 切模式=${
        switchedExam ? 'ok' : '无'
      } / 日期=${examDate === '' ? '(无)' : examDate} / 主按钮=${
        submitExam === undefined ? '无' : (submitExam as HTMLButtonElement).disabled ? '禁用' : '可点'
      }`,
    );
    check(
      'I-11 改为考试落库：写考试并从课表移除原课次',
      submitExam !== undefined &&
        toasts.includes('已改为考试') &&
        examRow !== undefined &&
        examRow['start_time'] !== null &&
        examRow['end_time'] !== null &&
        examRow['countdown'] === 1 &&
        examRow['show_in_timetable'] === 1 &&
        removedRow !== undefined,
      `提示=${toasts.includes('已改为考试') ? '有' : '无'} / 考试=${
        examRow === undefined ? '无' : String(examRow['on_date'])
      } / 移除记录=${removedRow === undefined ? '无' : '有'} / 课次=${courseText} ${lessonText} / 原日期=${sourceDay}`,
    );
  }


  // 会话级：重新挂载（相当于切页面再回来）后仍然是「不再询问」。
  view.root.unmount();
  const remounted = mount(<App />);
  await flush(20);
  if (clickByText(remounted.container, '设置')) await flush(14);
  await openSettingsGroup(remounted.container, '作息与选校');
  const remountEnd = document.querySelector<HTMLInputElement>('input[aria-label="第 2 节结束时间"]');
  if (remountEnd !== null) setInputValue(remountEnd, '10:55');
  await flush(10);
  if (remountEnd !== null) blurInput(remountEnd);
  await flush(10);
  check(
    '重新挂载后本次会话仍不弹出调整范围对话框',
    startInputs(remounted.container).length > 0 &&
      scopeDialogCount() === 0 &&
      remountEnd?.value === '10:55',
    `对话框 ${scopeDialogCount()} 个，结束时间=${remountEnd?.value ?? '?'}（原 10:50）`,
  );
}
