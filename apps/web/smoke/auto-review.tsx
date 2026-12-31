// 考试临近时自动安排复习：提示条确认、撤销、不用、直接写入与关闭。每段用独立的库，不影响其他用例。
import {
  addDays,
  createEvent,
  createSemester,
  dateWallClockToEpoch,
  formatDate,
  reviewRefOf,
  validatedStorage,
  writeSettings,
  type AutoReviewMode,
  type EventRow,
  type Storage,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { autoReviewCopy } from '../src/copy/auto-review.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { AUTO_REVIEW_DISMISSED_META_KEY } from '../src/lib/meta-keys.ts';
import { clickByText, flush, mount, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const TIME_ZONE = 'Asia/Shanghai';
const SEMESTER_NAME = '2026-2027 第一学期';
const EXAM_TITLE = '高数期末';
/** 三天后考试，今天 18:30 之后还排得下：每天一次共三次 */
const EXAM_IN_DAYS = 3;

interface Session {
  storage: Storage;
  examId: string;
  today: string;
  /** 现存的复习，按日期排序 */
  reviews: () => Promise<EventRow[]>;
  open: () => Promise<void>;
  close: () => Promise<void>;
}

const bar = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="auto-review-prompt"]');
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="auto-review-dialog"]');

function toastOf(text: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) => (item.textContent ?? '').includes(text));
}

/** 造一个学期与一场临近的考试，结束时清掉界面。 */
async function withApp(name: string, mode: AutoReviewMode | null, run: (session: Session) => Promise<void>): Promise<void> {
  const dbName = `dawn-tick-smoke-auto-review-${name}`;
  const storage = validatedStorage(await openIndexedDbStorage(dbName));
  const today = formatDate(Date.now(), TIME_ZONE);
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: SEMESTER_NAME,
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });
  const examDate = addDays(today, EXAM_IN_DAYS);
  const exam = await createEvent(storage, {
    userId: USER_ID,
    semesterId: String(semester['id']),
    type: 'exam',
    title: EXAM_TITLE,
    onDate: examDate,
    startAt: dateWallClockToEpoch(examDate, '09:00', TIME_ZONE),
  });
  if (mode !== null) await writeSettings(storage, { autoReview: mode });
  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(dbName)));

  let view: ReturnType<typeof mount> | null = null;
  const close = async (): Promise<void> => {
    view?.root.unmount();
    view?.container.remove();
    view = null;
    toast.dismiss();
    await flush(4);
  };
  try {
    await run({
      storage,
      examId: String(exam['id']),
      today,
      reviews: async () =>
        (await storage.collection<EventRow>('events').getAll())
          .filter((row) => row.deleted_at === null && reviewRefOf(row.id) !== null)
          .sort((left, right) => (left.start_at ?? 0) - (right.start_at ?? 0)),
      open: async () => {
        const opened = mount(<App />);
        view = opened;
        await waitFor(() => opened.container.querySelector('[data-role="bottom-nav"]') !== null, 80);
      },
      close,
    });
  } finally {
    await close();
    setStorageOpenerForTests(null);
  }
}

