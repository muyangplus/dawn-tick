// 提醒相关的检查：课程与待办的多次提醒、上课静音与进度、每晚预告。
import { useState } from 'react';
import {
  activeSemester,
  addDays,
  createCourse,
  createEvent,
  createSchedule,
  createSemester,
  deleteCourse,
  DEFAULT_SETTINGS,
  MemoryStorage,
  setReminders,
  validatedStorage,
  readSettings,
  writeSettings,
  type AppSettings,
  type EventRow,
  type ReminderRow,
  type StoreName,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { courseReminderCopy } from '../src/copy/home-reminder.ts';
import { remindersCopy } from '../src/copy/settings-reminders.ts';
import { classSessionCopy } from '../src/copy/class-session.ts';
import { PLUGIN_METHODS, PLUGIN_NAMES, type ClassSessionPayload } from '../src/lib/plugins.ts';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { Toaster } from '../src/components/ui/toaster.tsx';
import { TodoForm } from '../src/screens/todo-form.tsx';
import { RemindersCard } from '../src/screens/settings/reminders-card.tsx';
import { notifyStateOf } from '../src/notify-state.ts';
import { toast } from '../src/lib/toast.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import {
  clickByLabel,
  clickByText,
  findLessonCard,
  flush,
  mount,
  setInputValue,
  tapLessonCard,
  USER_ID,
  waitFor,
} from './kit.tsx';
import { seedForApp } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;


/** 库里某类对象现存提醒的提前分钟，由近到远。 */
export async function savedAdvances(targetType: ReminderRow['target_type']): Promise<number[]> {
  const storage = await openIndexedDbStorage();
  return (await storage.collection<ReminderRow>('reminders').getAll())
    .filter((row) => row.deleted_at === null && row.target_type === targetType)
    .map((row) => row.advance_minutes)
    .sort((left, right) => left - right);
}

export async function waitForAsync(predicate: () => Promise<boolean>, rounds = 40): Promise<boolean> {
  for (let index = 0; index < rounds; index += 1) {
    if (await predicate()) return true;
    await flush(1);
  }
  return predicate();
}

/** 一组多选按钮里按下的那几个的文字。 */
function pressedIn(role: string): string[] {
  return [...document.querySelectorAll(`[data-role="${role}"] button[aria-pressed="true"]`)].map((item) =>
    (item.textContent ?? '').trim(),
  );
}

function clickIn(selector: string, label: string): boolean {
  const root = document.querySelector<HTMLElement>(selector);
  return root !== null && clickByText(root, label);
}

/** 课程详情已打开且关掉了全局配置：多选、「添加」与直接保存。 */
export async function courseReminderCases(check: Check): Promise<void> {
  const section = '[data-role="reminder-section"]';
  const minutes = (value: number): string => courseReminderCopy.presetButton(value);
  const pressed = (): string => pressedIn('course-advances').join('、');
  const typeMinutes = async (value: string): Promise<void> => {
    const input = document.querySelector<HTMLInputElement>('#advance-minutes');
    if (input !== null) setInputValue(input, value);
    await flush(2);
  };
  const labels = (values: number[]): string => values.map(minutes).join('、');

  clickIn(section, minutes(5));
  await flush(2);
  check('课程提醒可多选提前时间', pressed() === labels([5, 20]), pressed());

  await typeMinutes('45');
  clickIn(section, courseReminderCopy.addButton);
  await flush(2);
  const emptied = document.querySelector<HTMLInputElement>('#advance-minutes')?.value === '';
  check('课程提醒：「添加」把填的分钟数加进已选并清空输入框', emptied && pressed() === labels([5, 20, 45]), pressed());

  await typeMinutes('60');
  clickIn(section, courseReminderCopy.saveButton);
  const saved = await waitForAsync(async () => (await savedAdvances('course')).join() === '5,20,45,60');
  await flush(8);
  check(
    '课程提醒：填了分钟数没点「添加」，保存时也算进去',
    saved && pressed() === labels([5, 20, 45, 60]),
    `库=${(await savedAdvances('course')).join('、')} 界面=${pressed()}`,
  );

  clickIn(section, minutes(10));
  await flush(2);
  const rest = [...document.querySelectorAll<HTMLButtonElement>('[data-role="course-advances"] button[aria-pressed="false"]')];
  check(
    '课程提醒选满 5 次后其余不可选',
    pressedIn('course-advances').length === 5 && rest.length > 0 && rest.every((item) => item.disabled),
    `已选=${pressed()} 未选=${rest.length}`,
  );
}

