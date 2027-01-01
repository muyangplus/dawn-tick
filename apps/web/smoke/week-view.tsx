// 周视图重画：父级重画不牵连它，翻页后点课程卡与滑动仍按最新状态工作；用独立的库，不影响其他用例。
import { useState } from 'react';
import { createCourse, createSchedule, createSemester, readSettings, validatedStorage, writeSettings } from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { NOTICE_DEV } from '../src/components/app-dialogs.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { weekCopy } from '../src/copy/timetable-week.ts';
import { loadAppData, type AppData, type LessonCell } from '../src/data.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { SEEN_NOTICES_META_KEY } from '../src/lib/meta-keys.ts';
import { useStableHandlers } from '../src/lib/use-stable-handlers.ts';
import { WeekView } from '../src/screens/week-view.tsx';
import { clickLessonCard, findLessonCard, flush, mount, pointerEvent, tapLessonCard, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-week-view';
/** 冒烟时钟停在 2026-10-18（周日）：第一屏从这天起，往后每屏 7 天 */
const SCREENS = ['2026-10-18', '2026-10-25', '2026-11-01'];
/** 每屏各有一门只上这一周的课 */
const COURSES = ['第一屏的课', '第二屏的课', '第三屏的课'];

const weekSection = (container: HTMLElement): HTMLElement | null =>
  container.querySelector<HTMLElement>(`section[aria-label="${weekCopy.viewAria}"]`);

/** 数周视图画了几遍：每画一遍，React 就把新的事件函数写回节点上的 `__reactProps$…`。 */
function countDraws(section: HTMLElement | null): () => number {
  const key = section === null ? undefined : Object.keys(section).find((name) => name.startsWith('__reactProps$'));
  if (section === null || key === undefined) throw new Error('没有找到周视图');
  let current: unknown = Reflect.get(section, key);
  let draws = 0;
  Object.defineProperty(section, key, {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (next: unknown) => {
      if (next !== current) draws += 1;
      current = next;
    },
  });
  return () => draws;
}

function swipe(section: HTMLElement | null, direction: 'prev' | 'next'): void {
  const touch = (type: string, key: 'touches' | 'changedTouches', clientX: number): void => {
    const event = Object.assign(pointerEvent(type, {}), { [key]: [{ clientX, clientY: 200 }] });
    section?.dispatchEvent(event);
  };
  const end = direction === 'next' ? 60 : 340;
  touch('touchstart', 'touches', 200);
  touch('touchend', 'changedTouches', end);
}

/** 单独挂周视图：父级每画一遍都换一组新的回调。 */
async function stableHandlerCases(check: Check, data: AppData): Promise<void> {
  const calls: string[] = [];
  const seen: unknown[] = [];
  let redraw = (): void => {};
  let replaceData = (): void => {};
  function Host() {
    const [round, setRound] = useState(1);
    const [shown, setShown] = useState(data);
    redraw = () => setRound((value) => value + 1);
    replaceData = () => setShown({ ...data });
    const log = (name: string) => (): void => void calls.push(`${name}@${round}`);
    const handlers = useStableHandlers({
      onSelectLesson: (cell: LessonCell) => void calls.push(`${cell.name}@${round}`),
      onMoveLesson: log('move'),
      onQuickCreate: log('create'),
      onPrevWindow: log('prev'),
      onNextWindow: log('next'),
      onImport: log('import'),
      onAddCourse: log('add'),
      onRestore: log('restore'),
    });
    seen.push(handlers, handlers.onSelectLesson);
    return (
      <div data-round={round}>
        <WeekView data={shown} showOtherWeeks={false} showCancelled={false} compact {...handlers} />
      </div>
    );
  }
  const view = mount(<Host />);
  const roundOf = (): string | null => view.container.querySelector('[data-round]')?.getAttribute('data-round') ?? null;
  try {
    await waitFor(() => weekSection(view.container) !== null);
    await flush(4);
    const draws = countDraws(weekSection(view.container));
    redraw();
    await waitFor(() => roundOf() === '2');
    redraw();
    await waitFor(() => roundOf() === '3');
    await flush(2);
    const idle = draws();
    check(
      '周视图：父级重画时回调引用不变，周视图不跟着重画',
      roundOf() === '3' && new Set(seen).size === 2 && idle === 0,
      `父级第 ${roundOf()} 遍 引用 ${new Set(seen).size} 个 周视图重画=${idle}`,
    );

    clickLessonCard(view.container, COURSES[0]!);
    swipe(weekSection(view.container), 'next');
    swipe(weekSection(view.container), 'prev');
    check(
      '周视图：没有重画也调用到父级最新一遍的回调，参数照传',
      calls.join() === `${COURSES[0]}@3,next@3,prev@3`,
      calls.join() || '(无)',
    );

    replaceData();
    await waitFor(() => draws() > 0);
    check('周视图：数据换了照常重画', draws() === 1, `重画=${draws()}`);
  } finally {
    view.root.unmount();
    view.container.remove();
    await flush(2);
  }
}

async function appCases(check: Check): Promise<void> {
  const app = mount(<App />);
  const section = (): HTMLElement | null => weekSection(app.container);
  const startOf = (): string =>
    app.container.querySelector('[data-role="window-nav"]')?.getAttribute('data-window-start') ?? '(无)';
  const shows = (index: number): boolean => startOf() === SCREENS[index] && findLessonCard(app.container, COURSES[index]!) !== null;
  const detail = (): string => document.querySelector('[data-role="reminder-section"]')?.closest('[role="dialog"]')?.textContent ?? '';
  /** 点开课程卡，返回详情是不是这门课，再按 Esc 收起 */
  const opensDetail = async (name: string): Promise<boolean> => {
    await tapLessonCard(app.container, name);
    await waitFor(() => detail() !== '');
    const matched = detail().includes(name);
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => detail() === '');
    return matched;
  };
  try {
    await waitFor(() => shows(0), 120);
    await flush(12);

    const draws = countDraws(section());
    swipe(section(), 'next');
    const flipped = await waitFor(() => shows(1));
    await flush(8);
    check('周视图：翻一屏只重画一遍', flipped && draws() === 1, `起点=${startOf()} 重画=${draws()}`);

    const second = await opensDetail(COURSES[1]!);
    swipe(section(), 'next');
    const third = await waitFor(() => shows(2));
    await flush(4);
    const thirdDetail = await opensDetail(COURSES[2]!);
    check(
      '周视图：翻页后点课程卡打开这一屏的课，再滑接着往后翻',
      second && third && thirdDetail,
      `第二屏详情=${second} 起点=${startOf()} 第三屏详情=${thirdDetail}`,
    );

    swipe(section(), 'prev');
    const back = await waitFor(() => shows(1));
    swipe(section(), 'prev');
    const first = await waitFor(() => shows(0));
    check('周视图：往回滑逐屏退回', back && first, `第二屏=${back} 起点=${startOf()}`);
  } finally {
    app.root.unmount();
    app.container.remove();
    toast.dismiss();
    await flush(4);
  }
}

export async function runWeekViewCases(check: Check): Promise<void> {
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '本学期',
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: 'Asia/Shanghai',
  });
  // 第一屏的周一在第 7 周，往后每屏加一周
  for (const [index, name] of COURSES.entries()) {
    const course = await createCourse(storage, { semesterId: String(semester['id']), name });
    await createSchedule(storage, { courseId: String(course['id']), dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: [7 + index] });
  }
  await writeSettings(storage, { viewDays: 7, hideWeekends: false });
  await storage.writeMeta(SEEN_NOTICES_META_KEY, JSON.stringify([NOTICE_DEV]));

  await stableHandlerCases(check, await loadAppData(storage, await readSettings(storage)));
  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
  try {
    await appCases(check);
  } finally {
    setStorageOpenerForTests(null);
  }
}
