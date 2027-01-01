// 课表背景图：设置里选择、淡化与移除，周视图上的显示；用独立的库，不影响其他用例。
import { createCourse, createSchedule, createSemester, validatedStorage, writeSettings } from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { importImageCopy } from '../src/copy/import-image.ts';
import { backgroundCopy } from '../src/copy/timetable-background.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { readTimetableBackground } from '../src/lib/timetable-background.ts';
import {
  clickByText,
  clickTab,
  findLessonCard,
  flush,
  installCanvas2dStub,
  mount,
  openSettingsGroup,
  setInputValue,
  USER_ID,
  waitFor,
} from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-timetable-background';
const IMAGE = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const COURSE = '背景课';
/** 只在第 1、2、20 周上，周视图上是半透明的非本周课 */
const OTHER_WEEK_COURSE = '非本周课';

/** jsdom 不解码图片，也没有画布：解码与导出都换成固定结果，`readable` 为假时模拟打不开的文件。 */
function installImageStub(readable: () => boolean): () => void {
  const realBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async () => {
      if (!readable()) throw new Error('decode failed');
      return { width: 40, height: 30, close: () => {} };
    },
  });
  const restoreCanvas = installCanvas2dStub();
  const canvas = window.HTMLCanvasElement.prototype;
  const realDataUrl = canvas.toDataURL;
  canvas.toDataURL = () => IMAGE;
  return () => {
    canvas.toDataURL = realDataUrl;
    restoreCanvas();
    if (realBitmap === undefined) Reflect.deleteProperty(globalThis, 'createImageBitmap');
    else Object.defineProperty(globalThis, 'createImageBitmap', realBitmap);
  };
}

