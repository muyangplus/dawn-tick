// 学期最后一周的「新建下学期」提示条，以及备注里的链接：用独立的库，不影响其他用例。
import {
  activeSemester,
  createSemester,
  DEFAULT_SETTINGS,
  listTimeSlots,
  MemoryStorage,
  replaceTimeSlots,
  validatedStorage,
  type PeriodInput,
  type Storage,
} from '@dawn-tick/core';
import { NextSemesterBar } from '../src/components/next-semester-bar.tsx';
import { NoteText } from '../src/components/note-text.tsx';
import { closeExternalLink, ExternalLinkConfirm } from '../src/components/ui/external-link.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { nextSemesterCopy } from '../src/copy/next-semester.ts';
import { semestersCopy } from '../src/copy/settings-semesters.ts';
import { loadAppData } from '../src/data.ts';
import { NEXT_SEMESTER_DISMISSED_META_KEY } from '../src/lib/meta-keys.ts';
import { clickByText, flush, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const OLD_NAME = '2026-2027 第一学期';
const NEW_NAME = '2026-2027 第二学期';
const NEW_START = '2027-03-01';
/** 冒烟时钟停在 2026-10-18：09-07 开学的 6 周学期正好是最后一天 */
const WEEKS = 6;
/** 与默认节次不同，才能看出沿用的是旧学期 */
const PERIODS: PeriodInput[] = [
  { periodNo: 1, startTime: '07:10', endTime: '07:50', section: 'am' },
  { periodNo: 2, startTime: '08:05', endTime: '08:45', section: 'am' },
];

async function slotTexts(storage: Storage, semesterId: string): Promise<string> {
  return (await listTimeSlots(storage, semesterId)).map((row) => `${row.period_no} ${row.start_time}-${row.end_time}`).join('|');
}

async function nextSemesterCases(check: Check): Promise<void> {
  const storage = validatedStorage(new MemoryStorage());
  const old = await createSemester(storage, {
    userId: USER_ID,
    name: OLD_NAME,
    startDate: '2026-09-07',
    totalWeeks: WEEKS,
    timeZone: 'Asia/Shanghai',
  });
  const oldId = String(old['id']);
  await replaceTimeSlots(storage, oldId, PERIODS);
  const data = await loadAppData(storage, DEFAULT_SETTINGS);
  let created = 0;
  const open = (): ReturnType<typeof mount> =>
    mount(
      <NextSemesterBar
        storage={storage}
        userId={USER_ID}
        settings={DEFAULT_SETTINGS}
        data={data}
        onCreated={() => {
          created += 1;
        }}
      />,
    );
  const barOf = (view: ReturnType<typeof mount>): HTMLElement | null =>
    view.container.querySelector<HTMLElement>('[data-role="next-semester-prompt"]');
  const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="next-semester-dialog"]');
  const dismissed = (): Promise<string | undefined> => storage.readMeta(NEXT_SEMESTER_DISMISSED_META_KEY);

  let view = open();
  const reopen = async (): Promise<void> => {
    view.root.unmount();
    view.container.remove();
    await flush(2);
    view = open();
  };
  try {
    await waitFor(() => barOf(view) !== null);
    const text = barOf(view)?.textContent ?? '';
    check(
      '学期最后一周显示「新建下学期」提示条与三个按钮',
      [nextSemesterCopy.lastWeek(OLD_NAME), nextSemesterCopy.create, nextSemesterCopy.later, nextSemesterCopy.dismiss].every((item) =>
        text.includes(item),
      ),
      text || '(无)',
    );

    clickByText(view.container, nextSemesterCopy.create);
    await waitFor(() => dialog() !== null);
    const input = (type: string): HTMLInputElement | null =>
      dialog()?.querySelector<HTMLInputElement>(type === 'text' ? 'input:not([type="date"]):not([type="number"])' : `input[type="${type}"]`) ?? null;
    const submit = (): HTMLButtonElement | undefined =>
      [...(dialog()?.querySelectorAll('button') ?? [])].find((item) => (item.textContent ?? '').trim() === semestersCopy.createButton);
    const blocked = submit()?.disabled === true;
    const nameInput = input('text');
    const startInput = input('date');
    if (nameInput !== null) setInputValue(nameInput, NEW_NAME);
    if (startInput !== null) setInputValue(startInput, NEW_START);
    await flush(2);
    submit()?.click();
    await waitFor(() => created > 0);
    await flush(4);
    const active = await activeSemester(storage, USER_ID);
    const slots = active === undefined ? '' : await slotTexts(storage, active.id);
    check(
      '「新建下学期」：填好才能提交，新学期成为当前学期，沿用旧学期的节次表与周数',
      blocked &&
        active !== undefined &&
        active.id !== oldId &&
        active.name === NEW_NAME &&
        active.start_date === NEW_START &&
        active.total_weeks === WEEKS &&
        slots === PERIODS.map((item) => `${item.periodNo} ${item.startTime}-${item.endTime}`).join('|') &&
        created === 1 &&
        dialog() === null,
      `未填不可提交=${blocked} 当前=${active?.name} ${active?.start_date} ${active?.total_weeks} 周 节次=${slots} 回调=${created} 弹窗=${dialog() === null ? '已关' : '还在'}`,
    );

    // 传入的 data 没有刷新，提示条仍在
    clickByText(view.container, nextSemesterCopy.later);
    const postponed = await waitFor(() => barOf(view) === null);
    const unsaved = (await dismissed()) === undefined;
    await reopen();
    const back = await waitFor(() => barOf(view) !== null);
    check('「稍后」只收起这一次，重新挂载后还会提示', postponed && unsaved && back, `收起=${postponed} 未写库=${unsaved} 再次出现=${back}`);

    clickByText(view.container, nextSemesterCopy.dismiss);
    const hidden = await waitFor(() => barOf(view) === null);
    const saved = await dismissed();
    await reopen();
    await flush(12);
    check(
      '「不再提示」记住这个学期，重新挂载后不出现',
      hidden && saved === oldId && barOf(view) === null,
      `收起=${hidden} 已存=${saved ?? '(无)'} 重新挂载=${barOf(view) === null ? '无' : '有'}`,
    );
  } finally {
    view.root.unmount();
    view.container.remove();
    toast.dismiss();
    await flush(4);
  }
}

