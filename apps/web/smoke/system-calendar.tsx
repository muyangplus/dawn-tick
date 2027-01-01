// 设置 → 时间与日程 →「写入手机系统日历」（安卓）的真实渲染用例，经 Capacitor 桥调用插件。
import { Capacitor } from '@capacitor/core';
import {
  createCourse,
  createSchedule,
  createSemester,
  DEFAULT_SETTINGS,
  MemoryStorage,
  validatedStorage,
} from '@dawn-tick/core';
import { fail } from '../src/copy/common.ts';
import { systemCalendarCopy as copy } from '../src/copy/system-calendar.ts';
import { toast, Toaster } from '../src/components/ui/toaster.tsx';
import { PLUGIN_METHODS, PLUGIN_NAMES } from '../src/lib/plugins.ts';
import { readSystemCalendarState } from '../src/lib/system-calendar.ts';
import { TimeCard } from '../src/screens/settings/time-card.tsx';
import { flush, mount, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

interface Bridge {
  isNativePlatform: () => boolean;
  PluginHeaders?: Array<{ name: string; methods: Array<{ name: string; rtype: 'promise' }> }>;
  nativePromise?: (plugin: string, method: string, options?: { events?: unknown[] }) => Promise<unknown>;
}

/** 装成安卓原生壳，只实现 SystemCalendar；返回还原函数。 */
function installAndroid(handle: (method: string, options?: { events?: unknown[] }) => unknown): () => void {
  const bridge = Capacitor as unknown as Bridge;
  const { isNativePlatform, PluginHeaders, nativePromise } = bridge;
  const name = PLUGIN_NAMES.systemCalendar;
  bridge.isNativePlatform = () => true;
  bridge.PluginHeaders = [{ name, methods: PLUGIN_METHODS[name].map((method) => ({ name: method, rtype: 'promise' })) }];
  bridge.nativePromise = async (plugin, method, options) => {
    if (plugin !== name) throw new Error(`冒烟没有实现 ${plugin}.${method}`);
    return handle(method, options);
  };
  return () => {
    bridge.isNativePlatform = isNativePlatform;
    if (PluginHeaders === undefined) delete bridge.PluginHeaders;
    else bridge.PluginHeaders = PluginHeaders;
    if (nativePromise === undefined) delete bridge.nativePromise;
    else bridge.nativePromise = nativePromise;
  };
}

export async function runSystemCalendarCases(check: Check): Promise<void> {
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '系统日历',
    startDate: '2026-09-07',
    totalWeeks: 3,
    timeZone: 'Asia/Shanghai',
  });
  const semesterId = String(semester['id']);
  const course = await createCourse(storage, { semesterId, name: '高等数学' });
  await createSchedule(storage, { courseId: String(course['id']), dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: [1, 2, 3] });

  const show = (semesterOf: string | null) =>
    mount(
      <>
        <TimeCard onChanged={() => undefined} settings={DEFAULT_SETTINGS} onPatch={async () => {}} storage={storage} semesterId={semesterOf} />
        <Toaster mode="light" />
      </>,
    );
  const fieldIn = (container: HTMLElement): HTMLElement | null => container.querySelector<HTMLElement>('[data-role="system-calendar"]');

  const web = show(semesterId);
  await flush(6);
  check('写入系统日历：不是 Android 时不显示', fieldIn(web.container) === null && web.container.querySelector('[role="switch"]') !== null);
  web.root.unmount();
  web.container.remove();

  let granted = false;
  let answer = 'denied';
  const calls: string[] = [];
  let calendar: number | null = null;
  const restore = installAndroid((method, options) => {
    calls.push(method);
    if (method === 'requestAccess') granted = answer === 'granted';
    if (method === 'access' || method === 'requestAccess') return { state: granted ? 'granted' : answer };
    if (!granted) throw new Error(copy.noAccess);
    if (method === 'clear') {
      const removed = calendar !== null;
      calendar = null;
      return { removed };
    }
    calendar = options?.events?.length ?? -1;
    return { added: calendar, removed: 0 };
  });
  const view = show(semesterId);
  try {
    const control = (): HTMLElement | null =>
      fieldIn(view.container)?.querySelector<HTMLElement>(`[role="switch"][aria-label="${copy.label}"]`) ?? null;
    const on = (): boolean => control()?.getAttribute('aria-checked') === 'true';
    const status = (): string => view.container.querySelector('[data-role="system-calendar-status"]')?.textContent ?? '';
    const toasted = (text: string): Promise<boolean> =>
      waitFor(() => [...document.querySelectorAll('[data-sonner-toast]')].some((item) => (item.textContent ?? '').includes(text)));

    await waitFor(() => control() !== null);
    const initiallyOff = control() !== null && !on() && status() === '';
    control()?.click();
    const refused = await toasted(fail(copy.enableWhat, copy.noAccess, copy.accessNext));
    await flush(4);
    check(
      '写入系统日历：拒绝权限时提示去系统设置，开关保持关闭，不写日历',
      initiallyOff && refused && !on() && status() === '' && calls.join() === 'requestAccess' && !(await readSystemCalendarState(storage)).enabled,
      `提示=${refused} 开关=${on()} 调用=${calls.join()}`,
    );

    answer = 'granted';
    calls.length = 0;
    control()?.click();
    const written = await toasted(copy.enabled(3));
    await waitFor(on);
    check(
      '写入系统日历：允许后写入，开关打开并显示条数',
      written && on() && calendar === 3 && status().includes('共 3 条') && calls.join() === 'requestAccess,replaceAll',
      `提示=${written} 状态=${status() || '(无)'} 调用=${calls.join()}`,
    );

    calls.length = 0;
    control()?.click();
    const removed = await toasted(copy.disabled);
    await waitFor(() => !on());
    check(
      '写入系统日历：关闭后删除日历，状态行收起',
      removed && !on() && calendar === null && status() === '' && calls.join() === 'access,clear' && !(await readSystemCalendarState(storage)).enabled,
      `提示=${removed} 日历=${calendar ?? '(无)'} 调用=${calls.join()}`,
    );
  } finally {
    view.root.unmount();
    view.container.remove();
    restore();
    toast.dismiss();
    await flush(4);
  }
}