async function askCases(check: Check): Promise<void> {
  await withApp('ask', null, async ({ examId, today, reviews, open, close }) => {
    await open();
    await waitFor(() => bar() !== null, 80);
    const text = bar()?.textContent ?? '';
    const before = await reviews();
    check(
      '考试临近时默认先问：提示条写明考试与次数，还没写入',
      [autoReviewCopy.one(EXAM_TITLE, EXAM_IN_DAYS, 3), autoReviewCopy.add, autoReviewCopy.view, autoReviewCopy.later, autoReviewCopy.dismiss].every(
        (item) => text.includes(item),
      ) && before.length === 0,
      `${text || '(无)'} 已写入=${before.length}`,
    );

    clickByText(document.body, autoReviewCopy.view);
    await waitFor(() => dialog() !== null);
    const lines = document.querySelectorAll('[data-role="auto-review-session"]').length;
    const box = dialog();
    if (box !== null) clickByText(box, autoReviewCopy.close);
    const closed = await waitFor(() => dialog() === null);
    check('「查看」列出每次的时段，关闭后提示条还在', lines === 3 && closed && bar() !== null, `行数=${lines} 已关=${closed}`);

    clickByText(document.body, autoReviewCopy.add);
    const hidden = await waitFor(() => bar() === null, 80);
    const rows = await reviews();
    const dates = rows.map((row) => row.on_date).join('|');
    check(
      '点「加入日程」：写入考前每天一次，提示条消失',
      hidden &&
        dates === [0, 1, 2].map((offset) => addDays(today, offset)).join('|') &&
        rows.every((row) => reviewRefOf(row.id)?.examId === examId && reviewRefOf(row.id)?.auto === true),
      `收起=${hidden} ${dates || '(无)'}`,
    );

    const added = autoReviewCopy.added(3);
    await waitFor(() => toastOf(added) !== undefined);
    const target = toastOf(added);
    const undone = target !== undefined && clickByText(target, autoReviewCopy.undo);
    await waitFor(() => toastOf(autoReviewCopy.undone) !== undefined);
    await flush(12);
    const left = (await reviews()).length;
    const quiet = bar() === null;
    await close();
    await open();
    await flush(20);
    check(
      '撤销后复习删掉，不再提示，重新打开也不提示',
      undone && left === 0 && quiet && bar() === null && (await reviews()).length === 0,
      `按钮=${undone} 剩余=${left} 当时=${quiet ? '无' : '有'} 重新打开=${bar() === null ? '无' : '有'}`,
    );
  });

  await withApp('dismiss', 'ask', async ({ storage, examId, reviews, open, close }) => {
    await open();
    await waitFor(() => bar() !== null, 80);
    clickByText(document.body, autoReviewCopy.later);
    const postponed = await waitFor(() => bar() === null);
    const unsaved = (await storage.readMeta(AUTO_REVIEW_DISMISSED_META_KEY)) === undefined;
    await close();
    await open();
    const back = await waitFor(() => bar() !== null, 80);
    check('「稍后」只收起这一次，重新打开还会提示', postponed && unsaved && back, `收起=${postponed} 未写库=${unsaved} 再次出现=${back}`);

    clickByText(document.body, autoReviewCopy.dismiss);
    const hidden = await waitFor(() => bar() === null);
    const saved = await storage.readMeta(AUTO_REVIEW_DISMISSED_META_KEY);
    await close();
    await open();
    await flush(20);
    check(
      '「不用」记住这场考试，重新打开不再提示，也不写入',
      hidden && saved === JSON.stringify([examId]) && bar() === null && (await reviews()).length === 0,
      `收起=${hidden} 已存=${saved ?? '(无)'} 重新打开=${bar() === null ? '无' : '有'}`,
    );
  });
}

async function writeCases(check: Check): Promise<void> {
  await withApp('write', 'write', async ({ reviews, open, close }) => {
    await open();
    const told = await waitFor(() => toastOf(autoReviewCopy.added(3)) !== undefined, 80);
    const count = (await reviews()).length;
    const quiet = bar() === null;
    await close();
    await open();
    await flush(20);
    const again = (await reviews()).length;
    check(
      '直接写入：不出提示条，写好后给出结果；重新打开不重复写',
      told && count === 3 && quiet && again === 3,
      `提示=${told} 条数=${count} 提示条=${quiet ? '无' : '有'} 重新打开=${again}`,
    );
  });
}

async function offCases(check: Check): Promise<void> {
  await withApp('off', 'off', async ({ reviews, open }) => {
    await open();
    await flush(20);
    const count = (await reviews()).length;
    check('关闭后不提示也不写入', bar() === null && count === 0, `提示条=${bar() === null ? '无' : '有'} 条数=${count}`);
  });
}

export async function runAutoReviewCases(check: Check): Promise<void> {
  await askCases(check);
  await writeCases(check);
  await offCases(check);
}
