// 按日期重复的日程：新建、单次勾选、只跳过一次与撤销；用独立的库，不影响其他用例。
import {
  addDays,
  createEvent,
  createSemester,
  dateWallClockToEpoch,
  formatDate,
  MemoryStorage,
  validatedStorage,
  weekStart,
  type EventRow,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { eventDeleteCopy } from '../src/copy/event-delete.ts';
import { scheduleCopy } from '../src/copy/home-schedule.ts';
import { timelineCopy } from '../src/copy/home-timeline.ts';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { undoCopy } from '../src/copy/undo.ts';
import { toast } from '../src/components/ui/toaster.tsx';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { clickByText, findLessonCard, flush, mount, openAddAction, setInputValue, tapLessonCard, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-daily-repeat';
const TIME_ZONE = 'Asia/Shanghai';
const TITLE = '每日晨读';
const COUNTDOWNS: ReadonlyArray<[title: string, priority: 1 | 2 | 3 | null]> = [
  ['倒计时高优先', 1],
  ['倒计时低优先', 3],
  ['倒计时未标', null],
];
/** 时间线长按多久弹出删除 */
const LONG_PRESS_MS = 600;

function byLabel(label: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
}

function pressEnter(element: HTMLElement | null | undefined): void {
  element?.focus();
  element?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}

function alternative(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-role="confirm-alternative"]');
}

/** 从课表格子打开的重复日程：删除时跳过的是点开的那一天，与之前在日程页看过哪天无关。 */
async function timetableSkipCase(check: Check): Promise<void> {
  const storage = validatedStorage(new MemoryStorage());
  const today = formatDate(Date.now(), TIME_ZONE);
  const viewed = addDays(today, 1);
  const clicked = addDays(today, 3);
  const until = addDays(today, 6);
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '课表重复学期',
    startDate: weekStart(today),
    totalWeeks: 4,
    timeZone: TIME_ZONE,
  });
  const input = { userId: USER_ID, semesterId: String(semester['id']), type: 'todo', onDate: today, repeatFreq: 'day', repeatUntil: until } as const;
  const shown = await createEvent(storage, {
    ...input,
    title: '课表晨读',
    startAt: dateWallClockToEpoch(today, '08:00', TIME_ZONE),
    showInTimetable: true,
  });
  await createEvent(storage, { ...input, title: '另一条重复', startAt: dateWallClockToEpoch(today, '12:00', TIME_ZONE) });

  setStorageOpenerForTests(async () => storage);
  const app = mount(<App />);
  const column = (date: string): HTMLElement | null => app.container.querySelector<HTMLElement>(`[data-date="${date}"]`);
  const inColumn = (date: string): boolean => {
    const root = column(date);
    return root !== null && findLessonCard(root, '课表晨读') !== null;
  };
  const shownDates = (): string[] => Array.from({ length: 7 }, (_, index) => addDays(today, index)).filter(inColumn);
  const nav = (label: string): void => {
    const bar = app.container.querySelector<HTMLElement>('[data-role="bottom-nav"]');
    if (bar !== null) clickByText(bar, label);
  };
  try {
    await waitFor(() => inColumn(clicked), 80);
    nav('日程');
    await waitFor(() => byLabel(scheduleCopy.viewDateLabel) !== null);
    const viewDate = byLabel(scheduleCopy.viewDateLabel);
    if (viewDate !== null) setInputValue(viewDate, viewed);
    await flush(8);
    [...app.container.querySelectorAll<HTMLElement>('[data-role="timeline-row"]')]
      .find((item) => (item.textContent ?? '').includes('另一条重复'))
      ?.querySelector<HTMLElement>('[data-role="timeline-event"]')
      ?.click();
    const opened = await waitFor(() => byLabel(todoFormCopy.deleteItemAria('另一条重复')) !== null);
    const form = document.querySelector<HTMLElement>('[data-role="todo-form"]');
    if (form !== null) clickByText(form, todoFormCopy.cancel);
    const closed = await waitFor(() => document.querySelector('[data-role="todo-form"]') === null);
    await flush(4);

    nav('课表');
    await waitFor(() => inColumn(clicked));
    const target = column(clicked);
    if (target !== null) await tapLessonCard(target, '课表晨读');
    await waitFor(() => byLabel(todoFormCopy.deleteItemAria('课表晨读')) !== null);
    byLabel(todoFormCopy.deleteItemAria('课表晨读'))?.click();
    await waitFor(() => document.querySelector('[data-role="confirm-action"]') !== null);
    const label = (alternative()?.textContent ?? '').trim();
    check(
      '先看过另一条重复日程，再从课表点开：「只跳过」是点开的那一天',
      opened && closed && label === eventDeleteCopy.skipButton(clicked),
      `另一条已打开=${opened} 已关闭=${closed} 按钮=${label || '(无)'} 应为=${clicked}`,
    );

    const before = shownDates();
    alternative()?.click();
    await waitFor(() => column(clicked) !== null && !inColumn(clicked), 80);
    const row = await storage.collection<EventRow>('events').get(String(shown['id']));
    const left = shownDates();
    check(
      '从课表跳过一次：只有点开的那天从课表上消失',
      row?.skip_dates === clicked && before.includes(clicked) && left.join() === before.filter((date) => date !== clicked).join(),
      `skip_dates=${row?.skip_dates || '(空)'} 还在=${left.join(',')}`,
    );
  } finally {
    app.root.unmount();
    app.container.remove();
    setStorageOpenerForTests(null);
    toast.dismiss();
    await flush(4);
  }
}

