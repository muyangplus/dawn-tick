// 界面风格切换与日视图顶部大卡片：用独立的库，不影响其他用例。
import { createCourse, createSchedule, createSemester, readSettings, UI_STYLE_LABEL, validatedStorage, writeSettings } from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { todayCopy } from '../src/copy/home-today.ts';
import { appearanceCopy } from '../src/copy/settings-appearance.ts';
import { lessonCopy } from '../src/copy/timetable-lesson.ts';
import { toast } from '../src/components/ui/toaster.tsx';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { clickByText, clickTab, flush, mount, openSettingsGroup, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-ui-style';
/** 冒烟时钟停在 2026-10-18（周日）18:30：第 1-2 节已下课，第 9-10 节是下一节 */
const DAY_OF_WEEK = 7;
const FINISHED = '高等数学';
const NEXT = '晚间实验';

export async function runUiStyleCases(check: Check): Promise<void> {
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '2026-2027 第一学期',
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: 'Asia/Shanghai',
  });
  for (const [name, periodStart] of [[FINISHED, 1], [NEXT, 9]] as const) {
    const course = await createCourse(storage, { semesterId: String(semester['id']), name });
    await createSchedule(storage, {
      courseId: String(course['id']),
      dayOfWeek: DAY_OF_WEEK,
      periodStart,
      periodEnd: periodStart + 1,
      weeks: Array.from({ length: 20 }, (_, index) => index + 1),
    });
  }
  // 默认隐藏周末，日视图会跳到周一
  await writeSettings(storage, { viewDays: 7, hideWeekends: false });

  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
  const app = mount(<App />);
  try {
    await waitFor(() => (app.container.textContent ?? '').includes(NEXT), 80);
    clickTab(app.container, '日');
    const heroOf = (): HTMLElement | null => app.container.querySelector<HTMLElement>('[data-role="today-next"]');
    await waitFor(() => heroOf() !== null);
    const hero = heroOf();
    const rows = [...app.container.querySelectorAll('[data-role="day-lesson"]')].map((item) => item.textContent ?? '');
    const region = app.container.querySelector(`[aria-label="${todayCopy.regionLabel}"]`)?.textContent ?? '';
    check(
      '日视图：下一节课在顶部大卡片，列表只列其余的课，节数仍按全天算',
      (hero?.textContent ?? '').includes(todayCopy.nextLabel) &&
        (hero?.textContent ?? '').includes(NEXT) &&
        rows.length === 1 &&
        (rows[0] ?? '').includes(FINISHED) &&
        region.includes(todayCopy.summaryInSemester(6, 2)),
      `大卡片=${hero?.textContent ?? '(无)'} 列表=${rows.join('|') || '(无)'}`,
    );

    const detail = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="reminder-section"]');
    const detailText = (): string => detail()?.closest('[role="dialog"]')?.textContent ?? '';
    const close = async (): Promise<boolean> => {
      document.querySelector<HTMLElement>(`[aria-label="${lessonCopy.closeAria}"]`)?.click();
      return waitFor(() => detail() === null);
    };
    hero?.click();
    const clicked = await waitFor(() => detailText().includes(NEXT));
    const clickText = detailText();
    const closed = await close();
    heroOf()?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const pressed = await waitFor(() => detailText().includes(NEXT));
    await close();
    check(
      '日视图：大卡片点按与回车都打开这节课的详情',
      hero?.getAttribute('role') === 'button' && hero.tabIndex === 0 && clicked && closed && pressed,
      `点按=${clicked} 关闭=${closed} 回车=${pressed} ${clickText.slice(0, 60)}`,
    );

    const root = document.documentElement;
    const nav = app.container.querySelector<HTMLElement>('[data-role="bottom-nav"]');
    if (nav !== null) clickByText(nav, '设置');
    await flush(8);
    const opened = await openSettingsGroup(app.container, '外观与动效');
    const pick = async (style: 'soft' | 'glass'): Promise<string> => {
      app.container.querySelector<HTMLElement>(`[aria-label="${appearanceCopy.uiStyleLabel}"]`)?.click();
      await flush(10);
      [...document.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((item) => (item.textContent ?? '').trim() === UI_STYLE_LABEL[style])
        ?.click();
      await waitFor(() => root.dataset['uiStyle'] === style);
      await flush(4);
      return `${root.dataset['uiStyle'] ?? '(无)'}:${(await readSettings(storage)).uiStyle}`;
    };
    const glow = (): string => root.style.getPropertyValue('--dt-glow-primary');
    const initial = root.dataset['uiStyle'] ?? '(无)';
    const softGlow = glow();
    const glass = await pick('glass');
    const glassGlow = glow();
    const soft = await pick('soft');
    check(
      '切换界面风格：根节点的 data-ui-style 与配色跟着变，写入设置，可切回',
      opened && initial === 'soft' && glass === 'glass:glass' && soft === 'soft:soft' && glassGlow !== softGlow && glow() === softGlow,
      `初始=${initial} 玻璃=${glass} ${glassGlow} 切回=${soft} ${glow()}`,
    );
  } finally {
    app.root.unmount();
    app.container.remove();
    setStorageOpenerForTests(null);
    toast.dismiss();
    await flush(4);
  }
}
