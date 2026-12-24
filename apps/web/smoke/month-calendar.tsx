// 日程页的月历：打开、翻月、单击某天与收起；用独立的库，不影响其他用例。
import {
  createEvent,
  createSemester,
  dateWallClockToEpoch,
  formatDate,
  validatedStorage,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { monthCopy } from '../src/copy/home-month.ts';
import { scheduleCopy } from '../src/copy/home-schedule.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { clickByLabel, clickByText, flush, mount, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-month-calendar';
const TIME_ZONE = 'Asia/Shanghai';
const EXAM_TITLE = '月历考试';
/** 冒烟时钟停在 2026-10-18：考试放在下个月，要翻一页才看得到 */
const THIS_MONTH = '2026-10';
const NEXT_MONTH = '2026-11';
const EXAM_DATE = '2026-11-12';

export async function runMonthCalendarCases(check: Check): Promise<void> {
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '月历学期',
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });
  await createEvent(storage, {
    userId: USER_ID,
    semesterId: String(semester['id']),
    type: 'exam',
    title: EXAM_TITLE,
    onDate: EXAM_DATE,
    startAt: dateWallClockToEpoch(EXAM_DATE, '09:00', TIME_ZONE),
  });

  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
  const app = mount(<App />);
  const find = <T extends HTMLElement>(selector: string): T | null => app.container.querySelector<T>(selector);
  const calendar = (): HTMLElement | null => find('[data-role="month-calendar"]');
  const month = (): string => calendar()?.dataset['month'] ?? '(未打开)';
  const toggle = (): HTMLElement | null => find('[data-role="month-toggle"]');
  const timelineShown = (): boolean => find('[data-role="timeline-main"], [data-role="timeline-empty"]') !== null;
  const viewDate = (): string => find<HTMLInputElement>(`input[aria-label="${scheduleCopy.viewDateLabel}"]`)?.value ?? '(无)';
  const dayCell = (date: string): HTMLElement | null => find(`[data-role="month-day"][data-date="${date}"]`);
  /** 点月历里的按钮后等月份变过来 */
  const turn = async (click: (root: HTMLElement) => boolean, expected: string): Promise<string> => {
    const root = calendar();
    if (root !== null) click(root);
    await waitFor(() => month() === expected);
    return month();
  };
  const openCalendar = async (): Promise<boolean> => {
    toggle()?.click();
    return waitFor(() => calendar() !== null);
  };

  try {
    await waitFor(() => find('[data-role="bottom-nav"]') !== null, 80);
    // 开发版提示开着时 Esc 归弹窗处理，先关掉
    await waitFor(() => clickByText(document.body, updateDialogCopy.noticeDevContinue));
    await waitFor(() => document.querySelector('[role="dialog"]') === null);
    const nav = find('[data-role="bottom-nav"]');
    if (nav !== null) clickByText(nav, '日程');
    const before = await waitFor(() => toggle() !== null && timelineShown());
    const opened = await openCalendar();
    const today = formatDate(Date.now(), TIME_ZONE);
    check(
      '日程页点「月历」：显示本月并标出今天，时间线收起',
      before &&
        opened &&
        month() === THIS_MONTH &&
        !timelineShown() &&
        toggle()?.getAttribute('aria-pressed') === 'true' &&
        dayCell(today)?.getAttribute('aria-current') === 'date',
      `原有时间线=${before} 月份=${month()} 时间线=${timelineShown() ? '还在' : '收起'} 按下=${toggle()?.getAttribute('aria-pressed')}`,
    );

    const hasThisMonth = (): boolean =>
      [...(calendar()?.querySelectorAll('button') ?? [])].some((item) => (item.textContent ?? '').trim() === monthCopy.thisMonth);
    const hiddenAtFirst = !hasThisMonth();
    const forward = await turn((root) => clickByLabel(root, monthCopy.nextMonth), NEXT_MONTH);
    const title = calendar()?.textContent ?? '';
    const back = await turn((root) => clickByText(root, monthCopy.thisMonth), THIS_MONTH);
    const previous = await turn((root) => clickByLabel(root, monthCopy.prevMonth), '2026-09');
    check(
      '月历翻到下个月与上个月，「本月」回到今天所在的月份，在本月时不显示',
      hiddenAtFirst && forward === NEXT_MONTH && title.includes(monthCopy.title(2026, 11)) && back === THIS_MONTH && previous === '2026-09',
      `本月时隐藏=${hiddenAtFirst} 下个月=${forward} 本月=${back} 上个月=${previous}`,
    );

    await turn((root) => clickByText(root, monthCopy.thisMonth), THIS_MONTH);
    await turn((root) => clickByLabel(root, monthCopy.nextMonth), NEXT_MONTH);
    const exams = [...app.container.querySelectorAll<HTMLElement>('[data-role="month-item"][data-kind="exam"]')].map(
      (item) => `${item.closest<HTMLElement>('[data-role="month-day"]')?.dataset['date']} ${item.textContent}`,
    );
    const aria = dayCell(EXAM_DATE)?.getAttribute('aria-label') ?? '';
    check(
      '月历：考试只列在考试那天，读屏名称写明考试',
      exams.join('|') === `${EXAM_DATE} ${EXAM_TITLE}` && aria.includes(monthCopy.itemsAria(monthCopy.itemAria.exam, 1)),
      `${exams.join('|') || '(无)'} 名称=${aria}`,
    );

    dayCell(EXAM_DATE)?.click();
    await waitFor(() => calendar() === null && timelineShown());
    const rows = [...app.container.querySelectorAll('[data-role="timeline-main"] [data-role="timeline-row"]')].map(
      (item) => item.textContent ?? '',
    );
    check(
      '月历单击某天：收起月历，查看日期变成那天，时间线里有这场考试',
      calendar() === null && viewDate() === EXAM_DATE && rows.filter((text) => text.includes(EXAM_TITLE) && text.includes('09:00')).length === 1,
      `月历=${month()} 查看日期=${viewDate()} 时间线=${rows.join('|') || '(无)'}`,
    );

    const reopened = await openCalendar();
    const reopenedAt = month();
    const root = calendar();
    if (root !== null) clickByLabel(root, monthCopy.close);
    const closed = await waitFor(() => calendar() === null && timelineShown());
    const reopenedForEsc = await openCalendar();
    document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const escaped = await waitFor(() => calendar() === null && timelineShown());
    check(
      '月历再次打开停在查看日期的月份，「收起月历」与 Esc 都回到时间线，查看日期不变',
      reopened && reopenedAt === NEXT_MONTH && closed && reopenedForEsc && escaped && viewDate() === EXAM_DATE,
      `月份=${reopenedAt} 按钮收起=${closed} Esc 收起=${escaped} 查看日期=${viewDate()}`,
    );
  } finally {
    app.root.unmount();
    setStorageOpenerForTests(null);
    toast.dismiss();
    await flush(4);
  }
}