export async function runDailyRepeatCases(check: Check): Promise<void> {
  await timetableSkipCase(check);
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const today = formatDate(Date.now(), TIME_ZONE);
  const tomorrow = addDays(today, 1);
  const lastDay = addDays(weekStart(today), 4 * 7 - 1);
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '重复日程学期',
    startDate: weekStart(today),
    totalWeeks: 4,
    timeZone: TIME_ZONE,
  });
  // 倒计时卡片：标了优先级的与没标的各一条
  for (const [title, priority] of COUNTDOWNS) {
    await createEvent(storage, {
      userId: USER_ID,
      semesterId: String(semester['id']),
      type: 'todo',
      title,
      priority,
      countdown: true,
      onDate: tomorrow,
      startAt: dateWallClockToEpoch(tomorrow, '12:00', TIME_ZONE),
    });
  }
  const saved = async (): Promise<EventRow | undefined> =>
    (await storage.collection<EventRow>('events').getAll()).find((item) => item.title === TITLE && item.deleted_at === null);
  /** 等库里的行满足条件，返回最后读到的行。 */
  const savedWhen = async (ready: (row: EventRow) => boolean): Promise<EventRow | undefined> => {
    let found = await saved();
    for (let round = 0; round < 60 && (found === undefined || !ready(found)); round += 1) {
      await flush(1);
      found = await saved();
    }
    return found;
  };

  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
  const app = mount(<App />);
  const row = (): HTMLElement | null =>
    [...app.container.querySelectorAll<HTMLElement>('[data-role="timeline-row"]')].find((item) => (item.textContent ?? '').includes(TITLE)) ?? null;
  const checkbox = (): HTMLInputElement | null => row()?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null;
  /** 时间线切到某天：null 表示这一天没有这条，否则为勾选状态 */
  const doneOn = async (date: string): Promise<boolean | null> => {
    const input = app.container.querySelector<HTMLElement>(`input[aria-label="${scheduleCopy.viewDateLabel}"]`);
    if (input !== null) setInputValue(input, date);
    await flush(4);
    return checkbox()?.checked ?? null;
  };
  const clickUndo = async (date: string): Promise<boolean> => {
    const find = (): HTMLElement | undefined =>
      [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
        (item.textContent ?? '').includes(eventDeleteCopy.skipped(TITLE, date)),
      );
    await waitFor(() => find() !== undefined);
    const shown = find();
    return shown !== undefined && clickByText(shown, undoCopy.button);
  };
  try {
    await waitFor(() => app.container.querySelector('[data-role="bottom-nav"]') !== null, 80);
    const nav = app.container.querySelector<HTMLElement>('[data-role="bottom-nav"]');
    if (nav !== null) clickByText(nav, '日程');
    await waitFor(() => app.container.querySelector('input[aria-label="查看日期"]') !== null);
    const countdownRow = (title: string): HTMLElement | undefined =>
      [...app.container.querySelectorAll<HTMLElement>('[data-role="countdown-row"]')].find((item) => (item.textContent ?? '').includes(title));
    await waitFor(() => COUNTDOWNS.every(([title]) => countdownRow(title) !== undefined));
    const tags = COUNTDOWNS.map(([title]) => {
      const tag = countdownRow(title)?.querySelector('[data-role="countdown-priority"]');
      return tag === null || tag === undefined ? null : `${tag.getAttribute('data-priority')}${(tag.textContent ?? '').trim()}`;
    });
    check(
      '倒计时卡片显示优先级，没标的不显示',
      COUNTDOWNS.every(
        ([title, priority], index) =>
          countdownRow(title) !== undefined && tags[index] === (priority === null ? null : `${priority}${timelineCopy.priority[priority]}`),
      ),
      tags.map(String).join('|'),
    );

    await openAddAction(app.container, '添加待办');
    await waitFor(() => document.querySelector('[data-role="todo-form"]') !== null);
    const title = byLabel(todoFormCopy.titleLabel.todo);
    if (title !== null) setInputValue(title, TITLE);
    pressEnter(byLabel(todoFormCopy.dateRepeatAria));
    await flush(6);
    pressEnter(
      [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => (item.textContent ?? '').trim() === todoFormCopy.dateRepeat.day),
    );
    await waitFor(() => byLabel(todoFormCopy.repeatUntilLabel) !== null);
    const until = (byLabel(todoFormCopy.repeatUntilLabel) as HTMLInputElement | null)?.value ?? '';
    const hint = document.querySelector('[data-role="todo-date-repeat"]')?.textContent ?? '';
    byLabel(todoFormCopy.priorityAria(todoFormCopy.priority[1]))?.click();
    await flush(2);
    const high = byLabel(todoFormCopy.priorityAria(todoFormCopy.priority[1]))?.getAttribute('aria-pressed');
    check(
      '日程选每天重复：默认到学期最后一天并写明次数，优先级可选高',
      until === lastDay && /共 \d+ 次/.test(hint) && high === 'true',
      `截止=${until} 提示=${hint} 高=${high}`,
    );

    clickByText(document.body, todoFormCopy.saveButton);
    await waitFor(() => row() !== null, 80);
    const created = await saved();
    const rowText = row()?.textContent ?? '';
    check(
      '保存后列表显示「高优先」与「每天」，规则写入一条',
      rowText.includes(timelineCopy.priority[1]) &&
        rowText.includes(timelineCopy.repeat.day) &&
        created?.repeat_freq === 'day' &&
        created.repeat_until === lastDay &&
        created.on_date === today &&
        created.priority === 1,
      `${rowText} ${JSON.stringify({ freq: created?.repeat_freq, until: created?.repeat_until, priority: created?.priority })}`,
    );

    checkbox()?.click();
    const ticked = await savedWhen((item) => item.done_dates === today);
    await flush(8);
    const states = [await doneOn(today), await doneOn(tomorrow), await doneOn(lastDay), await doneOn(addDays(lastDay, 1))];
    check(
      '只勾选今天这一次：其他天仍未完成，截止之后不出现',
      ticked?.done === 0 && ticked.done_dates === today && states.map(String).join('|') === 'true|false|false|null',
      `done_dates=${ticked?.done_dates} 各天=${states.map(String).join('|')}`,
    );

    // 从明天那一次打开编辑窗删除，只跳过明天
    await waitFor(() => document.querySelector('[data-role="todo-form"]') === null);
    await doneOn(tomorrow);
    row()?.querySelector<HTMLElement>('[data-role="timeline-event"]')?.click();
    await waitFor(() => byLabel(todoFormCopy.deleteItemAria(TITLE)) !== null);
    byLabel(todoFormCopy.deleteItemAria(TITLE))?.click();
    await waitFor(() => alternative() !== null);
    const skipLabel = (alternative()?.textContent ?? '').trim();
    const allLabel = (document.querySelector('[data-role="confirm-action"]')?.textContent ?? '').trim();
    alternative()?.click();
    const skipped = await savedWhen((item) => item.skip_dates === tomorrow);
    await waitFor(() => row() === null, 80);
    const afterSkip = [await doneOn(today), await doneOn(tomorrow), await doneOn(addDays(tomorrow, 1))];
    check(
      '编辑窗删除时选「只跳过」：只有这一天不再出现',
      skipLabel === eventDeleteCopy.skipButton(tomorrow) &&
        allLabel === eventDeleteCopy.allButton &&
        skipped?.skip_dates === tomorrow &&
        afterSkip.map(String).join('|') === 'true|null|false',
      `按钮=${skipLabel}/${allLabel} skip_dates=${skipped?.skip_dates} 各天=${afterSkip.map(String).join('|')}`,
    );
    const undone = await clickUndo(tomorrow);
    const restored = await savedWhen((item) => item.skip_dates === '');
    await flush(8);
    const afterUndo = [await doneOn(today), await doneOn(tomorrow)];
    check(
      '点「撤销」后这一天恢复，今天的勾选不变',
      undone && restored?.skip_dates === '' && restored.done_dates === today && afterUndo.map(String).join('|') === 'true|false',
      `按钮=${undone} skip_dates=${restored?.skip_dates} 各天=${afterUndo.map(String).join('|')}`,
    );
    toast.dismiss();
    await flush(8);

    // 时间线长按已勾选的今天，跳过后撤销
    await doneOn(today);
    row()?.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
    await flush(Math.ceil(LONG_PRESS_MS / 25) + 4);
    await waitFor(() => alternative() !== null);
    const pressLabel = (alternative()?.textContent ?? '').trim();
    alternative()?.click();
    const pressed = await savedWhen((item) => item.skip_dates === today);
    await waitFor(() => row() === null, 80);
    const gone = row() === null;
    const pressUndone = await clickUndo(today);
    const back = await savedWhen((item) => item.skip_dates === '' && item.done_dates === today);
    await waitFor(() => checkbox()?.checked === true, 80);
    check(
      '时间线长按跳过已勾选的一次，撤销后勾选一起恢复',
      pressLabel === eventDeleteCopy.skipButton(today) &&
        pressed?.skip_dates === today &&
        pressed.done_dates === '' &&
        gone &&
        pressUndone &&
        back?.skip_dates === '' &&
        back.done_dates === today &&
        checkbox()?.checked === true,
      `按钮=${pressLabel} 跳过=${pressed?.skip_dates} 消失=${gone} 撤销=${pressUndone} done_dates=${back?.done_dates}`,
    );
  } finally {
    app.root.unmount();
    setStorageOpenerForTests(null);
    toast.dismiss();
    await flush(4);
  }
}