async function noteLinkCases(check: Check): Promise<void> {
  const opened: string[] = [];
  const originalOpen = window.open;
  Object.defineProperty(window, 'open', {
    configurable: true,
    writable: true,
    value: (url?: string | URL) => {
      opened.push(String(url ?? ''));
      return null;
    },
  });
  const note = '课件在 www.example.com/ppt，密码 1234';
  const view = mount(
    <>
      <NoteText note={note} />
      <ExternalLinkConfirm />
    </>,
  );
  try {
    await flush(4);
    const link = view.container.querySelector<HTMLAnchorElement>('[data-role="note-link"]');
    const text = view.container.querySelector('[data-role="note-text"]')?.textContent ?? '';
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    link?.dispatchEvent(click);
    const urlBox = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>('[data-role="external-link-url"]');
    await waitFor(() => urlBox() !== null);
    const url = urlBox()?.value ?? '';
    check(
      '备注里的链接点击后先弹确认框，不直接跳转',
      text === note &&
        link?.textContent === 'www.example.com/ppt' &&
        click.defaultPrevented &&
        url === 'https://www.example.com/ppt' &&
        opened.length === 0,
      `正文=${text} 链接=${link?.textContent ?? '(无)'} 拦下跳转=${click.defaultPrevented} 确认框=${url || '(无)'} 已打开=${opened.length}`,
    );
  } finally {
    closeExternalLink();
    await flush(4);
    view.root.unmount();
    view.container.remove();
    Object.defineProperty(window, 'open', { configurable: true, writable: true, value: originalOpen });
    await flush(2);
  }
}

export async function runNextSemesterCases(check: Check): Promise<void> {
  await nextSemesterCases(check);
  await noteLinkCases(check);
}
