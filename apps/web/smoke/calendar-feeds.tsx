// 订阅日历：设置里添加、更新失败与取消，日程页只读显示；用独立的库，不影响其他用例。
import { Capacitor } from '@capacitor/core';
import {
  createEvent,
  createSemester,
  dateWallClockToEpoch,
  DEFAULT_SETTINGS,
  formatDate,
  validatedStorage,
  weekStart,
  writeSettings,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { ConfirmDialogHost } from '../src/components/ui/confirm-dialog.tsx';
import { toast, Toaster } from '../src/components/ui/toaster.tsx';
import { calendarFeedsCopy as copy } from '../src/copy/calendar-feeds.ts';
import { failureText } from '../src/lib/fail.ts';
import { scheduleCopy } from '../src/copy/home-schedule.ts';
import { timelineCopy } from '../src/copy/home-timeline.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { readCalendarFeeds } from '../src/lib/calendar-feeds.ts';
import { CALENDAR_FEEDS_META_KEY, TIME_ZONE_ALIGNED_META_KEY } from '../src/lib/meta-keys.ts';
import { TimeCard } from '../src/screens/settings/time-card.tsx';
import { clickByText, flush, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-calendar-feeds';
const TIME_ZONE = 'Asia/Shanghai';
const FEED_URL = 'https://cal.example.com/school.ics';
const FEED_NAME = '校历';
const TIMED = '社团招新';
const ALL_DAY = '运动会';
const TODO = '买文具';

const byRole = (role: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-role="${role}"]`);

/** 装成安卓，让设置里出现这一块；返回还原函数。 */
function installAndroid(): () => void {
  const bridge = Capacitor as unknown as { isNativePlatform: () => boolean };
  const { isNativePlatform } = bridge;
  bridge.isNativePlatform = () => true;
  return () => {
    bridge.isNativePlatform = isNativePlatform;
  };
}

/** 时区跟随设备（冒烟固定上海），设置里存的是纽约：没写时区的钟点按设备时区算。 */
async function deviceZoneCase(check: Check): Promise<void> {
  const storage = validatedStorage(await openIndexedDbStorage(`${DB_NAME}-zone`));
  const today = formatDate(Date.now(), TIME_ZONE);
  await createSemester(storage, { userId: USER_ID, name: '时区学期', startDate: weekStart(today), totalWeeks: 4, timeZone: TIME_ZONE });
  await storage.writeMeta(TIME_ZONE_ALIGNED_META_KEY, '1');
  const settings = await writeSettings(storage, { autoTimeZone: true, timeZone: 'America/New_York' });
  const expected = dateWallClockToEpoch(today, '21:00', TIME_ZONE);
  const startOf = async (): Promise<number | undefined> => (await readCalendarFeeds(storage))[0]?.entries[0]?.start;

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === FEED_URL
      ? new Response(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', `SUMMARY:${TIMED}`, `DTSTART:${today.replaceAll('-', '')}T210000`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'))
      : realFetch(input, init)) as typeof fetch;
  // 安卓壳启动时会申请通知权限，通知插件的网页实现只看 window 上有没有 Notification
  Object.defineProperty(window, 'Notification', { value: globalThis.Notification, configurable: true, writable: true });
  const restore = installAndroid();
  let view = mount(<TimeCard settings={settings} onPatch={async () => {}} storage={storage} semesterId={null} onChanged={() => {}} />);
  try {
    await waitFor(() => byRole('calendar-feeds') !== null);
    const root = byRole('calendar-feeds');
    const input = root?.querySelector<HTMLInputElement>(`input[aria-label="${copy.urlLabel}"]`);
    if (input != null) setInputValue(input, FEED_URL);
    await flush(2);
    if (root !== null) clickByText(root, copy.add);
    await waitFor(() => byRole('calendar-feed') !== null);
    const added = await startOf();
    check('订阅日历：时区跟随设备时，添加的条目按设备时区算钟点', added === expected, `${added ?? '(无)'} 应为 ${expected}`);
    view.root.unmount();
    view.container.remove();

    // 后台更新：清掉条目并标成到期，由页面回到前台触发
    const [feed] = await readCalendarFeeds(storage);
    await storage.writeMeta(CALENDAR_FEEDS_META_KEY, JSON.stringify([{ ...feed, checkedAt: 0, entries: [] }]));
    setStorageOpenerForTests(async () => storage);
    view = mount(<App />);
    await waitFor(() => view.container.querySelector('[data-role="view-root"]') !== null, 80);
    await flush(12);
    document.dispatchEvent(new window.Event('visibilitychange'));
    let refreshed: number | undefined;
    for (let round = 0; round < 40 && refreshed === undefined; round += 1) {
      await flush(2);
      refreshed = await startOf();
    }
    check('订阅日历：时区跟随设备时，后台更新的条目按设备时区算钟点', refreshed === expected, `${refreshed ?? '(无)'} 应为 ${expected}`);
  } finally {
    view.root.unmount();
    view.container.remove();
    setStorageOpenerForTests(null);
    restore();
    Reflect.deleteProperty(window, 'Notification');
    globalThis.fetch = realFetch;
    toast.dismiss();
    await flush(4);
  }
}

export async function runCalendarFeedCases(check: Check): Promise<void> {
  await deviceZoneCase(check);
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const today = formatDate(Date.now(), TIME_ZONE);
  const compact = today.replaceAll('-', '');
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '订阅学期',
    startDate: weekStart(today),
    totalWeeks: 4,
    timeZone: TIME_ZONE,
  });
  await createEvent(storage, { userId: USER_ID, semesterId: String(semester['id']), type: 'todo', title: TODO, onDate: today });
  const calendar = [
    'BEGIN:VCALENDAR',
    `X-WR-CALNAME:${FEED_NAME}`,
    'BEGIN:VEVENT',
    `SUMMARY:${TIMED}`,
    'LOCATION:操场',
    `DTSTART:${compact}T210000`,
    `DTEND:${compact}T220000`,
    'END:VEVENT',
    'BEGIN:VEVENT',
    `SUMMARY:${ALL_DAY}`,
    `DTSTART;VALUE=DATE:${compact}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const realFetch = globalThis.fetch;
  const requested: string[] = [];
  let online = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('https://cal.example.com/')) return realFetch(input, init);
    requested.push(url);
    return online ? new Response(calendar) : new Response('', { status: 404 });
  }) as typeof fetch;

  let changed = 0;
  const show = () =>
    mount(
      <>
        <TimeCard
          settings={DEFAULT_SETTINGS}
          onPatch={async () => {}}
          storage={storage}
          semesterId={null}
          onChanged={() => {
            changed += 1;
          }}
        />
        <Toaster mode="light" />
        <ConfirmDialogHost />
      </>,
    );
  const close = async (view: ReturnType<typeof mount>): Promise<void> => {
    view.root.unmount();
    view.container.remove();
    toast.dismiss();
    await flush(4);
  };
  const field = (): HTMLElement | null => byRole('calendar-feeds');
  const listed = (): string[] => [...(field()?.querySelectorAll('[data-role="calendar-feed"]') ?? [])].map((item) => item.textContent ?? '');
  const urlInput = (): HTMLInputElement | null => field()?.querySelector<HTMLInputElement>(`input[aria-label="${copy.urlLabel}"]`) ?? null;
  const toasted = (text: string): Promise<boolean> =>
    waitFor(() => [...document.querySelectorAll('[data-sonner-toast]')].some((item) => (item.textContent ?? '').includes(text)));
  const subscribe = async (url: string): Promise<void> => {
    const input = urlInput();
    if (input !== null) setInputValue(input, url);
    await flush(2);
    const root = field();
    if (root !== null) clickByText(root, copy.add);
  };

  const web = show();
  await flush(6);
  check('订阅日历：浏览器版不显示', field() === null && web.container.querySelector('[role="switch"]') !== null);
  await close(web);

  let restore = installAndroid();
  let view = show();
  try {
    await waitFor(() => field() !== null);
    await subscribe('webcal://cal.example.com/school.ics');
    const refused = await toasted(failureText(copy.addWhat, copy.notFound, copy.checkNext));
    await flush(4);
    check(
      '订阅日历：读不到时提示原因，不添加，填的地址还在',
      refused && listed().length === 0 && urlInput()?.value === 'webcal://cal.example.com/school.ics' && (await readCalendarFeeds(storage)).length === 0,
      `提示=${refused} 列表=${listed().length} 地址=${urlInput()?.value ?? '(无)'}`,
    );

    online = true;
    await subscribe('webcal://cal.example.com/school.ics');
    const added = await toasted(copy.added(FEED_NAME, 2));
    await waitFor(() => listed().length === 1);
    check(
      '订阅日历：webcal 换成 https 读取，列出名称与条数，清空地址并刷新日程',
      added && listed()[0]?.includes(FEED_NAME) === true && listed()[0]?.includes('共 2 条') === true && urlInput()?.value === '' && changed === 1 && requested.every((url) => url === FEED_URL),
      `提示=${added} 列表=${listed().join('|') || '(无)'} 刷新=${changed} 请求=${requested.join()}`,
    );

    online = false;
    const root = field();
    if (root !== null) clickByText(root, copy.refresh);
    const partly = await toasted(copy.refreshPartly(1));
    await waitFor(() => listed()[0]?.includes(copy.statusFailed(copy.notFound)) === true);
    check(
      '订阅日历：更新失败写明原因，原有条目保留',
      partly && listed()[0]?.includes(copy.statusFailed(copy.notFound)) === true && listed()[0]?.includes('共 2 条') === true,
      `提示=${partly} 列表=${listed().join('|') || '(无)'}`,
    );

    await close(view);
    restore();
    setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
    view = mount(<App />);
    const row = (title: string): HTMLElement | null =>
      [...view.container.querySelectorAll<HTMLElement>('[data-role="timeline-row"]')].find((item) => (item.textContent ?? '').includes(title)) ?? null;
    await waitFor(() => byRole('bottom-nav') !== null, 80);
    // 渠道提示会被当成打开的弹窗，先关掉
    await waitFor(
      () => clickByText(document.body, updateDialogCopy.noticeDevContinue) || clickByText(document.body, updateDialogCopy.noticeBetaContinue),
    );
    await waitFor(() => document.querySelector('[role="dialog"]') === null);
    const nav = byRole('bottom-nav');
    if (nav !== null) clickByText(nav, '日程');
    await waitFor(() => view.container.querySelector(`input[aria-label="${scheduleCopy.viewDateLabel}"]`) !== null);
    await waitFor(() => row(TIMED) !== null && row(ALL_DAY) !== null);
    const timed = row(TIMED)?.textContent ?? '';
    const allDay = row(ALL_DAY)?.textContent ?? '';
    check(
      '日程页显示订阅条目：标为「订阅」，写明钟点、地点与日历名称，全天的写「全天」',
      row(TIMED)?.dataset['nature'] === timelineCopy.nature.feed &&
        ['21:00', '22:00', '操场', FEED_NAME].every((text) => timed.includes(text)) &&
        allDay.includes(timelineCopy.allDay),
      `${timed || '(无)'} | ${allDay || '(无)'}`,
    );

    const nothingOpen = (): boolean => byRole('todo-form') === null && document.querySelector('[role="dialog"]') === null;
    row(TIMED)?.click();
    row(TIMED)?.querySelector<HTMLElement>('span')?.click();
    await flush(6);
    const readOnly = nothingOpen() && row(TIMED)?.querySelector('button, input') === null;
    byRole('timeline-select')?.click();
    await waitFor(() => byRole('timeline-batch') !== null);
    row(TIMED)?.click();
    await flush(4);
    check(
      '订阅条目点了不打开编辑，多选时没有勾选框也选不中',
      readOnly &&
        row(TODO)?.querySelector('[data-role="pick-tap"]') != null &&
        row(TIMED) !== null &&
        row(TIMED)?.querySelector('[data-role="pick-tap"]') === null &&
        byRole('timeline-batch-count')?.textContent === timelineCopy.selected(0) &&
        nothingOpen(),
      `只读=${readOnly} ${byRole('timeline-batch-count')?.textContent ?? '(无)'}`,
    );
    await close(view);
    setStorageOpenerForTests(null);

    restore = installAndroid();
    view = show();
    await waitFor(() => listed().length === 1);
    field()?.querySelector<HTMLElement>(`button[aria-label="${copy.remove(FEED_NAME)}"]`)?.click();
    await waitFor(() => byRole('confirm-action') !== null);
    const asked = (byRole('confirm-action')?.closest('[role="dialog"]')?.textContent ?? '').includes(copy.removeDescription(FEED_NAME));
    byRole('confirm-action')?.click();
    const removed = await waitFor(() => field() !== null && listed().length === 0);
    check(
      '订阅日历：确认后取消订阅，地址与条目都删掉',
      asked && removed && (await readCalendarFeeds(storage)).length === 0,
      `确认=${asked} 删除=${removed}`,
    );
  } finally {
    await close(view);
    restore();
    setStorageOpenerForTests(null);
    globalThis.fetch = realFetch;
  }
}
