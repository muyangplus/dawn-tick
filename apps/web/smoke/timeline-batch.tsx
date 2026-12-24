// 日程时间线多选：跨日期选中、完成、改期、删除撤销与退出；用独立的库，不影响其他用例。
import {
  addDays,
  createCourse,
  createEvent,
  createSchedule,
  createSemester,
  dateWallClockToEpoch,
  dayOfWeek,
  formatDate,
  validatedStorage,
  weeksToMask,
  weekStart,
  type EventRow,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { scheduleCopy } from '../src/copy/home-schedule.ts';
import { timelineCopy } from '../src/copy/home-timeline.ts';
import { undoCopy } from '../src/copy/undo.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { busySnapshot } from '../src/lib/busy.ts';
import { clickByText, flush, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-timeline-batch';
const TIME_ZONE = 'Asia/Shanghai';
const COURSE = '数据结构';
const TODAY_TODO = '交登记表';
const TODO = '取快递';
const WEEKLY = '每周小结';

const byRole = (role: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-role="${role}"]`);

const byLabel = (label: string): HTMLElement | null => document.querySelector<HTMLElement>(`[aria-label="${label}"]`);

function pressEscape(target: HTMLElement): void {
  target.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}

export async function runTimelineBatchCases(check: Check): Promise<void> {
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const today = formatDate(Date.now(), TIME_ZONE);
  const tomorrow = addDays(today, 1);
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '多选学期',
    startDate: weekStart(tomorrow),
    totalWeeks: 4,
    timeZone: TIME_ZONE,
  });
  const semesterId = String(semester['id']);
  const course = await createCourse(storage, { semesterId, name: COURSE });
  await createSchedule(storage, {
    courseId: String(course['id']),
    dayOfWeek: dayOfWeek(tomorrow),
    periodStart: 1,
    periodEnd: 2,
    weeks: [1, 2, 3, 4],
  });
  const at = (date: string): number => dateWallClockToEpoch(date, '21:00', TIME_ZONE);
  const base = { userId: USER_ID, semesterId };
  await createEvent(storage, { ...base, type: 'todo', title: TODAY_TODO, onDate: today, startAt: at(today) });
  await createEvent(storage, { ...base, type: 'todo', title: TODO, onDate: tomorrow, startAt: at(tomorrow) });
  await createEvent(storage, {
    ...base,
    type: 'homework',
    title: WEEKLY,
    onDate: tomorrow,
    startAt: at(tomorrow),
    dueAt: at(tomorrow),
    weeksMask: weeksToMask([1, 2, 3]),
    asDayOfWeek: dayOfWeek(tomorrow),
  });
  const stored = async (title: string): Promise<EventRow | undefined> =>
    (await storage.collection<EventRow>('events').getAll()).find((row) => row.title === title && row.deleted_at === null);

  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
  const app = mount(<App />);
  const row = (title: string): HTMLElement | null =>
    [...app.container.querySelectorAll<HTMLElement>('[data-role="timeline-row"]')].find((item) => (item.textContent ?? '').includes(title)) ?? null;
  const picked = (title: string): boolean => row(title)?.dataset['picked'] === 'true';
  const count = (): string => byRole('timeline-batch-count')?.textContent ?? '(无)';
  const button = (label: string): HTMLButtonElement | undefined =>
    [...(byRole('timeline-batch')?.querySelectorAll('button') ?? [])].find((item) => (item.textContent ?? '').trim() === label);
  const showDay = async (date: string, title: string): Promise<void> => {
    const input = app.container.querySelector<HTMLElement>(`input[aria-label="${scheduleCopy.viewDateLabel}"]`);
    if (input !== null) setInputValue(input, date);
    await waitFor(() => row(title) !== null);
  };
  const enter = async (): Promise<void> => {
    await waitFor(() => byRole('timeline-select') !== null);
    byRole('timeline-select')?.click();
    await waitFor(() => byRole('timeline-batch') !== null);
  };
  const tap = async (title: string): Promise<void> => {
    row(title)?.querySelector<HTMLElement>('[data-role="timeline-event"]')?.click();
    await flush(2);
  };
  /** 写入结束并退出多选 */
  const settled = async (): Promise<boolean> => {
    const done = await waitFor(() => byRole('timeline-batch') === null && busySnapshot() === null, 80);
    await flush(4);
    return done;
  };

  try {
    await waitFor(() => byRole('bottom-nav') !== null, 80);
    // 渠道提示会占住 Esc，也会被当成打开的弹窗，先关掉
    await waitFor(
      () => clickByText(document.body, updateDialogCopy.noticeDevContinue) || clickByText(document.body, updateDialogCopy.noticeBetaContinue),
    );
    await waitFor(() => document.querySelector('[role="dialog"]') === null);
    const nav = byRole('bottom-nav');
    if (nav !== null) clickByText(nav, '日程');
    await waitFor(() => app.container.querySelector(`input[aria-label="${scheduleCopy.viewDateLabel}"]`) !== null);
    await showDay(tomorrow, COURSE);
    await enter();
    const disabled = [timelineCopy.batchDone, timelineCopy.batchMove, timelineCopy.batchDelete].map((label) => button(label)?.disabled);
    check(
      '进入多选：已选 0 条，三个操作都不可点',
      count() === timelineCopy.selected(0) && disabled.every((item) => item === true),
      `${count()} 不可点=${disabled.map(String).join()}`,
    );

    const lesson = row(COURSE);
    lesson?.querySelector<HTMLElement>('[data-role="timeline-lesson"]')?.click();
    lesson?.click();
    await flush(4);
    check(
      '多选时课程没有勾选框，点了不选中也不打开详情',
      lesson !== null &&
        lesson.querySelector('input[type="checkbox"]') === null &&
        row(TODO)?.querySelector('[data-role="pick-tap"] input') != null &&
        count() === timelineCopy.selected(0) &&
        document.querySelector('[role="dialog"]') === null,
      `${count()} 弹窗=${document.querySelector('[role="dialog"]')?.textContent ?? '(无)'}`,
    );

    await tap(TODO);
    row(WEEKLY)?.querySelector<HTMLInputElement>('[data-role="pick-tap"] input')?.click();
    await flush(4);
    check(
      '多选时点条目或勾选框都是选中，不打开编辑',
      picked(TODO) && picked(WEEKLY) && count() === timelineCopy.selected(2) && byRole('todo-form') === null,
      `${count()} 表单=${byRole('todo-form') !== null}`,
    );

    await showDay(addDays(tomorrow, 7), WEEKLY);
    const nextWeekPicked = picked(WEEKLY);
    await showDay(today, TODAY_TODO);
    await tap(TODAY_TODO);
    const across = count();
    await showDay(tomorrow, TODO);
    check(
      '翻日期后已选的保留，重复条目的下一周不算选中',
      !nextWeekPicked && across === timelineCopy.selected(3) && picked(TODO) && picked(WEEKLY),
      `下周=${nextWeekPicked} ${across}`,
    );

    button(timelineCopy.batchDone)?.click();
    const doneExit = await settled();
    const afterDone = [await stored(TODAY_TODO), await stored(TODO), await stored(WEEKLY)];
    check(
      '一起完成：两天的条目都完成，重复条目只记选中的那周，随后退出多选',
      doneExit && afterDone[0]?.done === 1 && afterDone[1]?.done === 1 && afterDone[2]?.done === 0 && afterDone[2].done_mask === 1,
      `退出=${doneExit} ${JSON.stringify(afterDone.map((item) => [item?.title, item?.done, item?.done_mask]))}`,
    );

    await enter();
    await tap(TODO);
    await tap(WEEKLY);
    const undoneShown = button(timelineCopy.batchUndone) !== undefined;
    button(timelineCopy.batchMove)?.click();
    await waitFor(() => document.querySelector('[role="dialog"]') !== null);
    const moveText = document.querySelector('[role="dialog"]')?.textContent ?? '';
    clickByText(document.body, timelineCopy.postponeWeek);
    const moveExit = await settled();
    const [moved, weekly] = [await stored(TODO), await stored(WEEKLY)];
    const target = addDays(tomorrow, 7);
    check(
      '推迟 1 周：普通条目改日期、钟点不变，重复条目不动并在弹窗里写明',
      undoneShown &&
        moveExit &&
        moveText.includes(timelineCopy.moveTitle(1)) &&
        moveText.includes(timelineCopy.moveSkipped(1)) &&
        moved?.on_date === target &&
        moved.start_at === at(target) &&
        weekly?.on_date === tomorrow &&
        weekly.start_at === at(tomorrow),
      `取消完成=${undoneShown} 退出=${moveExit} ${moved?.on_date} ${weekly?.on_date} ${moveText || '(无)'}`,
    );

    await showDay(target, TODO);
    await enter();
    clickByText(document.body, timelineCopy.selectDay);
    await flush(2);
    const all = count();
    button(timelineCopy.batchDelete)?.click();
    await waitFor(() => byRole('confirm-action') !== null);
    const confirmText = byRole('confirm-action')?.closest('[role="dialog"]')?.textContent ?? '';
    byRole('confirm-action')?.click();
    const deleteExit = await settled();
    const left = [await stored(TODO), await stored(WEEKLY)];
    const undo = clickByText(document.body, undoCopy.button);
    const back = await waitFor(() => row(TODO) !== null && row(WEEKLY) !== null, 80);
    const restored = [await stored(TODO), await stored(WEEKLY)];
    check(
      '全选当天后删除：确认框写明各周一起删，撤销后都回来',
      all === timelineCopy.selected(2) &&
        confirmText.includes(timelineCopy.batchDeleteDescription(2, 1)) &&
        deleteExit &&
        left.every((item) => item === undefined) &&
        undo &&
        back &&
        restored[0]?.on_date === target &&
        restored[1]?.weeks_mask === weeksToMask([1, 2, 3]) &&
        restored[1].done_mask === 1,
      `${all} 退出=${deleteExit} 剩余=${left.filter((item) => item !== undefined).length} 撤销=${undo} 恢复=${back} ${confirmText || '(无)'}`,
    );

    // 每种退出方式：退出多选且留在日程页
    const leaves = async (exit: () => void): Promise<boolean> => {
      await enter();
      await tap(TODO);
      const before = count();
      exit();
      await flush(4);
      const left = byRole('timeline-batch') === null && row(TODO) !== null && !picked(TODO);
      byLabel(timelineCopy.batchExit)?.click();
      await flush(2);
      return before === timelineCopy.selected(1) && left;
    };
    const byClose = await leaves(() => byLabel(timelineCopy.batchExit)?.click());
    const byBack = await leaves(() => pressEscape(document.body));
    check('关闭按钮与返回键都退出多选并留在日程页', byClose && byBack, `关闭按钮=${byClose} 返回键=${byBack}`);
    const byEscape = await leaves(() => {
      const input = row(TODO)?.querySelector<HTMLElement>('[data-role="pick-tap"] input');
      input?.focus();
      if (input != null) pressEscape(input);
    });
    check('刚点过勾选框、焦点还在上面时按 Esc 也退出多选', byEscape);
  } finally {
    app.root.unmount();
    setStorageOpenerForTests(null);
    toast.dismiss();
    await flush(4);
  }
}
