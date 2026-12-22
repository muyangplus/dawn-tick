// 每周重复的作业：新建、按周勾选、编辑与删除；用独立的库，不影响其他用例。
import {
  addDays,
  createSemester,
  dayOfWeek,
  formatDate,
  validatedStorage,
  weeksToMask,
  weekStart,
  type EventRow,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { scheduleCopy } from '../src/copy/home-schedule.ts';
import { timelineCopy } from '../src/copy/home-timeline.ts';
import { weekPickerCopy } from '../src/copy/timetable-week-picker.ts';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { toast } from '../src/components/ui/toaster.tsx';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { KIND_LABEL } from '../src/screens/todo-form/section-props.ts';
import { clickByText, clickMenu, flush, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-weekly-homework';
const TIME_ZONE = 'Asia/Shanghai';
const TITLE = '每周周报';
const RENAMED = '每周周报（改）';

function byLabel(label: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
}

/** 周次按钮里已选的周。 */
function pressedWeeks(): string {
  return [...document.querySelectorAll('[data-role="homework-weeks"] button[aria-pressed="true"]')].map((item) => item.textContent ?? '').join(',');
}

export async function runWeeklyHomeworkCases(check: Check): Promise<void> {
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const today = formatDate(Date.now(), TIME_ZONE);
  await createSemester(storage, {
    userId: USER_ID,
    name: '重复作业学期',
    startDate: weekStart(today),
    totalWeeks: 4,
    timeZone: TIME_ZONE,
  });
  const homework = async (): Promise<EventRow | undefined> =>
    (await storage.collection<EventRow>('events').getAll()).find((row) => row.type === 'homework' && row.deleted_at === null);

  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
  const app = mount(<App />);
  const row = (title: string): HTMLElement | null =>
    [...app.container.querySelectorAll<HTMLElement>('[data-role="timeline-row"]')].find((item) => (item.textContent ?? '').includes(title)) ?? null;
  /** 时间线切到某天：null 表示这一天没有这条，否则为勾选状态 */
  const doneOn = async (date: string, title = TITLE): Promise<boolean | null> => {
    const input = app.container.querySelector<HTMLElement>(`input[aria-label="${scheduleCopy.viewDateLabel}"]`);
    if (input !== null) setInputValue(input, date);
    await flush(4);
    return row(title)?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked ?? null;
  };
  try {
    await waitFor(() => app.container.querySelector('[data-role="bottom-nav"]') !== null, 80);
    const nav = app.container.querySelector<HTMLElement>('[data-role="bottom-nav"]');
    if (nav !== null) clickByText(nav, '日程');
    await waitFor(() => app.container.querySelector(`summary[aria-label="${scheduleCopy.addMenu}"]`) !== null);
    clickMenu(app.container, scheduleCopy.addMenu, '加待办');
    await waitFor(() => document.querySelector('[data-role="todo-form"]') !== null);
    byLabel(todoFormCopy.typeButton(KIND_LABEL.homework))?.click();
    await flush(2);
    const title = byLabel(todoFormCopy.titleLabel.homework);
    if (title !== null) setInputValue(title, TITLE);
    const hadDate = byLabel(todoFormCopy.dateLabel.homework) !== null;
    byLabel(todoFormCopy.repeatAria.homework)?.click();
    await flush(2);
    check(
      '作业打开每周重复：选出从本周到学期末的周次，收起日期与步骤',
      hadDate &&
        pressedWeeks() === '1,2,3,4' &&
        byLabel(todoFormCopy.dateLabel.homework) === null &&
        document.querySelector('[data-role="todo-steps"]') === null,
      `周次=${pressedWeeks()} 原有日期=${hadDate}`,
    );

    document.querySelector<HTMLElement>(`[data-role="homework-weeks"] [aria-label="${weekPickerCopy.weekAria(3)}"]`)?.click();
    await flush(2);
    clickByText(document.body, todoFormCopy.saveButton);
    await waitFor(() => row(TITLE) !== null, 80);
    const created = await homework();
    check(
      '保存重复作业：周次、星期与第一次的日期写入，各周未完成',
      created?.weeks_mask === weeksToMask([1, 2, 4]) &&
        created.as_day_of_week === dayOfWeek(today) &&
        created.on_date === today &&
        created.done === 0 &&
        created.done_mask === 0,
      JSON.stringify({ mask: created?.weeks_mask, date: created?.on_date, done: created?.done_mask }),
    );

    row(TITLE)?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
    let state = await homework();
    for (let round = 0; round < 40 && state?.done_mask !== 1; round += 1) {
      await flush(1);
      state = await homework();
    }
    await flush(8);
    const weeks = [await doneOn(today), await doneOn(addDays(today, 7)), await doneOn(addDays(today, 14)), await doneOn(addDays(today, 21))];
    check(
      '时间线勾选本周：其他周仍未完成，没选的周不出现',
      state?.done === 0 && state.done_mask === 1 && weeks.map(String).join('|') === 'true|false|null|false',
      `done_mask=${state?.done_mask} 各周=${weeks.map(String).join('|')}`,
    );

    await doneOn(addDays(today, 7));
    row(TITLE)?.querySelector<HTMLElement>('[data-role="timeline-event"]')?.click();
    await waitFor(() => pressedWeeks() !== '');
    const editWeeks = pressedWeeks();
    const repeatOn = byLabel(todoFormCopy.repeatAria.homework)?.getAttribute('aria-checked');
    const editTitle = byLabel(todoFormCopy.titleLabel.homework);
    if (editTitle !== null) setInputValue(editTitle, RENAMED);
    await flush(2);
    clickByText(document.body, todoFormCopy.saveButton);
    await waitFor(() => row(RENAMED) !== null, 80);
    const edited = await homework();
    check(
      '从第二周打开编辑的是整条：周次齐全，保存后首次日期与完成状态不变',
      repeatOn === 'true' &&
        editWeeks === '1,2,4' &&
        edited?.title === RENAMED &&
        edited.on_date === today &&
        edited.due_at === created?.due_at &&
        edited.weeks_mask === created?.weeks_mask &&
        edited.done_mask === 1,
      `周次=${editWeeks} ${JSON.stringify({ title: edited?.title, date: edited?.on_date, done: edited?.done_mask })}`,
    );

    await waitFor(() => document.querySelector('[data-role="todo-form"]') === null);
    row(RENAMED)?.querySelector<HTMLElement>('[data-role="timeline-event"]')?.click();
    await waitFor(() => byLabel(todoFormCopy.deleteItemAria(RENAMED)) !== null);
    byLabel(todoFormCopy.deleteItemAria(RENAMED))?.click();
    await waitFor(() => document.querySelector('[data-role="confirm-action"]') !== null);
    const confirmText = document.querySelector('[data-role="confirm-action"]')?.closest('[role="dialog"]')?.textContent ?? '';
    check(
      '删除重复作业：确认框写明全部周次',
      confirmText.includes('全部周次') && confirmText.includes(timelineCopy.deleteEventDescription(RENAMED, true)),
      confirmText || '(无)',
    );
    document.querySelector<HTMLElement>('[data-role="confirm-action"]')?.click();
    await waitFor(() => row(RENAMED) === null, 80);
    const left = [await doneOn(today, RENAMED), await doneOn(addDays(today, 21), RENAMED)];
    check('确认删除后各周都不再出现', (await homework()) === undefined && left.every((item) => item === null), left.map(String).join('|'));
  } finally {
    app.root.unmount();
    setStorageOpenerForTests(null);
    toast.dismiss();
    await flush(4);
  }
}
