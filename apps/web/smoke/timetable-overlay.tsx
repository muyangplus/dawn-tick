// 课表上叠加另一张课表：设置里选择、周视图与日视图的显示、来源删除；用独立的库，不影响其他用例。
import {
  createCourse,
  createReschedule,
  createSchedule,
  createSemester,
  exportSemesterShare,
  replaceTimeSlots,
  validatedStorage,
  writeSettings,
  type PeriodInput,
  type Storage,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { overlayCopy } from '../src/copy/timetable-overlay.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { peerFromShare, writeFreeTimePeers } from '../src/lib/free-time.ts';
import { readOverlayRef } from '../src/lib/timetable-overlay.ts';
import { clickByLabel, clickByText, clickTab, findLessonCard, flush, mount, openSettingsGroup, tapLessonCard, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-timetable-overlay';
const TIME_ZONE = 'Asia/Shanghai';
const WEEKS = Array.from({ length: 20 }, (_, index) => index + 1);
const OWN_COURSE = '自己的课';
const OTHER_SEMESTER = '辅修学期';
const OTHER_COURSE = '辅修课';
const PEER = '小李';
/** 冒烟时钟停在 2026-10-18（周日）：7 天窗口是 10-18 至 10-24 */
const MONDAY = '2026-10-19';
const TUESDAY = '2026-10-20';
const THURSDAY = '2026-10-22';

const OWN_PERIODS: PeriodInput[] = [
  { periodNo: 1, startTime: '08:00', endTime: '08:45', section: 'am' },
  { periodNo: 2, startTime: '08:55', endTime: '09:40', section: 'am' },
  { periodNo: 3, startTime: '10:00', endTime: '10:45', section: 'am' },
];
/** 与自己的节次表不同：第 1 节比自己的晚半小时 */
const OTHER_PERIODS: PeriodInput[] = [
  { periodNo: 1, startTime: '08:30', endTime: '09:20', section: 'am' },
  { periodNo: 2, startTime: '10:00', endTime: '10:45', section: 'am' },
];

async function addSemester(storage: Storage, name: string, periods: PeriodInput[], isActive: boolean): Promise<string> {
  const semester = await createSemester(storage, { userId: USER_ID, name, startDate: '2026-09-07', totalWeeks: 20, timeZone: TIME_ZONE, isActive });
  const id = String(semester['id']);
  await replaceTimeSlots(storage, id, periods);
  return id;
}

async function addSchedule(storage: Storage, courseId: string, dayOfWeek: number, periodStart: number, periodEnd: number): Promise<string> {
  return String((await createSchedule(storage, { courseId, dayOfWeek, periodStart, periodEnd, weeks: WEEKS }))['id']);
}

export async function runTimetableOverlayCases(check: Check): Promise<void> {
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const ownId = await addSemester(storage, '本学期', OWN_PERIODS, true);
  const own = await createCourse(storage, { semesterId: ownId, name: OWN_COURSE });
  await addSchedule(storage, String(own['id']), 1, 1, 2);

  const otherId = await addSemester(storage, OTHER_SEMESTER, OTHER_PERIODS, false);
  const other = await createCourse(storage, { semesterId: otherId, name: OTHER_COURSE, location: '东区-1' });
  await addSchedule(storage, String(other['id']), 1, 1, 1);
  const tuesday = await addSchedule(storage, String(other['id']), 2, 1, 1);
  const wednesday = await addSchedule(storage, String(other['id']), 3, 1, 1);
  const peer = peerFromShare(JSON.stringify(await exportSemesterShare(storage, otherId)), PEER);
  await writeFreeTimePeers(storage, [peer]);
  // 周二停课，周三调到周四第 2 节
  const adjust = { userId: USER_ID, semesterId: otherId };
  await createReschedule(storage, { ...adjust, refScheduleId: tuesday, onDate: TUESDAY, action: 'cancel' });
  await createReschedule(storage, {
    ...adjust,
    refScheduleId: wednesday,
    onDate: '2026-10-21',
    action: 'move',
    newDate: THURSDAY,
    newPeriodStart: 2,
    newPeriodEnd: 2,
  });
  await writeSettings(storage, { viewDays: 7, hideWeekends: false });

  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
  const app = mount(<App />);
  const find = <T extends HTMLElement>(selector: string): T | null => app.container.querySelector<T>(selector);
  const legend = (): string => find('[data-role="overlay-legend"]')?.textContent ?? '(无)';
  const blocks = (): HTMLElement[] => [...app.container.querySelectorAll<HTMLElement>('[data-role="overlay-lesson"]')];
  const placed = (): string =>
    blocks()
      .map((item) => `${item.closest<HTMLElement>('[data-date]')?.dataset['date']} ${item.getAttribute('aria-label')}`)
      .join('|');
  const goto = async (label: string): Promise<void> => {
    const nav = find('[data-role="bottom-nav"]');
    if (nav !== null) clickByText(nav, label);
    await flush(12);
  };
  const trigger = (): HTMLElement | null => find(`[aria-label="${overlayCopy.label}"]`);
  const chosen = (): string => (trigger()?.textContent ?? '').trim();
  const openField = async (): Promise<boolean> => {
    await goto('设置');
    await openSettingsGroup(app.container, '课表显示');
    return waitFor(() => trigger() !== null);
  };
  const choices = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  const pick = async (label: string): Promise<string[]> => {
    trigger()?.click();
    await waitFor(() => choices().length > 0);
    const names = choices().map((item) => (item.textContent ?? '').trim());
    choices().find((item) => (item.textContent ?? '').trim() === label)?.click();
    await waitFor(() => chosen() === label);
    await flush(4);
    return names;
  };

  try {
    await waitFor(() => find('[data-role="bottom-nav"]') !== null, 80);
    // 开发版提示开着时会挡住页面，先关掉
    await waitFor(() => clickByText(document.body, updateDialogCopy.noticeDevContinue));
    await waitFor(() => document.querySelector('[role="dialog"]') === null);
    await waitFor(() => findLessonCard(app.container, OWN_COURSE) !== null);
    const cleanAtFirst = findLessonCard(app.container, OWN_COURSE) !== null && legend() === '(无)' && blocks().length === 0;

    await openField();
    const initial = chosen();
    const names = await pick(OTHER_SEMESTER);
    const ref = await readOverlayRef(storage);
    check(
      '叠加课表：默认不叠加，设置里可选其他学期与同学，当前学期不在列，选后存下',
      cleanAtFirst &&
        initial === overlayCopy.none &&
        names.join('|') === [overlayCopy.none, OTHER_SEMESTER, PEER].join('|') &&
        chosen() === OTHER_SEMESTER &&
        ref?.kind === 'semester' &&
        ref.id === otherId,
      `原课表无叠加=${cleanAtFirst} 初始=${initial} 候选=${names.join('/')} 选中=${chosen()} 已存=${JSON.stringify(ref)}`,
    );

    await goto('课表');
    await waitFor(() => blocks().length > 0);
    const expected = [
      `${MONDAY} ${overlayCopy.lessonAria(OTHER_SEMESTER, OTHER_COURSE, overlayCopy.time('08:30', '09:20'), '东区-1')}`,
      `${THURSDAY} ${overlayCopy.lessonAria(OTHER_SEMESTER, OTHER_COURSE, overlayCopy.time('10:00', '10:45'), '东区-1')}`,
    ].join('|');
    check(
      '叠加课表：周视图写明来源，停课的不显示，调课显示在新时间',
      legend() === overlayCopy.legend(OTHER_SEMESTER) && placed() === expected,
      `图例=${legend()} 课=${placed() || '(无)'}`,
    );

    const ownHolder = findLessonCard(app.container, OWN_COURSE)?.holder;
    const [first, second] = blocks();
    const px = (element: HTMLElement | undefined, key: 'top' | 'height'): number => Number.parseFloat(element?.style[key] ?? '');
    // 自己的 1–2 节占两行，上下共留 4px；08:30 在第 1 节的 30/45 处
    const row = (px(ownHolder, 'height') + 4) / 2;
    const shift = px(first, 'top') - px(ownHolder, 'top');
    const thirdRow = px(second, 'top') - px(ownHolder, 'top');
    check(
      '叠加课表：按钟点定位；与自己的课重叠时并排，不重叠时占满整列',
      row > 0 &&
        Math.abs(shift - (row * 30) / 45) < 1 &&
        Math.abs(thirdRow - row * 2) < 1 &&
        ownHolder?.dataset['lanes'] === '2' &&
        (ownHolder.style.left ?? '').includes('0%') &&
        (first?.style.left ?? '').includes('50%') &&
        (first?.style.width ?? '').includes('50%') &&
        (second?.style.width ?? '').includes('100%'),
      `行高=${row} 08:30 偏移=${shift} 第三节偏移=${thirdRow} 栏数=${ownHolder?.dataset['lanes']} 左=${ownHolder?.style.left} / ${first?.style.left} 独占宽=${second?.style.width}`,
    );

    const detailOpen = (): boolean => document.querySelector('[data-role="reminder-section"]') !== null;
    const inert = blocks().every(
      (item) =>
        item.classList.contains('pointer-events-none') &&
        item.closest('[data-tone]') === null &&
        item.querySelector('button, a, [tabindex], [data-tone]') === null &&
        !item.hasAttribute('tabindex'),
    );
    await tapLessonCard(app.container, OWN_COURSE);
    const ownOpens = await waitFor(detailOpen);
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const ownCloses = await waitFor(() => !detailOpen());
    check(
      '叠加课表：叠加的课不接收点击与焦点，自己的课照常点开详情',
      blocks().length === 2 && inert && ownOpens && ownCloses,
      `不可点=${inert} 自己的课打开=${ownOpens} 收起=${ownCloses}`,
    );

    clickTab(app.container, '日');
    await waitFor(() => find('[data-role="overlay-day"]') !== null);
    // 今天是周日，两张课表都没课
    const emptyDay = find('[data-role="overlay-day"]')?.textContent ?? '';
    clickByLabel(app.container, '后一天');
    await waitFor(() => blocks().length > 0);
    const ownRow = find('[data-role="day-lesson"]');
    const section = find('[data-role="overlay-day"]');
    const below =
      ownRow !== null && section !== null && (ownRow.compareDocumentPosition(section) & window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const dayRows = blocks().map((item) => item.textContent ?? '');
    check(
      '叠加课表：日视图列在自己的课下面，没课时写明',
      emptyDay === `${overlayCopy.dayTitle(OTHER_SEMESTER)}${overlayCopy.dayEmpty}` &&
        below &&
        (section?.textContent ?? '').startsWith(overlayCopy.dayTitle(OTHER_SEMESTER)) &&
        dayRows.join('|') === `${overlayCopy.time('08:30', '09:20')}${OTHER_COURSE}东区-1`,
      `周日=${emptyDay || '(无)'} 在下面=${below} 周一=${dayRows.join('|') || '(无)'}`,
    );
    clickByLabel(app.container, '前一天');
    clickTab(app.container, '周');
    await flush(8);

    await openField();
    await pick(PEER);
    await goto('课表');
    await waitFor(() => legend() === overlayCopy.legend(PEER) && blocks().length > 0);
    const peerLegend = legend();
    // 分享文件只有排课：周二不停课，周三不调课
    const peerDates = blocks().map((item) => item.closest<HTMLElement>('[data-date]')?.dataset['date']);
    const peerNames = blocks().every((item) => (item.getAttribute('aria-label') ?? '').startsWith(`${PEER} ${OTHER_COURSE} 08:30–09:20`));
    await writeFreeTimePeers(storage, []);
    await openField();
    await flush(4);
    const afterRemoval = chosen();
    await goto('课表');
    await waitFor(() => findLessonCard(app.container, OWN_COURSE) !== null);
    await flush(8);
    check(
      '叠加课表：可叠加同学的课表；同学删除后不再显示，设置里回到「不叠加」',
      peerLegend === overlayCopy.legend(PEER) &&
        peerNames &&
        peerDates.join() === [MONDAY, TUESDAY, '2026-10-21'].join() &&
        afterRemoval === overlayCopy.none &&
        findLessonCard(app.container, OWN_COURSE) !== null &&
        legend() === '(无)' &&
        blocks().length === 0,
      `同学图例=${peerLegend} 日期=${peerDates.join()} 名称=${peerNames} 删除后设置=${afterRemoval} 图例=${legend()} 课=${blocks().length}`,
    );
  } finally {
    app.root.unmount();
    app.container.remove();
    setStorageOpenerForTests(null);
    toast.dismiss();
    await flush(4);
  }
}