/** 「加待办」已打开：提前提醒多选与计数。 */
export async function todoAdvanceCases(check: Check): Promise<void> {
  const { same, half, day } = todoFormCopy.advance;
  const group = '[data-role="todo-advances"]';
  const hint = (count: number): boolean =>
    (document.querySelector('[data-role="todo-form"]')?.textContent ?? '').includes(todoFormCopy.advanceHint(count));
  const initial = pressedIn('todo-advances').join('、');
  clickIn(group, day);
  await flush(2);
  clickIn(group, same);
  await flush(2);
  const picked = pressedIn('todo-advances').join('、');
  check(
    '待办提前提醒可多选，写明共几次',
    initial === half && picked === [same, half, day].join('、') && hint(3),
    `默认=${initial} 已选=${picked}`,
  );
  for (const label of [same, half, day]) {
    clickIn(group, label);
    await flush(2);
  }
  check('待办提前提醒全部取消后为不提醒', pressedIn('todo-advances').length === 0 && hint(0), pressedIn('todo-advances').join('、'));
}

/** 编辑待办：原提醒读完前不能点选；没改时保存不动提醒，改了整体写回。 */
async function todoAdvanceLoadingCase(check: Check): Promise<void> {
  const inner = validatedStorage(new MemoryStorage());
  const semester = await createSemester(inner, {
    userId: USER_ID,
    name: '测试学期',
    startDate: '2026-09-07',
    totalWeeks: 16,
    timeZone: 'Asia/Shanghai',
  });
  const event = (await createEvent(inner, {
    userId: USER_ID,
    semesterId: String(semester['id']),
    type: 'temp',
    title: '交材料',
    onDate: '2026-10-20',
    startAt: Date.parse('2026-10-20T09:00:00+08:00'),
  })) as unknown as EventRow;
  await setReminders(inner, { userId: USER_ID, targetType: 'event', targetId: event.id, advances: [30, 1440] });
  const advances = async (): Promise<string> =>
    (await inner.collection<ReminderRow>('reminders').getAll())
      .filter((row) => row.deleted_at === null)
      .map((row) => row.advance_minutes)
      .sort((left, right) => left - right)
      .join('、');

  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const storage = new Proxy(inner, {
    get(target, prop) {
      if (prop !== 'collection') {
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (name: StoreName) => {
        const collection = target.collection<Record<string, unknown>>(name);
        if (name !== 'reminders') return collection;
        return new Proxy(collection, {
          get(base, key) {
            if (key === 'getAll') return async () => (await gate, base.getAll());
            const value: unknown = Reflect.get(base, key, base);
            return typeof value === 'function' ? value.bind(base) : value;
          },
        });
      };
    },
  });
  const view = mount(
    <TodoForm
      open
      onOpenChange={() => {}}
      storage={storage}
      userId={USER_ID}
      semesterId={String(semester['id'])}
      timeZone="Asia/Shanghai"
      editing={event}
      onCreated={() => {}}
    />,
  );
  await flush(6);
  const buttons = (): HTMLButtonElement[] => [
    ...document.querySelectorAll<HTMLButtonElement>('[data-role="todo-advances"] button'),
  ];
  const formText = (): string => document.querySelector('[data-role="todo-form"]')?.textContent ?? '';
  const locked = buttons().length > 0 && buttons().every((item) => item.disabled) && formText().includes(todoFormCopy.advanceLoading);
  release();
  const { half, day, week } = todoFormCopy.advance;
  const loaded = await waitFor(() => pressedIn('todo-advances').join() === [half, day].join());
  check(
    '编辑待办：读完原提醒前不能点选，读完后回填各次',
    locked && loaded && buttons().every((item) => !item.disabled) && !formText().includes(todoFormCopy.advanceLoading),
    `读取中锁定=${locked} 回填=${pressedIn('todo-advances').join('、')}`,
  );
  clickIn('[data-role="todo-advances"]', week);
  await flush(2);
  clickByText(document.body, todoFormCopy.saveButton);
  await waitForAsync(async () => (await advances()) === '30、1440、10080');
  check('编辑待办：加选一次后保存，原来几次都还在', (await advances()) === '30、1440、10080', await advances());
  view.root.unmount();
  toast.dismiss();
  await flush(4);
}

/** 上课静音与进度：提醒卡的分区只在安卓显示；课程详情按课程关闭，改动同步给原生侧。 */
async function classModeCases(check: Check): Promise<void> {
  const patches: Array<Partial<AppSettings>> = [];
  function Card() {
    const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
    return (
      <RemindersCard
        settings={settings}
        onPatch={async (patch) => {
          patches.push(patch);
          setSettings((previous) => ({ ...previous, ...patch }));
        }}
        reminders={{ upcoming: [], permission: 'granted', request: async () => {} }}
        notify={{ status: null, view: notifyStateOf(null), abnormal: false, act: async () => {} }}
      />
    );
  }
  const switchOf = (role: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-role="${role}"]`);
  const checkedOf = (role: string): string | null => switchOf(role)?.getAttribute('aria-checked') ?? null;
  const accessText = (): string => (document.querySelector('[data-role="dnd-access-status"]')?.textContent ?? '').trim();
  const accessButton = (): HTMLElement | null =>
    document.querySelector<HTMLElement>(`button[aria-label="${classSessionCopy.accessAria}"]`);
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown; Capacitor?: unknown };
  // @capacitor/core 载入时挂上的对象，其他用例还要用，用完放回
  const capacitor = scope.Capacitor;

  scope.__TAURI_INTERNALS__ = { invoke: async () => undefined, transformCallback: () => 0 };
  try {
    const desktop = mount(<Card />);
    await flush(4);
    const text = desktop.container.textContent ?? '';
    check(
      'Windows 提醒设置不显示上课静音与进度',
      text.includes(remindersCopy.nightlySwitch) && !text.includes(classSessionCopy.muteLabel) && !text.includes(classSessionCopy.progressLabel),
      '',
    );
    desktop.root.unmount();
  } finally {
    delete scope.__TAURI_INTERNALS__;
  }
  await flush(2);

  /** 原生侧的状态与收到的调用 */
  const native = { granted: false, opened: true, opens: 0, syncFails: false, synced: [] as ClassSessionPayload[][] };
  const installAndroid = (): void => {
    // 忽略写入，才能一直是安卓（同每晚预告的用例）
    scope.Capacitor = Object.defineProperty({}, 'isNativePlatform', { get: () => () => true, set: () => {} });
  };
  installAndroid();
  const core = (await import('@capacitor/core')).Capacitor as unknown as Record<string, unknown>;
  const previousCore = { PluginHeaders: core['PluginHeaders'], nativePromise: core['nativePromise'] };
  // 插件头在首次注册时读取，之后不再更新：上课静音与系统日历的一次备齐
  core['PluginHeaders'] = [PLUGIN_NAMES.classSession, PLUGIN_NAMES.systemCalendar].map((name) => ({
    name,
    methods: PLUGIN_METHODS[name].map((method) => ({ name: method, rtype: 'promise' })),
  }));
  core['nativePromise'] = async (_plugin: string, method: string, options: { sessions: ClassSessionPayload[] }) => {
    if (method === 'policyAccess') return { granted: native.granted };
    if (method === 'openPolicySettings') {
      native.opens += 1;
      return { opened: native.opened };
    }
    native.synced.push(options.sessions);
    if (native.syncFails) throw new Error('原生侧忙');
    return undefined;
  };
  const comeBack = (): boolean => document.dispatchEvent(new window.Event('visibilitychange'));

  try {
    const view = mount(
      <>
        <Card />
        <Toaster mode="light" />
      </>,
    );
    await flush(8);
    check(
      'Android 提醒设置：上课静音与进度默认关，不显示权限行',
      checkedOf('class-mute-switch') === 'false' && checkedOf('class-progress-switch') === 'false' && accessText() === '',
      `静音=${checkedOf('class-mute-switch')} 进度=${checkedOf('class-progress-switch')} 权限=${accessText() || '(无)'}`,
    );
    switchOf('class-mute-switch')?.click();
    const asked = await waitFor(() => native.opens === 1);
    check(
      'Android 提醒设置：没有勿扰权限时打开静音，写入设置、显示未允许并打开系统权限页',
      asked &&
        JSON.stringify(patches) === JSON.stringify([{ classMute: true }]) &&
        accessText().startsWith(classSessionCopy.accessLine(false)) &&
        accessButton() !== null,
      `打开=${native.opens} 写入=${JSON.stringify(patches)} 权限=${accessText()}`,
    );
    native.opened = false;
    accessButton()?.click();
    const failed = await waitFor(() => (document.body.textContent ?? '').includes(classSessionCopy.accessOpenFailed));
    check('Android 提醒设置：系统权限页无法打开时提示去哪里找', failed && native.opens === 2, `打开=${native.opens} 提示=${failed}`);
    toast.dismiss();
    native.opened = true;
    native.granted = true;
    comeBack();
    const granted = await waitFor(() => accessText() === classSessionCopy.accessLine(true));
    check('Android 提醒设置：从系统设置回来后显示已允许，收起按钮', granted && accessButton() === null, accessText());
    switchOf('class-mute-switch')?.click();
    await flush(4);
    const collapsed = checkedOf('class-mute-switch') === 'false' && accessText() === '';
    switchOf('class-mute-switch')?.click();
    await flush(8);
    switchOf('class-progress-switch')?.click();
    await flush(4);
    check(
      'Android 提醒设置：关掉静音收起权限行；已有权限时再打开不跳系统设置；进度单独开关',
      collapsed &&
        native.opens === 2 &&
        checkedOf('class-progress-switch') === 'true' &&
        JSON.stringify(patches.slice(1)) === JSON.stringify([{ classMute: false }, { classMute: true }, { classProgress: true }]),
      `收起=${collapsed} 打开=${native.opens} 写入=${JSON.stringify(patches)}`,
    );
    view.root.unmount();
  } finally {
    scope.Capacitor = capacitor;
  }
  await flush(4);

  // 课程详情：应用在浏览器存储上启动，载入后再换成安卓
  const store = validatedStorage(await openIndexedDbStorage());
  const before = await readSettings(store);
  const semester = await activeSemester(store, USER_ID);
  const course = await createCourse(store, { semesterId: String(semester?.['id']), name: '静音测试课' });
  // 今天、明天放假，第三天起才有课；用没被占用的第 9-10 节
  const lessonDate = addDays(new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10), 2);
  await createSchedule(store, {
    courseId: String(course['id']),
    dayOfWeek: new Date(`${lessonDate}T00:00:00Z`).getUTCDay() || 7,
    periodStart: 9,
    periodEnd: 10,
    weeks: Array.from({ length: 20 }, (_, index) => index + 1),
  });
  const courseId = String(course['id']);
  await writeSettings(store, { classMute: true, classMuteExcluded: ['别的课'], classProgress: true, viewDays: 7 });
  const app = mount(<App />);
  try {
    await waitFor(() => findLessonCard(app.container, '静音测试课') !== null, 80);
    const openDetail = async (): Promise<boolean> => {
      await tapLessonCard(app.container, '静音测试课');
      return waitFor(() => document.querySelector('[data-role="reminder-section"]') !== null);
    };
    const closeDetail = async (): Promise<void> => {
      document.querySelector<HTMLElement>('[aria-label="关闭课程详情"]')?.click();
      await flush(8);
    };
    const webOpened = await openDetail();
    check('网页版课程详情不显示按课程静音，也不同步', webOpened && switchOf('course-mute-switch') === null && native.synced.length === 0, `详情=${webOpened}`);
    await closeDetail();

    installAndroid();
    const opened = await openDetail();
    check('Android 课程详情：开启静音后显示本课程开关，默认开', opened && checkedOf('course-mute-switch') === 'true', `详情=${opened} 开关=${checkedOf('course-mute-switch')}`);
    const mutesOf = (): boolean[] => [
      ...new Set((native.synced.at(-1) ?? []).filter((item) => item.title === '静音测试课').map((item) => item.mute)),
    ];
    switchOf('course-mute-switch')?.click();
    await waitFor(() => native.synced.length === 1);
    const excluded = (await readSettings(store)).classMuteExcluded;
    check(
      'Android 课程详情：关掉后记进名单，同步的课次不静音、仍有进度',
      checkedOf('course-mute-switch') === 'false' &&
        JSON.stringify(excluded) === JSON.stringify(['别的课', courseId]) &&
        JSON.stringify(mutesOf()) === '[false]' &&
        (native.synced.at(-1) ?? []).every((item) => item.notify),
      `名单=${JSON.stringify(excluded)} 静音=${JSON.stringify(mutesOf())} 同步=${native.synced.length}`,
    );
    switchOf('course-mute-switch')?.click();
    await waitFor(() => native.synced.length === 2);
    const restored = (await readSettings(store)).classMuteExcluded;
    check(
      'Android 课程详情：再打开后移出名单，别的课不受影响',
      checkedOf('course-mute-switch') === 'true' && JSON.stringify(restored) === JSON.stringify(['别的课']) && JSON.stringify(mutesOf()) === '[true]',
      `名单=${JSON.stringify(restored)} 静音=${JSON.stringify(mutesOf())}`,
    );
    await closeDetail();

    // 翻页会重新载入数据，课次内容不变
    const flip = async (label: string): Promise<boolean> => {
      const clicked = clickByLabel(app.container, label);
      await flush(24);
      return clicked;
    };
    const flipped = await flip('下一屏');
    check('Android：数据重新载入但课次没变时不重复同步', flipped && native.synced.length === 2, `翻页=${flipped} 同步=${native.synced.length}`);
    await flip('上一屏');
    native.syncFails = true;
    await openDetail();
    switchOf('course-mute-switch')?.click();
    await waitFor(() => native.synced.length > 2);
    await closeDetail();
    const attempts = native.synced.length;
    native.syncFails = false;
    await flip('下一屏');
    await waitFor(() => native.synced.length > attempts);
    await flip('上一屏');
    check(
      'Android：同步失败后，下次数据变化时用同样的课次重试，成功后不再重复',
      attempts > 2 &&
        native.synced.length === attempts + 1 &&
        JSON.stringify(native.synced.at(-1)) === JSON.stringify(native.synced[2]) &&
        JSON.stringify(mutesOf()) === '[false]',
      `失败=${attempts - 2} 同步=${native.synced.length} 静音=${JSON.stringify(mutesOf())}`,
    );
  } finally {
    app.root.unmount();
    scope.Capacitor = capacitor;
    Object.assign(core, previousCore);
    await deleteCourse(store, courseId);
    await writeSettings(store, {
      classMute: before.classMute,
      classMuteExcluded: before.classMuteExcluded,
      classProgress: before.classProgress,
      viewDays: before.viewDays,
    });
    toast.dismiss();
    await flush(4);
  }
}

/** 每晚预告只在安卓与 Windows 显示：单独挂提醒卡，换平台看。 */
async function nightlyPreviewCases(check: Check): Promise<void> {
  const patches: Array<Partial<AppSettings>> = [];
  function Card() {
    const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
    return (
      <RemindersCard
        settings={settings}
        onPatch={async (patch) => {
          patches.push(patch);
          setSettings((previous) => ({ ...previous, ...patch }));
        }}
        reminders={{ upcoming: [], permission: 'granted', request: async () => {} }}
        notify={{ status: null, view: notifyStateOf(null), abnormal: false, act: async () => {} }}
      />
    );
  }
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown; Capacitor?: unknown };
  // @capacitor/core 载入时挂上的对象，其他用例还要用，用完放回
  const capacitor = scope.Capacitor;
  const platforms = [
    {
      name: 'Windows',
      note: remindersCopy.nightlyDescriptionDesktop,
      install: () => {
        scope.__TAURI_INTERNALS__ = { invoke: async () => undefined, transformCallback: () => 0 };
      },
      clear: () => {
        delete scope.__TAURI_INTERNALS__;
      },
    },
    {
      name: 'Android',
      note: remindersCopy.nightlyDescription,
      install: () => {
        // @capacitor/core 载入时会沿用这个对象并改写方法，忽略写入才能一直是安卓
        scope.Capacitor = Object.defineProperty({}, 'isNativePlatform', { get: () => () => true, set: () => {} });
      },
      clear: () => {
        scope.Capacitor = capacitor;
      },
    },
  ];
  for (const { name, note, install, clear } of platforms) {
    patches.length = 0;
    install();
    try {
      const view = mount(<Card />);
      await flush(4);
      const toggle = (): HTMLElement | null =>
        view.container.querySelector<HTMLElement>(`[role="switch"][aria-label="${remindersCopy.nightlySwitch}"]`);
      const time = (): HTMLInputElement | null =>
        view.container.querySelector<HTMLInputElement>(`input[aria-label="${remindersCopy.nightlyTimeLabel}"]`);
      const alarm = (): HTMLElement | null =>
        view.container.querySelector<HTMLElement>(`[role="switch"][aria-label="${remindersCopy.alarmSwitch}"]`);
      const lead = (): HTMLInputElement | null =>
        view.container.querySelector<HTMLInputElement>(`input[aria-label="${remindersCopy.alarmLeadLabel}"]`);
      const off = toggle()?.getAttribute('aria-checked') === 'false' && time() === null;
      const alarmBefore = alarm() !== null;
      const described = (view.container.textContent ?? '').includes(note);
      toggle()?.click();
      await flush(4);
      const initial = time()?.value ?? '(无)';
      const input = time();
      if (input !== null) setInputValue(input, '22:15');
      await flush(2);
      if (input !== null) setInputValue(input, '');
      await flush(2);
      check(
        `${name} 提醒设置：每晚预告默认关，打开后可改时间，清空不写`,
        off &&
          described &&
          initial === '21:00' &&
          JSON.stringify(patches) === JSON.stringify([{ nightlyPreview: true }, { nightlyPreviewTime: '22:15' }]),
        `默认关=${off} 说明=${described} 初始=${initial} 写入=${JSON.stringify(patches)}`,
      );
      const alarmAfter = alarm() !== null;
      check(
        `${name} 提醒设置：「设闹钟」开关${name === 'Android' ? '开启预告后才出现' : '不出现'}`,
        !alarmBefore && alarmAfter === (name === 'Android'),
        `开启前=${alarmBefore} 开启后=${alarmAfter}`,
      );
      if (name === 'Android') {
        const leadBefore = lead() !== null;
        alarm()?.click();
        await flush(4);
        check(
          'Android 提醒设置：打开「设闹钟」后可改提前分钟，默认 60',
          !leadBefore && lead()?.value === '60' && patches.at(-1)?.nightlyAlarm === true,
          `打开前=${leadBefore} 初始=${lead()?.value ?? '(无)'}`,
        );
      }
      toggle()?.click();
      await flush(4);
      check(`${name} 提醒设置：关掉每晚预告后收起「设闹钟」`, alarm() === null && lead() === null, '');
      check(`${name} 提醒设置：关掉每晚预告后收起时间`, time() === null && patches.at(-1)?.nightlyPreview === false, '');
      view.root.unmount();
    } finally {
      clear();
    }
    await flush(2);
  }
}

/** 从提醒设置与课程详情进入的几组。 */
export async function runReminderSettingsCases(check: Check): Promise<void> {
  await seedForApp();
  await todoAdvanceLoadingCase(check);
  await classModeCases(check);
  await nightlyPreviewCases(check);
}