export async function runTimetableBackgroundCases(check: Check): Promise<void> {
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '背景图学期',
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: 'Asia/Shanghai',
  });
  const addLesson = async (name: string, dayOfWeek: number, weeks: number[]): Promise<void> => {
    const course = await createCourse(storage, { semesterId: String(semester['id']), name });
    await createSchedule(storage, { courseId: String(course['id']), dayOfWeek, periodStart: 1, periodEnd: 2, weeks });
  };
  await addLesson(COURSE, 1, Array.from({ length: 20 }, (_, index) => index + 1));
  await addLesson(OTHER_WEEK_COURSE, 2, [1, 2, 20]);
  await writeSettings(storage, { viewDays: 7, showOtherWeeks: true });

  let readable = true;
  const restoreImage = installImageStub(() => readable);
  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
  const app = mount(<App />);
  const find = <T extends HTMLElement>(selector: string): T | null => app.container.querySelector<T>(selector);
  const field = (): HTMLElement | null => find('[data-role="background-field"]');
  const buttons = (): string => [...(field()?.querySelectorAll('button') ?? [])].map((item) => (item.textContent ?? '').trim()).join('/');
  const slider = (): HTMLInputElement | null => find<HTMLInputElement>('[data-role="background-fade"]');
  const backdrop = (root: string): HTMLElement | null => find(`${root} [data-role="timetable-backdrop"]`);
  /** 图片地址与淡化层的不透明度 */
  const look = (root: string): string => {
    const element = backdrop(root);
    const veil = element?.firstElementChild;
    if (element === null || !(veil instanceof window.HTMLElement)) return '(无)';
    return `${element.style.backgroundImage.includes(IMAGE) ? '图片' : element.style.backgroundImage || '没有图片'} ${veil.style.opacity}`;
  };
  const PREVIEW = '[data-role="background-preview"]';
  const WEEK = 'section[aria-label="周视图"]';
  const lessonHolders = (): Array<HTMLElement | undefined> =>
    [COURSE, OTHER_WEEK_COURSE].map((name) => findLessonCard(app.container, name)?.holder);
  const goto = async (label: string): Promise<void> => {
    const nav = find('[data-role="bottom-nav"]');
    if (nav !== null) clickByText(nav, label);
    await flush(12);
  };
  const openField = async (): Promise<void> => {
    await goto('设置');
    await openSettingsGroup(app.container, '课表显示');
    await waitFor(() => field() !== null);
  };
  const choose = (): void => {
    const input = find<HTMLInputElement>('[data-role="background-file"]');
    if (input === null) return;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['x'], 'bg.png', { type: 'image/png' })] });
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const toasted = (text: string): Promise<boolean> =>
    waitFor(() => [...document.querySelectorAll('[data-sonner-toast]')].some((item) => (item.textContent ?? '').includes(text)));

  try {
    await waitFor(() => find('[data-role="bottom-nav"]') !== null, 80);
    // 开发版提示开着时会挡住页面，先关掉
    await waitFor(() => clickByText(document.body, updateDialogCopy.noticeDevContinue));
    await waitFor(() => document.querySelector('[role="dialog"]') === null);
    await waitFor(() => findLessonCard(app.container, COURSE) !== null);
    const plain = backdrop(WEEK) === null && lessonHolders().every((item) => item !== undefined && !item.classList.contains('bg-surface'));

    await openField();
    const emptyButtons = buttons();
    const emptyPreview = find(PREVIEW) === null && slider() === null;
    choose();
    await waitFor(() => find(PREVIEW) !== null);
    await flush(4);
    const saved = await readTimetableBackground(storage);
    check(
      '课表背景图：默认没有；选图后存下并显示预览，淡化默认 40%',
      plain &&
        emptyPreview &&
        emptyButtons === backgroundCopy.pick &&
        look(PREVIEW) === '图片 0.4' &&
        slider()?.value === '40' &&
        buttons() === `${backgroundCopy.replace}/${backgroundCopy.remove}` &&
        saved?.image === IMAGE &&
        saved.fade === 40,
      `原课表无图=${plain} 初始按钮=${emptyButtons} 预览=${look(PREVIEW)} 按钮=${buttons()} 已存淡化=${saved?.fade}`,
    );

    const input = slider();
    const range = `${input?.min}-${input?.max}`;
    if (input !== null) setInputValue(input, '70');
    await flush(4);
    const faded = (await readTimetableBackground(storage))?.fade;
    check(
      '课表背景图：淡化可调 0–90%，预览跟着变并存下',
      range === '0-90' && look(PREVIEW) === '图片 0.7' && slider()?.getAttribute('aria-valuetext') === backgroundCopy.fadeValue(70) && faded === 70,
      `范围=${range} 预览=${look(PREVIEW)} 读屏=${slider()?.getAttribute('aria-valuetext')} 已存=${faded}`,
    );

    await goto('课表');
    await waitFor(() => backdrop(WEEK) !== null);
    const shown = backdrop(WEEK);
    const covers = shown?.parentElement?.querySelector('[data-date]') != null && shown.closest('[data-date]') === null;
    const holders = lessonHolders();
    check(
      '课表背景图：周视图铺在各天的列下面，避开节次轴，课程卡片垫不透明底色',
      look(WEEK) === '图片 0.7' &&
        covers &&
        shown?.classList.contains('left-[var(--dt-axis)]') === true &&
        shown.classList.contains('pointer-events-none') &&
        shown.getAttribute('aria-hidden') === 'true' &&
        app.container.querySelectorAll('[data-role="timetable-backdrop"]').length === 1 &&
        holders.every((item) => item?.classList.contains('bg-surface') === true),
      `背景=${look(WEEK)} 在列下面=${covers} 卡片=${holders.map((item) => (item?.classList.contains('bg-surface') ? '有底色' : '无底色')).join('/')}`,
    );

    clickTab(app.container, '日');
    await waitFor(() => find('[aria-label="日视图"]') !== null);
    const dayPlain = find('[aria-label="日视图"]') !== null && find('[data-role="timetable-backdrop"]') === null;
    clickTab(app.container, '周');
    const weekAgain = await waitFor(() => look(WEEK) === '图片 0.7');
    check('课表背景图：只用在周视图，日视图不铺', dayPlain && weekAgain, `日视图无图=${dayPlain} 回到周视图=${weekAgain}`);

    await openField();
    await waitFor(() => find(PREVIEW) !== null);
    readable = false;
    choose();
    const refused = await toasted(importImageCopy.unreadable);
    await flush(4);
    const kept = await readTimetableBackground(storage);
    check(
      '课表背景图：图片无法打开时提示原因，原来的背景图不变',
      refused && look(PREVIEW) === '图片 0.7' && kept?.image === IMAGE && kept.fade === 70,
      `提示=${refused} 预览=${look(PREVIEW)} 已存=${kept === null ? '(无)' : kept.fade}`,
    );

    const root = field();
    if (root !== null) clickByText(root, backgroundCopy.remove);
    await waitFor(() => find(PREVIEW) === null);
    const removedButtons = buttons();
    const removed = (await readTimetableBackground(storage)) === null;
    await goto('课表');
    await waitFor(() => findLessonCard(app.container, COURSE) !== null);
    await flush(8);
    check(
      '课表背景图：移除后预览与周视图都不再显示',
      removed && removedButtons === backgroundCopy.pick && findLessonCard(app.container, COURSE) !== null && backdrop(WEEK) === null,
      `已删=${removed} 按钮=${removedButtons} 周视图=${look(WEEK)}`,
    );
  } finally {
    app.root.unmount();
    app.container.remove();
    setStorageOpenerForTests(null);
    restoreImage();
    toast.dismiss();
    await flush(4);
  }
}
