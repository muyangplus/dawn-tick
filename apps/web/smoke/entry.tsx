import { useState } from 'react';
import {
  activeSemester,
  addDays,
  BUILTIN_PRESET_VERSION,
  BUILTIN_TIMETABLES,
  builtinHolidays,
  createCourse,
  createEvent,
  createSchedule,
  createSemester,
  deleteCourse,
  DEFAULT_SETTINGS,
  DEFAULT_TIMETABLE_ID,
  effectivePresetVersion,
  findTimetable,
  fromBase64Utf8,
  listTimeSlots,
  maskToWeeks,
  MemoryStorage,
  setPresetOverride,
  setReminders,
  toBase64Utf8,
  updateSemester,
  validatedStorage,
  WEEKDAY_LABELS,
  weekStart,
  WIDGET_VARIANT_LABEL,
  WIDGET_VARIANTS,
  readSettings,
  writeSettings,
  type AiChatMessage,
  type AiChatReply,
  type AiChatRequest,
  type AiClient,
  type AppSettings,
  type CourseRow,
  type CourseScheduleRow,
  type EventRow,
  type ReminderRow,
  type SemesterRow,
  type StoreName,
  resetReadCacheForTests,
} from '@dawn-tick/core';
import { App, LOADING_SLOW_MS, LoadingScreen } from '../src/App.tsx';
import type { AppData } from '../src/data.ts';
import { SemesterStatsCard } from '../src/screens/cards/semester-stats-card.tsx';
import { RELEASES_URL } from '../src/components/app-dialogs.tsx';
import { announcePendingUpdate, closeUpdatePrompt, requestUpdatePrompt, unignoreUpdateVersion } from '../src/components/update-prompt.ts';
import { checkForUpdate, type UpdateManifest, type UpdateStatus } from '../src/update.ts';
import { sha256Hex, type UpdateDownloadHost, planUpdateDownload } from '../src/lib/update-download.ts';
import { setWindowsInstallKindForTests } from '../src/lib/update-install.ts';
import { dismissUpdateTask, setUpdateHostFactoryForTests, startBackgroundUpdate, updateTaskSnapshot } from '../src/lib/update-task.ts';
import { setAndroidAbiForTests, preferredAndroidAbi } from '../src/lib/android-abi.ts';
import { lineListSnapshot, resetLineList } from '../src/lib/download-line-store.ts';
import { githubMirrorsOf } from '../src/lib/download-lines.ts';
import { resetLineSpeeds } from '../src/lib/line-speed.ts';
import { appUpdateCopy } from '../src/copy/app-update.ts';
import { appVersion, CHANNEL, CHANNEL_LABEL, featureVisible } from '../src/channel.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { countdownCopy } from '../src/copy/home-countdown.ts';
import { timelineCopy } from '../src/copy/home-timeline.ts';
import { onboardingCopy } from '../src/copy/onboarding.ts';
import { transferCopy } from '../src/copy/backup-transfer.ts';
import { helpCopy } from '../src/copy/help.ts';
import { importImageCopy } from '../src/copy/import-image.ts';
import { HELP_CATEGORIES, HELP_ENTRY_COUNT, findHelpEntry } from '../src/help/help-content.ts';
import { appRecoveryCopy } from '../src/copy/app-recovery.ts';
import { lanSyncCopy } from '../src/copy/sync-lan.ts';
import { lanSyncPanelCopy } from '../src/copy/sync-lan-panel.ts';
import { updateTaskCopy } from '../src/copy/update-task.ts';
import { adjustCopy } from '../src/copy/timetable-adjust.ts';
import { courseFormCopy } from '../src/copy/timetable-course-form.ts';
import { updateSettingsCopy } from '../src/copy/update-settings.ts';
import { weekCopy } from '../src/copy/timetable-week.ts';
import { semestersCopy } from '../src/copy/settings-semesters.ts';
import { formatLogTimestamp } from '../src/log.ts';
import { isEncryptedBackup } from '../src/lib/backup-crypto.ts';
import { setSecretStoreForTests } from '../src/lib/credentials.ts';
import { setAiClientForTests } from '../src/lib/ai.ts';
import { setMcpClientFactoryForTests } from '../src/mcp/connections.ts';
import { loadServers } from '../src/mcp/servers.ts';
import { mcpCopy } from '../src/copy/mcp.ts';
import { courseReminderCopy } from '../src/copy/home-reminder.ts';
import { remindersCopy } from '../src/copy/settings-reminders.ts';
import { classSessionCopy } from '../src/copy/class-session.ts';
import { PLUGIN_METHODS, PLUGIN_NAMES, type ClassSessionPayload } from '../src/lib/plugins.ts';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { settingsPageCopy } from '../src/copy/settings-page.ts';
import { appShellCopy } from '../src/copy/app-shell.ts';
import { assistantPanelCopy } from '../src/copy/assistant.ts';
import { loadConversation, loadIndex } from '../src/assistant/chat-store.ts';
import { listSnapshots } from '../src/backup.ts';
import { aiCopy } from '../src/copy/settings-ai.ts';
import { addMenuCopy } from '../src/copy/home-add-menu.ts';
import { ImportFlow } from '../src/screens/import/import-flow-view.tsx';
import { MiniShell } from '../src/mini/shell.tsx';
import { ExamWidgetBody } from '../src/mini/exam.tsx';
import { AppSidebar, DESKTOP_NAV } from '../src/components/nav.tsx';
import { PAGE_SHORTCUTS, pageShortcut, shortcutGroups } from '../src/lib/shortcuts.ts';
import { shortcutsCopy } from '../src/copy/shortcuts.ts';
import { appDiagnosticsCopy } from '../src/copy/app-diagnostics.ts';
import { diagnosticsInfoCopy } from '../src/copy/diagnostics-info.ts';
import { shouldShowTomorrow, tomorrowPreviewLessons } from '../src/mini/tomorrow.ts';
import { toastSaved } from '../src/screens/settings/file-export.ts';
import { Toaster } from '../src/components/ui/toaster.tsx';
import { BUSY_TIMEOUT_MS, busySnapshot, runBusy } from '../src/lib/busy.ts';
import { TodoForm } from '../src/screens/todo-form.tsx';
import { RemindersCard } from '../src/screens/settings/reminders-card.tsx';
import { notifyStateOf } from '../src/notify-state.ts';
import { AiCard } from '../src/screens/settings/ai-card.tsx';
import { installBackHandlers } from '../src/lib/back-dispatch.ts';
import { AiEventDialog } from '../src/screens/todo-form/ai-event-dialog.tsx';
import { uiCopy } from '../src/copy/ui.ts';
import { toast } from '../src/lib/toast.ts';
import { clearPendingRestart, pendingRestartSources } from '../src/pending-restart.ts';
import { MOBILE_WIDGETS, hasMobileWidgets, pinWidget } from '../src/widget-pin.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { markStorageFallback } from '../src/db/fallback.ts';
import { isCorruptLocked, reportCorrupt, resetCorruptGuardForTests } from '../src/db/corrupt-guard.ts';
import { DatabaseCorruptDialog } from '../src/components/database-corrupt-dialog.tsx';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { LAN_PAIRINGS_META_KEY } from '../src/lib/meta-keys.ts';
import { setLanDiscoveryScannerForTests } from '../src/lan-sync-discovery.ts';
import { formatPairPayload } from '../src/lan-pair-payload.ts';
import { setPairScannerForTests } from '../src/lan-pair-scan.ts';
import { LanSyncBlock } from '../src/screens/settings/lan-sync-block.tsx';
import { LanSyncServerPanel } from '../src/screens/settings/lan-sync-server-panel.tsx';
import {
  defaultLanNetwork,
  formatLanNetworkLine,
  readLanNetworks,
  readStoredLanHost,
  resolveLanHost,
  saveStoredLanHost,
  setLanNetworkListerForTests,
  sortLanNetworks,
  type LanHostStorage,
  type LanNetwork,
} from '../src/lan-sync-network.ts';
import {
  ACTION_LABEL,
  isReminderSuppressed,
  planReminderAction,
  reminderActionIds,
  takeDue,
} from '../src/lib/reminder-actions.ts';
import { formatPeriodRange } from '../src/lib/format.ts';
import {
  PRESET_CONTENT_META_KEY,
  PRESET_SNAPSHOT_META_KEY,
  PRESET_SNAPSHOT_URL,
  PRESET_VERSION_URL,
  presetIndexFromSnapshot,
} from '../src/preset-update.ts';
import {
  blurInput,
  CACHE_TIMETABLE_ID,
  CACHE_TIMETABLE_NAME,
  clickByLabel,
  clickByText,
  clickByTextStart,
  clickContentBack,
  clickGridCell,
  clickLessonCard,
  clickMenu,
  clickTab,
  dragEmptySlot,
  dragLesson,
  fakePresetContent,
  fakePresetSnapshot,
  findLessonCard,
  flush,
  hasLabel,
  installCanvas2dStub,
  installLanDesktop,
  mount,
  activeSettingsGroup,
  openAddAction,
  openImportFromAdd,
  openSettingsPage,
  openSettingsGroup,
  PAGE_MIXED_DUPLICATE_SAMPLE,
  PAGE_NO_DUPLICATE_SAMPLE,
  PAGE_SAMPLE,
  PAGE_WEEKDAY_SAMPLE,
  pointerEvent,
  presetJsonResponse,
  pressEnter,
  quickDragLesson,
  seed,
  setInputValue,
  setNotifyPermission,
  settingsNav,
  settingsNavIsListOnly,
  settingsNavItem,
  settingsNavItems,
  settingsPanel,
  settingsSubpageOpen,
  slotRange,
  type SmokeResult,
  stubRect,
  tapLessonCard,
  triggerText,
  USER_ID,
  waitFor,
} from './kit.tsx';
import { runRegressions } from './regressions.tsx';
import { runAiEventImageCases } from './ai-event-image.tsx';
import { runAiSettingsCases } from './ai-settings.tsx';
import { runAssistantCases } from './assistant.tsx';
import { runCourseEventCases } from './course-events.tsx';
import { runExamImportCases } from './exam-import.tsx';
import { runDailyRepeatCases } from './daily-repeat.tsx';
import { runFreeTimeCases } from './free-time.tsx';
import { runNavigationCases } from './navigation.tsx';
import { runQuickAddCases } from './quick-add.tsx';
import { runMonthCalendarCases } from './month-calendar.tsx';
import { runNextSemesterCases } from './next-semester.tsx';
import { runShareTargetCases } from './share-target.tsx';
import { runImportAdaptCases } from './import-adapt.tsx';
import { runTimetableBackgroundCases } from './timetable-background.tsx';
import { runTimetableOverlayCases } from './timetable-overlay.tsx';
import { runUiStyleCases } from './ui-style.tsx';
import { runTimelineBatchCases } from './timeline-batch.tsx';
import { runWeeklyHomeworkCases } from './weekly-homework.tsx';
import { runSystemCalendarCases } from './system-calendar.tsx';
import { runCalendarFeedCases } from './calendar-feeds.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

/** 库里某类对象现存提醒的提前分钟，由近到远。 */
async function savedAdvances(targetType: ReminderRow['target_type']): Promise<number[]> {
  const storage = await openIndexedDbStorage();
  return (await storage.collection<ReminderRow>('reminders').getAll())
    .filter((row) => row.deleted_at === null && row.target_type === targetType)
    .map((row) => row.advance_minutes)
    .sort((left, right) => left - right);
}

async function waitForAsync(predicate: () => Promise<boolean>, rounds = 40): Promise<boolean> {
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
async function courseReminderCases(check: Check): Promise<void> {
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
async function todoAdvanceCases(check: Check): Promise<void> {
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
  // 插件头在首次注册时读取，之后不再更新：这组用例排在其他安卓用例之前，并带上后面系统日历要用的头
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
      '安卓提醒设置：上课静音与进度默认关，不显示权限行',
      checkedOf('class-mute-switch') === 'false' && checkedOf('class-progress-switch') === 'false' && accessText() === '',
      `静音=${checkedOf('class-mute-switch')} 进度=${checkedOf('class-progress-switch')} 权限=${accessText() || '(无)'}`,
    );
    switchOf('class-mute-switch')?.click();
    const asked = await waitFor(() => native.opens === 1);
    check(
      '安卓提醒设置：没有勿扰权限时打开静音，写入设置、显示未允许并打开系统权限页',
      asked &&
        JSON.stringify(patches) === JSON.stringify([{ classMute: true }]) &&
        accessText().startsWith(classSessionCopy.accessLine(false)) &&
        accessButton() !== null,
      `打开=${native.opens} 写入=${JSON.stringify(patches)} 权限=${accessText()}`,
    );
    native.opened = false;
    accessButton()?.click();
    const failed = await waitFor(() => (document.body.textContent ?? '').includes(classSessionCopy.accessOpenFailed));
    check('安卓提醒设置：系统权限页打不开时提示去哪里找', failed && native.opens === 2, `打开=${native.opens} 提示=${failed}`);
    toast.dismiss();
    native.opened = true;
    native.granted = true;
    comeBack();
    const granted = await waitFor(() => accessText() === classSessionCopy.accessLine(true));
    check('安卓提醒设置：从系统设置回来后显示已允许，收起按钮', granted && accessButton() === null, accessText());
    switchOf('class-mute-switch')?.click();
    await flush(4);
    const collapsed = checkedOf('class-mute-switch') === 'false' && accessText() === '';
    switchOf('class-mute-switch')?.click();
    await flush(8);
    switchOf('class-progress-switch')?.click();
    await flush(4);
    check(
      '安卓提醒设置：关掉静音收起权限行；已有权限时再打开不跳系统设置；进度单独开关',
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
    check('浏览器版课程详情不显示按课程静音，也不同步', webOpened && switchOf('course-mute-switch') === null && native.synced.length === 0, `详情=${webOpened}`);
    await closeDetail();

    installAndroid();
    const opened = await openDetail();
    check('安卓课程详情：开启静音后显示本课程开关，默认开', opened && checkedOf('course-mute-switch') === 'true', `详情=${opened} 开关=${checkedOf('course-mute-switch')}`);
    const mutesOf = (): boolean[] => [
      ...new Set((native.synced.at(-1) ?? []).filter((item) => item.title === '静音测试课').map((item) => item.mute)),
    ];
    switchOf('course-mute-switch')?.click();
    await waitFor(() => native.synced.length === 1);
    const excluded = (await readSettings(store)).classMuteExcluded;
    check(
      '安卓课程详情：关掉后记进名单，同步的课次不静音、仍有进度',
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
      '安卓课程详情：再打开后移出名单，别的课不受影响',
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
    check('安卓：数据重新载入但课次没变时不重复同步', flipped && native.synced.length === 2, `翻页=${flipped} 同步=${native.synced.length}`);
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
      '安卓：同步失败后，下次数据变化时用同样的课次重试，成功后不再重复',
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
      name: '安卓',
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
        `${name} 提醒设置：「设闹钟」开关${name === '安卓' ? '开启预告后才出现' : '不出现'}`,
        !alarmBefore && alarmAfter === (name === '安卓'),
        `开启前=${alarmBefore} 开启后=${alarmAfter}`,
      );
      if (name === '安卓') {
        const leadBefore = lead() !== null;
        alarm()?.click();
        await flush(4);
        check(
          '安卓提醒设置：打开「设闹钟」后可改提前分钟，默认 60',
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

/** results 由调用方传入：中途抛错时已收集的断言不丢失。 */
export async function runSmoke(results: SmokeResult[] = []): Promise<SmokeResult[]> {
  const check = (name: string, ok: boolean, detail = ''): void => {
    results.push({ name, ok, detail });
  };

  // 局域网二期：发现走原生 UDP，冒烟用固定列表替代（不启动任何原生进程）
  setLanDiscoveryScannerForTests(async () => [
    { name: '书房电脑', host: '192.168.1.5', port: 8765, seenAt: Date.now() },
  ]);

  // WebDAV 密码：平台密钥库用确定性桩替代（冒烟只验证信封与界面状态，不做真实密码学）
  setSecretStoreForTests({
    encrypt: async (value: string) => `smoke(${value})`,
    decrypt: async (ciphertext: string) => {
      const matched = /^smoke\((.*)\)$/s.exec(ciphertext);
      if (matched === null) throw new Error('冒烟桩：密文不认识');
      return matched[1] as string;
    },
    isAvailable: async () => true,
  });

  // R-07：提醒动作纯逻辑桩（不动原生桥）。三类代表提醒：课前（课程）、作业、考试。
  const actionNow = Date.now();
  const classReminder = { id: 'class-1', kind: 'class' as const, targetId: 'course-1', triggerAt: actionNow };
  const homeworkReminder = { id: 'homework-1', kind: 'homework' as const, targetId: 'event-9', triggerAt: actionNow };
  const examReminder = { id: 'exam-1', kind: 'exam' as const, targetId: 'event-10', triggerAt: actionNow };
  const classLabels = reminderActionIds('class').map((id) => ACTION_LABEL[id]).join(' / ');
  check(
    'R-07 课前提醒动作集合：贪睡 / 勿扰，没有完成',
    classLabels === `${ACTION_LABEL.snooze} / ${ACTION_LABEL.mute}` &&
      !reminderActionIds('class').includes('done'),
    classLabels,
  );
  const eventLabels = reminderActionIds('homework').map((id) => ACTION_LABEL[id]).join(' / ');
  const eventKinds = ['todo', 'homework', 'exam', 'lab'] as const;
  check(
    'R-07 日程提醒动作集合：待办/作业/考试/实验都有完成',
    eventLabels === `${ACTION_LABEL.snooze} / ${ACTION_LABEL.done} / ${ACTION_LABEL.mute}` &&
      eventKinds.every((kind) => reminderActionIds(kind).includes('done')),
    eventLabels,
  );

  const snoozePlan = planReminderAction(homeworkReminder, 'snooze', actionNow, 'Asia/Shanghai');
  const snoozeAt = snoozePlan?.action === 'snooze' ? snoozePlan.triggerAt : 0;
  const snoozedItem = { ...homeworkReminder, triggerAt: snoozeAt };
  check(
    'R-07 贪睡 10 分钟后同一提醒再次投递',
    snoozePlan?.action === 'snooze' &&
      snoozeAt === actionNow + 10 * 60_000 &&
      takeDue([snoozedItem], actionNow + 9 * 60_000).due.length === 0 &&
      takeDue([snoozedItem], actionNow + 10 * 60_000).due.length === 1,
    `next=${new Date(snoozeAt).toISOString()}`,
  );

  const mutePlan = planReminderAction(classReminder, 'mute', actionNow, 'Asia/Shanghai');
  const muteUntil = mutePlan?.action === 'mute' ? mutePlan.until : 0;
  const muteState = { mutes: [{ targetId: 'course-1', until: muteUntil }], done: [] };
  check(
    'R-07 勿扰 1 小时只跳过当前条目窗口内的提醒',
    mutePlan?.action === 'mute' &&
      muteUntil === actionNow + 60 * 60_000 &&
      isReminderSuppressed({ targetId: 'course-1', triggerAt: actionNow + 30 * 60_000 }, muteState) &&
      !isReminderSuppressed({ targetId: 'course-1', triggerAt: muteUntil + 1 }, muteState) &&
      !isReminderSuppressed({ targetId: 'course-2', triggerAt: actionNow + 30 * 60_000 }, muteState),
    `until=${new Date(muteUntil).toISOString()}`,
  );

  const donePlan = planReminderAction(examReminder, 'done', actionNow, 'Asia/Shanghai');
  const doneUntil = donePlan?.action === 'done' ? donePlan.suppressUntil : 0;
  const doneState = { mutes: [], done: [{ targetId: 'event-10', until: doneUntil }] };
  check(
    'R-07 完成标记该条目且当天不再提醒',
    donePlan?.action === 'done' &&
      donePlan.write.eventId === 'event-10' &&
      donePlan.write.startsAt === null &&
      doneUntil > actionNow &&
      isReminderSuppressed({ targetId: 'event-10', triggerAt: doneUntil - 1 }, doneState) &&
      !isReminderSuppressed({ targetId: 'event-10', triggerAt: doneUntil }, doneState),
    `suppressUntil=${new Date(doneUntil).toISOString()}`,
  );

  const empty = mount(<App />);
  await flush(10);
  check(
    '空库渲染引导页',
    (empty.container.textContent ?? '').includes('欢迎使用晓刻 DawnTick'),
    (empty.container.textContent ?? '').slice(0, 60),
  );
  const onboardingLabel = [...empty.container.querySelectorAll('label')].find(
    (item) => (item.textContent ?? '').trim() === '开学日期',
  );
  const onboardingControl =
    onboardingLabel?.htmlFor === undefined || onboardingLabel.htmlFor === ''
      ? null
      : document.getElementById(onboardingLabel.htmlFor);
  const onboardingHintId = onboardingControl?.getAttribute('aria-describedby') ?? '';
  const onboardingHint = onboardingHintId === '' ? null : document.getElementById(onboardingHintId);
  check(
    'Field 的 label 通过 for/id 关联控件并带上说明',
    onboardingLabel !== null &&
      onboardingControl instanceof window.HTMLInputElement &&
      onboardingHint !== null &&
      (onboardingHint.textContent ?? '').includes('该周记为第 1 周'),
    `for=${onboardingLabel?.htmlFor ?? '(无)'}`,
  );
  empty.root.unmount();

  const seeded = await seed();
  const seededMonday = seeded.monday;
  const overdueTodoId = seeded.overdueTodoId;
  // 窗口默认从今天开始：后面的断言大量用今天与这两天假期
  const todayText = seeded.today;
  const holidayStartText = seeded.holidayStart;
  const holidaySecondText = seeded.holidaySecond;
  const view = mount(<App />);
  await flush(20);
  /** 点当前分组里的「复制诊断信息」，返回写进剪贴板的内容；剪贴板用完还原 */
  const copyDiagnostics = async (): Promise<string> => {
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard');
    let copied = '';
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { copied = text; } },
    });
    view.container.querySelector<HTMLElement>('[data-role="copy-diagnostics"]')?.click();
    await waitFor(() => copied !== '');
    await flush(4);
    if (original === undefined) Reflect.deleteProperty(window.navigator, 'clipboard');
    else Object.defineProperty(window.navigator, 'clipboard', original);
    return copied;
  };
  const gotoSettings = async (): Promise<void> => {
    await openSettingsPage(view.container);
  };
  // 渠道提示：dev 构建首次进入会弹一次开发版提醒，按掉后再继续其余用例
  check(
    'dev 构建首次提示开发版并引导安装正式版',
    (document.body.textContent ?? '').includes(updateDialogCopy.noticeDevTitle) &&
      (document.body.textContent ?? '').includes(updateDialogCopy.noticeDevDescription) &&
      (document.body.textContent ?? '').includes(updateDialogCopy.noticeDownloadRelease),
    (document.body.textContent ?? '').slice(0, 60),
  );
  if (clickByText(document.body, updateDialogCopy.noticeDevContinue)) await flush(10);
  check('提示按掉后不再显示', !(document.body.textContent ?? '').includes('开发版提示'), '');
  // I-05：新装默认「今天为第一天」与「始终不显示周末」都开。冒烟固定时钟是周日，
  // 而后面大量断言要从周日铺满 7 个自然日，所以先核对默认值，再用界面关掉隐藏周末。
  clickByText(view.container, '设置');
  await flush(12);
  // AI 分组跟随 FEATURES.ai（三个渠道均可见）
  const settingsGroupTitles = [
    '学期与课程',
    '作息与选校',
    '提醒设置',
    '外观与动效',
    '课表显示',
    '悬浮窗与小组件',
    '时间与日程',
    '本地存储',
    '备份与恢复',
    'WebDAV 同步',
    '局域网同步',
    ...(featureVisible('ai') ? ['AI'] : []),
    '更新',
    '诊断与维护',
    '关于',
  ];
  await waitFor(() => settingsNavItems(view.container).length === settingsGroupTitles.length, 20);
  const listedGroupTitles = (): string[] =>
    settingsGroupTitles.filter((title) => settingsNavItem(view.container, title) !== null);
  check(
    `设置页改为分组导航：${settingsGroupTitles.length} 组清单一次列全`,
    settingsNavItems(view.container).length === settingsGroupTitles.length &&
      listedGroupTitles().length === settingsGroupTitles.length,
    `分组=${listedGroupTitles().join(' / ') || '(无)'}`,
  );
  /** 每行摘要都来自 summarizeSettings：按分组取行文本，缺哪条一眼能看出来 */
  const summaryChecks = [
    ['提醒设置', '课前 20 分钟'],
    ['外观与动效', '清爽学院 · 跟随系统'],
    ['课表显示', '7 天 · 隐藏周末'],
    ['悬浮窗与小组件', '条形 · 浅色'],
    ['时间与日程', 'Asia/Shanghai · 按开始时间'],
    ...(featureVisible('ai') ? ([['AI', '未配置']] as const) : []),
  ] as const;
  const missingSummaries = summaryChecks.filter(
    ([title, summary]) => !(settingsNavItem(view.container, title)?.textContent ?? '').includes(summary),
  );
  check(
    '分组清单每行带当前设置摘要',
    missingSummaries.length === 0,
    missingSummaries.length === 0
      ? ''
      : `缺：${missingSummaries.map(([title, summary]) => `${title}→${summary}`).join(' / ')}`,
  );
  check(
    '移动端默认只显示分组清单',
    settingsNavIsListOnly(view.container),
    `nav=${settingsNav(view.container)?.className ?? '(无)'} / panel=${settingsPanel(view.container)?.className ?? '(无)'}`,
  );
  const enteredTimetableGroup = await openSettingsGroup(view.container, '课表显示');
  const groupPanelText = (): string => settingsPanel(view.container)?.textContent ?? '';
  check(
    '点分组进入子页：只挂载当前分组内容',
    enteredTimetableGroup &&
      settingsSubpageOpen(view.container) &&
      groupPanelText().includes('周视图天数') &&
      !groupPanelText().includes('课程管理'),
    `内容=${groupPanelText().slice(0, 40) || '(空)'}`,
  );
  check(
    '子页顶部有返回设置列表',
    view.container.querySelector('[data-role="settings-nav-back"]') !== null,
    '',
  );
  if (clickByLabel(view.container, '返回设置列表')) await flush(10);
  check(
    '返回后回到分组清单',
    settingsNavIsListOnly(view.container),
    `nav=${settingsNav(view.container)?.className ?? '(无)'}`,
  );
  // 桌面（≥1024px）左列常驻：点哪组只换右侧内容，非当前组不挂载
  const switchedToAppearance = await openSettingsGroup(view.container, '外观与动效');
  const switchedBackToTimetable = await openSettingsGroup(view.container, '课表显示');
  check(
    '桌面左列切换分组：右侧只渲染当前组内容',
    switchedToAppearance &&
      switchedBackToTimetable &&
      settingsSubpageOpen(view.container) &&
      groupPanelText().includes('周视图天数') &&
      !groupPanelText().includes('主题风格'),
    `内容=${groupPanelText().slice(0, 40) || '(空)'}`,
  );
  const switchByAria = (label: string): HTMLElement | null =>
    view.container.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`);
  check(
    '新安装默认：今天为第一天、隐藏周末都开',
    switchByAria('今天为第一天')?.getAttribute('aria-checked') === 'true' &&
      switchByAria('始终不显示周末')?.getAttribute('aria-checked') === 'true',
    `今天为第一天=${switchByAria('今天为第一天')?.getAttribute('aria-checked')} / 隐藏周末=${switchByAria('始终不显示周末')?.getAttribute('aria-checked')}`,
  );
  switchByAria('始终不显示周末')?.click();
  await flush(16);
  clickByText(view.container, '课表');
  await flush(16);
  check(
    '关掉隐藏周末后周日列回到窗口',
    view.container.querySelector(`[data-date="${todayText}"]`) !== null,
    view.container.querySelector(`[data-date="${todayText}"]`) === null ? '仍无周日列' : '',
  );
  const text = view.container.textContent ?? '';
  check('课表渲染课程', text.includes('高数'), text.slice(0, 80));
  const firstColumn = view.container.querySelector<HTMLElement>('[data-date]');
  check(
    '周视图每列带日期分组标签',
    firstColumn !== null &&
      firstColumn.getAttribute('role') === 'group' &&
      /^周[一二三四五六日] \d{1,2}\/\d{1,2}$/.test(firstColumn.getAttribute('aria-label') ?? ''),
    firstColumn?.getAttribute('aria-label') ?? '(无)',
  );
  const namedLessonCard = [
    ...view.container.querySelectorAll<HTMLElement>('[data-role="course-card"][aria-label]'),
  ].find((item) => (item.getAttribute('aria-label') ?? '').includes('第 1–2 节'));
  check(
    '课程卡播报星期、节次、课程名与周次',
    namedLessonCard !== null &&
      /^周[一二三四五六日] 第 \d+(?:–\d+)? 节 .+ 第 \d+ 周/.test(namedLessonCard!.getAttribute('aria-label') ?? ''),
    namedLessonCard?.getAttribute('aria-label') ?? '(无)',
  );
  // 卡片无论是可点击的 button 还是只读 div，都要带 data-role：行高自适应靠它量布局
  check(
    '课表卡片带可测量的 data-role',
    view.container.querySelectorAll('[data-role="course-card"]').length > 0,
    `${view.container.querySelectorAll('[data-role="course-card"]').length} 张`,
  );
  check('工具栏渲染周次', /第\s*\d+\s*周/.test(text), '');
  check('渲染当前时间指示线', view.container.querySelector('[aria-hidden="true"]') !== null, '');
  check('高亮当天列', view.container.querySelector('[data-today="true"]') !== null, '');
  check(
    '非本周课程用虚线框显示',
    text.includes('大物') && view.container.querySelector('[data-dashed="true"]') !== null,
    '',
  );
  // 20:00 的组会晚于最后一节课：网格要按真实分钟向下扩展，而不是把卡片夹回来
  const gridPadBottom = view.container.querySelector<HTMLElement>('[data-role="grid-pad-bottom"]');
  const customCard = view.container.querySelector<HTMLElement>('[data-custom-time="true"]');
  const gridBox = view.container.querySelector<HTMLElement>('[data-role="app-main"]');
  check(
    '晚于最后一节的条目把网格尾部按分钟扩展',
    gridPadBottom !== null &&
      customCard !== null &&
      /^\d{2}:\d{2}–\d{2}:\d{2}$/.test((gridPadBottom.textContent ?? '').trim()) &&
      Number.parseFloat(customCard.style.top) > 0 &&
      gridBox !== null,
    gridPadBottom === null ? '没有尾部补白' : `补白 ${gridPadBottom.textContent?.trim() ?? ''}`,
  );

  const roomField = view.container.querySelector('[data-field="room"]');
  const teacherField = view.container.querySelector('[data-field="teacher"]');
  check(
    '地点与老师分两行且可换行',
    roomField !== null &&
      teacherField !== null &&
      !roomField.contains(teacherField) &&
      !teacherField.contains(roomField) &&
      roomField.className.includes('break-words') &&
      teacherField.className.includes('break-words'),
    '',
  );
  check('表头显示月日', /\d+\/\d+/.test(text), '');
  check(
    '非本周课程标注更浅并写明非本周',
    text.includes('非本周') && view.container.querySelector('[data-tone="ghost"]') !== null,
    '',
  );

  // 周视图 = 从今天开始的 N 天窗口：列数 = 设置天数，第一列是今天，前后切换按 N 天平移
  const windowNav = (): HTMLElement | null => view.container.querySelector('[data-role="window-nav"]');
  const windowStartOf = (): string => windowNav()?.getAttribute('data-window-start') ?? '(无)';
  const windowDaysOf = (): string => windowNav()?.getAttribute('data-window-days') ?? '(无)';
  check(
    '窗口从今天开始且列数等于设置天数',
    windowStartOf() === todayText &&
      windowDaysOf() === '7' &&
      view.container.querySelectorAll('[data-date]').length === 7 &&
      view.container.querySelector(`[data-date="${todayText}"]`) !== null,
    `起=${windowStartOf()} 天=${windowDaysOf()} 列=${view.container.querySelectorAll('[data-date]').length}`,
  );
  if (clickByLabel(view.container, '下一屏')) await flush(20);
  check('下一屏按设置天数平移', windowStartOf() === addDays(todayText, 7), windowStartOf());
  if (clickByLabel(view.container, '上一屏')) await flush(20);
  check('上一屏回到今天', windowStartOf() === todayText, windowStartOf());
  if (clickByLabel(view.container, '上一屏')) await flush(20);
  check('上一屏可以退到今天之前', windowStartOf() === addDays(todayText, -7), windowStartOf());
  if (clickByLabel(view.container, '回到今天')) await flush(30);
  check('「回到今天」回到以今天开头的窗口', windowStartOf() === todayText, windowStartOf());
  // 快捷键在输入框里会被忽略：先失焦再按，避免日期输入框吃掉按键
  if (document.activeElement instanceof window.HTMLElement) document.activeElement.blur();
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await flush(30);
  check('快捷键 → 平移一屏', windowStartOf() === addDays(todayText, 7), windowStartOf());
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 't', bubbles: true }));
  await flush(30);
  check('快捷键 T 回到以今天开头的窗口', windowStartOf() === todayText, windowStartOf());
  // 冒烟跑在移动端断点（不渲染侧栏），这里单独挂一次侧栏核对入口
  let sidebarAssistant = 0;
  let sidebarShortcuts = 0;
  const sidebar = mount(
    <AppSidebar current="timetable" onSelect={() => {}} appName="晓刻 DawnTick" subtitle="第 1 周" onAssistant={() => (sidebarAssistant += 1)} onShortcuts={() => (sidebarShortcuts += 1)} />,
  );
  await flush(4);
  const sidebarText = sidebar.container.querySelector('[data-role="app-sidebar"]')?.textContent ?? '';
  const shortcutEntries = [...sidebar.container.querySelectorAll<HTMLElement>('[data-role="open-shortcuts"]')];
  shortcutEntries[0]?.click();
  check(
    '侧栏底部有唯一的快捷键入口，点击打开快捷键',
    shortcutEntries.length === 1 &&
      (shortcutEntries[0]?.textContent ?? '').includes(shortcutsCopy.title) &&
      sidebarShortcuts === 1,
    `入口 ${shortcutEntries.length} 处，点击=${sidebarShortcuts}`,
  );
  const sidebarKeys = [...sidebar.container.querySelectorAll('nav [aria-keyshortcuts]')].map(
    (item) => `${(item.textContent ?? '').trim()}=${item.getAttribute('aria-keyshortcuts') ?? ''}`,
  );
  check(
    'Alt + 数字的顺序与桌面侧栏一致',
    DESKTOP_NAV.map((item) => item.id).join('/') === PAGE_SHORTCUTS.join('/') &&
      sidebarKeys.join('/') === DESKTOP_NAV.map((item) => `${item.label}=${pageShortcut(item.id)}`).join('/'),
    sidebarKeys.join(' / ') || '(无)',
  );
  const sidebarHelp = [...sidebar.container.querySelectorAll('button')].find(
    (item) => (item.textContent ?? '').trim() === '帮助',
  );
  check('桌面侧栏在设置/设备同一导航体系内提供「帮助」', sidebarHelp !== undefined, sidebarText.slice(0, 60));
  const sidebarEntry = sidebar.container.querySelector<HTMLElement>('[data-role="open-assistant"]');
  sidebarEntry?.click();
  check(
    '桌面侧栏有 AI 助手入口，点击打开助手',
    (sidebarEntry?.textContent ?? '').trim() === assistantPanelCopy.title && sidebarAssistant === 1,
    `${sidebarEntry?.textContent ?? '(无)'} 点击=${sidebarAssistant}`,
  );
  const sidebarView = (props: { assistantOpen?: boolean; tight?: boolean }): void =>
    sidebar.root.render(
      <AppSidebar current="timetable" onSelect={() => {}} appName="晓刻 DawnTick" subtitle="第 1 周" onAssistant={() => {}} onShortcuts={() => {}} {...props} />,
    );
  const sidebarState = (): string => {
    const entry = sidebar.container.querySelector<HTMLElement>('[data-role="open-assistant"]');
    const toggle = sidebar.container.querySelector(
      `button[aria-label="${appShellCopy.nav.collapseSidebar}"], button[aria-label="${appShellCopy.nav.expandSidebar}"]`,
    );
    const folded = (entry?.textContent ?? '').trim() === '' && entry?.getAttribute('aria-label') === appShellCopy.nav.assistant;
    return `${folded ? '折叠' : '展开'}/${toggle === null ? '无按钮' : '有按钮'}/${entry?.getAttribute('aria-expanded') ?? '(无)'}`;
  };
  const storedFold = (): string | null => globalThis.localStorage.getItem('dt.settings.collapsed');
  const foldBefore = storedFold();
  const sidebarClosed = sidebarState();
  sidebarView({ assistantOpen: true });
  await flush(4);
  const sidebarOpened = sidebarState();
  check(
    '侧栏助手入口的 aria-expanded 跟随面板开合',
    sidebarClosed === '展开/有按钮/false' && sidebarOpened === '展开/有按钮/true',
    `关=${sidebarClosed} 开=${sidebarOpened}`,
  );
  sidebarView({ assistantOpen: true, tight: true });
  await flush(4);
  const sidebarTight = sidebarState();
  const foldTight = storedFold();
  sidebarView({});
  await flush(4);
  check(
    '侧栏空间不够时临时折叠并隐藏折叠按钮，不改本地记录，空间够了恢复展开',
    sidebarTight === '折叠/无按钮/true' && sidebarState() === '展开/有按钮/false' && foldTight === foldBefore && storedFold() === foldBefore,
    `临时=${sidebarTight} 恢复=${sidebarState()} 记录=${foldBefore ?? '(无)'} → ${storedFold() ?? '(无)'}`,
  );
  sidebar.root.render(<AppSidebar current="timetable" onSelect={() => {}} appName="晓刻 DawnTick" subtitle="第 1 周" onAssistant={null} onShortcuts={() => {}} />);
  await flush(4);
  check('渠道不提供 AI 时侧栏没有助手入口', sidebar.container.querySelector('[data-role="open-assistant"]') === null, '');
  sidebar.root.unmount();
  sidebar.container.remove();

  // 全局快捷键：Alt + 数字切页，? 打开快捷键弹窗，弹窗打开时背景不切页
  const pressKey = async (init: KeyboardEventInit): Promise<void> => {
    document.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    await flush(16);
  };
  const currentPage = (): string =>
    (view.container.querySelector('[data-role="bottom-nav"] [aria-current="true"]')?.textContent ?? '').trim();
  const shortcutsDialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="shortcuts-dialog"]');
  await pressKey({ key: '2', code: 'Digit2', altKey: true });
  check('Alt+2 切到日程', currentPage() === '日程' && windowNav() === null, currentPage());
  await pressKey({ key: '1', code: 'Digit1', altKey: true });
  check('Alt+1 切回课表', currentPage() === '课表' && windowNav() !== null, currentPage());
  await pressKey({ key: '?', code: 'Slash', shiftKey: true });
  const shortcutRows = shortcutsDialog()?.querySelectorAll('[data-role="shortcut-row"]').length ?? 0;
  check(
    '按 ? 打开快捷键弹窗并列出全部快捷键',
    shortcutRows === shortcutGroups().reduce((sum, group) => sum + group.rows.length, 0),
    `${shortcutRows} 行`,
  );
  await pressKey({ key: '2', code: 'Digit2', altKey: true });
  check('快捷键弹窗打开时 Alt+2 不切页', shortcutsDialog() !== null && currentPage() === '课表', currentPage());
  await pressKey({ key: 'Escape', code: 'Escape' });
  check('Esc 关闭快捷键弹窗，仍在课表页', shortcutsDialog() === null && currentPage() === '课表', currentPage());

  // P2-06：周模式与日模式同一份边界口径 —— 第 1 周的「上一屏」置灰、窗口不再越过学期边界
  const navButton = (label: '上一屏' | '下一屏'): HTMLButtonElement | null =>
    view.container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const stepWindowBy = async (label: '上一屏' | '下一屏'): Promise<void> => {
    const before = windowStartOf();
    if (clickByLabel(view.container, label)) await flush(12);
    // 重载还没落地时窗口不动：再等一轮，避免把慢一拍的渲染当成翻不动
    if (windowStartOf() === before) await flush(20);
  };
  for (let index = 0; index < 12 && navButton('上一屏')?.disabled === false; index += 1) {
    await stepWindowBy('上一屏');
  }
  check(
    '第 1 周的「上一屏」置灰',
    navButton('上一屏')?.disabled === true && windowNav()?.getAttribute('data-window-week') === '1',
    `起=${windowStartOf()} 周=${windowNav()?.getAttribute('data-window-week') ?? '(无)'}`,
  );
  if (clickByLabel(view.container, '下一屏')) await flush(24);
  check(
    '第 1 周仍能往后翻一屏',
    windowNav()?.getAttribute('data-window-week') === '2',
    `周=${windowNav()?.getAttribute('data-window-week') ?? '(无)'}`,
  );
  if (clickByLabel(view.container, '回到今天')) await flush(30);
  check('边界用例后回到今天的窗口', windowStartOf() === todayText, windowStartOf());
  check(
    '放假日课程灰显',
    text.includes('放假') && view.container.querySelector('[data-tone="holiday"]') !== null,
    '',
  );
  check(
    '课表不再依赖左右滑动',
    view.container.querySelector('.overflow-x-auto') === null &&
      view.container.querySelector('[class*="min-w-[40rem]"]') === null,
    '',
  );
  const timetableLabels = [...view.container.querySelectorAll('[data-role="lab-label"]')].map((node) =>
    (node.textContent ?? '').trim(),
  );
  check(
    '日程按开关显示在课表上，实验默认显示',
    timetableLabels.includes('实验') && timetableLabels.includes('日程'),
    timetableLabels.join(' / ') || '(无课表条目)',
  );
  // 课表里的待办条目要显示所属课程
  const eventCell = [...view.container.querySelectorAll('[data-role="lab-label"]')]
    .map((node) => node.closest('div[data-tone]') ?? node.parentElement?.parentElement ?? null)
    .find((node) => (node?.textContent ?? '').includes('组会'));
  check(
    '课表里的待办显示所属课程',
    (eventCell?.textContent ?? '').includes('概率论'),
    (eventCell?.textContent ?? '(未找到条目)').slice(0, 40),
  );

  // ③ 放假优先于非本周：周一既放假、又只在第 1-2 周上的「概率论」必须按放假渲染
  const holidayGhostCard = [...view.container.querySelectorAll('[data-tone]')].find((item) =>
    (item.textContent ?? '').includes('概率'),
  );
  const holidayGhostTone = holidayGhostCard?.getAttribute('data-tone') ?? '(未找到)';
  check(
    '放假与非本周同时成立时按放假渲染',
    holidayGhostTone === 'holiday' && holidayGhostCard?.getAttribute('data-dashed') === null,
    `${holidayGhostTone} / dashed=${holidayGhostCard?.getAttribute('data-dashed') ?? 'null'}`,
  );

  // ④ 多天假期：第一天卡片上显示假期名称，第二天起只显示「放假」
  // 用每天都有的「往期课」取卡片，否则这条断言只在假期第一天恰好有课时才成立
  const holidayLabelAt = (date: string, name: string): string | undefined =>
    [...(view.container.querySelector(`[data-date="${date}"]`)?.querySelectorAll('[data-tone="holiday"]') ?? [])]
      .find((item) => (item.textContent ?? '').includes(name))
      ?.querySelector('[data-role="holiday-label"]')
      ?.textContent?.trim();
  const firstDayLabel = holidayLabelAt(holidayStartText, '往期');
  const laterDayLabel = holidayLabelAt(holidaySecondText, '往期');
  check('多天假期第一天卡片显示假期名称', firstDayLabel === '国庆节', firstDayLabel ?? '(未找到)');
  check('假期第二天起只显示放假', laterDayLabel === '放假', laterDayLabel ?? '(未找到)');

  // C1：长按拖动 + 吸附后选生效范围（四选一，主按钮「改期」）
  const heldWithoutMove = await dragLesson(view.container, '高数');
  await flush(6);
  check(
    '原地长按松手不弹调课弹窗',
    heldWithoutMove && document.querySelector('[data-role="adjust-dialog"]') === null,
    '',
  );
  // 落点日期就是目标列（data-day=4 那一列）的日期：从 DOM 读，避免按种子推算
  const dropColumnDate = view.container.querySelector('[data-day="4"]')?.getAttribute('data-date') ?? '';
  const heldAndMoved = await dragLesson(view.container, '高数', { day: 4 });
  await flush(6);
  const moveDialogText = document.body.textContent ?? '';
  const moveDialog = document.querySelector('[data-role="adjust-dialog"]');
  const moveDateInput = document.querySelector<HTMLInputElement>('input[aria-label="调整后日期"]');
  check(
    '长按拖到别列后打开同一个调课弹窗并预填落点',
    heldAndMoved &&
      moveDialog !== null &&
      moveDialogText.includes('调课') &&
      moveDialogText.includes('这一次') &&
      moveDialogText.includes('每周') &&
      moveDialogText.includes('指定周') &&
      moveDialogText.includes('指定日期') &&
      moveDialogText.includes('第 1–2 节') &&
      moveDateInput instanceof window.HTMLInputElement &&
      dropColumnDate !== '' &&
      moveDateInput.value === dropColumnDate,
    `${moveDialogText.slice(-60)} / 落点=${dropColumnDate} / 弹窗=${moveDateInput instanceof window.HTMLInputElement ? moveDateInput.value : '(无日期)'}`,
  );
  const adjustPeriods = [adjustCopy.periodStartLabel, adjustCopy.periodEndLabel].map((label) =>
    moveDialog?.querySelector<HTMLElement>(`[aria-label="${label}"]`) ?? null,
  );
  check(
    '调课弹窗的节次是下拉框，带上课时间',
    adjustPeriods.every((item) => item?.tagName === 'BUTTON' && item.getAttribute('role') === 'combobox') &&
      /^第 1 节 \d{2}:\d{2}$/.test(triggerText(adjustCopy.periodStartLabel)) &&
      /^第 2 节 \d{2}:\d{2}$/.test(triggerText(adjustCopy.periodEndLabel)),
    adjustPeriods.map((item) => (item === null ? '(无)' : `${item.tagName} ${item.textContent ?? ''}`)).join(' / '),
  );
  if (clickByText(document.body, '取消')) await flush(6);
  check('取消调课弹窗后课表不变', (view.container.textContent ?? '').includes('高数'), '');

  // I-10 回归：普通课程卡按住直接拖（不先长按等待）也要打开同一个调课弹窗
  const quickDragged = await quickDragLesson(view.container, '高数', { day: 3 });
  await flush(6);
  check(
    'I-10 课程卡按住直接拖即可打开调课弹窗',
    quickDragged && document.querySelector('[data-role="adjust-dialog"]') !== null,
    quickDragged ? '已拖到第 3 列' : '没找到可拖的课程卡',
  );
  if (clickByText(document.body, '取消')) await flush(6);

  // I-09：课程卡一律留纵向滚动（回归：Android 手指按在正常课程上滚不动页面）
  const lessonTouchActionOf = (selector: string): string => {
    const cell = view.container
      .querySelector<HTMLElement>(selector)
      ?.closest<HTMLElement>('[data-role="lesson-cell"]');
    return cell?.style.touchAction ?? '(无)';
  };
  check(
    'I-09 本周课程卡留纵向滚动',
    lessonTouchActionOf('[data-tone="solid"]') === 'pan-y',
    lessonTouchActionOf('[data-tone="solid"]'),
  );
  check(
    'I-09 非本周卡片留纵向滚动',
    lessonTouchActionOf('[data-dashed="true"]') === 'pan-y',
    lessonTouchActionOf('[data-dashed="true"]'),
  );

  // C1b：单击课程卡打开详情。拖动收尾只抑制紧随的那一次 click，且 pointerdown 会复位抑制标记。
  await dragLesson(view.container, '高数');
  await flush(4);
  const tailClick = clickLessonCard(view.container, '高数');
  await flush(6);
  check(
    '拖动收尾的那次点击不打开详情',
    tailClick && document.querySelector('[data-role="reminder-section"]') === null,
    '',
  );
  // 再拖一次但不补 click（模拟抬手落在卡片外，抑制标记会残留），随后普通单击必须仍能打开详情
  await dragLesson(view.container, '高数');
  await flush(4);
  const tapped = await tapLessonCard(view.container, '高数');
  const detailText = document.body.textContent ?? '';
  check(
    '点课程卡打开详情',
    tapped &&
      document.querySelector('[data-role="reminder-section"]') !== null &&
      detailText.includes('删除整门课'),
    detailText.slice(-60),
  );
  // P0-02：删除排课先弹确认，取消后数据仍在
  const removeScheduleButton = document.querySelector<HTMLElement>('[aria-label="删除该排课"]');
  check(
    '课程详情提供删除排课入口',
    removeScheduleButton !== null,
    removeScheduleButton?.tagName ?? '(无)',
  );
  removeScheduleButton?.click();
  await flush(8);
  const confirmText = document.body.textContent ?? '';
  check(
    '删除排课先弹确认并说明后果',
    confirmText.includes('将删除') && confirmText.includes('8 秒内可撤销'),
    confirmText.slice(-80),
  );
  if (clickByText(document.body, '取消')) await flush(8);
  check(
    '取消删除后排课仍在',
    document.querySelector('[data-role="reminder-section"]') !== null &&
      (view.container.textContent ?? '').includes('高数'),
    '',
  );

  // 课前提醒：区块标题 + 「使用全局配置」子项开关（不再是标题态的复选框）
  const reminderSection = document.querySelector('[data-role="reminder-section"]');
  const globalSwitch = reminderSection?.querySelector<HTMLElement>('[role="switch"][aria-label="使用全局配置"]');
  check(
    '课前提醒为区块标题且全局配置是子项开关',
    reminderSection !== null &&
      (reminderSection.textContent ?? '').includes('课前提醒') &&
      globalSwitch != null &&
      globalSwitch.getAttribute('aria-checked') === 'true' &&
      reminderSection.querySelector('input[type="checkbox"][aria-label="使用全局配置"]') === null &&
      !(reminderSection.textContent ?? '').includes('本课程单独设置'),
    `switch=${globalSwitch?.getAttribute('aria-checked') ?? '(无)'}`,
  );
  if (globalSwitch != null) {
    globalSwitch.click();
    await flush(8);
    check(
      '关掉全局配置后出现本课程单独设置',
      (reminderSection?.textContent ?? '').includes('本课程单独设置') &&
        (reminderSection?.textContent ?? '').includes('保存提醒'),
      (reminderSection?.textContent ?? '').slice(-40),
    );
    await courseReminderCases(check);
    const section = document.querySelector('[data-role="reminder-section"]');
    section?.querySelector<HTMLElement>('[role="switch"][aria-label="使用全局配置"]')?.click();
    await flush(8);
    clickByText(document.body, courseReminderCopy.deleteConfirmButton);
    const cleared = await waitForAsync(async () => (await savedAdvances('course')).length === 0);
    check('切回全局配置：确认后删除本课程的各次提醒', cleared, (await savedAdvances('course')).join('、'));
  }
  // P0-03：详情关闭出口（✕ / Esc / 切页清空）
  const closeDetailButton = document.querySelector<HTMLElement>('[aria-label="关闭课程详情"]');
  check('课程详情有关闭按钮', closeDetailButton !== null, closeDetailButton?.tagName ?? '(无)');
  closeDetailButton?.click();
  await flush(8);
  check('点关闭按钮收起课程详情', document.querySelector('[data-role="reminder-section"]') === null, '');

  await tapLessonCard(view.container, '高数');
  await flush(6);
  check('重新打开详情后可再次关闭', document.querySelector('[data-role="reminder-section"]') !== null, '');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(8);
  check('Esc 关闭课程详情', document.querySelector('[data-role="reminder-section"]') === null, '');

  await tapLessonCard(view.container, '高数');
  await flush(6);
  clickByText(document.body, '设置');
  await flush(10);
  clickByText(document.body, '课表');
  await flush(10);
  check(
    '切到设置再回课表不残留详情',
    document.querySelector('[data-role="reminder-section"]') === null,
    '',
  );

  // C2：点空白格 → 虚线占位块 → 滚轮改节次 → 进课程表单预填（周二第 1 节是空的）
  const clickInfo = clickGridCell(view.container, 2);
  await flush(6);
  const slot = view.container.querySelector('[data-role="empty-slot"]');
  const wheel = view.container.querySelector('[data-role="period-wheel"]');
  check(
    '点空白格出现单节占位块',
    slot !== null && (wheel?.textContent ?? '').trim() === '第 1 节',
    `${(wheel?.textContent ?? '').trim()} | ${clickInfo}`,
  );
  wheel?.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true, deltaY: -100 }));
  await flush(6);
  check(
    '滚轮可扩展节次范围',
    (view.container.querySelector('[data-role="period-wheel"]')?.textContent ?? '').trim() === '第 1–2 节',
    `${(view.container.querySelector('[data-role="period-wheel"]')?.textContent ?? '').trim()}`,
  );
  check('滚轮改范围不弹出加课弹窗', document.querySelector('[aria-label="起始节"]') === null, '');
  // 真实鼠标点「＋」之前会先发 pointerdown：范围不能被列上的 pointerdown 重置成单节
  const plusButton = slot?.querySelector('button[aria-label="在此新建课程"]');
  if (plusButton instanceof window.HTMLElement) {
    plusButton.dispatchEvent(pointerEvent('pointerdown', { pointerId: 11, button: 0, clientX: 150, clientY: 104 }));
    plusButton.dispatchEvent(pointerEvent('pointerup', { pointerId: 11, clientX: 150, clientY: 104 }));
    await flush(4);
  }
  clickByLabel(view.container, '在此新建课程');
  await flush(12);
  const createdText = document.body.textContent ?? '';
  // 预填的周次应当是「当前查看的那一周」，所以只检查恰好压中一周，不写死周序号
  const pressedWeeks = [...document.querySelectorAll('[aria-label^="第 "][aria-label$=" 周"]')].filter(
    (item) => item.getAttribute('aria-pressed') === 'true',
  );
  check(
    '空白格新建预填星期与节次',
    createdText.includes('添加课程') &&
      createdText.includes('周二') &&
      createdText.includes('第 1 节') &&
      createdText.includes('第 2 节') &&
      createdText.includes('已选 1/20 周') &&
      pressedWeeks.length === 1,
    `weeks=${pressedWeeks.map((item) => item.getAttribute('aria-label')).join(',')} tail=${createdText.slice(-40)}`,
  );
  check(
    '点 + 保留占位块节次范围',
    triggerText('起始节') === '第 1 节' && triggerText('结束节') === '第 2 节',
    `${triggerText('起始节')} → ${triggerText('结束节')}`,
  );
  // C2a：课程名为空时保存禁用，并在字段下方给出错误文案（core 侧同样拒绝空名）
  const emptyNameSave = [...document.body.querySelectorAll('button')].find(
    (item) => (item.textContent ?? '').trim() === '保存',
  );
  const emptyNameErrorShown = (document.body.textContent ?? '').includes(courseFormCopy.nameRequired);
  check(
    '课程名为空时保存禁用并提示',
    emptyNameSave !== undefined && emptyNameSave.disabled && emptyNameErrorShown,
    `保存=${emptyNameSave === undefined ? '无' : emptyNameSave.disabled ? '禁用' : '可点'} / 提示=${
      emptyNameErrorShown ? '有' : '无'
    }`,
  );
  // 内容超过屏高的弹层必须留在视口内，并由正文区滚动（桌面居中 Dialog / 移动底部 Sheet 两种容器）
  const tallDialog = document.querySelector<HTMLElement>('[role="dialog"]');
  const tallBody = tallDialog?.querySelector<HTMLElement>('[data-role="dialog-body"], [data-role="sheet-body"]');
  const tallCapped = tallDialog?.className.includes('max-h-') === true;
  check(
    '弹层有高度上限且正文区可滚动',
    tallDialog !== null &&
      tallBody != null &&
      tallCapped &&
      tallBody.className.includes('overflow-y-auto'),
    `弹层=${tallCapped ? '有上限' : '无上限'} / 正文=${tallBody?.className.includes('overflow-y-auto') === true ? '可滚动' : '不可滚动'}`,
  );
  // P2-05：弹窗打开时全局快捷键不再动背景 —— ←/→ 不翻窗口、/ 不叠第二层搜索
  const windowStartInDialog = windowStartOf();
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await flush(20);
  check('弹窗打开时 → 不改背景窗口', windowStartOf() === windowStartInDialog, `${windowStartInDialog} → ${windowStartOf()}`);
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  await flush(20);
  check('弹窗打开时 ← 不改背景窗口', windowStartOf() === windowStartInDialog, windowStartOf());
  const dialogsBefore = document.querySelectorAll('[role="dialog"]').length;
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', bubbles: true }));
  await flush(12);
  check(
    '弹窗打开时 / 不叠第二层搜索',
    document.querySelectorAll('[role="dialog"]').length === dialogsBefore &&
      !(document.body.textContent ?? '').includes('课程、教师、地点、周次与日程'),
    `弹窗 ${dialogsBefore} → ${document.querySelectorAll('[role="dialog"]').length}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);
  check('取消后占位块消失', view.container.querySelector('[data-role="empty-slot"]') === null, '');

  // C2b：按住占位块本体拖动改范围 → 跨过已占用的格只提示不阻止 → 松手直接进课程表单
  clickGridCell(view.container, 1, 3);
  await flush(6);
  const bodySlot = view.container.querySelector('[data-role="empty-slot"]');
  check(
    '周一空白格出现单节占位块',
    bodySlot instanceof window.HTMLElement && slotRange(view.container) === '第 3 节',
    slotRange(view.container),
  );
  if (bodySlot instanceof window.HTMLElement) {
    const drag = dragEmptySlot(bodySlot);
    drag.down();
    await flush(4);
    check(
      '按住占位块本体出现拖动反馈',
      bodySlot.getAttribute('data-dragging') === 'true' &&
        view.container.querySelector('[data-role="empty-drag-label"]') !== null,
      `${bodySlot.getAttribute('data-dragging')}`,
    );
    drag.move(-2 * 56);
    await flush(4);
    check('拖动占位块可扩展节次范围', slotRange(view.container) === '第 1–3 节', slotRange(view.container));
    drag.move(0);
    await flush(4);
    check('拖动占位块可收缩回单节', slotRange(view.container) === '第 3 节', slotRange(view.container));
    drag.move(-2 * 56);
    await flush(4);
    const clashText = view.container.querySelector('[data-role="empty-clash"]')?.textContent ?? '';
    const clashToast = document.body.textContent ?? '';
    check(
      '跨越已占用格只提示不阻止',
      slotRange(view.container) === '第 1–3 节' &&
        clashText.includes('高等数学') &&
        clashToast.includes('与「高等数学」第 1–2 节重叠，仍可新建'),
      `${slotRange(view.container)} | ${clashText} | ${clashToast.includes('仍可新建')}`,
    );
    drag.up(-2 * 56);
    await flush(12);
    check(
      '拖动松手自动打开加课弹窗并预填范围',
      (document.body.textContent ?? '').includes('添加课程') &&
        triggerText('星期') === '周一' &&
        triggerText('起始节') === '第 1 节' &&
        triggerText('结束节') === '第 3 节' &&
        (document.body.textContent ?? '').includes('已选 1/20 周'),
      `${triggerText('星期')} ${triggerText('起始节')} → ${triggerText('结束节')}`,
    );
  }
  const nameBox = document.querySelector('[role="dialog"] input');
  if (nameBox instanceof window.HTMLInputElement) setInputValue(nameBox, '重叠测试课');
  await flush(4);
  const courseSave = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => (item.textContent ?? '').trim() === '保存',
  );
  courseSave?.click();
  // React 19 在首个微任务里刷新离散事件的状态：等一拍再断言，此时保存还没落库
  await Promise.resolve();
  const busyOverlay = document.querySelector('[data-role="busy-overlay"]');
  check(
    '保存时按钮带 aria-busy 并盖慢操作蒙版',
    courseSave !== undefined &&
      courseSave.getAttribute('aria-busy') === 'true' &&
      busyOverlay !== null,
    `按钮 aria-busy=${courseSave?.getAttribute('aria-busy') ?? '无'} / 蒙版=${busyOverlay === null ? '无' : '有'}`,
  );
  await flush(16);
  check(
    '重叠课程保存成功并提示',
    (view.container.textContent ?? '').includes('重叠测试课') &&
      (document.body.textContent ?? '').includes(courseFormCopy.overlap('高等数学', '第 1–2 节')),
    (document.body.textContent ?? '').slice(-70),
  );
  // I-10 回归：刚新建出来的课程卡也要能直接拖（不需要先按住等长按）
  check('新建的课程出现在课表', findLessonCard(view.container, '重叠测试课') !== null, '');
  const quickNewDrag = await quickDragLesson(view.container, '重叠测试课', { day: 3 });
  await flush(6);
  const newDragDialog = document.querySelector<HTMLElement>('[data-role="adjust-dialog"]');
  check(
    'I-10 新建的课程卡可直接拖动打开调课弹窗',
    quickNewDrag && newDragDialog !== null && (document.body.textContent ?? '').includes('重叠测试课'),
    `弹窗=${newDragDialog === null ? '无' : '有'}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);

  // C2b-2：多节占位块按住下半（下缘跟随）：向下继续扩展、向上收缩
  clickGridCell(view.container, 5, 1);
  await flush(6);
  clickByLabel(view.container, '下一节');
  await flush(4);
  clickByLabel(view.container, '下一节');
  await flush(4);
  const bottomSlot = view.container.querySelector('[data-role="empty-slot"]');
  check(
    '箭头按钮可把占位块扩到多节',
    bottomSlot instanceof window.HTMLElement && slotRange(view.container) === '第 1–3 节',
    slotRange(view.container),
  );
  if (bottomSlot instanceof window.HTMLElement) {
    // jsdom 没有布局：给占位块造一份几何，按下点才会落在下半（下缘跟随）
    stubRect(bottomSlot, 500, 102, 100, 152);
    const drag = dragEmptySlot(bottomSlot);
    drag.down();
    drag.move(56);
    await flush(4);
    check('多节占位块按住下半向下扩展', slotRange(view.container) === '第 1–4 节', slotRange(view.container));
    drag.move(-56);
    await flush(4);
    check('多节占位块按住下半向上收缩', slotRange(view.container) === '第 1–2 节', slotRange(view.container));
    drag.up(-56);
    await flush(12);
    check(
      '多节占位块松手也自动弹窗并预填',
      triggerText('起始节') === '第 1 节' && triggerText('结束节') === '第 2 节',
      `${triggerText('起始节')} → ${triggerText('结束节')}`,
    );
  }
  if (clickByText(document.body, '取消')) await flush(6);

  // C2b-3：多节占位块按住上半（上缘跟随）：起点随指针走
  clickGridCell(view.container, 6, 1);
  await flush(6);
  clickByLabel(view.container, '下一节');
  await flush(4);
  clickByLabel(view.container, '下一节');
  await flush(4);
  const topSlot = view.container.querySelector('[data-role="empty-slot"]');
  if (topSlot instanceof window.HTMLElement) {
    stubRect(topSlot, 600, 102, 100, 152);
    const drag = dragEmptySlot(topSlot, 110);
    drag.down();
    drag.move(56);
    await flush(4);
    check('按住占位块上半拖动时上缘跟随', slotRange(view.container) === '第 2–3 节', slotRange(view.container));
    drag.up(56);
    await flush(12);
    check(
      '按住上半松手也自动弹窗并预填',
      triggerText('起始节') === '第 2 节' && triggerText('结束节') === '第 3 节',
      `${triggerText('起始节')} → ${triggerText('结束节')}`,
    );
  }
  if (clickByText(document.body, '取消')) await flush(6);

  // C2b-4：空白格按下不松手直接拖出范围（第一次按下就要能拖），松手直接进加课弹窗
  const column = view.container.querySelector(`[data-day="7"]`);
  if (column instanceof window.HTMLElement) {
    stubRect(column, 700, 100);
    const downY = 104;
    const upY = 100 + 2 * 56 + 4;
    const cell = [...column.querySelectorAll('div')][0];
    const target = cell instanceof window.HTMLElement ? cell : column;
    target.dispatchEvent(pointerEvent('pointerdown', { pointerId: 51, button: 0, clientX: 750, clientY: downY }));
    await flush(6);
    check(
      '空白格按下即出现单节占位块',
      slotRange(view.container) === '第 1 节' && view.container.querySelector('[data-role="empty-slot"]') !== null,
      slotRange(view.container),
    );
    target.dispatchEvent(pointerEvent('pointermove', { pointerId: 51, clientX: 750, clientY: upY }));
    await flush(6);
    check(
      '不松手继续拖动即可扩成范围',
      slotRange(view.container) === '第 1–3 节' &&
        view.container.querySelector('[data-role="empty-drag-label"]') !== null,
      `${slotRange(view.container)} / 反馈=${view.container.querySelector('[data-role="empty-drag-label"]') === null ? '无' : '有'}`,
    );
    target.dispatchEvent(pointerEvent('pointerup', { pointerId: 51, clientX: 750, clientY: upY }));
    // 真实浏览器里 click 紧跟在 pointerup 之后：这里同样紧邻派发，验证收尾那次点击被抑制
    target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientY: upY }));
    await flush(12);
    check(
      '第一次按下拖出的范围直接进加课弹窗',
      (document.body.textContent ?? '').includes('添加课程') &&
        triggerText('星期') === '周日' &&
        triggerText('起始节') === '第 1 节' &&
        triggerText('结束节') === '第 3 节',
      `${triggerText('星期')} ${triggerText('起始节')} → ${triggerText('结束节')}`,
    );
    check(
      '拖动松手后的那次点击不另起占位块',
      view.container.querySelector('[data-role="empty-slot"]') === null &&
        (document.body.textContent ?? '').includes('添加课程'),
      `占位块=${view.container.querySelector('[data-role="empty-slot"]') === null ? '无' : slotRange(view.container)} / 弹窗=${(document.body.textContent ?? '').includes('添加课程') ? '在' : '不在'}`,
    );
  }
  if (clickByText(document.body, '取消')) await flush(6);

  // 只按一下不动（轻微抖动也算单击）：保留单节占位块，不弹加课弹窗
  // 选一个第 5 节一定空着、又不是今天的列：今天有概率论、周二与周四有线代（第 5–8 节）
  const todayDayOfWeek = new Date().getDay() === 0 ? 7 : new Date().getDay();
  const emptyDay = [1, 2, 3, 4, 5, 6, 7].find(
    (day) => day !== todayDayOfWeek && day !== 2 && day !== 4,
  ) ?? 1;
  clickGridCell(view.container, emptyDay, 5);
  await flush(8);
  check(
    '空白格单击（未拖动）只留单节占位块',
    slotRange(view.container) === '第 5 节' && document.querySelector('[aria-label="起始节"]') === null,
    `${slotRange(view.container)} @ 周${emptyDay}`,
  );
  // P2-05：节次范围是 spinbutton，补 ↑/↓/Enter/Esc 并更新 aria-valuenow
  const wheelOf = (): HTMLElement | null =>
    view.container.querySelector<HTMLElement>('[data-role="period-wheel"]');
  const wheelKey = (key: string): void => {
    wheelOf()?.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  };
  check(
    '节次范围是 spinbutton 且可键盘聚焦',
    wheelOf()?.getAttribute('role') === 'spinbutton' && wheelOf()?.tabIndex === 0,
    `role=${wheelOf()?.getAttribute('role') ?? '(无)'} tabindex=${wheelOf()?.tabIndex ?? '(无)'}`,
  );
  const wheelHint = document.getElementById(wheelOf()?.getAttribute('aria-describedby') ?? '');
  check(
    '节次范围用 aria-describedby 指向操作说明',
    (wheelHint?.textContent ?? '').trim() === weekCopy.periodWheelTitle,
    wheelHint?.textContent ?? '(无)',
  );
  wheelKey('ArrowDown');
  await flush(6);
  check(
    '↓ 扩展一节并更新 aria-valuenow',
    slotRange(view.container) === '第 5–6 节' && wheelOf()?.getAttribute('aria-valuenow') === '6',
    `${slotRange(view.container)} / now=${wheelOf()?.getAttribute('aria-valuenow') ?? '(无)'}`,
  );
  wheelKey('ArrowUp');
  await flush(6);
  check(
    '↑ 收回一节并更新 aria-valuenow',
    slotRange(view.container) === '第 5 节' && wheelOf()?.getAttribute('aria-valuenow') === '5',
    `${slotRange(view.container)} / now=${wheelOf()?.getAttribute('aria-valuenow') ?? '(无)'}`,
  );
  // 16–20px 的小控件用透明外扩到 44px：视觉尺寸不变，只在 className 上留可断言的标记
  const tapTargets = [...view.container.querySelectorAll<HTMLElement>('[data-tap-area="44"]')];
  check(
    '节次控件带 44px 透明命中区',
    tapTargets.length >= 3 && tapTargets.every((item) => (item.getAttribute('class') ?? '').includes('after:')),
    `${tapTargets.length} 个`,
  );
  wheelKey('Escape');
  await flush(6);
  check(
    'spinbutton 上按 Esc 取消占位块',
    view.container.querySelector('[data-role="empty-slot"]') === null,
    '',
  );
  // 重新开一个占位块，验证 Enter 直接进加课弹窗
  clickGridCell(view.container, emptyDay, 5);
  await flush(8);
  wheelKey('Enter');
  await flush(12);
  check(
    'spinbutton 回车直接打开加课弹窗',
    (document.body.textContent ?? '').includes('添加课程') &&
      triggerText('起始节') === '第 5 节' &&
      triggerText('结束节') === '第 5 节',
    `${triggerText('起始节')} → ${triggerText('结束节')}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);
  // 清掉占位块，避免影响后面的拖动调课断言
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);

  // C2c：拖动调课落到已占用的节次：仍然能调，只多一条重叠提醒
  await dragLesson(view.container, '高数', { day: 1, clientY: 216 });
  await flush(6);
  const overlapMoveText = document.body.textContent ?? '';
  check(
    '拖到已占用节次仍可打开调课弹窗',
    document.querySelector('[data-role="adjust-dialog"]') !== null && overlapMoveText.includes('第 3–4 节'),
    overlapMoveText.slice(-60),
  );
  const overlapMoveSubmit = [
    ...(document.querySelector('[data-role="adjust-dialog"]')?.querySelectorAll<HTMLButtonElement>('button') ?? []),
  ].at(-1);
  if ((overlapMoveSubmit?.textContent ?? '').trim() === adjustCopy.submit.move) {
    overlapMoveSubmit?.click();
    await flush(16);
  }
  check(
    '重叠调课保存成功并提示',
    (document.body.textContent ?? '').includes(adjustCopy.overlapToast('重叠测试课', '第 1–3 节')),
    (document.body.textContent ?? '').slice(-70),
  );
  // 「这一次」的调课要在课表里落到两个位置：原位置灰显标「已调课」，目标位置标「调课」
  const movedOutCard = view.container.querySelector('[data-tone="movedOut"]');
  const movedInCard = view.container.querySelector('[data-role="moved-in-label"]')?.closest('[data-tone]') ?? null;
  check(
    '这一次调课后课表标出原位置与落点',
    movedOutCard !== null &&
      (movedOutCard.querySelector('[data-role="moved-out-label"]')?.textContent ?? '').trim() === '已调课' &&
      (movedOutCard.textContent ?? '').includes('高数') &&
      movedInCard !== null &&
      (movedInCard.textContent ?? '').includes('高数') &&
      movedOutCard.className.includes('opacity-45'),
    `${movedOutCard?.textContent?.trim() ?? '(无原位置)'} / ${movedInCard?.textContent?.trim() ?? '(无落点)'}`,
  );
  const switchedToSchedule = clickByText(view.container, '日程');
  await flush(10);
  const scheduleText = view.container.textContent ?? '';
  check('切到日程页', switchedToSchedule && scheduleText.includes('倒计时'), scheduleText.slice(0, 60));
  // 学期概览卡片：周次、课时、每周分布、课程进度与考试都由本机数据算出；不显示任何出勤信息
  const statsRoot = view.container.querySelector<HTMLElement>('[data-role="semester-stats"]');
  const statsText = statsRoot?.textContent ?? '';
  check(
    '学期概览卡片显示学期周次与已上过 / 待上节数',
    statsRoot !== null &&
      statsText.includes('学期概览') &&
      /第 \d+ 周 \/ 共 20 周/.test(statsText) &&
      /已上 \d+ 节/.test(statsText) &&
      /待上 \d+ 节/.test(statsText),
    statsText.slice(0, 80),
  );
  check(
    '学期概览卡片显示每周课时、课程进度与考试，不显示出勤',
    !statsText.includes('出勤') &&
      (statsRoot?.querySelectorAll('[data-role="semester-stats-weeks-chart"] [role="listitem"]').length ?? 0) === 20 &&
      (statsRoot?.querySelector('[data-role="semester-stats-exams"]')?.textContent ?? '').includes('期末模拟考') &&
      (statsRoot?.querySelector('[data-role="semester-stats-courses"]')?.textContent ?? '').includes('往期课') &&
      (statsRoot?.querySelector('[data-role="semester-stats-export"]')?.textContent ?? '').includes('导出报表'),
    [
      statsRoot?.querySelector('[data-role="semester-stats-courses"]')?.textContent?.trim(),
      statsRoot?.querySelector('[data-role="semester-stats-exams"]')?.textContent?.trim(),
    ].join(' | '),
  );
  // 空学期：直接挂卡片正文，断言空态与「去添加课程」入口
  const emptyStatsData = {
    timeZone: 'Asia/Shanghai',
    today: todayText,
    lessonsByDate: new Map(),
    reschedules: [],
    exams: [],
    todos: [],
    courses: [],
    semester: null,
  } as unknown as AppData;
  const emptyStats = mount(<SemesterStatsCard data={emptyStatsData} onAddTodo={() => {}} />);
  await flush(4);
  check(
    '学期概览：空学期显示空态与去添加课程入口',
    emptyStats.container.querySelector('[data-role="semester-stats-empty"]') !== null &&
      [...emptyStats.container.querySelectorAll('button')].some(
        (item) => (item.textContent ?? '').trim() === '添加课程',
      ),
    (emptyStats.container.textContent ?? '').slice(0, 60),
  );
  emptyStats.root.unmount();
  emptyStats.container.remove();
  // 视图进入过渡：切页后视图根节点带 dt-view-enter，且根节点的 data-motion 同时存在
  const viewRoot = view.container.querySelector('[data-role="view-root"]');
  check(
    '切页后视图根节点带进入过渡类',
    viewRoot !== null &&
      viewRoot.classList.contains('dt-view-enter') &&
      (document.documentElement.dataset.motion ?? '') !== '',
    `class=${viewRoot?.className ?? '(无)'} motion=${document.documentElement.dataset.motion ?? '(无)'}`,
  );
  // 日程页收敛为「顶部一行 + 时间线 + 侧栏卡片」：新增动作在悬浮「＋」，调课等收进「⋯」
  check(
    '日程页默认只剩顶部一行与时间线',
    view.container.querySelector('button[aria-label="搜索"]') !== null &&
      view.container.querySelector('summary[aria-label="添加"]') === null &&
      view.container.querySelector('summary[aria-label="更多操作"]') !== null &&
      view.container.querySelector('[aria-label="日程侧栏"]') !== null,
    '',
  );
  // P1-01：新增动作清单各处同源；「AI 助手」跟随 FEATURES.ai（三个渠道均可见）。桌面宽度的日程「添加」菜单在后面的桌面用例里核对
  const EXPECTED_ADD_ACTIONS = ['加课程', '加待办', '加考试', '导入课表', ...(featureVisible('ai') ? ['AI 助手'] : [])];
  // 移动端 FAB → 底部 Sheet，与菜单同一份清单，且必须含「加考试」
  const mobileFab = view.container.querySelector<HTMLElement>('button[aria-label="添加"]');
  mobileFab?.click();
  await flush(10);
  const fabActions = [...document.querySelectorAll<HTMLElement>('[data-role="add-actions"] button')].map((item) =>
    (item.textContent ?? '').trim(),
  );
  check(
    'P1-01 移动 FAB 底部 Sheet 与菜单同一份清单且含「加考试」',
    mobileFab !== null &&
      fabActions.join('/') === EXPECTED_ADD_ACTIONS.join('/') &&
      fabActions.includes('加考试'),
    fabActions.join(' / ') || '(无)',
  );
  if (clickByText(document.body, '加考试')) await flush(14);
  const fabExamKind = document.querySelector('[aria-label="待办类型：考试"]');
  check(
    'P1-01 移动 FAB 点「加考试」打开考试表单且类型选中',
    fabExamKind?.getAttribute('aria-pressed') === 'true' &&
      document.querySelector('[aria-label="开考时间"]') !== null,
    `类型选中=${fabExamKind?.getAttribute('aria-pressed') ?? '(无表单)'}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);
  // ① 时间线课程显示开始–结束；② 行内「调课」按钮移除，改为点课程进详情再调课
  const seededHolidays = new Set<string>(builtinHolidays());
  seededHolidays.delete(addDays(holidayStartText, -1));
  seededHolidays.add(holidayStartText);
  seededHolidays.add(holidaySecondText);
  // 拖动测试会改高数的排课，这里只挑没被动过的线代：周二 14:00–15:40 与周四 16:00–17:40
  const timelinePicks = [
    { date: addDays(seededMonday, 8), range: '14:00–15:40', course: '线性代数' },
    { date: addDays(seededMonday, 10), range: '16:00–17:40', course: '线性代数' },
    { date: addDays(seededMonday, 7), range: '08:00–09:40', course: '高等数学' },
  ];
  const picked = timelinePicks.find((item) => !seededHolidays.has(item.date)) ?? timelinePicks[0]!;
  const dateBox = view.container.querySelector('input[aria-label="查看日期"]');
  if (dateBox instanceof window.HTMLInputElement) setInputValue(dateBox, picked.date);
  await flush(10);
  const rangeText = (view.container.querySelector('[data-role="lesson-time"]')?.textContent ?? '').trim();
  check('日程时间线课程显示开始–结束', rangeText === picked.range, `${rangeText} @ ${picked.date}`);
  check('时间线行不再有行内调课按钮', !hasLabel(view.container, '调课：'), '');
  // 课程条目不再显示「第 X 节」：左侧时间列、性质标签与标题都还在，只是不再有节次文案
  const timelineLessonRowSample = view.container.querySelector('[data-role="timeline-row"][data-kind="lesson"]');
  const lessonRowText = (timelineLessonRowSample?.textContent ?? '').trim();
  check(
    '日程课程条目不显示第 X 节',
    timelineLessonRowSample !== null &&
      rangeText === picked.range &&
      !/第\s*\d+(\s*[-–]\s*\d+)?\s*节/.test(lessonRowText) &&
      lessonRowText.includes(picked.course) &&
      (timelineLessonRowSample.querySelector('[data-role="timeline-nature"]')?.textContent ?? '').trim() ===
        '课程',
    `${rangeText} | ${lessonRowText}`,
  );

  const timelineLessonRow = view.container.querySelector('[data-role="timeline-lesson"]');
  let rowClicked = false;
  if (timelineLessonRow instanceof window.HTMLElement) {
    timelineLessonRow.click();
    rowClicked = true;
  }
  await flush(14);
  check(
    '点时间线课程打开课程详情',
    rowClicked &&
      document.querySelector('[aria-label="调课"]') !== null &&
      (document.body.textContent ?? '').includes('删除整门课'),
    (document.body.textContent ?? '').slice(-60),
  );
  if (clickByLabel(document.body, '调课')) await flush(14);
  const adjustFromDate = document.querySelector<HTMLInputElement>('input[aria-label="原日期"]');
  check(
    '详情页调课入口打开同一个调课弹窗并预填课次',
    document.querySelector('[data-role="adjust-dialog"]') !== null &&
      (document.body.textContent ?? '').includes('临时加课') &&
      triggerText('课程') === picked.course &&
      adjustFromDate instanceof window.HTMLInputElement &&
      adjustFromDate.value === picked.date,
    `${triggerText('课程')} / ${adjustFromDate instanceof window.HTMLInputElement ? adjustFromDate.value : '(无)'}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);

  // —— 日程时间线（重做后）：按结束时间自动完成、已完成分组、性质标签、地点与颜色条 ——
  const setViewDate = async (date: string): Promise<void> => {
    const box = view.container.querySelector('input[aria-label="查看日期"]');
    if (box instanceof window.HTMLInputElement) setInputValue(box, date);
    await flush(10);
  };
  const rowsIn = (role: string): Element[] => [
    ...view.container.querySelectorAll(`[data-role="${role}"] [data-role="timeline-row"]`),
  ];
  const rowIn = (role: string, text: string): Element | undefined =>
    rowsIn(role).find((row) => (row.textContent ?? '').includes(text));
  const rowsText = (role: string): string =>
    rowsIn(role)
      .map((row) => (row.textContent ?? '').trim())
      .join(' | ');
  const natureOf = (row: Element | null | undefined): string =>
    row?.querySelector('[data-role="timeline-nature"]')?.textContent?.trim() ?? '(无)';
  const doneGroup = (): Element | null => view.container.querySelector('[data-role="timeline-completed"]');
  const doneToggle = (): Element | null => view.container.querySelector('[data-role="timeline-completed-toggle"]');
  const doneList = (): Element | null => view.container.querySelector('[data-role="timeline-completed-list"]');
  const mainList = (): Element | null => view.container.querySelector('[data-role="timeline-main"]');

  // ① 上一天（周日的第 9-10 节晚课已经结束）：没人勾选也自动完成；
  //    同一天「没有时间」的待办不受影响，仍然留在主列表里。
  const pastDate = addDays(seededMonday, -1);
  await setViewDate(pastDate);
  const pastCourseRow = rowIn('timeline-completed', '往期课');
  const noTimeRow = rowIn('timeline-main', '无时间待办');
  const courseNature = natureOf(pastCourseRow);
  const todoNature = natureOf(noTimeRow);
  check(
    '日程时间线：过期的课自动归入已完成',
    pastCourseRow !== undefined &&
      pastCourseRow.getAttribute('data-auto') === 'true' &&
      !rowsText('timeline-main').includes('往期课'),
    `已完成=${rowsText('timeline-completed').slice(0, 40)} / 主=${rowsText('timeline-main').slice(0, 40)}`,
  );
  check(
    '日程时间线：没有时间的条目永不自动完成',
    noTimeRow !== undefined &&
      noTimeRow.getAttribute('data-auto') === null &&
      !rowsText('timeline-completed').includes('无时间待办'),
    `主=${rowsText('timeline-main').slice(0, 40)}`,
  );
  const colorBar = pastCourseRow?.querySelector('[data-role="timeline-color"]');
  const locationLine = pastCourseRow?.querySelector('[data-role="timeline-location"]');
  const plainColor = noTimeRow?.querySelector('[data-role="timeline-color"]')?.getAttribute('data-color') ?? '';
  check(
    '日程时间线：条目有定位图标的地点行与颜色条',
    (locationLine?.textContent ?? '').includes('实验楼-501') &&
      locationLine?.querySelector('[aria-hidden="true"]') !== null &&
      (colorBar?.getAttribute('data-color') ?? '') !== '' &&
      plainColor === 'var(--dt-primary)',
    `地点=${locationLine?.textContent?.trim() ?? '(无)'} 色=${colorBar?.getAttribute('data-color') ?? '(无)'} 无颜色=${plainColor}`,
  );
  const groupNode = doneGroup();
  const mainNode = mainList();
  check(
    '日程时间线：已完成分组置顶且标题带条数',
    groupNode !== null &&
      mainNode !== null &&
      (groupNode.compareDocumentPosition(mainNode) & window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      (doneToggle()?.textContent ?? '').includes(`已完成 ${rowsIn('timeline-completed').length}`) &&
      groupNode.getAttribute('data-count') === String(rowsIn('timeline-completed').length) &&
      rowsIn('timeline-completed').length === 1,
    `count=${groupNode?.getAttribute('data-count')} 行=${rowsIn('timeline-completed').length}`,
  );
  check(
    '日程时间线：还有未完成条目时已完成分组默认收起',
    (mainList()?.textContent ?? '').includes('无时间待办') &&
      doneToggle()?.getAttribute('aria-expanded') === 'false' &&
      doneList()?.hasAttribute('hidden') === true,
    `aria=${doneToggle()?.getAttribute('aria-expanded') ?? '(无)'}`,
  );
  const collapsedToggle = doneToggle();
  if (collapsedToggle instanceof window.HTMLElement) collapsedToggle.click();
  await flush(6);
  check(
    '日程时间线：点标题可手动展开已完成分组',
    doneToggle()?.getAttribute('aria-expanded') === 'true' && doneList()?.hasAttribute('hidden') === false,
    `aria=${doneToggle()?.getAttribute('aria-expanded') ?? '(无)'}`,
  );

  // ② 再往前挑一个非假日的过去日期：那天只剩已经结束的课 → 已完成分组自动展开
  let allDoneDate = addDays(seededMonday, -2);
  for (let step = 3; step <= 14 && seededHolidays.has(allDoneDate); step += 1) {
    allDoneDate = addDays(seededMonday, -step);
  }
  await setViewDate(allDoneDate);
  const allDoneToggle = doneToggle();
  const allDoneList = doneList();
  check(
    '日程时间线：全部完成时已完成分组自动展开',
    doneGroup() !== null &&
      rowsIn('timeline-main').length === 0 &&
      rowsIn('timeline-completed').length > 0 &&
      allDoneToggle?.getAttribute('aria-expanded') === 'true' &&
      allDoneList?.hasAttribute('hidden') === false,
    `${allDoneDate}：主 ${rowsIn('timeline-main').length} / 已完成 ${rowsIn('timeline-completed').length} / aria=${allDoneToggle?.getAttribute('aria-expanded') ?? '(无)'}`,
  );

  // ③ 过期待办在线代那天（+8）：自动完成但不回写数据库
  await setViewDate(addDays(seededMonday, 8));
  const probe = validatedStorage(await openIndexedDbStorage());
  const overdueRow = await probe.collection<Record<string, unknown>>('events').get(overdueTodoId);
  check(
    '日程时间线：过期待办自动完成且不回写数据库',
    rowIn('timeline-completed', '过期待办') !== undefined &&
      rowIn('timeline-main', '过期待办') === undefined &&
      overdueRow !== undefined &&
      overdueRow['done'] === 0,
    `done=${overdueRow === undefined ? '(未找到)' : String(overdueRow['done'])}`,
  );
  // 再切到窗口内的周一（调课落点与另外两条种子在那天）核对四种性质标签
  await setViewDate(addDays(seededMonday, 7));
  const adjustNature = natureOf(view.container.querySelector('[data-kind="adjust"]'));
  const examNature = natureOf(rowIn('timeline-main', '期末模拟考'));
  check(
    '日程时间线：显示条目性质标签（课程/调整/日程/考试）',
    courseNature === '课程' && adjustNature === '调整' && todoNature === '日程' && examNature === '考试',
    `课程=${courseNature} 调整=${adjustNature} 日程=${todoNature} 考试=${examNature}`,
  );

  // ④ 停课：日程里默认已完成（进已完成分组、不计入未完成），课表里灰显并标注「停课」
  const cancelDate = addDays(seededMonday, 9);
  await setViewDate(cancelDate);
  if (clickMenu(view.container, '更多操作', '当天全部停课')) await flush(18);
  // 「显示停课课程」默认关：时间线不列停课条目，课表也不画停课课次
  check(
    '显示停课课程默认关：日程时间线不列停课条目',
    rowIn('timeline-completed', '往期课') === undefined && rowIn('timeline-main', '往期课') === undefined,
    `已完成=${rowsText('timeline-completed').slice(0, 40)} / 主=${rowsText('timeline-main').slice(0, 40)}`,
  );
  if (clickByText(view.container, '课表')) await flush(16);
  const hiddenCancelledCards = view.container.querySelectorAll('[data-tone="cancelled"]').length;
  check(
    '显示停课课程默认关：课表不画停课课次',
    hiddenCancelledCards === 0 && view.container.querySelector('[data-role="cancelled-label"]') === null,
    `停课卡 ${hiddenCancelledCards} 张`,
  );
  // 设置 · 课表显示：「显示停课课程」开关默认关，打开后继续核对停课的显示
  await gotoSettings();
  await openSettingsGroup(view.container, '课表显示');
  const showCancelledSwitch = (): HTMLElement | null =>
    view.container.querySelector<HTMLElement>('[role="switch"][aria-label="显示停课课程"]');
  check(
    '课表显示卡有「显示停课课程」开关，默认关',
    showCancelledSwitch()?.getAttribute('aria-checked') === 'false' &&
      (settingsPanel(view.container)?.textContent ?? '').includes('显示停课课程'),
    `aria-checked=${showCancelledSwitch()?.getAttribute('aria-checked') ?? '(无开关)'}`,
  );
  showCancelledSwitch()?.click();
  await flush(16);
  check(
    '打开「显示停课课程」后开关为开',
    showCancelledSwitch()?.getAttribute('aria-checked') === 'true',
    `aria-checked=${showCancelledSwitch()?.getAttribute('aria-checked') ?? '(无开关)'}`,
  );
  if (clickByText(view.container, '日程')) await flush(12);
  await setViewDate(cancelDate);
  const cancelledRow = rowIn('timeline-completed', '往期课');
  check(
    '日程时间线：停课默认已完成并进已完成分组',
    cancelledRow !== undefined &&
      cancelledRow.getAttribute('data-done') === 'true' &&
      cancelledRow.getAttribute('data-completed') === 'true' &&
      !rowsText('timeline-main').includes('往期课'),
    `已完成=${rowsText('timeline-completed').slice(0, 40)} / 主=${rowsText('timeline-main').slice(0, 40)}`,
  );
  check(
    '日程时间线：停课条目写明停课',
    (cancelledRow?.textContent ?? '').includes('停课'),
    cancelledRow?.textContent?.trim() ?? '(无)',
  );
  // 停课条目的时间列只写「停课」，原节次与时间挪到副标题
  const cancelledStatus = cancelledRow?.querySelector('[data-role="timeline-status"]')?.textContent?.trim() ?? '(无)';
  check(
    '日程时间线：停课条目时间列显示停课，副标题是原节次',
    cancelledRow?.getAttribute('data-kind') === 'adjust' &&
      cancelledStatus === '停课' &&
      (cancelledRow?.textContent ?? '').includes('第 9–10 节'),
    `${cancelledStatus} / ${cancelledRow?.textContent?.trim() ?? '(无)'}`,
  );
  if (clickByText(view.container, '课表')) await flush(16);
  const cancelledCard = view.container.querySelector('[data-tone="cancelled"]');
  check(
    '停课的这节课在课表里灰显并标注',
    cancelledCard !== null &&
      (cancelledCard.querySelector('[data-role="cancelled-label"]')?.textContent ?? '').trim() === '停课' &&
      cancelledCard.className.includes('opacity-45') &&
      (cancelledCard.textContent ?? '').includes('往期'),
    cancelledCard?.textContent?.trim() ?? '(无)',
  );
  // I-09：停课卡不参与拖动，但也不能吃掉页面滚动（touch-action 只留纵向滚动）
  const cancelledCell = cancelledCard?.closest('[data-role="lesson-cell"]');
  check(
    'I-09 停课卡不参与拖动也不吃滚动',
    cancelledCell instanceof window.HTMLElement &&
      cancelledCell.style.touchAction === 'pan-y' &&
      !(cancelledCard?.className ?? '').includes('cursor-grab'),
    `touch-action=${cancelledCell instanceof window.HTMLElement ? cancelledCell.style.touchAction : '(无)'} / grab=${
      (cancelledCard?.className ?? '').includes('cursor-grab') ? '有' : '无'
    }`,
  );
  // 单击停课的课次：详情顶部写明已停课，并给出修改 / 删除调整
  cancelledCard?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await flush(10);
  const adjustSection = document.querySelector('[data-role="lesson-adjustment"]');
  const adjustSectionText = adjustSection?.textContent ?? '';
  check(
    '单击停课课次：详情显示停课说明与修改、删除调整',
    adjustSectionText.includes(`${cancelDate} 这一次已停课`) &&
      adjustSectionText.includes('修改调整') &&
      adjustSectionText.includes('删除调整'),
    adjustSectionText.trim() || '(无)',
  );
  document.querySelector<HTMLElement>('[aria-label="关闭课程详情"]')?.click();
  await flush(6);
  if (clickByText(view.container, '日程')) await flush(12);

  await openAddAction(view.container, '加待办');
  const examKindButton = document.querySelector<HTMLElement>('[aria-label="待办类型：考试"]');
  examKindButton?.click();
  await flush(8);
  check(
    '加待办入口可选考试类型',
    document.body.textContent?.includes('添加待办') === true &&
      examKindButton !== null &&
      document.querySelector('[aria-label="开考时间"]') !== null &&
      (document.querySelector('[aria-label="开启倒计时"]')?.getAttribute('aria-checked') ?? '') === 'true',
    `类型按钮=${examKindButton === null ? '无' : '有'}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);

  await openAddAction(view.container, '加待办');
  check(
    '加待办可关联课程并带提醒',
    document.querySelector('[aria-label="关联课程"]') !== null &&
      document.querySelector('[aria-label="待办提前提醒"]') !== null &&
      document.querySelector('[aria-label="开启倒计时"]') !== null &&
      document.querySelector('[aria-label="需要手动确认完成"]') !== null &&
      document.querySelector('[aria-label="自定义时间"]') !== null &&
      document.querySelector('[aria-label="显示在课表上"]') !== null,
    '',
  );
  await todoAdvanceCases(check);
  // 打开「自定义时间」：给出真实起止时间，不再填节次
  const customSwitch = document.querySelector<HTMLElement>('[aria-label="自定义时间"]');
  customSwitch?.click();
  await flush(8);
  check(
    '自定义时间给出起止时间',
    document.querySelector('[aria-label="开始时间"]') !== null &&
      document.querySelector('[aria-label="结束时间"]') !== null,
    '',
  );
  if (clickByText(document.body, '取消')) await flush(6);
  check('日程与作业合并为一个入口', !scheduleText.includes('加作业/汇报'), '');

  // 改实验：单击时间线里的实验进详情，改名保存后必须写回
  const labRow = [...view.container.querySelectorAll('[data-role="timeline-row"]')].find((row) =>
    (row.textContent ?? '').includes('物理实验'),
  );
  const labOpen = labRow?.querySelector('[data-role="timeline-event"]');
  if (labOpen instanceof window.HTMLElement) labOpen.click();
  await flush(14);
  const labTitleInput = document.querySelector('[aria-label="实验名称"]');
  if (labTitleInput instanceof window.HTMLInputElement) setInputValue(labTitleInput, '物理实验（改）');
  await flush(6);
  const labSaved = clickByText(document.body, '保存');
  await flush(24);
  check(
    '改实验保存后写回时间线',
    labOpen !== null &&
      labSaved &&
      (view.container.textContent ?? '').includes('物理实验（改）'),
    `入口=${labOpen === null ? '无' : '有'}；保存=${labSaved ? '已点' : '未找到'}`,
  );

  // 倒计时卡片：显示类型与所属课程
  check(
    '倒计时条目显示类型与所属课程',
    (view.container.querySelector('[data-role="countdown-type"]')?.textContent ?? '').trim() === '日程' &&
      (view.container.querySelector('[data-role="countdown-course"]')?.textContent ?? '').includes('概率论'),
    `${view.container.querySelector('[data-role="countdown-type"]')?.textContent ?? '(无类型)'} / ${
      view.container.querySelector('[data-role="countdown-course"]')?.textContent ?? '(无课程)'
    }`,
  );

  // 原来的「倒计时」与「日期与倒计时」已合并成一张卡：桌上不再有第二个标题
  const countdownHeading = [...view.container.querySelectorAll<HTMLElement>('span')].find(
    (item) => (item.textContent ?? '').trim() === '倒计时' && item.className.includes('font-semibold'),
  );
  const countdownCardRoot = countdownHeading?.parentElement ?? null;
  check(
    '开学假期徽标与条目倒计时合并在一张卡片里',
    (document.body.textContent ?? '').includes('日期与倒计时') === false &&
      countdownCardRoot !== null &&
      countdownCardRoot.querySelector('[data-role="countdown-row"]') !== null,
    `卡片根=${countdownCardRoot === null ? '无' : '有'}`,
  );

  // 长标题不能撑宽条目：jsdom 没有布局，只查类名
  const layoutRow = view.container.querySelector('[data-role="countdown-row"]');
  const layoutTitle = [...(layoutRow?.querySelectorAll('span') ?? [])].find((item) => (item.textContent ?? '').trim() === '组会');
  const autoGrids: string[] = [];
  for (let node = layoutRow?.parentElement ?? null; node !== null && node !== countdownCardRoot; node = node.parentElement) {
    const names = [...node.classList];
    if (names.includes('grid') && !names.some((name) => name.startsWith('grid-cols-'))) autoGrids.push(node.className);
  }
  const unshrinkable: string[] = [];
  for (let node = layoutTitle?.parentElement ?? null; node !== null; node = node === layoutRow ? null : node.parentElement) {
    if (!node.classList.contains('min-w-0')) unshrinkable.push(node.className);
  }
  const titleTruncates = layoutTitle?.classList.contains('truncate') === true;
  check(
    '倒计时条目不会被长标题撑出页边',
    titleTruncates && autoGrids.length === 0 && unshrinkable.length === 0,
    `标题截断=${titleTruncates ? '有' : '无'}；没写列宽的 grid=${autoGrids.join(' | ') || '无'}；缺 min-w-0=${unshrinkable.join(' | ') || '无'}`,
  );

  // 倒计时卡片：可以直接勾完成，也可以点进详情
  const countdownDone = [...view.container.querySelectorAll('input[type="checkbox"]')].find(
    (box) => box.getAttribute('aria-label') === '标记完成：组会',
  );
  if (countdownDone instanceof window.HTMLInputElement) {
    countdownDone.click();
    await flush(18);
  }
  check(
    '倒计时条目可直接勾选完成',
    countdownDone !== undefined &&
      [...view.container.querySelectorAll('[data-role="countdown-row"]')].some(
        (node) => (node.textContent ?? '').includes('组会') && node.querySelector('.line-through') !== null,
      ),
    countdownDone === undefined ? '倒计时里没有勾选框' : '已勾选',
  );
  // 勾回来，后面的「已完成待办」用例仍从「未完成」开始
  const countdownUndo = [...view.container.querySelectorAll('input[type="checkbox"]')].find(
    (box) => box.getAttribute('aria-label') === '标记完成：组会',
  );
  if (countdownUndo instanceof window.HTMLInputElement) {
    countdownUndo.click();
    await flush(18);
  }

  // 倒计时卡片：点条目进同一条待办的详情编辑
  const countdownRow = view.container.querySelector('[data-role="countdown-row"]');
  if (countdownRow instanceof window.HTMLElement) countdownRow.click();
  await flush(14);
  check(
    '倒计时条目单击可编辑',
    countdownRow !== null &&
      (document.body.textContent ?? '').includes('待办详情') &&
      (document.querySelector('[aria-label="标题"]') as HTMLInputElement | null)?.value === '组会',
    `卡片=${countdownRow === null ? '无' : '有'}；详情=${(document.body.textContent ?? '').includes('待办详情') ? '已开' : '未开'}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);

  // 已完成的待办：勾掉之后展开已完成分组，点整行仍要能编辑
  const meetingCheckbox = [...view.container.querySelectorAll('input[type="checkbox"]')].find(
    (box) => box.getAttribute('aria-label') === '标记完成：组会',
  );
  if (meetingCheckbox instanceof window.HTMLInputElement) {
    meetingCheckbox.click();
    await flush(18);
  }
  const completedToggle = [...view.container.querySelectorAll('button')].find((node) =>
    (node.textContent ?? '').includes('已完成'),
  );
  if (completedToggle instanceof window.HTMLElement && completedToggle.getAttribute('aria-expanded') !== 'true') {
    completedToggle.click();
    await flush(12);
  }
  const completedRow = [...view.container.querySelectorAll('[data-role="timeline-completed-list"] [data-role="timeline-row"]')].find(
    (row) => (row.textContent ?? '').includes('组会'),
  );
  if (completedRow instanceof window.HTMLElement) completedRow.click();
  await flush(14);
  check(
    '已完成的待办点击也能编辑',
    completedRow !== undefined &&
      (document.body.textContent ?? '').includes('待办详情') &&
      (document.querySelector('[aria-label="标题"]') as HTMLInputElement | null)?.value === '组会',
    `已完成行=${completedRow === undefined ? '未找到' : '已点击'}；详情=${(document.body.textContent ?? '').includes('待办详情') ? '已开' : '未开'}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);

  check(
    '日程可切换日期与设置假日',
    view.container.querySelector('[aria-label="前一天"]') !== null &&
      view.container.querySelector('[aria-label="查看日期"]') !== null &&
      view.container.querySelector('[aria-label="后一天"]') !== null &&
      view.container.querySelector('summary[aria-label="更多操作"]') !== null &&
      [...view.container.querySelectorAll('[role="menu"][aria-label="更多操作"] [role="menuitem"]')].some((item) =>
        ['设为假日', '设为非假日'].includes((item.textContent ?? '').trim()),
      ),
    '',
  );
  // 页脚的「刷新」按钮与统计已收进顶部日期行：没有手动刷新，统计常驻
  const scheduleStats = view.container.querySelector('[data-role="schedule-stats"]');
  const scheduleRefresh = [...view.container.querySelectorAll('button')].find(
    (node) => (node.textContent ?? '').trim() === '刷新',
  );
  check(
    '日程页统计并入顶部日期行且不再提供「刷新」',
    scheduleStats !== null &&
      (scheduleStats.textContent ?? '').includes('条待办') &&
      scheduleRefresh === undefined,
    `统计=${scheduleStats?.textContent?.trim() ?? '(无)'} 刷新=${scheduleRefresh === undefined ? '无' : '有'}`,
  );
  const openAdjustTrimmed = clickMenu(view.container, '更多操作', '调课');
  if (openAdjustTrimmed) await flush(12);
  const adjustText = document.body.textContent ?? '';
  const adjustDialogOpened = document.querySelector('[data-role="adjust-dialog"]') !== null;
  // 模式按钮与主按钮同名（改期 / 停课 / 调休 / 改为考试）：主按钮取弹窗里最后一个按钮
  const adjustSubmitLabel = (): string =>
    (
      [...(document.querySelector('[data-role="adjust-dialog"]')?.querySelectorAll('button') ?? [])].at(-1)
        ?.textContent ?? ''
    ).trim();
  check(
    '调课弹窗含五个主操作',
    openAdjustTrimmed &&
      adjustDialogOpened &&
      ['改期', '停课', '调休', '临时加课', '改为考试'].every((label) => adjustText.includes(label)),
    '',
  );
  check('改期可直接选课与课次', document.querySelector('[aria-label="课程"]') !== null, '');
  check(
    '改期有四个生效范围',
    ['这一次', '每周', '指定周', '指定日期'].every((label) => adjustText.includes(label)),
    '',
  );
  check('改期主按钮为「改期」', adjustSubmitLabel() === adjustCopy.submit.move, adjustSubmitLabel());
  if (clickByText(document.body, '调休')) await flush(8);
  check(
    '调休为指定两天且主按钮为「调休」',
    document.querySelector('[aria-label="原日期课表"]') !== null &&
      document.querySelector('[aria-label="目标上课日"]') !== null &&
      adjustSubmitLabel() === adjustCopy.submit.swap,
    adjustSubmitLabel(),
  );
  if (clickByText(document.body, '停课')) await flush(8);
  check(
    '停课主按钮为「停课」',
    adjustSubmitLabel() === adjustCopy.submit.cancel,
    adjustSubmitLabel(),
  );
  if (clickByText(document.body, '临时加课')) await flush(8);
  check('临时加课可自定义名称', document.querySelector('[aria-label="或自定义课程名称"]') !== null, '');
  check('临时加课主按钮为「加课」', adjustSubmitLabel() === adjustCopy.submit.extra, adjustSubmitLabel());
  // I-11：把这次课改成考试 —— 日期取调整后日期、节次换钟点、可写备注，主按钮随之变化
  if (clickByText(document.body, '改为考试')) await flush(8);
  check(
    'I-11 改为考试给出日期、节次与备注',
    document.querySelector('[aria-label="考试日期"]') !== null &&
      document.querySelector('[aria-label="考试起始节"]') !== null &&
      document.querySelector('[aria-label="考试结束节"]') !== null &&
      document.querySelector('[aria-label="考试备注"]') !== null &&
      (document.body.textContent ?? '').includes('原课次从课表移除'),
    `主按钮=${adjustSubmitLabel()}`,
  );
  check(
    'I-11 改为考试主按钮随之变化',
    adjustSubmitLabel() === adjustCopy.submit.exam,
    adjustSubmitLabel(),
  );
  if (clickByText(document.body, '取消')) await flush(6);

  setNotifyPermission('granted');
  const switchedToSettings = clickByText(view.container, '设置');
  await flush(10);
  await waitFor(() => settingsNavItems(view.container).length === settingsGroupTitles.length, 20);
  const settingsText = view.container.textContent ?? '';
  check(
    '重进设置页回到分组清单（不记忆上次分组）',
    switchedToSettings &&
      settingsNavIsListOnly(view.container) &&
      settingsGroupTitles.every((title) => settingsText.includes(title)),
    `nav=${settingsNav(view.container)?.className ?? '(无)'}`,
  );
  await openSettingsGroup(view.container, '悬浮窗与小组件');
  const widgetSettingsText = view.container.textContent ?? '';
  check(
    '切到设置页',
    switchedToSettings &&
      settingsGroupTitles.every((title) => settingsText.includes(title)) &&
      widgetSettingsText.includes('小组件背景') &&
      !widgetSettingsText.includes('导出日志'),
    settingsText.slice(0, 60),
  );

  // 「?」说明入口：设置项正文只留短句，补充说明点开可见（说明在「课表显示」分组里）
  await openSettingsGroup(view.container, '课表显示');
  const helpButton = view.container.querySelector<HTMLElement>('[aria-label="说明：周视图天数"]');
  helpButton?.click();
  await flush(10);
  const helpBody = document.querySelector('[data-role="help-body"]');
  check(
    '设置项说明收进「?」，点开可见',
    helpButton !== null && helpBody !== null && (helpBody.textContent ?? '').includes('列宽按屏宽等分'),
    helpBody?.textContent?.trim() ?? '(未打开)',
  );
  check(
    '「?」浮层限宽且长词可断行，不溢出视口',
    helpBody !== null &&
      helpBody.className.includes('max-w-[min(20rem,calc(100vw-2rem))]') &&
      helpBody.className.includes('break-words'),
    helpBody?.className ?? '(未打开)',
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);

  // —— P1-11 通知权限：删除 PERMISSION_LABEL 后全平台共用六态，非 Android 按能取到的三态显示 ——
  // 权限状态行在「提醒设置」分组里：分组内容按需挂载，每次重进设置页都要先点进该组
  await openSettingsGroup(view.container, '提醒设置');
  const notifyLine = (): HTMLElement | null =>
    view.container.querySelector<HTMLElement>('[data-role="notify-permission"]');
  check(
    '通知权限用统一 live region 状态行（已允许）',
    notifyLine()?.getAttribute('role') === 'status' &&
      notifyLine()?.getAttribute('aria-live') === 'polite' &&
      (notifyLine()?.textContent ?? '').includes('通知权限：已允许'),
    notifyLine()?.textContent?.trim() ?? '(无)',
  );
  check('已允许时不显示权限横幅', view.container.querySelector('[data-role="notify-banner"]') === null, '');
  setNotifyPermission('denied');
  clickByText(view.container, '课表');
  await flush(10);
  clickByText(view.container, '设置');
  await flush(12);
  await openSettingsGroup(view.container, '提醒设置');
  check(
    '已拒绝：同一行改词并出现提醒横幅',
    (notifyLine()?.textContent ?? '').includes('通知权限：已拒绝') &&
      view.container.querySelector('[data-role="notify-banner"]') !== null,
    notifyLine()?.textContent?.trim() ?? '(无)',
  );
  setNotifyPermission('default');
  clickByText(view.container, '课表');
  await flush(10);
  clickByText(view.container, '设置');
  await flush(12);
  await openSettingsGroup(view.container, '提醒设置');
  check(
    '未申请：文案对齐六态且不误报横幅',
    (notifyLine()?.textContent ?? '').includes('通知权限：未申请') &&
      view.container.querySelector('[data-role="notify-banner"]') === null,
    notifyLine()?.textContent?.trim() ?? '(无)',
  );

  // —— 预设版本与更新：内置兜底 + 运行时下载缓存 + 失败回退（全程用注入的假 fetch，不联网） ——
  // 预设版本在「诊断与维护」分组
  await gotoSettings();
  await flush(8);
  // 分组导航：首次进入默认选第一组（学期与课程）；切组只挂载当前组；重进页面回默认组
  check(
    '设置页默认选中第一个分组（学期与课程）',
    activeSettingsGroup(view.container) === 'semesters' && settingsNavItems(view.container).length === settingsGroupTitles.length,
    `当前=${activeSettingsGroup(view.container) || '(无)'}`,
  );
  const openedBackupGroup = await openSettingsGroup(view.container, '备份与恢复');
  check(
    '设置页切到备份分组后只挂载当前组内容',
    openedBackupGroup &&
      activeSettingsGroup(view.container) === 'backup' &&
      view.container.querySelector('[data-role="backup-settings"]') !== null &&
      view.container.querySelector('[data-role="log-settings"]') === null,
    `当前=${activeSettingsGroup(view.container) || '(无)'}；备份块=${
      view.container.querySelector('[data-role="backup-settings"]') === null ? '无' : '有'
    }`,
  );
  await gotoSettings();
  check(
    '重进设置页回到默认分组（学期与课程）',
    activeSettingsGroup(view.container) === 'semesters' &&
      view.container.querySelector('[data-role="backup-settings"]') === null,
    `当前=${activeSettingsGroup(view.container) || '(无)'}`,
  );
  await openSettingsGroup(view.container, '本地存储');
  await openSettingsGroup(view.container, '诊断与维护');
  const presetVersionLine = (): string =>
    (view.container.querySelector('[data-role="preset-version"]')?.textContent ?? '').trim();
  const presetResultLine = (): string =>
    (view.container.querySelector('[data-role="preset-result"]')?.textContent ?? '').trim();
  const presetButton = view.container.querySelector('button[aria-label="检查预设更新"]');
  check(
    '设置页显示当前预设版本（内置）',
    presetVersionLine().includes('预设版本：') &&
      presetVersionLine().includes(BUILTIN_PRESET_VERSION) &&
      presetVersionLine().includes('（内置）'),
    presetVersionLine(),
  );
  check('设置页提供检查预设更新按钮', presetButton instanceof window.HTMLElement, presetVersionLine());

  const realFetch = globalThis.fetch;
  /** ② 里下载到的版本号；块外（③④ 校验缓存与启动套用）还要用。 */
  let nextVersion = '';
  const stubFetch = (impl: (url: string) => Promise<Response>): void => {
    Object.defineProperty(globalThis, 'fetch', {
      value: (input: unknown) => impl(String(input)),
      configurable: true,
      writable: true,
    });
  };
  try {
    // ① 离线/请求失败：只给可读提示，界面与内置预设都不受影响
    stubFetch(async () => {
      throw new Error('offline');
    });
    if (presetButton instanceof window.HTMLElement) presetButton.click();
    await flush(14);
    check(
      '检查预设更新离线时给出可读提示',
      presetResultLine().includes('检查预设更新失败：无法连接预设源'),
      presetResultLine(),
    );

    // ② 有更新：下载 → 校验哈希 → 写入缓存，提示「下次启动生效」，版本行改为已更新
    nextVersion = '1.1.0';
    stubFetch(async (url) => {
      if (url === PRESET_VERSION_URL) {
        return presetJsonResponse({ version: nextVersion, schemaVersion: 1, generatedAt: '2026-02-01T00:00:00.000Z' });
      }
      if (url === PRESET_SNAPSHOT_URL(nextVersion)) return presetJsonResponse(fakePresetSnapshot(nextVersion));
      return presetJsonResponse({}, false, 404);
    });
    if (presetButton instanceof window.HTMLElement) presetButton.click();
    await flush(18);
    check(
      '检查预设更新可下载并缓存新版本（下次启动生效）',
      presetResultLine().includes(`已下载预设 ${nextVersion}`) &&
        presetResultLine().includes('下次启动生效') &&
        presetVersionLine().includes(`${nextVersion}（已更新）`),
      `${presetResultLine()} / ${presetVersionLine()}`,
    );

    // —— P1-06 待重启：路径只登记，主壳（非设置页）一条常驻条统一呈现 ——
    const pendingBar = (): HTMLElement | null =>
      view.container.querySelector<HTMLElement>('[data-role="pending-restart"]');
    check(
      '需重启的改动在主壳显示常驻条（含数量与两个动作）',
      pendingBar() !== null &&
        (pendingBar()?.textContent ?? '').includes('1 项改动待重启') &&
        (pendingBar()?.textContent ?? '').includes('立即重启') &&
        (pendingBar()?.textContent ?? '').includes('稍后'),
      pendingBar()?.textContent?.trim() ?? '(无)',
    );
    const pendingCountBefore = pendingBar()?.getAttribute('data-pending-restart-count') ?? '';
    if (pendingBar() !== null) clickByText(pendingBar() as HTMLElement, '稍后');
    await flush(6);
    check(
      '「稍后」收起后仍保留计数，状态不会消失',
      pendingBar() !== null &&
        pendingBar()?.getAttribute('data-pending-restart-count') === pendingCountBefore &&
        (pendingBar()?.textContent ?? '').includes('1 项改动待重启'),
      pendingBar()?.textContent?.trim() ?? '(无)',
    );
    if (pendingBar() !== null) clickByText(pendingBar() as HTMLElement, '展开');
    await flush(4);

    // ③ 索引来自快照：预设仓库已取消 presets/index.json，索引就是快照的 index 字段，
    //    所以「拿到一份通过校验的快照」就该能直接取出学校/系统目录，且路径指向 school.json。
    const downloaded = fakePresetSnapshot(nextVersion);
    let indexSchools = -1;
    let indexPathShapeOk = false;
    let indexProblem = '';
    try {
      const index = presetIndexFromSnapshot(downloaded);
      indexSchools = index.schools.length;
      indexPathShapeOk =
        index.schools.every((school) => school.timetablePath.endsWith('/school.json')) &&
        index.systems.every((system) => system.id.length > 0);
    } catch (cause) {
      indexProblem = cause instanceof Error ? cause.message : String(cause);
    }
    check(
      '预设索引取自快照内嵌的 index（不再单独请求 presets/index.json）',
      indexSchools > 0 && indexPathShapeOk,
      indexProblem === '' ? `学校 ${indexSchools} 个` : indexProblem,
    );
  } finally {
    Object.defineProperty(globalThis, 'fetch', { value: realFetch, configurable: true, writable: true });
  }

  /*
    ④ 下载后的快照带正文：下载这一步就该把正文一并校验并缓存（`presets_content_v1`），
    否则「下次启动生效」永远没有正文可用。这里直接读缓存确认它确实落了盘。
  */
  const seedStorage = validatedStorage(await openIndexedDbStorage());
  const cachedBody = await seedStorage.readMeta(PRESET_CONTENT_META_KEY);
  check(
    '下载时把预设正文一并写入缓存',
    cachedBody !== undefined && cachedBody.includes(CACHE_TIMETABLE_NAME) && cachedBody.includes(`${nextVersion}`),
    (cachedBody ?? '(空)').slice(0, 60),
  );

  // ⑤ 启动套用：把缓存正文直接塞进 app_meta 再挂载，验证「启动时套用缓存」这条链路真的通了
  //    先清掉覆盖层（前一步的下载按约定不在运行时生效），保证下面看到的差异来自启动套用
  setPresetOverride(null);
  await seedStorage.writeMeta(PRESET_CONTENT_META_KEY, JSON.stringify(fakePresetContent(nextVersion)));
  const reborn = mount(<App />);
  await flush(20);
  check(
    '启动时若有更高版本缓存则使用缓存预设',
    effectivePresetVersion() === nextVersion &&
      findTimetable(CACHE_TIMETABLE_ID)?.name === CACHE_TIMETABLE_NAME,
    `版本=${effectivePresetVersion()} / 作息=${findTimetable(CACHE_TIMETABLE_ID)?.name ?? '(无)'}`,
  );
  check(
    '启动套用后界面读数仍与缓存一致（周视图照常渲染）',
    (reborn.container.textContent ?? '').includes('高数'),
    (reborn.container.textContent ?? '').slice(0, 60),
  );
  // 收尾：还原成内置，免得后面重挂载的用例看到「被换过的预设」
  setPresetOverride(null);
  await seedStorage.writeMeta(PRESET_CONTENT_META_KEY, '');
  await seedStorage.writeMeta(PRESET_SNAPSHOT_META_KEY, '');
  reborn.root.unmount();

  const switchedToTimeline = clickByText(view.container, '课表');
  await flush(10);
  const searchButton = view.container.querySelector('button[aria-label="搜索"]');
  if (searchButton instanceof HTMLElement) searchButton.click();
  await flush(8);
  check('搜索弹窗渲染', (document.body.textContent ?? '').includes('输入关键词开始搜索'), '');
  check('回到课表', switchedToTimeline, '');

  // P1-03：搜索命中直达——非今日考试翻到该日期并高亮那一行，跨窗口课程翻到命中周并开详情
  const searchInput = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('input[aria-label="搜索关键词"]');
  const pickSearchResult = async (keyword: string, match: (text: string) => boolean): Promise<boolean> => {
    const box = searchInput();
    if (box === null) return false;
    setInputValue(box, keyword);
    await flush(20);
    const hit = [...document.querySelectorAll<HTMLElement>('[data-role="dialog-body"] button')].find((item) =>
      match(item.textContent ?? ''),
    );
    if (hit === undefined) return false;
    hit.click();
    await flush(24);
    return true;
  };
  const scheduleDateBox = (): HTMLInputElement | null =>
    view.container.querySelector<HTMLInputElement>('input[aria-label="查看日期"]');
  const focusedRowText = (): string =>
    (view.container.querySelector('[data-role="timeline-row"][data-focused="true"]')?.textContent ?? '').trim();
  const examHitDate = addDays(seededMonday, 7);
  const pickedExam = await pickSearchResult('期末模拟考', (text) => text.includes('期末模拟考'));
  check(
    'P1-03 非今日考试命中后显示该日期并高亮该行',
    pickedExam &&
      scheduleDateBox()?.value === examHitDate &&
      focusedRowText().includes('期末模拟考'),
    `命中=${String(pickedExam)} 日期=${scheduleDateBox()?.value ?? '(无)'} 高亮行=${focusedRowText().slice(0, 40) || '(无)'}`,
  );

  // 搜索入口只在课表页顶部：先切回课表再打开（切页会重建工具栏，旧节点已脱离文档）
  if (clickByText(view.container, '课表')) await flush(12);
  view.container.querySelector<HTMLElement>('button[aria-label="搜索"]')?.click();
  await flush(8);
  const scheduleStore = validatedStorage(await openIndexedDbStorage());
  const activeSemesterRow = await activeSemester(scheduleStore, USER_ID);
  const weekOneStart = String(activeSemesterRow?.['start_date'] ?? '');
  // 概率论只在第 1-2 周：命中时必须翻到那两周的窗口，再打开课程详情
  const pickedCourse = await pickSearchResult(
    '概率',
    (text) => text.includes('概率') && text.includes('排课'),
  );
  check(
    'P1-03 跨窗口课程命中后翻到该周并打开详情',
    pickedCourse &&
      windowStartOf() === weekOneStart &&
      (document.body.textContent ?? '').includes('概率论') &&
      document.querySelector('[aria-label="调课"]') !== null,
    `命中=${String(pickedCourse)} 窗口=${windowStartOf()} 期望=${weekOneStart} 详情=${
      document.querySelector('[aria-label="调课"]') === null ? '未开' : '已开'
    }`,
  );
  // 收尾：关掉详情、回到今天，避免影响后面的设置与导航用例
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(10);
  if (clickByLabel(view.container, '回到今天')) await flush(24);

  // 导入是课程管理的子项：导航里没有「导入」，设置页的课程管理分组里能展开
  clickByText(view.container, '设置');
  await flush(12);
  // 课程管理在「学期与课程」分组里：先点进该组
  await openSettingsGroup(view.container, '学期与课程');
  check(
    '设置页顶部没有快捷动作行，也没有「＋」',
    settingsNav(view.container) !== null &&
      view.container.querySelector('[data-role="settings-actions"]') === null &&
      view.container.querySelector('button[aria-label="添加"]') === null,
    (view.container.querySelector('[data-role="settings-actions"]')?.textContent ?? '').trim(),
  );
  const pendingOnSettings = view.container.querySelector<HTMLElement>('[data-role="pending-restart"]');
  check(
    '设置页顶部同样显示待重启条',
    pendingOnSettings !== null && (pendingOnSettings.textContent ?? '').includes('项改动待重启'),
    pendingOnSettings?.textContent?.trim() ?? '(无)',
  );
  await openImportFromAdd(view.container);
  check(
    '「＋」的导入课表直接打开导入向导，不离开课表页',
    document.querySelector('[role="dialog"] [aria-label="导入步骤"]') !== null && settingsNav(view.container) === null && windowNav() !== null,
    '',
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(8);
  await gotoSettings();
  await openSettingsGroup(view.container, '学期与课程');
  const courseImport = view.container.querySelector('[data-role="course-import"]');
  const importSummary = view.container.querySelector('[aria-label="导入课表"]');
  if (importSummary instanceof window.HTMLElement) importSummary.click();
  await flush(12);
  const importText = view.container.textContent ?? '';
  check(
    '导入作为课程管理的子项',
    courseImport !== null && importText.includes('导入课表') && importText.includes('网页课表'),
    courseImport === null ? '未找到导入子项' : '导入子项在课程管理里',
  );
  check('已移除程序代登录入口', !importText.includes('正方教务') && !importText.includes('程序代登录'), '');
  check(
    '底栏只有课表、日程、设置三个入口，不再有「设备与同步」和「我的」',
    [...view.container.querySelectorAll('[data-role="bottom-nav"] button')].map((node) => (node.textContent ?? '').trim()).join('/') ===
      '课表/日程/设置' &&
      ![...view.container.querySelectorAll('button')].some((node) => ['设备与同步', '我的'].includes((node.textContent ?? '').trim())),
    [...view.container.querySelectorAll('[data-role="bottom-nav"] button')].map((node) => (node.textContent ?? '').trim()).join('/'),
  );
  await gotoSettings();
  const devicesText = view.container.textContent ?? '';
  check(
    '设置页承载存储、同步、更新等七组，一级页面无「建设中」',
    ['本地存储', '备份与恢复', 'WebDAV 同步', '局域网同步', '更新', '诊断与维护', '关于'].every((title) =>
      devicesText.includes(title),
    ) &&
      !devicesText.includes('存储与同步') &&
      !devicesText.includes('更新与维护') &&
      !devicesText.includes('建设中'),
    devicesText.slice(0, 60),
  );
  const devicesActions = view.container.querySelector<HTMLElement>('[data-role="devices-actions"]');
  check(
    '设置页分组清单上方不放快捷动作行',
    devicesActions === null,
    devicesActions?.textContent?.trim() ?? '(无)',
  );
  const enteredStorage = await openSettingsGroup(view.container, '本地存储');
  const storageActions = view.container.querySelector<HTMLElement>('[data-role="storage-transfer-actions"]');
  check(
    '导出备份 / 导入备份 / ICS / 课表图片 PNG / 课表 PDF / 分享课表下沉到「本地存储」分组',
    enteredStorage &&
      storageActions !== null &&
      ['导出备份', '导入备份', '导出课表（ICS）', '导出课表图片（PNG）', '导出课表 PDF', '分享课表（只读文件）'].every((label) =>
        (storageActions.textContent ?? '').includes(label),
      ) &&
      storageActions.querySelector('[data-role="export-timetable-png"]') !== null &&
      storageActions.querySelector('[data-role="export-timetable-pdf"]') !== null &&
      storageActions.querySelector('[data-role="export-ics"]') !== null &&
      storageActions.querySelector('[data-role="export-share"]') !== null,
    (storageActions?.textContent ?? '(无)').trim(),
  );
  const enteredBackupGroup = await openSettingsGroup(view.container, '备份与恢复');
  const backupGroupText = view.container.textContent ?? '';
  check(
    '「备份与恢复」分组保留快照列表与「新建快照」，不再重复导出/导入入口',
    enteredBackupGroup &&
      view.container.querySelector('[data-role="backup-settings"]') !== null &&
      backupGroupText.includes('新建快照') &&
      view.container.querySelector('[data-role="snapshot-list"], [data-role="snapshot-empty"]') !== null &&
      !backupGroupText.includes('导出备份') &&
      !backupGroupText.includes('导出课表（ICS）'),
    backupGroupText.slice(0, 80),
  );
  const enteredUpdateGroup = await openSettingsGroup(view.container, '更新');
  const updateButtons = [
    ...view.container.querySelectorAll<HTMLButtonElement>('button[aria-label="检查更新"]'),
  ];
  check(
    '「更新」分组保留唯一的「检查更新」，页面顶部不再重复',
    enteredUpdateGroup &&
      updateButtons.length === 1 &&
      (view.container.querySelector('[data-role="release-page-link"]')?.getAttribute('href') ?? '').includes(
        'muyangplus/dawn-tick/releases',
      ),
    `检查更新按钮 ${updateButtons.length} 个`,
  );
  await gotoSettings();
  // 导入流程挂在「学期与课程」分组的课程管理里：先点进该组
  await openSettingsGroup(view.container, '学期与课程');

  // 渠道 ②：教务系统内嵌窗口承载选校与入口（Web 上明确给出「改用粘贴」的下一步）
  if (clickByTextStart(view.container, '教务系统内嵌窗口')) await flush(10);
  check(
    '教务渠道给出选校与入口地址',
    view.container.querySelector('[data-role="window-source"]') !== null &&
      view.container.querySelector('[data-role="school-picker"]') !== null &&
      view.container.querySelector('input[aria-label="入口地址"]') !== null,
    '',
  );

  const schoolInput = view.container.querySelector('input[aria-label="搜索学校"]');
  check('学校检索为可搜索下拉框', schoolInput instanceof window.HTMLInputElement, '');
  check('教务系统为下拉框', view.container.querySelector('[aria-label="教务系统"]') !== null, '');
  if (schoolInput instanceof window.HTMLInputElement) {
    setInputValue(schoolInput, '苏州');
    await flush(12);
    const options = [...view.container.querySelectorAll('[role="option"]')];
    check(
      '下拉候选含苏州的学校',
      options.some((item) => (item.textContent ?? '').includes('苏州科技大学')),
      '',
    );
    const target = options.find((item) => (item.textContent ?? '').includes('苏州科技大学'));
    if (target instanceof window.HTMLElement) target.click();
    await flush(10);
    const entryBox = view.container.querySelector('input[aria-label="入口地址"]');
    check(
      '选中学校后填入教务入口',
      entryBox instanceof window.HTMLInputElement && entryBox.value.includes('jwgl.usts.edu.cn'),
      entryBox instanceof window.HTMLInputElement ? entryBox.value : '',
    );
  }

  // —— 学校选择器（SchoolPicker）：筛选行、省份分组、搜索、985 筛选、适配徽标与请求适配入口 ——
  const picker = view.container.querySelector('[data-role="school-picker"]');
  const schoolRows = (): HTMLElement[] => [
    ...view.container.querySelectorAll<HTMLElement>('[data-role="school-row"]'),
  ];
  const schoolRowTexts = (): string[] => schoolRows().map((row) => (row.textContent ?? '').trim());
  const schoolCountText = (): string =>
    (view.container.querySelector('[data-role="school-count"]')?.textContent ?? '').trim();

  if (schoolInput instanceof window.HTMLInputElement) setInputValue(schoolInput, '');
  await flush(10);
  const provinceGroups = [...view.container.querySelectorAll('[data-role="school-group"]')].map(
    (group) => group.getAttribute('data-province') ?? '',
  );
  check(
    '学校选择器渲染筛选行与省份分组',
    picker !== null &&
      view.container.querySelector('button[aria-label="筛选 985"]') !== null &&
      view.container.querySelector('button[aria-label="筛选 211"]') !== null &&
      view.container.querySelector('button[aria-label="筛选 双一流"]') !== null &&
      view.container.querySelector('[aria-label="地区"]') !== null &&
      view.container.querySelector('[data-role="request-school-form"]') !== null &&
      provinceGroups.length >= 2,
    `分组 ${provinceGroups.length} 个：${provinceGroups.slice(0, 4).join(' / ')}`,
  );

  const searchBox = view.container.querySelector<HTMLInputElement>('input[aria-label="搜索学校"]');
  if (searchBox !== null) setInputValue(searchBox, '清华');
  await flush(12);
  const qinghuaRow = schoolRows().find((row) => (row.textContent ?? '').includes('清华大学'));
  check(
    '学校选择器搜索清华命中清华大学',
    qinghuaRow !== undefined && schoolRowTexts().length > 0 && schoolCountText().includes('共 2 所'),
    `${schoolCountText()} / ${schoolRowTexts()[0] ?? '(空)'}`,
  );
  const requestLink = qinghuaRow?.querySelector<HTMLAnchorElement>('[data-role="request-school"]');
  check(
    '未适配学校显示暂未适配并给出请求适配链接',
    qinghuaRow?.getAttribute('data-adapted') === 'false' &&
      (qinghuaRow?.textContent ?? '').includes('暂未适配') &&
      requestLink instanceof window.HTMLAnchorElement &&
      (requestLink.getAttribute('href') ?? '').includes('template=request-school.yml') &&
      decodeURIComponent(requestLink.getAttribute('href') ?? '').includes('清华大学'),
    requestLink?.getAttribute('href') ?? '(没有链接)',
  );

  // 内置链接：点击不在应用内打开，先弹确认框，确认后交默认浏览器或复制链接
  const openedUrls: string[] = [];
  const originalOpen = window.open;
  Object.defineProperty(window, 'open', {
    configurable: true,
    writable: true,
    value: ((...args: unknown[]) => {
      openedUrls.push(String(args[0] ?? ''));
      return { closed: false } as unknown as Window;
    }) as typeof window.open,
  });
  const linkUrlBox = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('[data-role="external-link-url"]');
  const requestLinkElement = requestLink as unknown as HTMLElement | null;
  requestLinkElement?.click();
  await flush(10);
  check(
    '内置链接点击先弹确认框而不直接打开',
    openedUrls.length === 0 &&
      linkUrlBox() !== null &&
      (document.body.textContent ?? '').includes('用默认浏览器打开') &&
      (document.body.textContent ?? '').includes('复制链接'),
    `已打开 ${openedUrls.length} 次 / 地址框=${linkUrlBox() === null ? '无' : '有'}`,
  );
  check(
    '确认框地址与链接一致',
    (linkUrlBox()?.value ?? '').includes('template=request-school.yml') &&
      decodeURIComponent(linkUrlBox()?.value ?? '').includes('清华大学'),
    linkUrlBox()?.value ?? '(无)',
  );
  let copiedLink = '';
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => { copiedLink = text; } },
  });
  document.querySelector<HTMLElement>('[data-role="external-link-copy"]')?.click();
  await flush(12);
  check(
    '复制链接写入剪贴板并关闭确认框',
    copiedLink.includes('template=request-school.yml') &&
      openedUrls.length === 0 &&
      linkUrlBox() === null &&
      (document.body.textContent ?? '').includes('已复制链接'),
    `剪贴板=${copiedLink === '' ? '(空)' : '已写入'} / 已打开 ${openedUrls.length} 次`,
  );
  requestLinkElement?.click();
  await flush(10);
  document.querySelector<HTMLElement>('[data-role="external-link-open"]')?.click();
  await flush(12);
  check(
    '确认后交给浏览器打开并关闭确认框',
    openedUrls.length === 1 &&
      openedUrls[0]!.includes('template=request-school.yml') &&
      linkUrlBox() === null &&
      (document.body.textContent ?? '').includes('已在默认浏览器打开'),
    `已打开 ${openedUrls.join('、') || '(无)'}`,
  );
  Object.defineProperty(window, 'open', { configurable: true, writable: true, value: originalOpen });

  const qinghuaBadge = (qinghuaRow?.querySelector('[data-role="school-badge"]')?.textContent ?? '').trim();
  const qinghuaLabel = qinghuaRow?.getAttribute('aria-label') ?? '';
  check(
    '未适配徽标为文字态且不含符号',
    qinghuaBadge === '暂未适配' && /^[^\p{Emoji_Presentation}]*$/u.test(qinghuaBadge) && qinghuaLabel.endsWith('，暂未适配'),
    `徽标=${qinghuaBadge} / aria-label=${qinghuaLabel}`,
  );

  if (searchBox !== null) setInputValue(searchBox, '');
  await flush(10);
  view.container.querySelector<HTMLElement>('button[aria-label="筛选 985"]')?.click();
  await flush(10);
  check(
    '985 筛选只保留 985 院校',
    schoolCountText().includes('共 39 所') &&
      schoolRows().some((row) => (row.textContent ?? '').includes('清华大学')) &&
      !schoolRows().some((row) => (row.textContent ?? '').includes('苏州大学')),
    schoolCountText(),
  );

  view.container.querySelector<HTMLElement>('button[aria-label="筛选 全部"]')?.click();
  await flush(8);
  view.container.querySelector<HTMLElement>('[aria-label="地区"]')?.click();
  await flush(10);
  const provinceOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => (item.textContent ?? '').trim() === '江苏省',
  );
  check(
    '地区下拉按 listProvinces 列出省份',
    provinceOption !== undefined && (document.body.textContent ?? '').includes('北京市'),
    provinceOption?.textContent ?? '(没有省份选项)',
  );
  if (provinceOption !== undefined) {
    provinceOption.click();
    await flush(12);
  }
  check(
    '地区筛选生效（江苏省）',
    schoolCountText().includes('共 167 所') && schoolCountText().includes('江苏省'),
    schoolCountText(),
  );

  if (searchBox !== null) setInputValue(searchBox, '苏州');
  await flush(12);
  schoolRows()
    .find((row) => (row.textContent ?? '').includes('苏州科技大学'))
    ?.click();
  await flush(16);
  const pickedRow = schoolRows().find((row) => (row.textContent ?? '').includes('苏州科技大学'));
  const entryBoxAgain = view.container.querySelector<HTMLInputElement>('input[aria-label="入口地址"]');
  check(
    '选中学校后导入入口 URL 反映该校',
    (view.container.querySelector('[data-role="school-picked"]')?.textContent ?? '').includes('苏州科技大学') &&
      entryBoxAgain?.value.includes('jwgl.usts.edu.cn') === true &&
      pickedRow?.getAttribute('data-adapted') === 'true' &&
      pickedRow?.getAttribute('data-picked') === 'true' &&
      (pickedRow?.textContent ?? '').includes('已适配'),
    `${(view.container.querySelector('[data-role="school-picked"]')?.textContent ?? '').trim()} / ${
      entryBoxAgain?.value ?? ''
    }`,
  );

  check(
    'Web 上教务渠道给出改用粘贴的下一步',
    (view.container.textContent ?? '').includes('当前平台没有内嵌教务窗口') &&
      [...view.container.querySelectorAll('button')].some(
        (node) => (node.textContent ?? '').trim() === '改用粘贴文本',
      ),
    '',
  );
  if (clickByText(view.container, '改用粘贴文本')) await flush(10);
  check(
    '网页导入提供书签与粘贴',
    view.container.querySelector('textarea[aria-label="书签小工具代码"]') !== null &&
      view.container.querySelector('textarea[aria-label="粘贴课表页面内容"]') !== null &&
      (view.container.textContent ?? '').includes('识别并预览') &&
      (view.container.textContent ?? '').includes('1. 安装书签'),
    '',
  );

  const pasteBox = view.container.querySelector('textarea[aria-label="粘贴课表页面内容"]');
  if (pasteBox instanceof window.HTMLTextAreaElement) {
    setInputValue(pasteBox, PAGE_SAMPLE);
    await flush(6);
    if (clickByText(view.container, '识别并预览')) await flush(22);
  }
  check('网页识别进入预览', (view.container.textContent ?? '').includes('解析到'), '');

  // 手动校正映射：换成星期表头样例，指定表头行与星期列
  if (clickContentBack(view.container)) await flush(10);
  const pasteBoxSecond = view.container.querySelector('textarea[aria-label="粘贴课表页面内容"]');
  if (pasteBoxSecond instanceof window.HTMLTextAreaElement) {
    setInputValue(pasteBoxSecond, PAGE_WEEKDAY_SAMPLE);
    await flush(6);
  }
  const mappingButton = [...view.container.querySelectorAll('button')].find(
    (item) => (item.textContent ?? '').trim() === '手动指定表格',
  );
  check('提供手动校正映射入口', mappingButton !== undefined, '');
  mappingButton?.click();
  await flush(10);
  check(
    '手动映射在抽屉里打开',
    document.querySelector('[data-role="manual-mapping"]') !== null &&
      document.querySelector('[data-role="manual-mapping"]')?.getAttribute('data-container') === 'sheet',
    '',
  );
  if (clickByText(document.body, '读取页面表格')) await flush(10);
  check('页面表格预览可读', (document.body.textContent ?? '').includes('星期一'), '');
  if (clickByText(document.body, '按此映射识别')) await flush(22);
  check('按手动映射识别成功', (view.container.textContent ?? '').includes('解析到'), '');

  if (clickByText(document.body, '取消') === false) {
    // 弹窗没有取消按钮时直接继续，不影响后续断言
  }
  await flush(4);

  clickByText(view.container, '设置');
  await flush(10);
  // 课程管理在「学期与课程」分组里：先点进该组
  await openSettingsGroup(view.container, '学期与课程');

  const startInputs = (root: HTMLElement): HTMLInputElement[] =>
    [...root.querySelectorAll('input[aria-label$="节开始时间"]')].filter(
      (item): item is HTMLInputElement => item instanceof window.HTMLInputElement,
    );
  const semesterPanelText = view.container.textContent ?? '';
  check('课程管理提供编辑与删除', hasLabel(view.container, '编辑课程') && hasLabel(view.container, '删除课程'), '');
  if (clickByLabel(view.container, '编辑课程')) await flush(12);
  check(
    '课程表单可点选周次',
    document.querySelector('[aria-label="第 1 周"]') !== null &&
      document.querySelector('[aria-label="周次单周"]') !== null &&
      document.querySelector('[aria-label="周次双周"]') !== null,
    '',
  );
  // 教师框：可以从用过的教师里选，也可以直接输入
  const teacherInput = document.querySelector<HTMLInputElement>(`input[aria-label="${courseFormCopy.teacherLabel}"]`);
  const teacherToggle = `button[aria-label="${uiCopy.combobox.toggleAria(courseFormCopy.teacherLabel)}"]`;
  const teacherOptions = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>(
      `[role="listbox"][aria-label="${uiCopy.combobox.listAria(courseFormCopy.teacherLabel)}"] [role="option"]`,
    ),
  ];
  const teacherNames = (): string[] => teacherOptions().map((item) => (item.textContent ?? '').trim());
  await waitFor(() => document.querySelector(teacherToggle) !== null);
  document.querySelector<HTMLElement>(teacherToggle)?.click();
  await flush(4);
  const listedTeachers = teacherNames();
  // 选一位与当前不同的，才看得出填入
  const pickedTeacher = ['张老师', '李老师'].find((name) => name !== teacherInput?.value) ?? '';
  teacherOptions().find((item) => (item.textContent ?? '').trim() === pickedTeacher)?.click();
  await flush(4);
  check(
    '课程表单的教师框点开列出已有教师，点一项填入',
    listedTeachers.includes('张老师') &&
      listedTeachers.includes('李老师') &&
      teacherInput?.value === pickedTeacher &&
      teacherOptions().length === 0,
    `候选=${listedTeachers.join('、') || '(无)'} / 点选=${pickedTeacher} / 输入框=${teacherInput?.value ?? '(无)'}`,
  );
  // 输入内容能匹配到候选时按回车，也不能被候选替换
  let typedTeachers: string[] = [];
  if (teacherInput !== null) {
    setInputValue(teacherInput, '张老');
    await flush(4);
    typedTeachers = teacherNames();
    pressEnter(teacherInput);
    await flush(4);
  }
  check(
    '教师框直接输入后回车保留输入内容',
    typedTeachers.join() === '张老师' && teacherInput?.value === '张老' && teacherOptions().length === 0,
    `候选=${typedTeachers.join('、') || '(无)'} / 输入框=${teacherInput?.value ?? '(无)'}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);
  check(
    '默认关着开发者特性：诊断入口不显示，也没有示例数据按钮',
    !semesterPanelText.includes('导出日志') && !semesterPanelText.includes('填充示例数据'),
    '',
  );
  // 节次时间表在「作息与选校」卡里：展开后与学期卡的内容合并成一条断言
  const openedSlotsCard = await openSettingsGroup(view.container, '作息与选校');
  const slotsPanelText = view.container.textContent ?? '';
  check(
    '时间表与课程管理渲染',
    openedSlotsCard &&
      semesterPanelText.includes('课程管理') &&
      semesterPanelText.includes('高数') &&
      slotsPanelText.includes('作息'),
    `学期卡=${semesterPanelText.includes('课程管理') ? '有课程管理' : '缺课程管理'} / 作息卡=${
      slotsPanelText.includes('作息') ? '有作息' : '缺作息'
    }`,
  );
  // 更新渠道与开发者特性在「更新」卡，诊断入口在「备份与恢复」卡的导出导入区
  await gotoSettings();
  await openSettingsGroup(view.container, '更新');
  check(
    '更新卡带自动检查更新开关',
    view.container.querySelector('[aria-label="自动检查版本更新"]') !== null &&
      view.container.querySelector('[aria-label="自动检查版本更新"]')?.getAttribute('aria-checked') === 'true',
    view.container.querySelector('[aria-label="自动检查版本更新"]')?.getAttribute('aria-checked') ?? '(无开关)',
  );
  check(
    '更新卡带新版本内容开关，默认开启',
    view.container.querySelector('[aria-label="更新后显示新版本内容"]')?.getAttribute('aria-checked') === 'true',
    view.container.querySelector('[aria-label="更新后显示新版本内容"]')?.getAttribute('aria-checked') ?? '(无开关)',
  );
  check(
    '首次运行不弹新版本内容',
    document.querySelector('[data-role="release-notes"]') === null,
    '首次运行弹出了新版本内容',
  );

  // —— 双下载源：冒烟构建是开发版，自动与手动选官网都只用 GitHub（全程桩 fetch）；
  //    官网的取源、验签与换线在单测里（update-site.test.ts、line-download.test.ts 等） ——
  resetLineList();
  resetLineSpeeds();
  const realSourceFetch = globalThis.fetch;
  const sourceCalls: string[] = [];
  // 独立 assets 仓库：取源与下载都走 raw，桩按渠道分支给 version.json（v2）与测速用的安装包
  // 版本必须高于当前构建，否则更新检查判定「无更新」不会弹窗（版本号随发布变动，这里按 appVersion 递推）
  const newerVersion = (() => {
    const parts = appVersion().split('.').map((item) => Number(item));
    const major = Number.isFinite(parts[0]) ? parts[0]! : 0;
    const minor = Number.isFinite(parts[1]) ? parts[1]! : 0;
    return `${major}.${minor + 1}.0`;
  })();
  const requestedSite = (urls: readonly string[]): boolean => urls.some((url) => url.includes('muyangplus.top/dl/dawn-tick/'));
  const githubVersionDev = 'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/version.json';
  const githubVersionRelease = 'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/release/version.json';
  const githubWebDev = `https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/DawnTick-${newerVersion}-dev-web.zip`;
  const versionJson = (channel: string, version: string): Record<string, unknown> => {
    const prefix = `DawnTick-${version}-${channel}`;
    return {
      schema: 2,
      channel,
      version,
      tag: channel === 'dev' ? 'dev-latest' : `v${version}`,
      commit: 'abcdef1',
      releasedAt: 1_760_000_000_000,
      notes: `渠道 ${channel} · 来源 ${channel === 'release' ? 'main' : channel} · 提交 abcdef1`,
      files: {
        windowsSetup: { name: `${prefix}-windows-x64-setup.exe`, size: 12, sha256: 'a'.repeat(64) },
        windowsPortable: { name: `${prefix}-windows-x64-portable.zip`, size: 12, sha256: 'b'.repeat(64) },
        android: { name: `${prefix}-android-arm64-v8a.apk`, size: 12, sha256: 'c'.repeat(64) },
        android32: { name: `${prefix}-android-armeabi-v7a.apk`, size: 11, sha256: 'e'.repeat(64) },
        web: { name: `${prefix}-web.zip`, size: 12, sha256: 'd'.repeat(64) },
      },
      checksums: 'SHA256SUMS.txt',
    };
  };
  /** 测速：按 Range 给出 12 字节安装包的一段 */
  const rangeResponse = (init: RequestInit | undefined): Response => {
    const [start = 0, end = 0] = (new Headers(init?.headers).get('range') ?? '').replace('bytes=', '').split('-').map(Number);
    return new Response(new Uint8Array(end - start + 1), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/12` } });
  };
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: (input: unknown, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      sourceCalls.push(url);
      if (url === githubVersionRelease) return Promise.resolve(presetJsonResponse(versionJson('release', newerVersion)));
      if (url === githubVersionDev) return Promise.resolve(presetJsonResponse(versionJson('dev', newerVersion)));
      if (url === githubWebDev) return Promise.resolve(rangeResponse(init));
      return Promise.resolve(presetJsonResponse({}, false, 404));
    },
  });
  try {
    await openSettingsGroup(view.container, '本地存储');
    await openSettingsGroup(view.container, '更新');
    const sourceResultLine = (): string =>
      (view.container.querySelector('[data-role="download-source-result"]')?.textContent ?? '').trim();
    await flush(8);
    check(
      '打开更新分组不自动测速，状态行说明下载前自动测',
      sourceResultLine() === appUpdateCopy.lines.unmeasured && sourceCalls.length === 0,
      `${sourceResultLine()} / ${sourceCalls.join(' / ') || '(无请求)'}`,
    );
    const measureButton = (): HTMLElement | null =>
      view.container.querySelector<HTMLElement>('[data-role="redetect-download-source"]');
    check('来源下方的按钮是「测速」', (measureButton()?.textContent ?? '').trim() === '测速', measureButton()?.textContent ?? '(无)');
    const sourceSelect = view.container.querySelector<HTMLElement>('[aria-label="来源"]');
    sourceSelect?.click();
    await flush(8);
    const sourceOptions = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    const sourceOptionLabels = sourceOptions.map((item) => (item.textContent ?? '').trim());
    check(
      '更新卡的来源可选自动 / 官网 / GitHub，默认自动',
      sourceSelect !== null &&
        (sourceSelect.textContent ?? '').trim() === '自动' &&
        sourceOptionLabels.join('/') === '自动/官网/GitHub',
      `${sourceSelect?.textContent?.trim() ?? '(无)'} / ${sourceOptionLabels.join('/')}`,
    );
    sourceOptions[0]?.click();
    await flush(8);
    // 手动切到官网：开发版仍从 GitHub 检查更新
    if (sourceSelect instanceof window.HTMLElement) sourceSelect.click();
    await flush(8);
    const siteOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
      (item.textContent ?? '').trim() === '官网',
    );
    siteOption?.click();
    await flush(12);
    check(
      '手动选官网后保存选择，还没测速',
      (sourceSelect?.textContent ?? '').trim() === '官网' && sourceResultLine() === appUpdateCopy.lines.unmeasured,
      `${sourceSelect?.textContent?.trim() ?? '(无)'} / ${sourceResultLine()}`,
    );
    sourceCalls.length = 0;
    const checkButton = view.container.querySelector<HTMLElement>('button[aria-label="检查更新"]');
    if (checkButton instanceof window.HTMLElement) checkButton.click();
    await waitFor(() => sourceCalls.includes(githubVersionDev), 40);
    await flush(6);
    const siteCheckCalls = [...sourceCalls];
    check(
      '开发版手动选官网后检查更新读 GitHub 的 dev 清单，不请求官网',
      siteCheckCalls.includes(githubVersionDev) && !requestedSite(siteCheckCalls),
      siteCheckCalls.join(' / ') || '(无请求)',
    );
    const siteDialog = document.querySelector<HTMLElement>('[data-role="update-dialog"]');
    check(
      '更新弹窗显示实际的下载源 GitHub',
      siteDialog !== null && (siteDialog.textContent ?? '').includes('下载源 GitHub'),
      (siteDialog?.textContent ?? '').slice(0, 60),
    );
    // 下载 URL 指向同源 raw 文件：清单只有文件名，绝对地址由 assets 仓库分支拼出
    const devStatus = await checkForUpdate({
      channel: 'dev',
      receiveBeta: false,
      currentVersion: '0.0.1',
      source: 'site',
    });
    check(
      '开发版清单的下载 URL 与校验文件都指向 GitHub 的 assets raw',
      devStatus.manifest?.assets?.windows?.url ===
        `https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/DawnTick-${newerVersion}-dev-windows-x64-setup.exe` &&
        devStatus.manifest?.checksumsUrl ===
          'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/SHA256SUMS.txt',
      `${devStatus.manifest?.assets?.windows?.url ?? '(无)'} / ${devStatus.manifest?.checksumsUrl ?? '(无)'}`,
    );
    const defaultAndroidPlan = planUpdateDownload(devStatus.manifest, 'android');
    check(
      '非 Android / 探测不出 ABI 时按 arm64 选 -android-arm64-v8a.apk',
      preferredAndroidAbi() === 'arm64-v8a' &&
        defaultAndroidPlan.kind === 'download' &&
        defaultAndroidPlan.target.url ===
          `https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/DawnTick-${newerVersion}-dev-android-arm64-v8a.apk` &&
        defaultAndroidPlan.target.assetName === `DawnTick-${newerVersion}-dev-android-arm64-v8a.apk`,
      defaultAndroidPlan.kind === 'download' ? defaultAndroidPlan.target.url : '(无 Android 包)',
    );
    try {
      // 桩设备 ABI：v7 设备应当拿 android32 对应的包，下载 URL 与清单包名都指向 -android-armeabi-v7a.apk
      setAndroidAbiForTests('armeabi-v7a');
      const v7Status = await checkForUpdate({
        channel: 'dev',
        receiveBeta: false,
        currentVersion: '0.0.1',
        source: 'site',
      });
      const v7Plan = planUpdateDownload(v7Status.manifest, 'android');
      check(
        'armeabi-v7a 设备选 android32：下载 URL 与包名都指向 -android-armeabi-v7a.apk',
        v7Plan.kind === 'download' &&
          v7Plan.target.url ===
            `https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/DawnTick-${newerVersion}-dev-android-armeabi-v7a.apk` &&
          v7Plan.target.assetName === `DawnTick-${newerVersion}-dev-android-armeabi-v7a.apk`,
        v7Plan.kind === 'download' ? v7Plan.target.url : '(无 Android 包)',
      );
    } finally {
      setAndroidAbiForTests(null);
    }
    closeUpdatePrompt();
    dismissUpdateTask();
    await flush(8);

    // 手动切到 GitHub：检查更新只请求 raw.githubusercontent.com 的 assets 分支
    if (sourceSelect instanceof window.HTMLElement) sourceSelect.click();
    await flush(8);
    const githubOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
      (item.textContent ?? '').trim() === 'GitHub',
    );
    githubOption?.click();
    await flush(12);
    check(
      'Web 版来源选 GitHub 也不显示镜像设置',
      (sourceSelect?.textContent ?? '').trim() === 'GitHub' &&
        view.container.querySelector('[data-role="github-mirror-select"]') === null,
      sourceSelect?.textContent?.trim() ?? '(无)',
    );
    sourceCalls.length = 0;
    const checkButtonAgain = view.container.querySelector<HTMLElement>('button[aria-label="检查更新"]');
    if (checkButtonAgain instanceof window.HTMLElement) checkButtonAgain.click();
    await waitFor(() => sourceCalls.includes(githubVersionDev), 40);
    await flush(6);
    const githubCheckCalls = [...sourceCalls];
    check(
      '手动选 GitHub 后检查更新读 raw.githubusercontent.com 的 assets 分支，不请求官网',
      githubCheckCalls.includes(githubVersionDev) && !requestedSite(githubCheckCalls),
      githubCheckCalls.join(' / ') || '(无请求)',
    );
    closeUpdatePrompt();
    dismissUpdateTask();
    await flush(8);

    // 改回自动后测速：读当前渠道 dev 分支的 version.json，再取真实安装包的开头
    if (sourceSelect instanceof window.HTMLElement) sourceSelect.click();
    await flush(8);
    const autoOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
      (item.textContent ?? '').trim() === '自动',
    );
    autoOption?.click();
    await flush(12);
    sourceCalls.length = 0;
    measureButton()?.click();
    await waitFor(() => sourceResultLine().includes('/s'), 60);
    check(
      '「测速」读当前渠道的清单与真实安装包，不从官网取包；Web 端只显示 GitHub 直连的速度',
      (sourceSelect?.textContent ?? '').trim() === '自动' &&
        /^GitHub [\d.]+ [KMG]?B\/s$/.test(sourceResultLine()) &&
        sourceCalls.includes(githubVersionDev) &&
        sourceCalls.includes(githubWebDev) &&
        !requestedSite(sourceCalls),
      `${sourceResultLine()} / ${sourceCalls.join(' / ') || '(无请求)'}`,
    );
  } finally {
    Object.defineProperty(globalThis, 'fetch', { value: realSourceFetch, configurable: true, writable: true });
  }
  // 开发者特性：默认关，打开后诊断入口出现、关掉后又隐藏
  const devSwitch = view.container.querySelector('[aria-label="开发者特性"]');
  check(
    '开发者特性开关默认关闭',
    devSwitch !== null && devSwitch.getAttribute('aria-checked') === 'false',
    devSwitch === null ? '(无开关)' : String(devSwitch.getAttribute('aria-checked')),
  );
  await openSettingsGroup(view.container, '备份与恢复');
  check(
    '关着开发者特性时诊断入口隐藏',
    view.container.querySelector('[aria-label="打开日志文件所在目录"]') === null &&
      !(view.container.textContent ?? '').includes('导出日志'),
    '',
  );
  await openSettingsGroup(view.container, '更新');
  const devSwitchOn = view.container.querySelector('[aria-label="开发者特性"]');
  if (devSwitchOn instanceof window.HTMLElement) devSwitchOn.click();
  await flush(12);
  await openSettingsGroup(view.container, '备份与恢复');
  check(
    '打开开发者特性后诊断入口出现',
    (view.container.textContent ?? '').includes('导出日志'),
    (view.container.textContent ?? '').includes('导出日志') ? '' : '(未出现导出日志)',
  );
  await openSettingsGroup(view.container, '更新');
  const devSwitchBack = view.container.querySelector('[aria-label="开发者特性"]');
  if (devSwitchBack instanceof window.HTMLElement) devSwitchBack.click();
  await flush(12);
  await openSettingsGroup(view.container, '备份与恢复');
  check(
    '再关掉开发者特性后诊断入口恢复隐藏',
    view.container.querySelector('[aria-label="打开日志文件所在目录"]') === null &&
      !(view.container.textContent ?? '').includes('导出日志'),
    '',
  );
  await gotoSettings();
  // 时区与待办排序在「时间与日程」分组里：先点进该组
  await openSettingsGroup(view.container, '时间与日程');
  // I-06：时区改为可搜索列表，常用候选带 UTC 偏移，输入即筛选全部 IANA 时区
  const zoneTrigger = view.container.querySelector<HTMLInputElement>('[aria-label="时区"]');
  zoneTrigger?.focus();
  await flush(10);
  const zoneOptionsIn = (): string[] =>
    [...document.querySelectorAll('[aria-label="时区候选"] [role="option"]')].map((item) =>
      (item.textContent ?? '').trim(),
    );
  const zoneOptions = zoneOptionsIn();
  check(
    '时区候选是可搜索列表且带 UTC 偏移',
    zoneTrigger !== null &&
      zoneOptions.some((item) => item.startsWith('Asia/Shanghai') && item.includes('(UTC+8)')) &&
      zoneOptions.some((item) => item.startsWith('UTC') && item.includes('(UTC+0)')),
    `候选 ${zoneOptions.length} 项：${zoneOptions.slice(0, 3).join(' / ')}`,
  );
  check(
    '时区默认上海并显示为「Asia/Shanghai (UTC+8)」',
    zoneTrigger?.placeholder === 'Asia/Shanghai (UTC+8)',
    zoneTrigger?.placeholder ?? '(无)',
  );
  if (zoneTrigger !== null) {
    setInputValue(zoneTrigger, 'kolkata');
    await flush(10);
    const searched = zoneOptionsIn();
    check(
      '时区搜索命中全部 IANA 时区（含别名 Asia/Kolkata）',
      searched.some((item) => item.startsWith('Asia/Kolkata') && item.includes('(UTC+5:30)')),
      searched.join(' / ') || '(无候选)',
    );
    setInputValue(zoneTrigger, '');
    zoneTrigger.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(6);
  }
  const sortTrigger = view.container.querySelector('[aria-label="待办排序"]');
  if (sortTrigger instanceof window.HTMLElement) sortTrigger.click();
  await flush(10);
  const sortOptions = [...document.querySelectorAll('[role="option"]')].map((item) => (item.textContent ?? '').trim());
  check(
    '待办排序可选按开始时间、按类型与按优先级',
    sortTrigger !== null &&
      sortOptions.some((item) => item.includes('按开始时间')) &&
      sortOptions.some((item) => item.includes('按类型')) &&
      sortOptions.some((item) => item.includes('按优先级')),
    sortOptions.join(' / ') || '(无候选)',
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);
  // 应用诊断日志：开关 + 级别（dev 默认最详细）；日志区块在「诊断与维护」卡
  await gotoSettings();
  await openSettingsGroup(view.container, 'WebDAV 同步');
  // I-08：WebDAV 地址旁的「?」与其它说明共用同一个浮层：限宽 + 断词，长 URL 不会横向溢出
  const davHelp = view.container.querySelector<HTMLElement>('[aria-label="说明：WebDAV 地址"]');
  davHelp?.click();
  await flush(10);
  const davHelpBody = document.querySelector('[data-role="help-body"]');
  check(
    'WebDAV 地址的「?」浮层限宽可断词',
    davHelp !== null &&
      davHelpBody !== null &&
      davHelpBody.className.includes('max-w-[min(20rem,calc(100vw-2rem))]') &&
      davHelpBody.className.includes('break-words') &&
      (davHelpBody.textContent ?? '').includes('https://dav.example.com'),
    (davHelpBody?.textContent ?? '(未打开)').slice(0, 40),
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);
  await openSettingsGroup(view.container, '诊断与维护');
  const logBlock = view.container.querySelector('[data-role="log-settings"]');
  const maintenanceInfo = await copyDiagnostics();
  check('诊断与维护可复制诊断信息', maintenanceInfo.startsWith(diagnosticsInfoCopy.heading), maintenanceInfo.slice(0, 40) || '(空)');
  // 诊断日志弹窗：直接查看/复制，不依赖文件导出（安卓导出失败时的兜底）
  const diagnosticsOpen = view.container.querySelector<HTMLElement>('[data-role="diagnostics-open"]');
  diagnosticsOpen?.click();
  await flush(10);
  const diagnosticsDialog = document.querySelector<HTMLElement>('[data-role="diagnostics-log-dialog"]');
  check(
    '诊断日志弹窗可查看与复制',
    diagnosticsDialog !== null &&
      diagnosticsDialog.querySelector('[data-role="diagnostics-log-copy"]') !== null &&
      diagnosticsDialog.querySelector('[data-role="diagnostics-log-text"]') !== null,
    diagnosticsDialog === null ? '(未打开弹窗)' : '',
  );
  // 弹窗打开时的提示：挂在 body 才不会被蒙版盖住，点它也不算点了弹窗外面
  diagnosticsDialog?.querySelector<HTMLElement>('[data-role="diagnostics-log-copy"]')?.click();
  const copyToast = (): HTMLElement | null =>
    [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
      [appDiagnosticsCopy.copiedToast, appDiagnosticsCopy.copyFailed].some((text) => (item.textContent ?? '').includes(text)),
    ) ?? null;
  await waitFor(() => copyToast() !== null);
  const toaster = copyToast()?.closest<HTMLElement>('[data-sonner-toaster]') ?? null;
  check(
    '弹窗打开时提示挂在应用外壳之外',
    toaster !== null && document.querySelector('[data-role="app-shell"]') !== null && toaster.closest('[data-role="app-shell"]') === null,
    toaster === null ? '(没有提示)' : '',
  );
  check('弹窗打开时提示可接收指针', toaster?.style.pointerEvents === 'auto', toaster?.style.pointerEvents ?? '(没有提示)');
  // Radix 等到随后的 click 才判定「点了外面」：只发 pointerdown 断言不出问题
  const pressTarget = copyToast();
  pressTarget?.dispatchEvent(pointerEvent('pointerdown', { pointerId: 61, button: 0 }));
  pressTarget?.dispatchEvent(pointerEvent('pointerup', { pointerId: 61, button: 0 }));
  pressTarget?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await flush(8);
  check(
    '点提示不关闭诊断日志弹窗',
    toaster !== null && document.querySelector('[data-role="diagnostics-log-dialog"]') !== null,
    toaster === null ? '(没有提示)' : '',
  );
  const diagnosticsClose = [...(diagnosticsDialog?.querySelectorAll<HTMLElement>('button') ?? [])].find((item) =>
    (item.textContent ?? '').includes('关闭'),
  );
  diagnosticsClose?.click();
  await flush(8);

  const logLevelTrigger = view.container.querySelector('[aria-label="日志级别"]');
  if (logLevelTrigger instanceof window.HTMLElement) logLevelTrigger.click();
  await flush(10);
  const logLevels = [...document.querySelectorAll('[role="option"]')].map((item) => (item.textContent ?? '').trim());
  check(
    '应用诊断日志：开关、级别五档且 dev 默认 trace',
    logBlock !== null &&
      view.container.querySelector('[aria-label="启用应用诊断日志"]')?.getAttribute('aria-checked') === 'true' &&
      view.container.querySelector('[aria-label="查看诊断日志"]') !== null &&
      logLevels.length === 5 &&
      logLevels.some((item) => item.startsWith('trace')) &&
      (logLevelTrigger?.textContent ?? '').trim() === 'trace',
    `级别候选 ${logLevels.length} 项，当前 ${(logLevelTrigger?.textContent ?? '').trim()}`,
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);
  await gotoSettings();
  await openSettingsGroup(view.container, '学期与课程');
  check('课程管理提供复制课程', view.container.querySelector('[aria-label^="复制课程"]') !== null, '');
  // 周视图天数在「课表显示」分组里：先点进该组
  await openSettingsGroup(view.container, '课表显示');
  // 周视图天数：1–7 天都可选
  const dayTrigger = view.container.querySelector('[aria-label="周视图天数"]');  if (dayTrigger instanceof window.HTMLElement) dayTrigger.click();
  await flush(10);
  const dayOptions = [...document.querySelectorAll('[role="option"]')].map((item) => (item.textContent ?? '').trim());
  const dayOptionSet = new Set(dayOptions.filter((item) => item.endsWith(' 天')));
  check(
    '周视图天数可选 1–7 天',
    dayTrigger !== null &&
      dayOptions.length >= 7 &&
      ['1 天', '4 天', '7 天'].every((label) => dayOptionSet.has(label)),
    dayOptions.join(' / ') || '(无候选)',
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);
  // 字号：选中后根节点的 data-font-size 跟着变；测完改回标准
  await openSettingsGroup(view.container, '外观与动效');
  const pickFontSize = async (label: string): Promise<string> => {
    view.container.querySelector<HTMLElement>('[aria-label="字号"]')?.click();
    await flush(10);
    [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((item) => (item.textContent ?? '').trim() === label)
      ?.click();
    await flush(12);
    return document.documentElement.dataset['fontSize'] ?? '(无)';
  };
  const fontSizes = [document.documentElement.dataset['fontSize'] ?? '(无)'];
  for (const label of ['较大', '特大', '标准']) fontSizes.push(await pickFontSize(label));
  check('改字号后根节点的 data-font-size 跟着变', fontSizes.join('/') === 'standard/large/xlarge/standard', fontSizes.join('/'));
  await openSettingsGroup(view.container, '课表显示');
  // 课表视图开关：今天为第一天（默认开）、始终不显示周末（默认关）
  const switchOf = (label: string): HTMLElement | null =>
    view.container.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`);
  check(
    '课表视图开关与已保存设置一致：今天为第一天开、隐藏周末关',
    switchOf('今天为第一天')?.getAttribute('aria-checked') === 'true' &&
      switchOf('始终不显示周末')?.getAttribute('aria-checked') === 'false',
    `${switchOf('今天为第一天')?.getAttribute('aria-checked')} / ${switchOf('始终不显示周末')?.getAttribute('aria-checked')}`,
  );
  // 打开「始终不显示周末」：列数仍按天数，但列里不再出现周六/周日
  switchOf('始终不显示周末')?.click();
  await flush(16);
  clickByText(view.container, '课表');
  await flush(16);
  const columnDays = [...view.container.querySelectorAll('[data-day]')].map((node) =>
    node.getAttribute('data-day'),
  );
  check(
    '不显示周末后课表列里没有周六日',
    columnDays.length === 7 && !columnDays.includes('6') && !columnDays.includes('7'),
    `列=${columnDays.join(',')}`,
  );
  clickByText(view.container, '设置');
  await flush(16);
  await openSettingsGroup(view.container, '课表显示');
  check(
    '回到设置页可见两个视图开关',
    switchOf('始终不显示周末') !== null && switchOf('今天为第一天') !== null,
    `${switchOf('始终不显示周末') === null ? '无周末开关' : '有'} / ${switchOf('今天为第一天') === null ? '无首日开关' : '有'}`,
  );
  switchOf('始终不显示周末')?.click();
  await flush(16);
  check(
    '关掉不显示周末后开关状态回关',
    switchOf('始终不显示周末')?.getAttribute('aria-checked') === 'false',
    `${switchOf('始终不显示周末')?.getAttribute('aria-checked')}`,
  );
  // 关掉「今天为第一天」：窗口从本周周一开头
  switchOf('今天为第一天')?.click();
  await flush(16);
  check(
    '关掉今天为第一天后开关状态回关',
    switchOf('今天为第一天')?.getAttribute('aria-checked') === 'false',
    `${switchOf('今天为第一天')?.getAttribute('aria-checked')}`,
  );
  clickByText(view.container, '课表');
  await flush(16);
  check(
    '关掉今天为第一天后窗口从本周周一开头',
    windowStartOf() === seededMonday,
    `${windowStartOf()} / 本周周一 ${seededMonday}`,
  );
  clickByText(view.container, '设置');
  await flush(16);
  await openSettingsGroup(view.container, '课表显示');
  switchOf('今天为第一天')?.click();
  await flush(16);
  clickByText(view.container, '课表');
  await flush(16);
  check(
    '恢复默认后窗口重新从今天开头',
    windowStartOf() === todayText,
    windowStartOf(),
  );
  // 顶部栏只属于课表页；日模式把「第 N 周」换成日期翻页
  check('课表页顶部栏是周次翻页', view.container.querySelector('[data-role="week-nav"]') !== null, '');
  // 课程标签跟在课程名后面：同一个文本容器里既有课名又有「非本周」
  const ghostNameLine = view.container.querySelector('[data-tone="ghost"]')?.firstElementChild ?? null;
  check(
    '课程卡标签紧跟课程名',
    ghostNameLine !== null &&
      ghostNameLine.tagName === 'SPAN' &&
      (ghostNameLine.textContent ?? '').includes('大物') &&
      (ghostNameLine.textContent ?? '').includes('非本周') &&
      ghostNameLine.querySelector('span') !== null &&
      !ghostNameLine.className.includes('justify-between'),
    (ghostNameLine?.textContent ?? '(无)').trim(),
  );
  // 行高按卡片内容一次定高：卡片要带节次数，行高才量得出来
  const lessonCells = [...view.container.querySelectorAll('[data-role="lesson-cell"]')];
  check(
    '课表卡片带节次数供行高换算',
    lessonCells.length > 0 &&
      lessonCells.every((cell) => Number(cell.getAttribute('data-span') ?? '0') >= 1),
    `${lessonCells.length} 张`,
  );
  clickTab(view.container, '日');
  await flush(12);
  const dayDateText = (): string => (view.container.querySelector('[data-role="day-date"]')?.textContent ?? '').trim();
  // 今天（周日）没有课：空态要给出下一步（文案），而不是只报「没有课」
  const dayEmpty = view.container.querySelector<HTMLElement>('[data-role="day-empty"]');
  check(
    '日视图空态文案给出下一步',
    dayEmpty !== null &&
      (dayEmpty.textContent ?? '').includes('今天没有课') &&
      (dayEmpty.textContent ?? '').includes('查看周视图'),
    dayEmpty?.textContent?.trim().slice(0, 40) ?? '(无空态)',
  );
  check(
    '日模式换成日期翻页',
    view.container.querySelector('[data-role="day-nav"]') !== null &&
      view.container.querySelector('[data-role="week-nav"]') === null &&
      dayDateText() === '10/18 周日',
    dayDateText(),
  );
  // 空态的主行动要真能切回周模式，不能是死按钮
  const openWeekButton = view.container.querySelector<HTMLButtonElement>('[aria-label="查看周视图"]');
  check('日视图空态提供「查看周视图」按钮', openWeekButton !== null, openWeekButton ? '有' : '无');
  if (openWeekButton !== null) {
    openWeekButton.click();
    await flush(12);
    check(
      '点「查看周视图」切回周模式',
      view.container.querySelector('[data-role="week-nav"]') !== null &&
        view.container.querySelector('[data-role="day-nav"]') === null,
      view.container.querySelector('[data-role="week-nav"]') !== null ? '已切回周' : '仍在日',
    );
    clickTab(view.container, '日');
    await flush(12);
  }
  if (clickByLabel(view.container, '后一天')) await flush(12);
  check('日模式翻到下一天', dayDateText() === '10/19 周一', dayDateText());
  if (clickByLabel(view.container, '前一天')) await flush(12);
  check('日模式翻回前一天', dayDateText() === '10/18 周日', dayDateText());

  // P2-06：日视图课程行可点、可键盘打开详情（与周视图「点课程卡 → 调课」同一条路径）
  // 周一（10/19）放假没有课：再翻一天到周二（线代第 5–6 节）
  if (clickByLabel(view.container, '后一天')) await flush(12);
  if (clickByLabel(view.container, '后一天')) await flush(12);
  check('日视图翻到有课的一天', dayDateText() === '10/20 周二', dayDateText());
  const dayRow = view.container.querySelector<HTMLElement>('[data-role="day-lesson"]');
  check(
    '日视图课程行是 role=button 且可聚焦',
    dayRow !== null && dayRow.getAttribute('role') === 'button' && dayRow.tabIndex === 0,
    `role=${dayRow?.getAttribute('role') ?? '(无)'} tabindex=${dayRow?.tabIndex ?? '(无)'}`,
  );
  if (dayRow !== null) {
    dayRow.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flush(12);
    const dayDetailOpen = document.querySelector('[data-role="reminder-section"]') !== null;
    check('日视图课程行回车打开课程详情', dayDetailOpen, dayDetailOpen ? '已打开' : '未打开');
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(12);
    check(
      'Esc 收起日视图打开的详情',
      document.querySelector('[data-role="reminder-section"]') === null,
      '',
    );
  }
  if (clickByLabel(view.container, '前一天')) await flush(12);
  if (clickByLabel(view.container, '前一天')) await flush(12);
  check('日视图键盘用例后回到今天', dayDateText() === '10/18 周日', dayDateText());
  check(
    '日视图按查看日期显示课表',
    (view.container.querySelector('[aria-label="日视图"]')?.textContent ?? '').includes('节课'),
    (view.container.querySelector('[aria-label="日视图"]')?.textContent ?? '(无)').slice(0, 40),
  );
  if (clickByLabel(view.container, '回到今天')) await flush(12);
  check('日模式回到今天', dayDateText() === '10/18 周日', dayDateText());
  clickTab(view.container, '周');
  await flush(12);
  check(
    '切回周模式恢复周次翻页',
    view.container.querySelector('[data-role="week-nav"]') !== null &&
      view.container.querySelector('[data-role="day-nav"]') === null,
    '',
  );
  clickByText(view.container, '日程');
  await flush(12);
  check('日程页不显示课表顶部栏', view.container.querySelector('[data-role="window-nav"]') === null, '');
  clickByText(view.container, '设置');
  await flush(12);
  check('设置页不显示课表顶部栏', view.container.querySelector('[data-role="window-nav"]') === null, '');
  clickByText(view.container, '课表');
  await flush(12);
  clickByText(view.container, '设置');
  await flush(16);
  // 节次时间表在「作息与选校」卡里：先展开它
  await openSettingsGroup(view.container, '作息与选校');
  check(
    '节次时间可逐节编辑',
    view.container.querySelector('input[aria-label="第 1 节开始时间"]') !== null &&
      view.container.querySelector('input[aria-label="第 1 节结束时间"]') !== null,
    '',
  );
  // 每节时长 / 课间 恢复为可见设置：它们是「从这一节起顺延重排」用的时长与课间
  const timetableHeader = view.container.querySelector('button[aria-label^="时间表"]');
  const timetableCard: Element = timetableHeader?.parentElement ?? view.container;
  const durationInput = view.container.querySelector<HTMLInputElement>('input[aria-label="每节时长（分钟）"]');
  const breakInput = view.container.querySelector<HTMLInputElement>('input[aria-label="课间（分钟）"]');
  check(
    '时间表恢复每节时长与课间输入',
    durationInput !== null &&
      breakInput !== null &&
      durationInput.value === '45' &&
      breakInput.value === '10' &&
      durationInput.min === '10' &&
      durationInput.max === '240' &&
      breakInput.min === '0' &&
      breakInput.max === '120' &&
      timetableCard.contains(durationInput) &&
      timetableCard.contains(breakInput) &&
      (timetableCard.textContent ?? '').includes('课间'),
    `时长=${durationInput?.value}（${durationInput?.min}-${durationInput?.max}）课间=${breakInput?.value}（${breakInput?.min}-${breakInput?.max}）`,
  );

  // 作息预设：默认选中内置默认作息，下拉是可搜索的列表（输入即筛选）
  const defaultPreset = findTimetable(DEFAULT_TIMETABLE_ID);
  const presetInput = view.container.querySelector<HTMLInputElement>('input[aria-label="作息预设"]');
  check(
    '作息预设默认选中内置默认作息',
    defaultPreset !== undefined &&
      defaultPreset.periods.length > 0 &&
      presetInput !== null &&
      presetInput.placeholder === defaultPreset.name &&
      BUILTIN_TIMETABLES.length >= 1 &&
      BUILTIN_TIMETABLES.some((preset) => preset.periods.length >= 10),
    `占位=${presetInput?.placeholder ?? '(无)'} / 内置 ${BUILTIN_TIMETABLES.length} 套`,
  );

  // 套用苏科大作息：时间表照抄预设节次，时长/课间同步成预设里最常见的 45 / 10
  const periodClock = (period: number, field: '开始' | '结束'): string =>
    view.container.querySelector<HTMLInputElement>(`input[aria-label="第 ${period} 节${field}时间"]`)?.value ?? '';
  // 先把两个输入改成别的值，才能证明套用预设时确实把它们同步了回来
  if (durationInput !== null) setInputValue(durationInput, '50');
  if (breakInput !== null) setInputValue(breakInput, '5');
  await flush(8);
  const presetOptionTexts = (): string[] =>
    [...document.querySelectorAll('[role="option"]')].map((item) => (item.textContent ?? '').trim());
  let presetPicked = false;
  if (presetInput !== null) {
    // 搜索框聚焦即展开候选；先按关键词收敛，再点中那一行
    presetInput.focus();
    setInputValue(presetInput, '苏州');
    await flush(8);
    const filtered = presetOptionTexts();
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
      (item.textContent ?? '').includes('苏州科技大学'),
    );
    check(
      '作息预设可按关键词搜索',
      filtered.length > 0 && filtered.every((item) => item.includes('苏州')) && option !== undefined,
      filtered.join(' / ') || '(无候选)',
    );
    if (option !== undefined) {
      option.click();
      presetPicked = true;
    }
    await flush(8);
  }
  const presetApplied = clickByText(view.container, '套用此作息');
  await flush(24);
  const presetSummary = (view.container.querySelector('[data-role="preset-summary"]')?.textContent ?? '').trim();
  check(
    '作息预设可套用为苏州科技大学 14 节',
    presetPicked &&
      presetApplied &&
      startInputs(view.container).length === 14 &&
      periodClock(3, '开始') === '09:55' &&
      periodClock(3, '结束') === '10:40' &&
      durationInput?.value === '45' &&
      breakInput?.value === '10' &&
      presetSummary.includes('预设：') &&
      presetSummary.includes('（14 节）'),
    `第 3 节 ${periodClock(3, '开始')}–${periodClock(3, '结束')}，共 ${startInputs(view.container).length} 节，${presetSummary}`,
  );

  // 外观与动效分组：点进后只挂载本组内容，切到别组后上一组卸载
  await openSettingsGroup(view.container, '外观与动效');
  const hadAppearance = groupPanelText().includes('主题风格');
  await openSettingsGroup(view.container, '提醒设置');
  check(
    '切换分组后上一组内容卸载（按需挂载）',
    hadAppearance && !groupPanelText().includes('主题风格'),
    `外观=${hadAppearance ? '有' : '无'} / 切到提醒后=${groupPanelText().includes('主题风格') ? '仍挂载' : '已卸载'}`,
  );
  await openSettingsGroup(view.container, '外观与动效');
  check('再点回外观分组仍能看到主题风格', groupPanelText().includes('主题风格'), '');
  // 课表显示卡：非本周课程开关
  await openSettingsGroup(view.container, '课表显示');
  check(
    '非本周课程开关存在',
    view.container.querySelector('[aria-label="周视图显示非本周课程"]') !== null,
    '',
  );
  // 提醒设置卡：课前提醒默认值
  await openSettingsGroup(view.container, '提醒设置');
  check(
    '课前提醒默认提前 20 分钟',
    view.container.querySelector('[aria-label="课前提醒"]') !== null &&
      view.container.querySelector('[aria-label="提前 20 分钟"]') !== null,
    '',
  );
  check('浏览器版提醒设置不显示每晚预告', !groupPanelText().includes(remindersCopy.nightlySwitch), '');
  check(
    '浏览器版提醒设置不显示上课静音与进度',
    !groupPanelText().includes(classSessionCopy.muteLabel) && !groupPanelText().includes(classSessionCopy.progressLabel),
    '',
  );
  // 勿扰时段：打开后出现默认时段（每天 23:00–次日 07:00），检查完关回去，不影响后续提醒用例
  const quietSwitch = view.container.querySelector<HTMLElement>('[role="switch"][aria-label="勿扰时段"]');
  quietSwitch?.click();
  const quietShown = await waitFor(() => view.container.querySelector('[data-role="quiet-hours-rule"]') !== null);
  const quietRuleLabel = view.container.querySelector('[data-role="quiet-hours-rule"]')?.getAttribute('aria-label') ?? '';
  view.container.querySelector<HTMLElement>('[role="switch"][aria-label="勿扰时段"]')?.click();
  const quietHidden = await waitFor(() => view.container.querySelector('[data-role="quiet-hours-rule"]') === null);
  check(
    '勿扰时段可开关，默认每天 23:00 到次日 07:00',
    quietSwitch !== null && quietShown && quietRuleLabel === '每天 23:00–次日 07:00' && quietHidden,
    quietRuleLabel,
  );
  // 悬浮窗与小组件卡：倒计时开关、悬浮窗样式与安卓小组件清单
  await openSettingsGroup(view.container, '悬浮窗与小组件');
  check(
    '倒计时可开关',
    view.container.querySelector('[aria-label="开学倒计时"]') !== null &&
      view.container.querySelector('[aria-label="假期倒计时"]') !== null,
    '',
  );
  check(
    '设置页悬浮窗样式含考试倒计时',
    WIDGET_VARIANTS.length === 5 &&
      WIDGET_VARIANTS.includes('exam') &&
      WIDGET_VARIANT_LABEL.exam.includes('考试倒计时') &&
      view.container.querySelector('[aria-label="悬浮窗样式"]') !== null,
    `样式 ${WIDGET_VARIANTS.join(' / ')}`,
  );
  check(
    '手机端小组件清单与引导只在 Android 出现',
    MOBILE_WIDGETS.map((item) => item.id).join() === 'next,today,week,exam,todo' &&
      MOBILE_WIDGETS.every((item) => item.size.length > 0 && item.description.length > 0) &&
      hasMobileWidgets() === false &&
      view.container.querySelector('[data-role="mobile-widget-guide"]') === null &&
      view.container.querySelector('[aria-label="悬浮窗样式"]') !== null,
    `组件 ${MOBILE_WIDGETS.map((item) => item.size).join(' / ')}；Web 平台=${hasMobileWidgets() ? '手机' : '桌面/浏览器'}`,
  );
  const desktopPin = await pinWidget('next');
  check(
    '非安卓平台请求小组件按不支持处理',
    desktopPin.status === 'unsupported',
    desktopPin.status,
  );
  // 设置页改成分组导航后不再有卡片布局入口：显隐 / 排序 / 主侧列属于仍用卡片注册表的页面
  const layoutEntryButtons = (): HTMLElement[] =>
    [...view.container.querySelectorAll<HTMLElement>('button')].filter((item) =>
      (item.getAttribute('aria-label') ?? '').includes('卡片布局'),
    );
  const settingsEntries = layoutEntryButtons();
  check(
    '设置页不再提供卡片布局入口',
    settingsEntries.length === 0,
    `${settingsEntries.length} 处：${settingsEntries.map((item) => item.getAttribute('aria-label')).join(' / ') || '(无)'}`,
  );
  await openSettingsGroup(view.container, '悬浮窗与小组件');
  check(
    '小组件分组不再提示设置页卡片显隐',
    !(view.container.textContent ?? '').includes('卡片显隐'),
    '',
  );
  // I-15：分组内容仍走 Card 外壳（dt-surface）；手风琴的折叠内容不再出现在设置页
  const settingsPanelElement = settingsPanel(view.container);
  check(
    '分组内容沿用卡片外壳',
    settingsPanelElement?.querySelector('.dt-surface') !== null,
    `panel=${settingsPanelElement?.className ?? '(无)'}`,
  );
  check(
    '设置页不再渲染折叠卡内容',
    settingsPanelElement?.querySelector('.dt-collapse') === null &&
      view.container.querySelector('.dt-collapse') === null,
    '',
  );
  // 存储与同步类的分组同样走「分组导航 + 下钻」：不再有卡片布局入口与两列卡片网格
  await gotoSettings();
  const deviceLayoutEntries = [...view.container.querySelectorAll<HTMLElement>('button')].filter(
    (item) => (item.getAttribute('aria-label') ?? '').includes('卡片布局'),
  );
  await openSettingsGroup(view.container, '本地存储');
  const deviceNav = settingsNav(view.container);
  const devicePanel = settingsPanel(view.container);
  check(
    '存储分组不再有卡片布局入口',
    deviceLayoutEntries.length === 0,
    `${deviceLayoutEntries.length} 处：${deviceLayoutEntries.map((item) => item.getAttribute('aria-label')).join(' / ') || '(无)'}`,
  );
  check(
    '设置页分组导航：存储与同步类七组各出现一次 + Card 外壳内容',
    deviceNav !== null &&
      ['storage', 'backup', 'update', 'webdav', 'lan', 'maintenance', 'about'].every(
        (id) => deviceNav.querySelectorAll(`[data-role="settings-nav-item"][data-group="${id}"]`).length === 1,
      ) &&
      devicePanel !== null &&
      devicePanel.querySelector('.dt-surface') !== null,
    `清单=${deviceNav?.querySelectorAll('[data-role="settings-nav-item"]').length ?? 0} 组 / 内容=${
      devicePanel?.querySelector('.dt-surface') === null ? '无' : '有'
    }`,
  );
  // 诊断与维护卡：预设版本与仓库；更新卡：检查更新与发布页入口
  await openSettingsGroup(view.container, '诊断与维护');
  const presetRepoLink = view.container.querySelector('[data-role="preset-repo-link"]');
  const presetRepoHref = presetRepoLink instanceof window.HTMLAnchorElement ? presetRepoLink.href : '';
  const presetRepoOpensOutside =
    presetRepoLink instanceof window.HTMLAnchorElement &&
    presetRepoLink.target === '_blank' &&
    /\bnoopener\b/.test(presetRepoLink.rel);
  check(
    '诊断与维护卡：预设仓库外部链接与预设版本并列',
    presetRepoHref.includes('muyangplus/dawn-tick-presets') &&
      presetRepoOpensOutside &&
      presetRepoLink.parentElement?.querySelector('[data-role="preset-version"]') !== null,
    `${presetRepoHref} target=${presetRepoLink?.getAttribute('target') ?? '(无)'} rel=${presetRepoLink?.getAttribute('rel') ?? '(无)'}`,
  );
  await openSettingsGroup(view.container, '更新');
  const releaseLink = view.container.querySelector('[data-role="release-page-link"]');
  check(
    '更新卡：检查更新与发布页入口',
    view.container.querySelector('button[aria-label="检查更新"]') !== null &&
      releaseLink instanceof window.HTMLAnchorElement &&
      releaseLink.href.includes('muyangplus/dawn-tick/releases'),
    releaseLink?.getAttribute('href') ?? '(无)',
  );

  // 更新弹窗：启动自检与手动检查共用同一份数据；发布说明按 Markdown 渲染，复制链接走剪贴板
  const clipboardWrites: string[] = [];
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        clipboardWrites.push(value);
      },
    },
  });
  const releasePrompt: UpdateStatus = {
    available: true,
    error: null,
    feed: 'beta',
    source: 'github',
    current: appVersion(),
    latest: '0.5.0',
    manifest: {
      channel: 'release',
      version: '0.5.0',
      notes:
        '### 更新内容\n\n- 新增 Markdown 发布说明\n- 修复发布页链接\n\n' +
        '**Full Changelog**: https://github.com/muyangplus/dawn-tick/compare/v0.4.1...v0.5.0',
    },
  };
  requestUpdatePrompt(releasePrompt);
  await flush(12);
  const updateDialog = document.querySelector<HTMLElement>('[data-role="update-dialog"]');
  const updateNotes = document.querySelector<HTMLElement>('[data-role="update-notes"]');
  const noteHeading = updateNotes?.querySelector('h3');
  const noteItems = updateNotes?.querySelectorAll('li') ?? [];
  const noteStrong = updateNotes?.querySelector('strong');
  check(
    '更新弹窗渲染 Markdown 标题、列表与 Full Changelog',
    updateDialog !== null &&
      (noteHeading?.textContent ?? '') === '更新内容' &&
      noteItems.length === 2 &&
      (noteStrong?.textContent ?? '') === 'Full Changelog' &&
      updateNotes?.querySelector('a[href*="compare"]') !== null,
    `标题=${noteHeading?.textContent ?? '(无)'} / 列表=${noteItems.length} 项`,
  );
  check(
    '更新弹窗显示版本、当前版本与发布本身的渠道',
    (updateDialog?.textContent ?? '').includes('发现新版本 0.5.0') &&
      (updateDialog?.textContent ?? '').includes(`当前版本 ${appVersion()}`) &&
      (updateDialog?.textContent ?? '').includes('发布渠道 正式版'),
    (updateDialog?.textContent ?? '').slice(0, 48),
  );
  /** 打开更新弹窗的「更多」菜单并点其中一项：主操作之外的动作都收在这里 */
  const clickUpdateMenuItem = async (role: string): Promise<boolean> => {
    document.querySelector<HTMLElement>('[data-role="update-more"]')?.click();
    await flush(2);
    const item = document.querySelector<HTMLElement>(`[data-role="${role}"]`);
    if (item === null) return false;
    item.click();
    await flush(6);
    return true;
  };
  const copyReleaseClicked = await clickUpdateMenuItem('update-copy-link');
  await flush(8);
  check(
    '更新弹窗「更多」里复制下载链接可用',
    copyReleaseClicked &&
      clipboardWrites[0] === RELEASES_URL &&
      (document.body.textContent ?? '').includes('已复制下载链接'),
    `剪贴板=${clipboardWrites[0] ?? '(空)'}`,
  );
  // 头部只留发布说明链接，不再有单独的复制 / 打开发布页按钮
  check(
    '更新弹窗头部只保留「详细说明」文本链接',
    document.querySelector('[data-role="update-notes-link"]') !== null &&
      (document.querySelector('[data-role="update-notes-link"]')?.textContent ?? '').includes('详细说明') &&
      document.querySelector('[data-role="update-release-url"]') === null,
    document.querySelector('[data-role="update-notes-link"]')?.textContent?.trim() ?? '(无)',
  );
  // 「忽略此版本」：记进 app_meta，设置页更新区出现已忽略版本与取消忽略；再弹同一个版本仍可取消忽略
  const ignoreClicked = await clickUpdateMenuItem('update-ignore');
  await flush(12);
  const ignoredLine = view.container.querySelector<HTMLElement>('[data-role="ignored-version"]');
  check(
    '更新弹窗「更多」里可忽略此版本，设置页更新区给出已忽略版本与取消忽略',
    ignoreClicked &&
      document.querySelector('[data-role="update-dialog"]') === null &&
      (ignoredLine?.textContent ?? '').includes('已忽略的版本：0.5.0') &&
      view.container.querySelector('[data-role="unignore-version"]') !== null,
    ignoredLine?.textContent?.trim() ?? '(无)',
  );
  requestUpdatePrompt(releasePrompt);
  await flush(12);
  check(
    '忽略后手动检查仍能打开更新弹窗，并提示可取消忽略',
    (document.querySelector('[data-role="update-ignored"]')?.textContent ?? '').includes(updateDialogCopy.ignoredNote) &&
      document.querySelector('[data-role="update-unignore"]') !== null,
    document.querySelector('[data-role="update-ignored"]')?.textContent?.trim() ?? '(无)',
  );
  const unignoreClicked = await clickUpdateMenuItem('update-unignore');
  await flush(12);
  check(
    '取消忽略后弹窗与设置页都不再显示已忽略版本',
    unignoreClicked &&
      document.querySelector('[data-role="update-ignored"]') === null &&
      view.container.querySelector('[data-role="ignored-version"]') === null,
    view.container.querySelector('[data-role="ignored-version"]')?.textContent?.trim() ?? '(无)',
  );
  closeUpdatePrompt();
  await flush(4);

  // —— 待更新入口：圆点、更新分组里的版本、跨版本的更新内容 ——
  const settingsTabDot = (): Element | null =>
    [...view.container.querySelectorAll('[data-role="bottom-nav"] button')]
      .find((item) => (item.textContent ?? '').includes('设置'))
      ?.querySelector('[data-role="badge-dot"]') ?? null;
  const updateGroupDot = (): Element | null =>
    view.container.querySelector('[data-role="settings-nav-item"][data-group="update"] [data-role="badge-dot"]');
  const pendingLine = (): Element | null => view.container.querySelector('[data-role="update-pending"]');
  /** 比当前版本高 1–3 个次版本，不随版本号变动 */
  const [crossedMajor = 0, crossedMinor = 0] = appVersion().split('.').map(Number);
  const crossed = [3, 2, 1].map((step) => `${crossedMajor}.${crossedMinor + step}.0`);
  const [crossedLatest = '', ...crossedPast] = crossed;
  announcePendingUpdate({
    ...releasePrompt,
    latest: crossedLatest,
    manifest: {
      channel: 'release',
      version: crossedLatest,
      notes: '### 新增\n\n- 甲\n- 乙\n\n### 修复\n\n- 丙',
      history: [...crossedPast, appVersion()].map((version) => ({
        version,
        date: '2026-10-01',
        notes: '### 修复\n\n- 丁',
      })),
    },
  });
  await flush(4);
  check(
    '发现新版本后设置入口与更新分组显示圆点，不弹窗',
    settingsTabDot() !== null &&
      updateGroupDot() !== null &&
      document.querySelector('[data-role="update-dialog"]') === null,
    `入口=${settingsTabDot() !== null} / 分组=${updateGroupDot() !== null}`,
  );
  check(
    '更新分组显示待更新版本',
    (pendingLine()?.textContent ?? '').includes(crossedLatest),
    pendingLine()?.textContent?.trim() ?? '(无)',
  );
  view.container.querySelector<HTMLElement>('[data-role="update-pending-open"]')?.click();
  await flush(12);
  const crossedSections = [
    ...document.querySelectorAll<HTMLDetailsElement>('[data-role="update-dialog"] [data-role="update-notes-section"]'),
  ];
  const crossedSummaries = crossedSections.map(
    (item) => item.querySelector('[data-role="update-notes-summary"]')?.textContent ?? '',
  );
  check(
    '更新弹窗按版本列出更新内容，只展开最新版',
    crossedSections.length === crossed.length &&
      crossed.every((version, index) => crossedSummaries[index]?.startsWith(version)) &&
      crossedSections.every((item, index) => item.open === (index === 0)),
    crossedSections.map((item, index) => `${crossedSummaries[index]}${item.open ? '（展开）' : ''}`).join(' | ') || '(无)',
  );
  check(
    '更新内容的标题行给出各类条目数',
    (crossedSummaries[0] ?? '').includes('新增 2') &&
      (crossedSummaries[0] ?? '').includes('修复 1') &&
      (crossedSummaries[1] ?? '').includes('修复 1'),
    crossedSummaries[0] ?? '(无)',
  );
  const crossedIgnored = await clickUpdateMenuItem('update-ignore');
  await flush(12);
  check(
    '忽略待更新版本后圆点与待更新行消失',
    crossedIgnored && settingsTabDot() === null && updateGroupDot() === null && pendingLine() === null,
    `入口=${settingsTabDot() !== null} / 分组=${updateGroupDot() !== null}`,
  );
  await unignoreUpdateVersion();
  await flush(4);
  check('取消忽略后圆点恢复', settingsTabDot() !== null && pendingLine() !== null, pendingLine()?.textContent?.trim() ?? '(无)');

  // —— I-03：桌面端更新弹窗给出「下载并安装」；下载失败给可读原因并可重试（全程用桩，不真实下载） ——
  const updateTauriInternals = {
    invoke: async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
      if (command === 'plugin:path|resolve_directory') return 'C:\\Users\\tester\\AppData\\Local\\Temp\\';
      if (command === 'stage_update') return { name: String(args?.['name'] ?? ''), sha256: 'a'.repeat(64) };
      if (command === 'run_installer') return String(args?.['name'] ?? '');
      if (command === 'windows_install_kind') return 'installed';
      if (command === 'prepare_portable_update') return 'C:\\Users\\tester\\AppData\\Local\\Temp\\dawn-tick-update-stub.cmd';
      if (command === 'exit_for_update') return null;
      // 桌面更新下载走原生 HTTP（plugin-http）：桩里直接断网，验证失败原因与重试入口
      if (command === 'plugin:http|fetch') throw new Error('offline');
      return undefined;
    },
    transformCallback: () => 0,
  };
  const installUpdateTauriStub = (): void => {
    (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = updateTauriInternals;
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = updateTauriInternals;
  };
  const clearUpdateTauriStub = (): void => {
    delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  };
  installUpdateTauriStub();
  try {
    requestUpdatePrompt({
      available: true,
      error: null,
      feed: 'release',
      source: 'github',
      current: appVersion(),
      latest: '0.5.1',
      manifest: {
        channel: 'release',
        version: '0.5.1',
        checksumsUrl: 'https://example.com/SHA256SUMS.txt',
        assets: {
          windows: {
            url: 'https://example.com/DawnTick-0.5.1-release-windows-x64-setup.exe',
            name: 'DawnTick-0.5.1-release-windows-x64-setup.exe',
            size: 16,
          },
        },
      },
    });
    await flush(12);
    const updatePrimary = document.querySelector<HTMLElement>('[data-role="update-primary"]');
    check(
      '桌面端更新弹窗主操作只保留一个「立即更新」',
      updatePrimary !== null &&
        (updatePrimary.textContent ?? '').trim() === '立即更新' &&
        document.querySelectorAll('[data-role="update-primary"]').length === 1,
      updatePrimary?.textContent?.trim() ?? '(无)',
    );
    const installedKindLine = document.querySelector<HTMLElement>('[data-role="update-install-kind"]');
    check(
      '桌面端更新弹窗显示检测到的「安装版」',
      (installedKindLine?.textContent ?? '').includes('安装版'),
      installedKindLine?.textContent?.trim() ?? '(无)',
    );
    const rollbackButton = view.container.querySelector<HTMLElement>('[data-role="rollback-stable"]');
    check(
      '开发版 + 桌面端给出「回滚到正式版」入口',
      rollbackButton !== null && (rollbackButton.textContent ?? '').includes('回滚到正式版'),
      rollbackButton?.textContent?.trim() ?? '(无)',
    );

    const autoDownloadSwitch = view.container.querySelector<HTMLElement>('[data-role="auto-download-update"]');
    check(
      '桌面安装版显示「自动下载更新」开关，默认开',
      autoDownloadSwitch !== null &&
        (autoDownloadSwitch.matches('[aria-checked="true"]') ||
          autoDownloadSwitch.querySelector('[aria-checked="true"]') !== null),
      autoDownloadSwitch?.outerHTML.slice(0, 160) ?? '(无)',
    );

    // GitHub 镜像：桌面与安卓端来源选 GitHub 时显示；可选自动、直连、线路清单里的镜像或自定义地址，非法地址就地报错且不落库
    const mirrorStore = await openIndexedDbStorage();
    const mirrorSelect = (): HTMLElement | null =>
      view.container.querySelector<HTMLElement>('[data-role="github-mirror-select"]');
    const mirrorChoice = (): string => (mirrorSelect()?.textContent ?? '').trim();
    const mirrorInput = (): HTMLInputElement | null =>
      view.container.querySelector<HTMLInputElement>('[data-role="github-mirror"]');
    const mirrorAlert = (): string =>
      document.getElementById(`${mirrorInput()?.id ?? ''}-error`)?.textContent?.trim() ?? '';
    const storedMirror = async (): Promise<string> => (await mirrorStore.readMeta('github_mirror')) ?? '';
    const mirrorState = async (): Promise<string> =>
      `选中=${mirrorChoice() || '(无)'} 输入框=${mirrorInput()?.value ?? '(无)'} 提示=${mirrorAlert() || '(无)'} 落库=${(await storedMirror()) || '(空)'}`;
    /** 打开下拉点中文字完全一致的一项，等保存与重载结束 */
    const chooseMirror = async (label: string): Promise<boolean> => {
      mirrorSelect()?.click();
      await flush(8);
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (item) => (item.textContent ?? '').trim() === label,
      );
      option?.click();
      await flush(16);
      return option !== undefined;
    };
    const enterMirror = async (value: string): Promise<void> => {
      const box = mirrorInput();
      if (box === null) return;
      setInputValue(box, value);
      await flush(6);
      blurInput(box);
      await flush(16);
    };
    const { githubMirrorAuto, githubMirrorDirect, githubMirrorCustom } = updateSettingsCopy;
    const listed = githubMirrorsOf(lineListSnapshot());
    const firstMirror = listed[0]!;
    const lastMirror = listed.at(-1)!;
    const chooseSource = async (label: string): Promise<void> => {
      view.container.querySelector<HTMLElement>('[data-role="download-source-select"]')?.click();
      await flush(8);
      [...document.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((item) => (item.textContent ?? '').trim() === label)
        ?.click();
      await flush(16);
    };

    const mirrorBySource = [`初始=${mirrorChoice() || '隐藏'}`];
    for (const label of ['官网', '自动', 'GitHub']) {
      await chooseSource(label);
      mirrorBySource.push(`${label}=${mirrorChoice() || '隐藏'}`);
    }
    check(
      '只有来源选 GitHub 时显示镜像项',
      mirrorBySource.join(' ') === `初始=隐藏 官网=隐藏 自动=隐藏 GitHub=${githubMirrorAuto}`,
      mirrorBySource.join(' '),
    );

    mirrorSelect()?.click();
    await flush(8);
    const mirrorOptions = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    const mirrorLabels = mirrorOptions.map((item) => (item.textContent ?? '').trim());
    check(
      '镜像选项为自动、直连、线路清单里的镜像与自定义地址',
      mirrorLabels.join('/') === [githubMirrorAuto, githubMirrorDirect, ...listed.map((mirror) => mirror.name), githubMirrorCustom].join('/'),
      mirrorLabels.join('/'),
    );
    mirrorOptions[0]?.click();
    await flush(16);

    check(
      'GitHub 镜像默认自动，不显示地址输入框',
      mirrorChoice() === githubMirrorAuto && mirrorInput() === null && ['', 'auto'].includes(await storedMirror()),
      await mirrorState(),
    );

    await chooseMirror(githubMirrorCustom);
    check(
      'GitHub 镜像从自动改选「自定义地址」后，输入框留空，没填前不保存',
      mirrorChoice() === githubMirrorCustom &&
        mirrorInput()?.value === '' &&
        (await mirrorStore.readMeta('github_mirror')) === undefined,
      await mirrorState(),
    );

    const pickedListed = await chooseMirror(firstMirror.name);
    check(
      '选内置 GitHub 镜像后直接保存，不显示地址输入框',
      pickedListed &&
        mirrorChoice() === firstMirror.name &&
        mirrorInput() === null &&
        (await storedMirror()) === firstMirror.id,
      await mirrorState(),
    );

    const pickedCustom = await chooseMirror(githubMirrorCustom);
    check(
      'GitHub 镜像从清单里的改选「自定义地址」后，输入框留空，没填前不改已存的',
      pickedCustom && mirrorChoice() === githubMirrorCustom && mirrorInput()?.value === '' && mirrorAlert() === '' && (await storedMirror()) === firstMirror.id,
      await mirrorState(),
    );

    await enterMirror('http://mirror.example.com');
    check(
      'GitHub 镜像填 http 地址时显示错误且不保存',
      mirrorAlert().includes('https://') &&
        mirrorInput()?.value === 'http://mirror.example.com' &&
        (await storedMirror()) === firstMirror.id,
      await mirrorState(),
    );

    await enterMirror('https://mirror.example.com/');
    await waitFor(() => mirrorInput()?.value === 'https://mirror.example.com', 40);
    check(
      'GitHub 镜像填 https 地址后规范化保存，错误消失，仍显示为自定义',
      mirrorChoice() === githubMirrorCustom &&
        mirrorInput()?.value === 'https://mirror.example.com' &&
        mirrorAlert() === '' &&
        (await storedMirror()) === 'https://mirror.example.com',
      await mirrorState(),
    );

    // 输入框卸载时会补存草稿，非法草稿不能盖掉刚选的内置镜像
    await enterMirror('http://draft.example.com');
    const draftKept = mirrorInput()?.value === 'http://draft.example.com' && mirrorAlert() !== '';
    const pickedOverDraft = await chooseMirror(lastMirror.name);
    check(
      '留着非法草稿切到内置 GitHub 镜像，保存的是内置镜像',
      draftKept &&
        pickedOverDraft &&
        mirrorChoice() === lastMirror.name &&
        mirrorInput() === null &&
        (await storedMirror()) === lastMirror.id,
      `草稿=${draftKept} ${await mirrorState()}`,
    );

    // 合法草稿还没离开输入框就改选，同样以改选的为准
    await chooseMirror(githubMirrorCustom);
    const unsavedBox = mirrorInput();
    if (unsavedBox !== null) setInputValue(unsavedBox, 'https://unsaved.example.com');
    await flush(6);
    await chooseMirror(firstMirror.name);
    check(
      '合法草稿未保存时切到内置 GitHub 镜像，保存的是内置镜像',
      unsavedBox !== null && mirrorChoice() === firstMirror.name && (await storedMirror()) === firstMirror.id,
      await mirrorState(),
    );

    const pickedDirect = await chooseMirror(githubMirrorDirect);
    check(
      'GitHub 镜像可选直连',
      pickedDirect && mirrorChoice() === githubMirrorDirect && mirrorInput() === null && (await storedMirror()) === 'direct',
      await mirrorState(),
    );

    const pickedAuto = await chooseMirror(githubMirrorAuto);
    check(
      'GitHub 镜像可改回自动',
      pickedAuto && mirrorChoice() === githubMirrorAuto && mirrorInput() === null && (await storedMirror()) === 'auto',
      await mirrorState(),
    );

    await chooseSource('自动');
    updatePrimary?.click();
    await waitFor(() => updateTaskSnapshot().status === 'failed', 40);
    await flush(6);
    const updateStatus = document.querySelector<HTMLElement>('[data-role="update-status"]');
    check(
      '更新下载失败直接显示原因，重试收在「更多」菜单里',
      updateStatus !== null &&
        (updateStatus.textContent ?? '').includes('下载更新失败') &&
        (updateStatus.textContent ?? '').includes('offline') &&
        document.querySelector('[data-role="update-retry"]') !== null &&
        (document.querySelector('[data-role="update-primary"]')?.textContent ?? '').includes('立即更新'),
      updateStatus?.textContent?.trim() ?? '(无)',
    );

    // —— 默认 1 次点击：下载 → 校验 → 自动交给安装器（假出口，不真实下载） ——
    const autoBytes = new TextEncoder().encode('dawn-tick one-click smoke payload');
    const autoDigest = await sha256Hex(autoBytes);
    const autoCalls: { writes: string[]; installs: string[] } = { writes: [], installs: [] };
    const autoHost: UpdateDownloadHost = {
      fetchImpl: async () =>
        new Response(autoBytes, { status: 200, headers: { 'content-length': String(autoBytes.length) } }),
      readChecksum: async () => `${autoDigest}  DawnTick-0.5.6-release-windows-x64-setup.exe\n`,
      write: async (name) => {
        autoCalls.writes.push(name);
        return `C:\\Temp\\${name}`;
      },
      install: async (path) => {
        autoCalls.installs.push(path);
        return { needsPermission: false };
      },
    };
    setUpdateHostFactoryForTests(() => autoHost);
    setWindowsInstallKindForTests('installed');
    requestUpdatePrompt({
      available: true,
      error: null,
      feed: 'release',
      source: 'github',
      current: appVersion(),
      latest: '0.5.6',
      manifest: {
        channel: 'release',
        version: '0.5.6',
        checksumsUrl: 'https://example.com/SHA256SUMS.txt',
        assets: {
          windows: {
            url: 'https://example.com/DawnTick-0.5.6-release-windows-x64-setup.exe',
            name: 'DawnTick-0.5.6-release-windows-x64-setup.exe',
            size: autoBytes.length,
          },
        },
      },
    });
    await flush(12);
    document.querySelector<HTMLElement>('[data-role="update-primary"]')?.click();
    const oneClickInstalled = await waitFor(() => autoCalls.installs.length === 1, 80);
    await flush(6);
    check(
      '默认 1 次点击：下载校验后自动启动安装器',
      oneClickInstalled &&
        autoCalls.writes[0] === 'DawnTick-update.exe' &&
        updateTaskSnapshot().installed === true &&
        updateTaskSnapshot().status === 'ready',
      `写盘=${autoCalls.writes.join(',') || '(无)'} 安装器=${autoCalls.installs.join(',') || '(无)'}`,
    );
    closeUpdatePrompt();
    dismissUpdateTask();
    await flush(4);

    // 便携版同样 1 次点击：下载 → prepare_portable_update → 退出应用完成替换
    const portableCalls: { writes: string[]; portables: string[]; exits: number } = {
      writes: [],
      portables: [],
      exits: 0,
    };
    const autoPortableHost: UpdateDownloadHost = {
      ...autoHost,
      readChecksum: async () => `${autoDigest}  DawnTick-0.5.7-release-windows-x64-portable.zip\n`,
      write: async (name) => {
        portableCalls.writes.push(name);
        return `C:\\Temp\\${name}`;
      },
      installPortable: async (path) => {
        portableCalls.portables.push(path);
        return 'C:\\Temp\\dawn-tick-update-auto.cmd';
      },
      exitForUpdate: async () => {
        portableCalls.exits += 1;
      },
    };
    setUpdateHostFactoryForTests(() => autoPortableHost);
    setWindowsInstallKindForTests('portable');
    requestUpdatePrompt({
      available: true,
      error: null,
      feed: 'release',
      source: 'github',
      current: appVersion(),
      latest: '0.5.7',
      manifest: {
        channel: 'release',
        version: '0.5.7',
        checksumsUrl: 'https://example.com/SHA256SUMS.txt',
        assets: {
          windows: {
            url: 'https://example.com/DawnTick-0.5.7-release-windows-x64-setup.exe',
            name: 'DawnTick-0.5.7-release-windows-x64-setup.exe',
            size: autoBytes.length,
          },
          windowsPortable: {
            url: 'https://example.com/DawnTick-0.5.7-release-windows-x64-portable.zip',
            name: 'DawnTick-0.5.7-release-windows-x64-portable.zip',
            size: autoBytes.length,
          },
        },
      },
    });
    await flush(12);
    const portablePrimary = document.querySelector<HTMLElement>('[data-role="update-primary"]');
    const portableKindLine = document.querySelector<HTMLElement>('[data-role="update-install-kind"]');
    check(
      '便携版：弹窗标注版本类型，主操作仍是「立即更新」',
      (portableKindLine?.textContent ?? '').includes('便携版') &&
        (portablePrimary?.textContent ?? '').trim() === '立即更新',
      `${portableKindLine?.textContent?.trim() ?? '(无)'} / ${portablePrimary?.textContent?.trim() ?? '(无)'}`,
    );
    portablePrimary?.click();
    const portablePrepared = await waitFor(() => portableCalls.exits === 1, 80);
    await flush(6);
    check(
      '便携版默认 1 次点击：准备替换脚本并退出应用',
      portablePrepared &&
        portableCalls.writes[0] === 'DawnTick-update.zip' &&
        portableCalls.portables[0] === 'C:\\Temp\\DawnTick-update.zip' &&
        updateTaskSnapshot().installed === true,
      `写盘=${portableCalls.writes.join(',') || '(无)'} 脚本=${portableCalls.portables.join(',') || '(无)'} 退出=${portableCalls.exits}`,
    );
    setUpdateHostFactoryForTests(null);
  } finally {
    // 先撤掉桌面桩再关弹窗：关闭会触发一次重渲染，平台判定回到 Web，
    // 否则设置页会停留在「桌面端」渲染结果上，后面的浏览器端断言会误判。
    setUpdateHostFactoryForTests(null);
    clearUpdateTauriStub();
    closeUpdatePrompt();
    setWindowsInstallKindForTests(null);
    await flush(8);
  }

  check('关闭更新弹窗后不再显示', document.querySelector('[data-role="update-dialog"]') === null, '');
  check(
    '浏览器端不提供「回滚到正式版」（只能刷新页面）',
    view.container.querySelector('[data-role="rollback-stable"]') === null,
    view.container.querySelector('[data-role="rollback-stable"]')?.textContent?.trim() ?? '(无)',
  );

  // —— 后台下载：关掉弹窗后设置页仍有同一任务的进度；ready 显示安装/刷新（注入假出口，不真实下载） ——
  const backgroundBytes = new Uint8Array(320 * 1024);
  for (let index = 0; index < backgroundBytes.length; index += 1) backgroundBytes[index] = index % 251;
  const backgroundDigest = await sha256Hex(backgroundBytes);
  const backgroundManifest: UpdateManifest = {
    channel: 'release',
    version: '0.5.3',
    checksumsUrl: 'https://example.com/SHA256SUMS.txt',
    assets: {
      windows: {
        url: 'https://example.com/DawnTick-0.5.3-release-windows-x64-setup.exe',
        name: 'DawnTick-0.5.3-release-windows-x64-setup.exe',
        size: backgroundBytes.length,
      },
    },
  };
  /** 假出口：第一块立刻给，剩下的等冒烟断言完再放行——不靠 sleep 抢时间窗口 */
  let releaseSlowChunk: (() => void) | null = null;
  const slowUpdateHost: UpdateDownloadHost = {
    fetchImpl: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(backgroundBytes.slice(0, 96 * 1024));
            await new Promise<void>((resolve) => {
              releaseSlowChunk = resolve;
            });
            controller.enqueue(backgroundBytes.slice(96 * 1024));
            controller.close();
          },
        }),
        { status: 200, headers: { 'content-length': String(backgroundBytes.length) } },
      ),
    readChecksum: async () => `${backgroundDigest}  DawnTick-0.5.3-release-windows-x64-setup.exe\n`,
    write: async (name) => `C:\\Temp\\${name}`,
    install: async () => ({ needsPermission: false }),
  };
  dismissUpdateTask();
  const backgroundPrompt: UpdateStatus = {
    available: true,
    error: null,
    feed: 'release',
    source: 'site',
    fallbackFrom: 'github',
    current: appVersion(),
    latest: '0.5.3',
    manifest: backgroundManifest,
  };
  void startBackgroundUpdate(backgroundManifest, {
    platform: 'windows',
    installKind: 'installed',
    host: slowUpdateHost,
    source: 'site',
  });
  requestUpdatePrompt(backgroundPrompt);
  await flush(2);
  const dialogProgress = document.querySelector<HTMLElement>(
    '[data-role="update-dialog"] [data-role="update-progress"]',
  );
  const dialogProgressDetail =
    dialogProgress?.querySelector('[data-role="update-progress-detail"]')?.textContent ?? '';
  check(
    '更新弹窗：下载中给出进度、速度与剩余时间',
    dialogProgress !== null && dialogProgressDetail.includes('速度') && dialogProgressDetail.includes('剩余'),
    dialogProgressDetail || '(无)',
  );
  const backgroundClicked = await clickUpdateMenuItem('update-background');
  await flush(2);
  const backgroundTask = view.container.querySelector<HTMLElement>('[data-role="update-task"]');
  const backgroundProgress = backgroundTask?.querySelector<HTMLElement>('[data-role="update-task-progress"]');
  const backgroundDetail = backgroundProgress?.querySelector('[data-role="update-progress-detail"]')?.textContent ?? '';
  check(
    '下载中从「更多」后台下载并关闭：设置页仍显示后台任务与进度（含速度与剩余时间）',
    backgroundClicked &&
      document.querySelector('[data-role="update-dialog"]') === null &&
      updateTaskSnapshot().status === 'downloading' &&
      backgroundTask !== null &&
      backgroundProgress !== null &&
      backgroundDetail.includes('速度') &&
      backgroundDetail.includes('剩余'),
    backgroundDetail || backgroundTask?.textContent?.trim() || '(无)',
  );
  const backgroundSource = backgroundTask?.querySelector('[data-role="update-task-source"]')?.textContent ?? '';
  check('后台任务显示下载来源（官网）', backgroundSource.includes('来源 官网'), backgroundSource || '(无)');
  (releaseSlowChunk as (() => void) | null)?.();
  await flush(8);
  check(
    '后台下载完成后设置页给出「重启并更新」入口',
    updateTaskSnapshot().status === 'ready' &&
      (view.container.querySelector('[data-role="update-task-install"]')?.textContent ?? '').includes('重启并更新'),
    view.container.querySelector('[data-role="update-task-install"]')?.textContent?.trim() ?? '(无)',
  );
  requestUpdatePrompt(backgroundPrompt);
  await flush(2);
  check(
    '再次打开更新弹窗：同一任务已就绪，主按钮变为「重启并更新」',
    (document.querySelector('[data-role="update-primary"]')?.textContent ?? '').includes('重启并更新') &&
      (document.querySelector('[data-role="update-status"]')?.textContent ?? '').includes(updateTaskCopy.installerReady),
    document.querySelector('[data-role="update-primary"]')?.textContent?.trim() ?? '(无)',
  );
  closeUpdatePrompt();
  await flush(2);
  dismissUpdateTask();
  await startBackgroundUpdate(
    { channel: 'release', version: '0.5.4', assets: {} },
    { platform: 'web' },
  );
  await flush(1);
  check(
    'Web 渠道：后台任务就绪后的动作是「刷新页面」',
    updateTaskSnapshot().status === 'ready' &&
      (view.container.querySelector('[data-role="update-task-install"]')?.textContent ?? '').includes('刷新页面'),
    view.container.querySelector('[data-role="update-task-install"]')?.textContent?.trim() ?? '(无)',
  );
  dismissUpdateTask();
  await flush(1);
  check(
    '清理后台任务后设置页不再显示下载进度',
    view.container.querySelector('[data-role="update-task"]') === null,
    view.container.querySelector('[data-role="update-task"]')?.textContent?.trim() ?? '(无)',
  );

  // —— 便携版后台任务：注入带 installPortable / exitForUpdate 的出口，点「更新并退出」只准备脚本 ——
  const portableBytes = new TextEncoder().encode('dawn-tick portable payload');
  const portableDigest = await sha256Hex(portableBytes);
  const portableWrites: string[] = [];
  const portableScripts: string[] = [];
  let portableExits = 0;
  const portableHost: UpdateDownloadHost = {
    fetchImpl: async () =>
      new Response(portableBytes, {
        status: 200,
        headers: { 'content-length': String(portableBytes.length) },
      }),
    readChecksum: async () => `${portableDigest}  DawnTick-0.5.5-release-windows-x64-portable.zip\n`,
    write: async (name) => {
      portableWrites.push(name);
      return `C:\\Temp\\${name}`;
    },
    install: async () => ({ needsPermission: false }),
    installPortable: async (path) => {
      portableScripts.push(path);
      return 'C:\\Temp\\dawn-tick-update-portable.cmd';
    },
    exitForUpdate: async () => {
      portableExits += 1;
    },
  };
  const portableManifest: UpdateManifest = {
    channel: 'release',
    version: '0.5.5',
    checksumsUrl: 'https://example.com/SHA256SUMS.txt',
    assets: {
      windows: {
        url: 'https://example.com/DawnTick-0.5.5-release-windows-x64-setup.exe',
        name: 'DawnTick-0.5.5-release-windows-x64-setup.exe',
        size: portableBytes.length,
      },
      windowsPortable: {
        url: 'https://example.com/DawnTick-0.5.5-release-windows-x64-portable.zip',
        name: 'DawnTick-0.5.5-release-windows-x64-portable.zip',
        size: portableBytes.length,
      },
    },
  };
  dismissUpdateTask();
  await startBackgroundUpdate(portableManifest, {
    platform: 'windows',
    installKind: 'portable',
    host: portableHost,
  });
  await flush(1);
  const portableTask = view.container.querySelector<HTMLElement>('[data-role="update-task"]');
  const portableInstallButton = view.container.querySelector<HTMLElement>('[data-role="update-task-install"]');
  check(
    '便携版后台任务：下 zip 并标注「便携包（退出后替换）」',
    updateTaskSnapshot().status === 'ready' &&
      portableWrites[0] === 'DawnTick-update.zip' &&
      (portableTask?.textContent ?? '').includes('便携包') &&
      (portableTask?.textContent ?? '').includes(updateTaskCopy.portableReady) &&
      (portableInstallButton?.textContent ?? '').includes('更新并退出'),
    `${portableWrites[0] ?? '(无)'} / ${portableInstallButton?.textContent?.trim() ?? '(无)'}`,
  );
  portableInstallButton?.click();
  await flush(8);
  check(
    '便携版：点「更新并退出」准备替换脚本并退出应用',
    portableScripts.length === 1 &&
      portableScripts[0] === 'C:\\Temp\\DawnTick-update.zip' &&
      portableExits === 1 &&
      updateTaskSnapshot().installed === true &&
      updateTaskSnapshot().message === updateTaskCopy.portableApplying,
    `${portableScripts[0] ?? '(无)'} / 退出 ${portableExits}`,
  );
  dismissUpdateTask();
  await flush(1);

  // 关于卡片：帮助与反馈（置顶）、应用与版本、致谢与第三方声明
  await openSettingsGroup(view.container, '关于');
  const helpBlock = view.container.querySelector('[data-role="about-help"]');
  const appBlock = view.container.querySelector('[data-role="about-app"]');
  const creditsBlock = view.container.querySelector('[data-role="about-credits"]');
  check(
    '关于卡片：帮助与反馈置顶并给出仓库入口',
    helpBlock !== null &&
      (helpBlock.textContent ?? '').includes('帮助与反馈') &&
      (helpBlock.textContent ?? '').includes('缺少学校适配？提交学校信息') &&
      view.container.querySelector('[data-role="issues-link"]') !== null &&
      (view.container.querySelector('[data-role="readme-link"]')?.getAttribute('href') ?? '').includes('#readme') &&
      (appBlock === null ||
        (helpBlock.compareDocumentPosition(appBlock) & window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
    (helpBlock?.textContent ?? '').slice(0, 60),
  );
  const newIssueLink = helpBlock?.querySelector('[data-role="new-issue-link"]') ?? null;
  check(
    '关于卡片：「反馈问题」打开 GitHub 模板选择页',
    (newIssueLink?.getAttribute('href') ?? '').endsWith('/issues/new/choose'),
    newIssueLink?.getAttribute('href') ?? '(无)',
  );
  const aboutInfo = await copyDiagnostics();
  check('关于可复制诊断信息', aboutInfo.startsWith(diagnosticsInfoCopy.heading), aboutInfo.slice(0, 40) || '(空)');
  const creditItems = [...(creditsBlock?.querySelectorAll('li') ?? [])].map((item) => item.textContent ?? '');
  check(
    '关于卡片：应用与版本 + 致谢与第三方声明',
    appBlock !== null &&
      (appBlock.textContent ?? '').includes('版本') &&
      (appBlock.textContent ?? '').includes('Apache-2.0') &&
      creditsBlock !== null &&
      creditItems.length >= 10 &&
      creditItems.some((item) => /react/i.test(item) && item.includes('MIT')) &&
      creditItems.some((item) => item.includes('tauri')) &&
      (creditsBlock.querySelector('summary')?.textContent ?? '').includes('展开依赖与许可证'),
    `依赖 ${creditItems.length} 项：${creditItems.slice(0, 3).join(' / ')}`,
  );
  // 近期更新：CHANGELOG 构建时内联，弹窗按版本倒序列出，离线也能看
  view.container.querySelector<HTMLElement>('[data-role="recent-updates-open"]')?.click();
  await flush(8);
  const recentDialog = document.querySelector<HTMLElement>('[data-role="recent-updates-dialog"]');
  const recentItems = [...(recentDialog?.querySelectorAll('[data-role="recent-update-item"]') ?? [])];
  check(
    '关于：近期更新弹窗列出最近几个版本的变更',
    recentDialog !== null &&
      recentItems.length >= 2 &&
      /v\d+\.\d+\.\d+/.test(recentItems[0]?.textContent ?? '') &&
      (recentItems[0]?.textContent ?? '').includes(`v${appVersion()}`) &&
      recentItems.every((item) => /v\d+\.\d+\.\d+/.test(item.textContent ?? '')),
    `版本 ${recentItems.map((item) => item.textContent?.slice(0, 12)).join(' / ')}`,
  );
  if (recentDialog !== null && clickByText(recentDialog, updateSettingsCopy.recentClose)) await flush(6);
  check('近期更新弹窗可以关闭', document.querySelector('[data-role="recent-updates-dialog"]') === null, '');

  await openSettingsGroup(view.container, '本地存储');
  check(
    '浏览器端不显示存储位置与日志模式开关',
    view.container.querySelector('[data-role="storage-location"]') === null &&
      view.container.querySelector('[data-role="wal-setting"]') === null &&
      (view.container.textContent ?? '').includes('本地存储：'),
    '',
  );
  await openSettingsGroup(view.container, '备份与恢复');
  check(
    '数据页有自动快照开关、保留份数与快照列表',
    view.container.querySelector('[data-role="backup-settings"]') !== null &&
      view.container.querySelector('[role="switch"][aria-label="自动快照"]') !== null &&
      view.container.querySelector('[role="switch"][aria-label="启动时快照"]') !== null &&
      view.container.querySelector('[data-role="backup-keep"]') !== null &&
      view.container.querySelector('[data-role="backup-kind"]')?.textContent?.includes('JSON 快照') === true &&
      (view.container.querySelector('[data-role="snapshot-plain"]')?.textContent ?? '').includes('快照不加密') &&
      view.container.querySelector('[data-role="snapshot-list"], [data-role="snapshot-empty"]') !== null,
    (view.container.querySelector('[data-role="backup-settings"]')?.textContent ?? '').slice(0, 80),
  );

  // 数字框：清空时不改设置，没填完就离开则恢复原值
  const keepInput = view.container.querySelector<HTMLInputElement>('[data-role="backup-keep"]');
  const keepStorage = validatedStorage(await openIndexedDbStorage());
  const keepBefore = (await readSettings(keepStorage)).backupKeep;
  const keepShown = keepInput?.value ?? '';
  let keepCleared = '(无)';
  if (keepInput !== null) {
    setInputValue(keepInput, '');
    await flush(8);
    keepCleared = keepInput.value;
  }
  const keepWhileEmpty = (await readSettings(keepStorage)).backupKeep;
  if (keepInput !== null) {
    blurInput(keepInput);
    await flush(8);
  }
  const keepAfterBlur = (await readSettings(keepStorage)).backupKeep;
  check(
    '备份份数可以清空，清空时设置不变，失焦后恢复原值',
    keepShown === String(keepBefore) &&
      keepCleared === '' &&
      keepWhileEmpty === keepBefore &&
      keepInput?.value === keepShown &&
      keepAfterBlur === keepBefore,
    `原值=${keepShown} 清空后=${keepCleared || '(空)'} 失焦后=${keepInput?.value ?? '(无)'} 设置=${keepBefore}/${keepWhileEmpty}/${keepAfterBlur}`,
  );

  // —— P1-05 反馈双轨：动作结果走 toast，持续状态走带时间的 live region 状态行 ——
  if (clickByText(view.container, '新建快照')) await flush(18);
  const snapshotStatus = view.container.querySelector<HTMLElement>('[data-role="snapshot-message"]');
  check(
    '备份结果进 live region 状态行并带操作时间',
    snapshotStatus !== null &&
      snapshotStatus.getAttribute('role') === 'status' &&
      snapshotStatus.getAttribute('aria-live') === 'polite' &&
      (snapshotStatus.textContent ?? '').includes('已备份') &&
      (snapshotStatus.textContent ?? '').includes('·'),
    snapshotStatus?.textContent?.trim() ?? '(无)',
  );
  check(
    '备份成功的动作结果同时有 toast',
    (document.body.textContent ?? '').includes('已生成快照'),
    (document.body.textContent ?? '').slice(-120),
  );

  await openSettingsGroup(view.container, 'WebDAV 同步');
  check(
    '数据页有 WebDAV 地址、账号密码与上传下载入口',
    view.container.querySelector('[data-role="webdav-settings"]') !== null &&
      view.container.querySelector('[data-role="webdav-url"]') !== null &&
      view.container.querySelector('[data-role="webdav-user"]') !== null &&
      view.container.querySelector('[data-role="webdav-password"]')?.getAttribute('type') === 'password' &&
      view.container.querySelector('button[aria-label="测试 WebDAV 连接"]')?.hasAttribute('disabled') === true &&
      view.container.querySelector('button[aria-label="上传到 WebDAV"]') !== null &&
      view.container.querySelector('button[aria-label="从 WebDAV 下载"]') !== null,
    '',
  );

  // 密码只写不回显：输入后离开输入框即加密保存，状态行显示「已加密保存」，落库是 enc:v1 信封
  const passwordInput = view.container.querySelector<HTMLInputElement>('[data-role="webdav-password"]');
  if (passwordInput !== null) {
    setInputValue(passwordInput, 'dav-secret');
    await flush(6);
    blurInput(passwordInput);
    await flush(16);
  }
  const passwordStorage = validatedStorage(await openIndexedDbStorage());
  const storedPassword = (await passwordStorage.readMeta('webdav_password')) ?? '';
  const passwordStateLine = view.container.querySelector('[data-role="webdav-password-state"]');
  check(
    'WebDAV 密码加密保存且不回显',
    passwordInput !== null &&
      (passwordStateLine?.textContent ?? '').includes('已加密保存') &&
      passwordInput.value === '' &&
      storedPassword.startsWith('enc:v1:'),
    `状态=${passwordStateLine?.textContent?.trim() ?? '(无)'} 落库=${storedPassword.slice(0, 20)}`,
  );

  // 较长的密码带末 4 位供辨认；输入时可以点「眼睛」查看
  const longPassword = 'dav-long-secret-7Kq9';
  const eyeButton = (label: string): HTMLElement | null =>
    passwordInput?.parentElement?.querySelector<HTMLElement>(`button[aria-label="${label}"]`) ?? null;
  const eyeWhenEmpty = eyeButton(uiCopy.password.showAria) !== null;
  const passwordTypes: string[] = [];
  if (passwordInput !== null) {
    setInputValue(passwordInput, longPassword);
    await flush(4);
    passwordTypes.push(passwordInput.type);
    eyeButton(uiCopy.password.showAria)?.click();
    await flush(4);
    passwordTypes.push(passwordInput.type);
    eyeButton(uiCopy.password.hideAria)?.click();
    await flush(4);
    passwordTypes.push(passwordInput.type);
  }
  check(
    '输入 WebDAV 密码时可以切换显示内容',
    !eyeWhenEmpty && passwordTypes.join() === 'password,text,password' && passwordInput?.value === longPassword,
    `类型=${passwordTypes.join(' → ') || '(无)'}`,
  );
  if (passwordInput !== null) {
    blurInput(passwordInput);
    await flush(16);
  }
  const passwordStateText = passwordStateLine?.textContent?.trim() ?? '';
  check(
    '较长的 WebDAV 密码只显示末 4 位',
    passwordInput?.value === '' &&
      passwordStateText.includes('7Kq9') &&
      passwordInput.placeholder.includes('7Kq9') &&
      !(view.container.querySelector('[data-role="webdav-settings"]')?.outerHTML ?? longPassword).includes('secret-7Kq9'),
    `状态=${passwordStateText || '(无)'} 占位=${passwordInput?.placeholder ?? '(无)'}`,
  );
  // 换回短密码，后面的检查照旧
  if (passwordInput !== null) {
    setInputValue(passwordInput, 'dav-secret');
    await flush(6);
    blurInput(passwordInput);
    await flush(16);
  }

  await openSettingsGroup(view.container, '局域网同步');
  const lanBrowserBlock = view.container.querySelector<HTMLElement>('[data-role="lan-sync"]');
  check(
    '网页版的局域网同步只有说明与帮助入口',
    lanBrowserBlock?.querySelector('[data-role="lan-sync-server-hint"]')?.textContent === lanSyncPanelCopy.browserUnsupported &&
      [...lanBrowserBlock.querySelectorAll('button, input, a')].map((item) => item.getAttribute('data-help-target')).join() === 'lan-web',
    (lanBrowserBlock?.textContent ?? '(无)').slice(0, 60),
  );
  // 配对面板只在桌面与安卓显示：装成桌面端，重新进入这一组
  let uninstallLanDesktop = installLanDesktop();
  await openSettingsPage(view.container);
  await openSettingsGroup(view.container, '局域网同步');
  check(
    '设置页有局域网同步：对方地址、配对码与范围勾选',
    view.container.querySelector('[data-role="lan-sync"]') !== null &&
      [...view.container.querySelectorAll('h2')].some((title) => title.textContent === '局域网同步') &&
      view.container.querySelector('[data-role="lan-sync-peer"]') !== null &&
      view.container.querySelector('[data-role="lan-sync-pair-code"]') !== null &&
      view.container.querySelector('input[aria-label="同步 课表"]') !== null &&
      view.container.querySelector('input[aria-label="同步 待办"]') !== null &&
      view.container.querySelector('input[aria-label="同步 设置"]') !== null &&
      view.container.querySelector('button[aria-label="从对方拉取"]')?.hasAttribute('disabled') === true &&
      view.container.querySelector('button[aria-label="推送到对方"]')?.hasAttribute('disabled') === true,
    (view.container.querySelector('[data-role="lan-sync"]')?.textContent ?? '').slice(0, 60),
  );
  check(
    '桌面端的局域网同步有开启配对，不显示网页版的说明',
    view.container.querySelector('[data-role="lan-sync-server"]') !== null &&
      view.container.querySelector('[data-role="lan-sync-server-hint"]') === null,
    '',
  );
  // —— 多网络识别：候选排序 / 默认选择 / 切换地址（纯逻辑，不依赖真实网卡） ——
  const networkCandidates: LanNetwork[] = [
    { name: 'Tailscale', address: '192.168.9.9', isLan: true, kind: 'vpn', preferred: 0 },
    { name: '以太网', address: '10.0.0.8', isLan: true, kind: 'ethernet', preferred: 1 },
    { name: 'WLAN', address: '192.168.1.23', isLan: true, kind: 'wifi', preferred: 0 },
    { name: 'VMnet8', address: '172.20.9.1', isLan: true, kind: 'vpn', preferred: 2 },
  ];
  const networkOrder = sortLanNetworks(networkCandidates).map((item) => item.address);
  const smokeHostStore = new Map<string, string>();
  const smokeHostStorage: LanHostStorage = {
    getItem: (key) => smokeHostStore.get(key) ?? null,
    setItem: (key, value) => {
      smokeHostStore.set(key, value);
    },
    removeItem: (key) => {
      smokeHostStore.delete(key);
    },
  };
  saveStoredLanHost('10.0.0.8', smokeHostStorage);
  const defaultNetwork = defaultLanNetwork(networkCandidates);
  check(
    '多网络识别：优先 192.168 局域网并降级 VPN，切换地址写入 dt.lan.host',
    defaultNetwork?.address === '192.168.1.23' &&
      networkOrder.join(',') === '192.168.1.23,10.0.0.8,192.168.9.9,172.20.9.1' &&
      formatLanNetworkLine(defaultNetwork).startsWith('网络：192.168.1.23 · Wi-Fi') &&
      readStoredLanHost(smokeHostStorage) === '10.0.0.8' &&
      resolveLanHost(networkCandidates, '10.0.0.8') === '10.0.0.8',
    `${networkOrder.join(' → ')} / ${readStoredLanHost(smokeHostStorage) ?? '(无)'}`,
  );
  // —— 局域网同步二期：发现设备 / 同步前预览 / 自动同步 ——
  check(
    '设置页有「发现设备」与「同步前预览」入口',
    (view.container.querySelector('[data-role="lan-sync-discovery"]')?.textContent ?? '').includes('发现设备') &&
      view.container.querySelector('button[aria-label="发现设备"]')?.hasAttribute('disabled') === false &&
      // 同步前预览的说明收进帮助条目 lan-paired，界面只留「查看帮助」入口
      view.container.querySelector('[data-role="help-link"][data-help-target="lan-paired"]') !== null,
    view.container.querySelector('[data-role="help-link"][data-help-target="lan-paired"]') === null
      ? '(无预览帮助入口)'
      : '',
  );
  if (clickByLabel(view.container, '发现设备')) await flush(12);
  const discoveredPeer = view.container.querySelector<HTMLElement>('[data-role="lan-sync-peers"] button');
  check(
    '发现设备列表显示「设备名 · IP」',
    discoveredPeer !== null && (discoveredPeer.textContent ?? '').trim() === '书房电脑 · 192.168.1.5:8765',
    (discoveredPeer?.textContent ?? '(无发现结果)').trim(),
  );
  discoveredPeer?.click();
  await flush(6);
  const filledPeer = view.container.querySelector<HTMLInputElement>('[data-role="lan-sync-peer"]');
  check(
    '点击发现结果填入对方地址',
    filledPeer?.value === '192.168.1.5:8765',
    filledPeer?.value ?? '(未填入)',
  );
  const autoSwitch = view.container.querySelector<HTMLElement>('[data-role="lan-sync-auto"]');
  check('设置页有自动同步开关', autoSwitch !== null, '');
  for (let attempt = 0; attempt < 3 && autoSwitch?.getAttribute('aria-checked') !== 'true'; attempt += 1) {
    autoSwitch?.click();
    await flush(6);
  }
  await flush(6);
  const autoFrequency = view.container.querySelector<HTMLElement>('[aria-label="自动同步频率"]');
  if (autoFrequency !== null) {
    autoFrequency.dispatchEvent(pointerEvent('pointerdown', { pointerId: 21, button: 0 }));
    autoFrequency.click();
  }
  await flush(10);
  const autoOptions = [...document.querySelectorAll('[role="option"]')].map((item) =>
    (item.textContent ?? '').trim(),
  );
  check(
    '打开自动同步后可选「每次启动 / 每 30 分钟」',
    autoSwitch?.getAttribute('aria-checked') === 'true' &&
      autoFrequency !== null &&
      (autoOptions.includes('每次启动') || (autoFrequency.textContent ?? '').includes('每次启动')) &&
      (autoOptions.includes('每 30 分钟') || (view.container.textContent ?? '').includes('每 30 分钟')),
    `${autoSwitch?.getAttribute('aria-checked') ?? '(无开关)'} / ${autoOptions.join(' / ') || autoFrequency?.textContent?.trim() || '(无频率选择)'}`,
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);

  // —— 局域网同步三期：安卓扫码桩 → 自动填入并配对 → 已配对列表 → 移除 ——
  const lanScanText = formatPairPayload({
    host: '192.168.1.5',
    port: 8765,
    code: '123456',
    name: '书房电脑',
  });
  setPairScannerForTests({ scan: async () => lanScanText, available: true });
  const originalLanFetch = globalThis.fetch;
  const pairingToken = 'a'.repeat(32);
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.pathname === '/pair' && method === 'POST') {
      return new Response(
        JSON.stringify({ token: pairingToken, expiresAt: Date.now() + 180 * 24 * 60 * 60_000, schemaVersion: 1 }),
        { status: 200 },
      );
    }
    if (url.pathname === '/pair/refresh') {
      return new Response(
        JSON.stringify({ token: 'b'.repeat(32), expiresAt: Date.now() + 180 * 24 * 60 * 60_000, schemaVersion: 1 }),
        { status: 200 },
      );
    }
    if (url.pathname === '/pair/revoke') {
      return new Response(JSON.stringify({ revoked: true, schemaVersion: 1 }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const lanStorage = validatedStorage(await openIndexedDbStorage());
  // 桌面端的配对记录存在 app_meta
  const savedLanPairings = async (): Promise<string> => (await lanStorage.readMeta(LAN_PAIRINGS_META_KEY)) ?? '';
  const saveLanPairings = (records: readonly object[]): Promise<void> =>
    lanStorage.writeMeta(LAN_PAIRINGS_META_KEY, JSON.stringify(records));
  await saveLanPairings([]);
  const lanView = mount(
    <LanSyncBlock storage={lanStorage} onSettingsReplaced={async () => {}} onChanged={() => {}} />,
  );
  await flush(10);
  check(
    'HelpLink：脱离 App 单独挂载时不渲染「查看帮助」入口',
    lanView.container.querySelector('[data-role="help-link"]') === null,
    '',
  );
  const scanButton = lanView.container.querySelector<HTMLElement>('button[aria-label="扫码配对"]');
  check(
    '安卓扫码桩：配对区出现「扫码配对」按钮',
    scanButton !== null,
    scanButton?.textContent?.trim() ?? '(无按钮)',
  );
  scanButton?.click();
  const pairedShown = await waitFor(
    () => lanView.container.querySelector('[data-role="lan-paired-item"]') !== null,
    60,
  );
  const pairedItem = lanView.container.querySelector<HTMLElement>('[data-role="lan-paired-item"]');
  const lanPeerField = lanView.container.querySelector<HTMLInputElement>('[data-role="lan-sync-peer"]');
  const lanCodeField = lanView.container.querySelector<HTMLInputElement>('[data-role="lan-sync-pair-code"]');
  const storedPairings = await savedLanPairings();
  check(
    '扫码后自动填入地址与配对码并发起配对，已配对列表出现设备',
    pairedShown &&
      lanPeerField?.value === '192.168.1.5:8765' &&
      lanCodeField?.value === '123456' &&
      (pairedItem?.textContent ?? '').includes('书房电脑') &&
      storedPairings.includes('192.168.1.5') &&
      storedPairings.includes('书房电脑'),
    `列表=${(pairedItem?.textContent ?? '(无)').slice(0, 60)}`,
  );
  const removePairing = [...lanView.container.querySelectorAll<HTMLElement>('button')].find((item) =>
    (item.getAttribute('aria-label') ?? '').startsWith('移除配对'),
  );
  removePairing?.click();
  const pairingRemoved = await waitFor(
    () =>
      lanView.container.querySelector('[data-role="lan-paired-item"]') === null &&
      lanView.container.querySelector('[data-role="lan-paired-empty"]') !== null,
    60,
  );
  check(
    '已配对设备可移除，移除后列表回到空状态',
    pairingRemoved && !(await savedLanPairings()).includes('192.168.1.5'),
    removePairing?.getAttribute('aria-label') ?? '(无移除按钮)',
  );
  lanView.root.unmount();
  globalThis.fetch = originalLanFetch;
  setPairScannerForTests(null);
  await saveLanPairings([]);

  // —— 局域网同步：持久化配对 → 换 IP / 换端口靠 UDP 发现自动重连、离线退避 ——
  const lanOldHost = '192.168.1.9';
  const lanOldPort = 37993;
  const lanNewPort = 38739;
  const lanPairingRecord = {
    id: 'peer-smoke',
    deviceId: 'pc-smoke',
    name: 'Windows 电脑',
    discoveryName: '书房电脑',
    host: lanOldHost,
    port: lanOldPort,
    token: 'a'.repeat(32),
    pairedAt: Date.now() - 7 * 24 * 60 * 60_000,
    lastSeen: null,
    lastSyncAt: null,
  };
  const lanOldRequests: string[] = [];
  let lanRecoveredView: ReturnType<typeof mount> | null = null;
  try {
    await saveLanPairings([lanPairingRecord]);
    setLanDiscoveryScannerForTests(async () => [
      { name: '书房电脑', host: '10.0.0.8', port: lanNewPort, deviceId: 'pc-smoke', seenAt: Date.now() },
    ]);
    globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      if (url.host === `${lanOldHost}:${lanOldPort}`) lanOldRequests.push(url.pathname);
      if (url.pathname === '/ping') {
        if (url.host === `${lanOldHost}:${lanOldPort}`) {
          throw new Error('由于目标计算机积极拒绝 (os error 10061)');
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.pathname === '/pair/refresh') {
        return new Response(
          JSON.stringify({ token: 'c'.repeat(32), expiresAt: Date.now() + 86_400_000, schemaVersion: 1 }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const view = mount(
      <LanSyncBlock storage={lanStorage} onSettingsReplaced={async () => {}} onChanged={() => {}} />,
    );
    lanRecoveredView = view;
    const lanRecovered = await waitFor(
      () => view.container.querySelector('[data-role="lan-paired-item"]')?.getAttribute('data-state') === 'online',
      80,
    );
    // 状态先变、记录后写：等新地址落库
    for (let round = 0; round < 40 && !(await savedLanPairings()).includes('c'.repeat(32)); round += 1) await flush(1);
    const recoveredRecord = (JSON.parse((await savedLanPairings()) || '[]') as {
      id?: string;
      deviceId?: string;
      name?: string;
      discoveryName?: string;
      host?: string;
      port?: number;
      token?: string;
    }[])[0];
    check(
      '保存的配对换 IP/端口后：UDP 发现同一 deviceId，地址静默更新且只保留一条记录',
      lanRecovered &&
        recoveredRecord?.id === 'peer-smoke' &&
        recoveredRecord?.deviceId === 'pc-smoke' &&
        recoveredRecord?.name === 'Windows 电脑' &&
        recoveredRecord?.discoveryName === '书房电脑' &&
        recoveredRecord?.host === '10.0.0.8' &&
        recoveredRecord?.port === lanNewPort &&
        recoveredRecord?.token === 'c'.repeat(32) &&
        (view.container.querySelectorAll('[data-role="lan-paired-item"]').length ?? 0) === 1 &&
        (view.container.querySelector('[data-role="lan-paired-state"]')?.textContent ?? '').includes(
          '在线',
        ),
      `存储=${JSON.stringify(recoveredRecord)} 旧地址请求=${lanOldRequests.join(',')}`,
    );
  } finally {
    lanRecoveredView?.root.unmount();
    globalThis.fetch = originalLanFetch;
    setLanDiscoveryScannerForTests(null);
    await saveLanPairings([]);
  }

  // 发现不到新地址：显示离线 + 退避提示，提供「重新配对 / 移除」，且不对旧地址反复重试
  const lanOfflineRecord = {
    ...lanPairingRecord,
    deviceId: 'pc-offline',
    id: 'peer-offline',
    name: '客厅电脑',
    discoveryName: null,
  };
  const lanOfflineRequests: string[] = [];
  let lanOfflineView: ReturnType<typeof mount> | null = null;
  try {
    await saveLanPairings([lanOfflineRecord]);
    setLanDiscoveryScannerForTests(async () => []);
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      // 只统计旧地址：上一个场景卸载时可能还有发往新地址的在途探测
      if (url.host === `${lanOldHost}:${lanOldPort}`) {
        lanOfflineRequests.push(`${url.host}${url.pathname}`);
      }
      throw new Error('由于目标计算机积极拒绝 (os error 10061)');
    }) as typeof fetch;
    const view = mount(
      <LanSyncBlock storage={lanStorage} onSettingsReplaced={async () => {}} onChanged={() => {}} />,
    );
    lanOfflineView = view;
    const lanOfflineShown = await waitFor(
      () =>
        view.container
          .querySelector('[data-role="lan-paired-state"]')
          ?.textContent?.includes('离线（端口可能已变化）') === true,
      80,
    );
    const repairButton = view.container.querySelector<HTMLElement>('button[aria-label^="重新配对"]');
    const removeButton = view.container.querySelector<HTMLElement>('button[aria-label^="移除配对"]');
    await flush(20);
    const offlineAttempts = [...lanOfflineRequests];
    await flush(30);
    const stillOffline = view.container.querySelector('[data-role="lan-paired-item"]');
    check(
      '离线设备显示「离线（端口可能已变化）」与重新配对/移除，重连失败不无限刷旧地址',
      lanOfflineShown &&
        (stillOffline?.textContent ?? '').includes('请让对方重新开启配对或重新扫码') &&
        repairButton !== null &&
        removeButton !== null &&
        lanOfflineRequests.length === offlineAttempts.length &&
        offlineAttempts.length <= 2,
      `状态=${stillOffline?.textContent?.trim().slice(0, 60) ?? '(无)'} 旧地址请求=${lanOfflineRequests.join(',') || '(无)'}`,
    );
    repairButton?.click();
    await flush(6);
    const repairedPeer = view.container.querySelector<HTMLInputElement>('[data-role="lan-sync-peer"]');
    check(
      '离线设备点「重新配对」把最近地址填回配对面板，等待新配对码',
      repairedPeer?.value === `${lanOldHost}:${lanOldPort}` &&
        (view.container.querySelector('[data-role="lan-sync-pair-code"]') as HTMLInputElement | null)
          ?.value === '',
      repairedPeer?.value ?? '(未填入)',
    );
  } finally {
    lanOfflineView?.root.unmount();
    globalThis.fetch = originalLanFetch;
    setLanDiscoveryScannerForTests(null);
    await saveLanPairings([]);
  }

  uninstallLanDesktop();

  // —— Android 网络空态：原生 status 区分「Wi-Fi 无 IPv4」/「只有移动数据」/ 其它 ——
  const wifiNoIpv4Status = {
    wifi: true,
    ethernet: false,
    mobile: false,
    vpn: false,
    ipv4Count: 0,
    interfaceSummary: 'wlan0(up,1 个地址); rmnet0(up,2 个地址)',
  };
  setLanNetworkListerForTests(async () => ({ networks: [], status: wifiNoIpv4Status }));
  let emptyDiagnosticsCopied = 0;
  try {
    const wifiStatusResult = await readLanNetworks();
    check(
      'readLanNetworks 解析原生 status：空候选 + 已连接 Wi-Fi',
      wifiStatusResult.networks.length === 0 &&
        wifiStatusResult.error === null &&
        wifiStatusResult.status?.wifi === true &&
        wifiStatusResult.status?.ipv4Count === 0,
      `status=${JSON.stringify(wifiStatusResult.status)}`,
    );
    const wifiEmptyView = mount(
      <LanSyncServerPanel
        server={null}
        pairing={null}
        tokens={[]}
        networks={[]}
        selectedHost={null}
        alwaysShowNetwork
        networkStatus={wifiStatusResult.status}
        failed={false}
        busy={false}
        deviceName="测试手机"
        onStart={() => {}}
        onStop={() => {}}
        onNewCode={() => {}}
        onChangeNetwork={() => {}}
        onRefreshNetworks={() => {}}
        onCopyDiagnostics={() => {
          emptyDiagnosticsCopied += 1;
        }}
        onCopy={() => {}}
      />,
    );
    await flush(6);
    const wifiEmpty = wifiEmptyView.container.querySelector('[data-role="lan-sync-network-empty"]');
    const copyDiagnostics = wifiEmptyView.container.querySelector<HTMLElement>(
      'button[aria-label="复制诊断信息"]',
    );
    copyDiagnostics?.click();
    await flush(4);
    check(
      'Android 空态：已连接 Wi-Fi 但没有 IPv4 时提示重新连接 Wi-Fi',
      (wifiEmpty?.textContent ?? '').includes(lanSyncCopy.networkWifiNoIpv4),
      wifiEmpty?.textContent?.trim() ?? '(无空态)',
    );
    check(
      '空态旁「复制诊断信息」按钮可点击',
      copyDiagnostics !== null && emptyDiagnosticsCopied === 1,
      `按钮=${copyDiagnostics !== null} 复制次数=${emptyDiagnosticsCopied}`,
    );
    wifiEmptyView.root.unmount();
  } finally {
    setLanNetworkListerForTests(null);
  }

  const mobileOnlyStatus = {
    wifi: false,
    ethernet: false,
    mobile: true,
    vpn: false,
    ipv4Count: 0,
    interfaceSummary: 'rmnet0(up,2 个地址)',
  };
  setLanNetworkListerForTests(async () => ({ networks: [], status: mobileOnlyStatus }));
  try {
    const mobileResult = await readLanNetworks();
    check(
      'readLanNetworks 解析原生 status：只有移动数据',
      mobileResult.status?.wifi === false && mobileResult.status?.mobile === true,
      `status=${JSON.stringify(mobileResult.status)}`,
    );
    const mobileEmptyView = mount(
      <LanSyncServerPanel
        server={null}
        pairing={null}
        tokens={[]}
        networks={[]}
        selectedHost={null}
        alwaysShowNetwork
        networkStatus={mobileResult.status}
        failed={false}
        busy={false}
        deviceName="测试手机"
        onStart={() => {}}
        onStop={() => {}}
        onNewCode={() => {}}
        onChangeNetwork={() => {}}
        onRefreshNetworks={() => {}}
        onCopyDiagnostics={() => {}}
        onCopy={() => {}}
      />,
    );
    await flush(6);
    const mobileEmpty = mobileEmptyView.container.querySelector('[data-role="lan-sync-network-empty"]');
    check(
      'Android 空态：只有移动数据时提示先连同一 Wi-Fi',
      (mobileEmpty?.textContent ?? '').includes(lanSyncCopy.networkMobileOnly),
      mobileEmpty?.textContent?.trim() ?? '(无空态)',
    );
    mobileEmptyView.root.unmount();
  } finally {
    setLanNetworkListerForTests(null);
  }

  // 其它状态（无 Wi-Fi / 有线 / 移动数据，只有 VPN 或没有网卡）：原文案 + 诊断信息 + 刷新
  let fallbackRefreshed = false;
  const fallbackEmptyView = mount(
    <LanSyncServerPanel
      server={null}
      pairing={null}
      tokens={[]}
      networks={[]}
      selectedHost={null}
      alwaysShowNetwork
      networkStatus={{
        wifi: false,
        ethernet: false,
        mobile: false,
        vpn: false,
        ipv4Count: 0,
        interfaceSummary: '0 块网卡',
      }}
      failed={false}
      busy={false}
      deviceName="测试手机"
      onStart={() => {}}
      onStop={() => {}}
      onNewCode={() => {}}
      onChangeNetwork={() => {}}
      onRefreshNetworks={() => {
        fallbackRefreshed = true;
      }}
      onCopyDiagnostics={() => {}}
      onCopy={() => {}}
    />,
  );
  await flush(6);
  const fallbackEmpty = fallbackEmptyView.container.querySelector('[data-role="lan-sync-network-empty"]');
  const fallbackDiagnostics = fallbackEmptyView.container.querySelector(
    '[data-role="lan-sync-network-diagnostics"]',
  );
  fallbackEmptyView.container
    .querySelector<HTMLElement>('button[aria-label="刷新本机网络"]')
    ?.click();
  await flush(4);
  check(
    'Android 空态：其它状态保留原文案并附诊断信息与刷新',
    (fallbackEmpty?.textContent ?? '').includes('未发现局域网地址') &&
      (fallbackDiagnostics?.textContent ?? '').includes('诊断信息：0 块网卡') &&
      fallbackRefreshed,
    `空态=${fallbackEmpty?.textContent?.trim() ?? '(无)'} 诊断=${fallbackDiagnostics?.textContent?.trim() ?? '(无)'} 刷新=${fallbackRefreshed}`,
  );
  fallbackEmptyView.root.unmount();

  // —— Android 网络行：没有候选也显示空态与刷新；多候选可切换并触发重启 ——
  let networkRefreshed = false;
  let networkPicked = '';
  const emptyNetworkView = mount(
    <LanSyncServerPanel
      server={null}
      pairing={null}
      tokens={[]}
      networks={[]}
      selectedHost={null}
      alwaysShowNetwork
      failed={false}
      busy={false}
      deviceName="测试手机"
      onStart={() => {}}
      onStop={() => {}}
      onNewCode={() => {}}
      onChangeNetwork={() => {}}
      onRefreshNetworks={() => {
        networkRefreshed = true;
      }}
      onCopy={() => {}}
    />,
  );
  await flush(6);
  const emptyNetwork = emptyNetworkView.container.querySelector('[data-role="lan-sync-network-empty"]');
  const refreshNetwork = emptyNetworkView.container.querySelector<HTMLElement>(
    'button[aria-label="刷新本机网络"]',
  );
  refreshNetwork?.click();
  await flush(4);
  check(
    'Android 网络行始终显示：无候选给空态文案与刷新按钮',
    emptyNetwork !== null &&
      (emptyNetwork.textContent ?? '').includes('未发现局域网地址') &&
      (emptyNetwork.textContent ?? '').includes('Wi-Fi/热点') &&
      refreshNetwork !== null &&
      networkRefreshed,
    emptyNetwork?.textContent?.trim() ?? '(无空态)',
  );
  emptyNetworkView.root.unmount();

  const networkOptions: LanNetwork[] = [
    { name: 'WLAN', address: '192.168.1.23', isLan: true, kind: 'wifi', preferred: 0 },
    { name: '以太网', address: '10.0.0.8', isLan: true, kind: 'ethernet', preferred: 1 },
  ];
  let optionsRefreshed = false;
  const switchNetworkView = mount(
    <LanSyncServerPanel
      server={null}
      pairing={null}
      tokens={[]}
      networks={networkOptions}
      selectedHost="192.168.1.23"
      alwaysShowNetwork
      networkStatus={{ wifi: true, ethernet: true, mobile: false, vpn: false, ipv4Count: 2, interfaceSummary: 'wlan0(up,1 个地址); eth0(up,1 个地址)' }}
      failed={false}
      busy={false}
      deviceName="测试手机"
      onStart={() => {}}
      onStop={() => {}}
      onNewCode={() => {}}
      onChangeNetwork={(address) => {
        networkPicked = address;
      }}
      onRefreshNetworks={() => {
        optionsRefreshed = true;
      }}
      onCopy={() => {}}
    />,
  );
  await flush(6);
  const networkTrigger = switchNetworkView.container.querySelector<HTMLElement>(
    '[data-role="lan-sync-network-select"]',
  );
  networkTrigger?.dispatchEvent(pointerEvent('pointerdown', { pointerId: 91, button: 0 }));
  networkTrigger?.click();
  await flush(10);
  const networkOptionLabels = [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((item) =>
    (item.textContent ?? '').trim(),
  );
  const ethernetOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
    (item.textContent ?? '').includes('10.0.0.8'),
  );
  ethernetOption?.click();
  await flush(8);
  switchNetworkView.container
    .querySelector<HTMLElement>('button[aria-label="刷新本机网络"]')
    ?.click();
  await flush(4);
  check(
    'Android 网络下拉可看到多块网卡并切换地址',
    networkTrigger !== null &&
      networkOptionLabels.some((label) => label.includes('192.168.1.23 · Wi-Fi')) &&
      networkOptionLabels.some((label) => label.includes('10.0.0.8 · 有线网络')) &&
      networkPicked === '10.0.0.8' &&
      optionsRefreshed,
    `候选=${networkOptionLabels.join(' / ') || '(无)'} 选择=${networkPicked || '(无)'} 刷新=${optionsRefreshed}`,
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(4);
  switchNetworkView.root.unmount();

  // —— 通用扫一扫：主界面入口 → 扫到配对信息 → 跳到局域网同步并自动配对 ——
  await saveLanPairings([]);
  const universalPairText = formatPairPayload({
    host: '192.168.1.77',
    port: 8765,
    code: '222222',
    name: '扫码电脑',
  });
  const universalToken = 'c'.repeat(32);
  const originalUniversalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.pathname === '/ping') return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (url.pathname === '/pair' && method === 'POST') {
      return new Response(
        JSON.stringify({ token: universalToken, expiresAt: Date.now() + 180 * 24 * 60 * 60_000, schemaVersion: 1 }),
        { status: 200 },
      );
    }
    if (url.pathname === '/pair/refresh') {
      return new Response(
        JSON.stringify({ token: universalToken, expiresAt: Date.now() + 180 * 24 * 60 * 60_000, schemaVersion: 1 }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  setPairScannerForTests({ scan: async () => universalPairText, available: true });
  uninstallLanDesktop = installLanDesktop();
  if (clickByText(view.container, '课表')) await flush(12);
  const universalScanButton = view.container.querySelector<HTMLElement>('button[aria-label="扫一扫"]');
  check(
    '通用扫一扫入口：Android 顶部工具区出现「扫一扫」图标按钮',
    universalScanButton !== null && universalScanButton.getAttribute('data-role') === 'scan-entry',
    universalScanButton?.getAttribute('aria-label') ?? '(无入口)',
  );
  universalScanButton?.click();
  const universalPaired = await waitFor(
    () => view.container.querySelector('[data-role="lan-paired-item"]') !== null,
    80,
  );
  const universalPeer = view.container.querySelector<HTMLInputElement>('[data-role="lan-sync-peer"]');
  const universalCode = view.container.querySelector<HTMLInputElement>('[data-role="lan-sync-pair-code"]');
  const universalPairedItem = view.container.querySelector<HTMLElement>('[data-role="lan-paired-item"]');
  const universalPairings = await savedLanPairings();
  check(
    '扫一扫识别配对信息：跳到设置「局域网同步」并自动填入 / 配对',
    universalPaired &&
      activeSettingsGroup(view.container) === 'lan' &&
      universalPeer?.value === '192.168.1.77:8765' &&
      universalCode?.value === '222222' &&
      (universalPairedItem?.textContent ?? '').includes('扫码电脑') &&
      universalPairings.includes('192.168.1.77'),
    `组=${activeSettingsGroup(view.container)} 地址=${universalPeer?.value ?? '(无)'} 列表=${(universalPairedItem?.textContent ?? '(无)').slice(0, 50)}`,
  );

  // 普通文本：进入结果面板，显示内容与复制按钮；未知 scheme 带说明
  if (clickByText(view.container, '课表')) await flush(12);
  setPairScannerForTests({ scan: async () => 'tel:10086', available: true });
  view.container.querySelector<HTMLElement>('button[aria-label="扫一扫"]')?.click();
  const scanResultShown = await waitFor(
    () => document.querySelector('[data-role="scan-result-text"]') !== null,
    60,
  );
  const scanResultText = document.querySelector<HTMLElement>('[data-role="scan-result-text"]');
  const scanResultNote = document.querySelector<HTMLElement>('[data-role="scan-result-note"]');
  const copyScanButton = document.querySelector<HTMLElement>('button[aria-label="复制扫码内容"]');
  check(
    '扫一扫识别普通文本：结果面板显示内容、复制与未知 scheme 说明',
    scanResultShown &&
      (scanResultText?.textContent ?? '').trim() === 'tel:10086' &&
      (scanResultNote?.textContent ?? '').includes('暂不支持 tel://') &&
      copyScanButton !== null,
    `内容=${scanResultText?.textContent?.trim() ?? '(无)'} 说明=${scanResultNote?.textContent?.trim() ?? '(无)'}`,
  );
  document
    .querySelector<HTMLElement>('button[aria-label="关闭扫码结果"]')
    ?.click();
  await flush(6);
  uninstallLanDesktop();
  globalThis.fetch = originalUniversalFetch;
  setPairScannerForTests(null);
  await saveLanPairings([]);
  await openSettingsPage(view.container);
  check(
    'Web / 桌面不显示通用扫一扫入口',
    view.container.querySelector('button[aria-label="扫一扫"]') === null,
    '',
  );

  const mainPadding = (): string => view.container.querySelector('[data-role="app-main"]')?.className ?? '';
  const hasFab = (): boolean => view.container.querySelector('button[aria-label="添加"]') !== null;
  check(
    '设置页没有「＋」：主区底部只按底部栏留白',
    mainPadding().includes('--dt-bottom-nav') && !mainPadding().includes('--dt-bottom-fab') && !hasFab(),
    `「＋」=${hasFab()}`,
  );
  if (clickByText(view.container, '课表')) await flush(12);
  check(
    '主区底部留白按底部栏与悬浮按钮高度计算',
    mainPadding().includes('--dt-bottom-nav') && mainPadding().includes('--dt-bottom-fab') && hasFab(),
    `「＋」=${hasFab()}`,
  );
  await openSettingsPage(view.container);

  // 导出/导入入口已下沉到「本地存储」分组：先进入该组再点
  await openSettingsGroup(view.container, '本地存储');
  if (clickByText(view.container, '导出备份')) await flush(10);
  check(
    '导出可选模块',
    document.body.textContent?.includes('学期与节次') === true &&
      document.querySelector('input[aria-label="导出 课程与排课"]') !== null &&
      document.querySelector('input[aria-label="导出 提醒"]') !== null,
    '',
  );
  // 整包 zip：可选把预设与日志一起打包，导出格式仍是三选一
  if (clickByLabel(document.body, '导出为整包 zip')) await flush(6);
  check(
    '整包 zip 可选打包预设与日志',
    document.querySelector('input[aria-label="整包包含预设"]') !== null &&
      document.querySelector('input[aria-label="整包包含日志文件"]') !== null,
    '',
  );
  // Base64 导出：切到 Base64 文本后生成文本框，内容可解析回备份
  if (clickByLabel(document.body, '导出为 Base64 文本')) await flush(10);
  if (clickByText(document.body, '生成文本')) await flush(14);
  const base64Box = document.querySelector<HTMLTextAreaElement>('[data-role="export-base64"]');
  const base64Text = (base64Box?.value ?? '').trim();
  let base64Ok = false;
  try {
    const parsed = JSON.parse(fromBase64Utf8(base64Text)) as { format?: string };
    base64Ok = parsed.format === 'dawn-tick-backup';
  } catch {
    base64Ok = false;
  }
  check(
    '导出可选 Base64 文本并能在文本框里复制',
    base64Box !== null &&
      base64Text.length > 0 &&
      base64Ok &&
      document.body.textContent?.includes('复制文本') === true,
    `长度 ${base64Text.length}，解析=${base64Ok ? '成功' : '失败'}`,
  );

  // —— 导出加密：勾选后出现口令与确认，warning 说明忘记口令无法恢复 ——
  const encryptionBox = document.querySelector<HTMLInputElement>('input[aria-label="用口令加密"]');
  encryptionBox?.click();
  await flush(6);
  const exportPasswordInput = document.querySelector<HTMLInputElement>('input[aria-label="加密口令"]');
  const exportPasswordConfirm = document.querySelector<HTMLInputElement>('input[aria-label="确认加密口令"]');
  const encryptionWarning = document.querySelector<HTMLElement>('[data-role="export-password-warning"]');
  // 加密范围的长说明收进帮助条目 backup-transfer，这里只留入口
  const encryptionHelp = document.querySelector<HTMLElement>(
    '[data-role="help-link"][data-help-target="backup-transfer"]',
  );
  check(
    '导出可选口令加密并警示忘记口令无法恢复',
    encryptionBox?.checked === true &&
      exportPasswordInput?.type === 'password' &&
      exportPasswordConfirm?.type === 'password' &&
      (encryptionWarning?.textContent ?? '').includes('忘记口令将无法恢复') &&
      encryptionHelp !== null,
    `勾选=${encryptionBox?.checked === true} 警示=${encryptionWarning?.textContent?.trim() ?? '(无)'} 帮助入口=${
      encryptionHelp !== null
    }`,
  );
  if (exportPasswordInput !== null) setInputValue(exportPasswordInput, 'smoke-pass-8');
  if (exportPasswordConfirm !== null) setInputValue(exportPasswordConfirm, 'smoke-pass-8');
  await flush(4);
  const encryptedSubmitted = clickByText(document.body, '生成文本');
  await flush(30);
  const encryptedBox = document.querySelector<HTMLTextAreaElement>('[data-role="export-base64"]');
  const encryptedText = (encryptedBox?.value ?? '').trim();
  check(
    '加密导出生成 DAWNTICK-ENC 信封文本',
    encryptedSubmitted && encryptedText.startsWith('DAWNTICK-ENC 1 ') && isEncryptedBackup(encryptedText),
    `长度 ${encryptedText.length}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);

  // —— I-12：导出成功显示保存路径，并可「打开所在位置」（桌面端用 Tauri 桩） ——
  const tauriCalls: string[] = [];
  const writtenFiles: Array<{ path: string; content: string }> = [];
  const binaryWrites: Array<{ path: string; base64: string }> = [];
  const saveDefaultPaths: string[] = [];
  let lastSaveOptions: Record<string, unknown> | null = null;
  const stubSavePath = 'C:\\Users\\tester\\DawnTick-backup-2026-10-21.json';
  const tauriInternals = {
    invoke: async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
      tauriCalls.push(command);
      // 导出由原生 save_file 弹「另存为」并写入：桩里同时记下对话框参数与写入内容
      if (command === 'save_file') {
        lastSaveOptions = {
          defaultPath: String(args?.['defaultName'] ?? ''),
          filters: [{ name: String(args?.['filterName'] ?? ''), extensions: [String(args?.['extension'] ?? '')] }],
        };
        saveDefaultPaths.push(String(args?.['defaultName'] ?? ''));
        if (typeof args?.['text'] === 'string') {
          writtenFiles.push({ path: stubSavePath, content: String(args['text']) });
        } else {
          binaryWrites.push({ path: stubSavePath, base64: String(args?.['base64'] ?? '') });
        }
        return stubSavePath;
      }
      if (command === 'reveal_path') return String(args?.['path'] ?? '');
      return undefined;
    },
    transformCallback: () => 0,
  };
  const installTauriStub = (): void => {
    (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = tauriInternals;
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = tauriInternals;
  };
  const clearTauriStub = (): void => {
    delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  };
  installTauriStub();
  // 走「本地存储」分组里的「导出备份」→ 对话框 JSON 导出这条真实入口：系统保存对话框与写盘都用桩
  await openSettingsGroup(view.container, '本地存储');
  if (clickByText(view.container, '导出备份')) await flush(10);
  if (clickByLabel(document.body, '导出为 JSON 文件')) await flush(6);
  const exportSubmitted = clickByText(document.body, '导出');
  await flush(24);
  const savedToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
    (item.textContent ?? '').includes('已保存到'),
  );
  const revealSaved =
    savedToast === undefined
      ? undefined
      : [...savedToast.querySelectorAll<HTMLButtonElement>('button')].find(
          (item) => (item.textContent ?? '').trim() === '打开所在位置',
        );
  check(
    '导出成功后 toast 显示保存路径并可打开所在位置',
    exportSubmitted &&
      tauriCalls.includes('save_file') &&
      savedToast !== undefined &&
      (savedToast.textContent ?? '').includes(stubSavePath) &&
      revealSaved !== undefined,
    `写盘=${tauriCalls.includes('save_file') ? '已调用' : '未调用'}；提示=${
      savedToast?.textContent?.trim() ?? '(无)'
    }`,
  );
  revealSaved?.click();
  await flush(8);
  check(
    '「打开所在位置」调用 reveal_path',
    tauriCalls.includes('reveal_path'),
    `原生调用：${[...new Set(tauriCalls)].join('、')}`,
  );

  // —— R-01：设置页导出课表（ICS） ——
  const icsEntry = clickByText(view.container, '导出课表（ICS）');
  await flush(16);
  const icsDialog = document.querySelector<HTMLElement>('[data-role="ics-export-dialog"]');
  const icsDialogText = icsDialog?.textContent ?? '';
  const icsLessonBox = document.querySelector<HTMLInputElement>('input[aria-label="导出 课表"]');
  const icsEventBox = document.querySelector<HTMLInputElement>('input[aria-label="导出 日程"]');
  check(
    '设置页导出课表（ICS）入口按 Q17 展示学期与模块勾选',
    icsEntry &&
      icsDialog !== null &&
      icsDialogText.includes('2026-2027 第一学期') &&
      /课程 \d+ 门/.test(icsDialogText) &&
      /排课 \d+ 条/.test(icsDialogText) &&
      icsLessonBox?.checked === true &&
      icsLessonBox?.disabled === true &&
      icsEventBox?.checked === false &&
      icsEventBox?.disabled === false &&
      icsDialogText.includes('停课不导出'),
    `入口=${icsEntry} 对话框=${icsDialog === null ? '无' : '有'} 课表=${
      icsLessonBox?.checked === true ? '已选' : '未选'
    } 日程=${icsEventBox?.checked === true ? '已选' : '未选'}`,
  );
  // 勾选日程后导出：写入 .ics，沿用「已保存到路径」toast
  icsEventBox?.click();
  await flush(8);
  const icsSubmitted = clickByText(document.body, '导出');
  await flush(24);
  const icsFile = [...writtenFiles].reverse().find((item) => item.content.includes('BEGIN:VCALENDAR'));
  const icsToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
    (item.textContent ?? '').includes('已导出课表（ICS'),
  );
  const icsDefaultPath = String(lastSaveOptions?.['defaultPath'] ?? '');
  check(
    '勾选日程后导出课表（ICS）写入 .ics 并提示保存路径',
    icsSubmitted &&
      icsFile !== undefined &&
      icsFile.content.includes('SUMMARY:高等数学') &&
      icsFile.content.includes('SUMMARY:组会') &&
      /^DawnTick-2026-2027 第一学期-\d{4}-\d{2}-\d{2}\.ics$/.test(icsDefaultPath) &&
      icsToast !== undefined &&
      (icsToast.textContent ?? '').includes(stubSavePath),
    `文件名=${icsDefaultPath || '(无)'} 内容=${icsFile === undefined ? '无' : '已写入'} 提示=${
      icsToast?.textContent?.trim() ?? '(无)'
    }`,
  );

  // —— R-02：设置页导出课表图片（PNG）与课表 PDF ——
  // Canvas 2D 用桩（jsdom 没有），二进制写盘沿用上面的 Tauri 桩，PNG 编码与 PDF 组装走真实实现
  const restoreCanvas = installCanvas2dStub();
  try {
    const pngEntry = view.container.querySelector<HTMLElement>('[data-role="export-timetable-png"]');
    const pdfEntry = view.container.querySelector<HTMLElement>('[data-role="export-timetable-pdf"]');
    const pngBefore = binaryWrites.length;
    pngEntry?.click();
    await waitFor(() => binaryWrites.length > pngBefore, 80);
    await flush(8);
    const pngWrite = binaryWrites[pngBefore];
    const pngToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
      (item.textContent ?? '').includes('已导出课表图片（PNG'),
    );
    const pngPath =
      [...saveDefaultPaths].reverse().find((path) => path.endsWith('.png')) ?? '';
    check(
      '导出课表图片（PNG）按 2x 画布生成并写入 PNG 文件',
      pngEntry !== null &&
        pngWrite !== undefined &&
        pngWrite.base64.startsWith('iVBORw0KGgo') &&
        /^DawnTick-2026-2027 第一学期-\d{4}-\d{2}-\d{2}\.png$/.test(pngPath) &&
        pngToast !== undefined,
      `入口=${pngEntry === null ? '无' : '有'} 文件名=${pngPath || '(无)'} Base64=${pngWrite?.base64.length ?? 0} 字符`,
    );

    const pdfBefore = binaryWrites.length;
    pdfEntry?.click();
    await waitFor(() => binaryWrites.length > pdfBefore, 80);
    await flush(8);
    const pdfWrite = binaryWrites[pdfBefore];
    const pdfToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
      (item.textContent ?? '').includes('已导出课表 PDF'),
    );
    const pdfPath =
      [...saveDefaultPaths].reverse().find((path) => path.endsWith('.pdf')) ?? '';
    check(
      '导出课表 PDF 嵌入 PNG 图像并写入 PDF 文件',
      pdfEntry !== null &&
        pdfWrite !== undefined &&
        pdfWrite.base64.startsWith('JVBERi0xLjQ') &&
        /^DawnTick-2026-2027 第一学期-\d{4}-\d{2}-\d{2}\.pdf$/.test(pdfPath) &&
        pdfToast !== undefined,
      `入口=${pdfEntry === null ? '无' : '有'} 文件名=${pdfPath || '(无)'} Base64=${pdfWrite?.base64.length ?? 0} 字符`,
    );

    // 整学期课表：同一组里的另外两个入口，文件名带「整学期」
    const semesterDone: string[] = [];
    for (const [format, head, done] of [
      ['png', 'iVBORw0KGgo', '已导出整学期课表图片'],
      ['pdf', 'JVBERi0xLjQ', '已导出整学期课表 PDF'],
    ] as const) {
      const before = binaryWrites.length;
      view.container.querySelector<HTMLElement>(`[data-role="export-semester-${format}"]`)?.click();
      await waitFor(() => binaryWrites.length > before, 80);
      await flush(8);
      const name = saveDefaultPaths.at(-1) ?? '';
      const toasted = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].some((item) =>
        (item.textContent ?? '').includes(done),
      );
      const written = binaryWrites[before]?.base64.startsWith(head) === true;
      const named = new RegExp(`^DawnTick-2026-2027 第一学期-整学期-\\d{4}-\\d{2}-\\d{2}\\.${format}$`).test(name);
      semesterDone.push(`${format}:${written && named && toasted ? 'ok' : `写入=${written} 提示=${toasted} 文件名=${name || '(无)'}`}`);
    }
    check('整学期课表导出图片与 PDF，文件名与周课表区分', semesterDone.join() === 'png:ok,pdf:ok', semesterDone.join('；'));
  } finally {
    restoreCanvas();
  }
  clearTauriStub();
  // 没有原生（浏览器下载）时没有本地路径：提示里不出现「打开所在位置」按钮
  toastSaved('无路径保存提示', null);
  await flush(6);
  const plainToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
    (item.textContent ?? '').includes('无路径保存提示'),
  );
  check(
    '没有原生路径时不显示打开所在位置',
    plainToast !== undefined &&
      ![...plainToast.querySelectorAll('button')].some(
        (item) => (item.textContent ?? '').trim() === '打开所在位置',
      ),
    `提示=${plainToast?.textContent?.trim() ?? '(无)'}`,
  );

  // 导入备份：入口已下沉到「本地存储」，一个入口里既可选文件也可粘贴文本
  await openSettingsGroup(view.container, '本地存储');
  if (clickByLabel(view.container, '导入备份')) await flush(10);
  check(
    '导入备份合并文件与粘贴两种方式',
    document.querySelector('[data-role="import-text"]') !== null &&
      document.body.textContent?.includes('选择备份文件') === true,
    '',
  );
  const importTextBox = document.querySelector<HTMLTextAreaElement>('[data-role="import-text"]');
  if (importTextBox !== null) setInputValue(importTextBox, base64Text);
  await flush(6);
  const pasteParsed = clickByText(document.body, '从文本导入');
  await flush(14);
  check(
    '粘贴 Base64 文本可导入备份',
    pasteParsed &&
      document.body.textContent?.includes('按修改时间合并') === true &&
      document.querySelector('input[aria-label="导入 课程与排课"]') !== null,
    (document.body.textContent ?? '').slice(-60),
  );
  if (clickByText(document.body, '取消')) await flush(6);

  // —— 导入加密备份：先要口令，输错可重试，对口令后照常进入模块选择 ——
  await openSettingsGroup(view.container, '本地存储');
  if (clickByLabel(view.container, '导入备份')) await flush(10);
  const encryptedImportBox = document.querySelector<HTMLTextAreaElement>('[data-role="import-text"]');
  if (encryptedImportBox !== null) setInputValue(encryptedImportBox, encryptedText);
  await flush(6);
  const encryptedImportSubmitted = clickByText(document.body, '从文本导入');
  await flush(20);
  const unlockDialog = document.querySelector<HTMLElement>('[data-role="unlock-backup-dialog"]');
  const unlockInput = document.querySelector<HTMLInputElement>('input[aria-label="备份口令"]');
  check(
    '导入加密备份时提示输入口令',
    encryptedImportSubmitted && unlockDialog !== null && unlockInput?.type === 'password',
    `对话框=${unlockDialog === null ? '无' : '有'}`,
  );
  if (unlockInput !== null) setInputValue(unlockInput, 'wrong-pass-8');
  await flush(4);
  const wrongSubmitted = clickByText(document.body, '解密并导入');
  await flush(30);
  const unlockError = document.querySelector<HTMLElement>(
    '[data-role="unlock-backup-dialog"] [role="alert"]',
  );
  check(
    '错误口令给出可读错误并允许重试',
    wrongSubmitted &&
      document.querySelector('[data-role="unlock-backup-dialog"]') !== null &&
      (unlockError?.textContent ?? '').includes('口令错误') &&
      document.querySelector('input[aria-label="备份口令"]') !== null,
    `错误=${unlockError?.textContent?.trim() ?? '(无)'}`,
  );
  const retryInput = document.querySelector<HTMLInputElement>('input[aria-label="备份口令"]');
  if (retryInput !== null) setInputValue(retryInput, 'smoke-pass-8');
  await flush(4);
  const retrySubmitted = clickByText(document.body, '解密并导入');
  await flush(40);
  check(
    '口令正确后解密并进入导入模块选择',
    retrySubmitted &&
      document.body.textContent?.includes('按修改时间合并') === true &&
      document.querySelector('input[aria-label="导入 课程与排课"]') !== null,
    (document.body.textContent ?? '').slice(-60),
  );
  if (clickByText(document.body, '取消')) await flush(6);

  await gotoSettings();
  // 节次时间表在「作息与选校」卡里：先展开它
  await openSettingsGroup(view.container, '作息与选校');
  const beforePeriods = startInputs(view.container).length;
  const clockInput = (period: number, field: '开始' | '结束'): HTMLInputElement | null => {
    const found = view.container.querySelector(`input[aria-label="第 ${period} 节${field}时间"]`);
    return found instanceof window.HTMLInputElement ? found : null;
  };
  const storedThird = async (): Promise<string> => {
    const storage = validatedStorage(await openIndexedDbStorage());
    const semester = await activeSemester(storage, USER_ID);
    const row = (await listTimeSlots(storage, semester?.id ?? '')).find((item) => item.period_no === 3);
    return `${row?.start_time ?? '?'}–${row?.end_time ?? '?'}`;
  };
  const shownThird = (): string => `${clockInput(3, '开始')?.value ?? '?'}–${clockInput(3, '结束')?.value ?? '?'}`;
  const clockWarned = (): boolean =>
    [...view.container.querySelectorAll('[role="alert"]')].some(
      (item) => item.textContent === '结束时间要晚于开始时间，改好后自动保存',
    );
  const editThird = async (field: '开始' | '结束', value: string): Promise<void> => {
    const input = clockInput(3, field);
    if (input !== null) setInputValue(input, value);
    await flush(10);
  };

  // 先留一份先后颠倒、没写库的草稿，再重新生成：草稿作废，输入框显示新写入的时间
  const thirdBeforeGenerate = await storedThird();
  await editThird('开始', '23:30');
  const draftShown = shownThird();
  const draftHeld = clockWarned() && draftShown.startsWith('23:30–') && (await storedThird()) === thirdBeforeGenerate;
  if (clickByText(view.container, '自动生成节次')) await flush(26);
  const generated = startInputs(view.container);
  const thirdGenerated = await storedThird();
  check(
    '重新生成节次后未保存的起止时间作废，显示新写入的时间',
    draftHeld && !clockWarned() && thirdGenerated === '09:50–10:35' && shownThird() === thirdGenerated,
    `草稿=${draftShown}（库 ${thirdBeforeGenerate}）→ 界面=${shownThird()} 库=${thirdGenerated} 提示=${clockWarned()}`,
  );
  check(
    '自动生成节次按固定时长重算',
    generated.length >= 10 && generated[2]?.value === '09:50',
    `生成后 ${generated.length} 节，第三节课 ${generated[2]?.value ?? '?'} 起`,
  );

  if (clickByText(view.container, '追加一节')) await flush(22);
  const appended = startInputs(view.container).length;
  check('追加一节生效', appended === generated.length + 1, `${generated.length} → ${appended}（原 ${beforePeriods}）`);

  // —— 「调整范围」对话框：输入过程中不弹，失焦或回车才弹 ——
  // 锚点：时间表卡片里第 1/2 节的开始、结束时间输入框
  const scopeDialog = (): HTMLElement | null =>
    document.querySelector<HTMLElement>('[data-role="scope-dialog"]');
  const scopeDialogCount = (): number => document.querySelectorAll('[data-role="scope-dialog"]').length;
  const scopeText = (): string => (scopeDialog()?.textContent ?? '').trim();

  // 场景一：改第 1 节开始时间 → 输入过程中只有落库，没有对话框；失焦才弹一个
  const firstStart = clockInput(1, '开始');
  const firstStartBefore = firstStart?.value ?? '';
  if (firstStart !== null) setInputValue(firstStart, '08:10');
  await flush(10);
  check(
    '输入过程中不弹出调整范围对话框',
    scopeDialog() === null && firstStart?.value === '08:10',
    `对话框=${scopeDialog() === null ? '未弹出' : '已弹出'}，输入框=${firstStart?.value ?? '?'}（原 ${firstStartBefore}）`,
  );

  if (firstStart !== null) blurInput(firstStart);
  await flush(10);
  check(
    '失焦后弹出调整范围对话框',
    scopeDialogCount() === 1 && scopeText().includes('这次改动要应用到哪些节次'),
    `对话框 ${scopeDialogCount()} 个：${scopeText().slice(0, 30)}`,
  );
  check(
    '调整范围对话框给出顺延重排与取消',
    ['只改这一节', '从这一节起顺延重排', '取消'].every((label) => scopeText().includes(label)),
    scopeText().slice(-60),
  );

  if (clickByText(document.body, '只改这一节')) await flush(8);
  check(
    '只改这一节关掉对话框且单节改动保留',
    scopeDialog() === null && firstStart?.value === '08:10',
    `对话框=${scopeDialog() === null ? '已关闭' : '仍在'}，输入框=${firstStart?.value ?? '?'}`,
  );

  // 同一次编辑只问一次：失焦/回车已经消费掉这次编辑，再失焦不会重新弹
  if (firstStart !== null) blurInput(firstStart);
  await flush(8);
  check('同一次编辑不再重复弹窗', scopeDialogCount() === 0, `对话框 ${scopeDialogCount()} 个`);

  // 没有编辑过的字段失焦也不该弹窗
  const secondEnd = clockInput(2, '结束');
  if (secondEnd !== null) blurInput(secondEnd);
  await flush(8);
  check('未改动字段失焦不弹窗', scopeDialogCount() === 0, `对话框 ${scopeDialogCount()} 个`);

  // 场景二：半成品时间（HH:MM 不完整）失焦不弹窗
  const secondStart = clockInput(2, '开始');
  const secondStartBefore = secondStart?.value ?? '';
  if (secondStart !== null) setInputValue(secondStart, '9:9');
  await flush(6);
  if (secondStart !== null) blurInput(secondStart);
  await flush(8);
  check(
    '时间半成品失焦不弹出调整范围对话框',
    scopeDialog() === null,
    `对话框=${scopeDialog() === null ? '未弹出' : '已弹出'}，值=${secondStart?.value ?? '?'}（原 ${secondStartBefore}）`,
  );

  // 场景三：改第 1 节的结束时间 → 输入过程中不弹，按回车才弹，且对话框讲明时长与课间
  const firstEnd = clockInput(1, '结束');
  const firstEndBefore = firstEnd?.value ?? '';
  if (firstEnd !== null) setInputValue(firstEnd, '09:05');
  await flush(10);
  check(
    '改结束时间输入过程中不弹窗且已落库',
    scopeDialog() === null && firstEnd?.value === '09:05',
    `对话框=${scopeDialog() === null ? '未弹出' : '已弹出'}，结束时间=${firstEnd?.value ?? '?'}（原 ${firstEndBefore}）`,
  );

  if (firstEnd !== null) pressEnter(firstEnd);
  await flush(10);
  check(
    '回车只弹一个调整范围对话框并给出顺延时长与课间',
    scopeDialogCount() === 1 &&
      scopeText().includes('顺延按每节 55 分钟、课间 10 分钟'),
    scopeText().slice(-60),
  );
  if (clickByText(document.body, '取消')) await flush(8);
  check('取消关掉对话框', scopeDialogCount() === 0, `对话框 ${scopeDialogCount()} 个`);

  // 场景四：对话框底部的会话级勾选框。这里只确认它存在且默认未勾选（不点击），
  // 所以不会影响后面「锚点顺延」等既有断言；勾选后的行为放在所有调整范围断言之后验证。
  const optOutBox = (): HTMLInputElement | null => {
    const found = scopeDialog()?.querySelector('input[aria-label="本次启动期间不再询问"]');
    return found instanceof window.HTMLInputElement ? found : null;
  };
  {
    // 再改一次第 1 节开始时间，只为把对话框重新打开
    const optInDialogStart = clockInput(1, '开始');
    if (optInDialogStart !== null) setInputValue(optInDialogStart, '08:20');
    await flush(10);
    if (optInDialogStart !== null) blurInput(optInDialogStart);
    await flush(10);
    const box = optOutBox();
    check(
      '调整范围对话框有本次启动不再询问勾选框',
      box !== null && box.type === 'checkbox' && box.checked === false,
      box === null
        ? '未找到 input[aria-label="本次启动期间不再询问"]'
        : `type=${box.type}，勾选=${String(box.checked)}`,
    );
    if (clickByText(document.body, '只改这一节')) await flush(8);
  }

  // —— 锚点顺延：把第 3 节开始时间改成 09:55 → 从这一节起按每节 45 分钟、课间 10 分钟顺延 ——
  // 中途切过别的分组，设置页已重挂，这里按当前 DOM 重新取时长/课间输入框
  const durationInputNow = view.container.querySelector<HTMLInputElement>('input[aria-label="每节时长（分钟）"]');
  const breakInputNow = view.container.querySelector<HTMLInputElement>('input[aria-label="课间（分钟）"]');
  if (durationInputNow !== null) setInputValue(durationInputNow, '45');
  if (breakInputNow !== null) setInputValue(breakInputNow, '10');
  await flush(8);
  const anchorStart = clockInput(3, '开始');
  const anchorBefore = anchorStart?.value ?? '';
  if (anchorStart !== null) setInputValue(anchorStart, '09:55');
  await flush(8);
  if (anchorStart !== null) blurInput(anchorStart);
  await flush(10);
  const anchorDialogText = scopeText();
  const anchorReordered = clickByText(document.body, '从这一节起顺延重排');
  await flush(24);
  const thirdStart = clockInput(3, '开始')?.value ?? '';
  const thirdEnd = clockInput(3, '结束')?.value ?? '';
  const fourthStart = clockInput(4, '开始')?.value ?? '';
  const fourthEnd = clockInput(4, '结束')?.value ?? '';
  check(
    '锚点顺延重排后第 4 节顺延到 10:50–11:35',
    anchorReordered &&
      anchorDialogText.includes('顺延按每节 45 分钟、课间 10 分钟') &&
      thirdStart === '09:55' &&
      thirdEnd === '10:40' &&
      fourthStart === '10:50' &&
      fourthEnd === '11:35',
    `锚点第 3 节 ${anchorBefore} → ${thirdStart}–${thirdEnd}，第 4 节 ${fourthStart}–${fourthEnd}`,
  );

  // —— 把上午的一节挪到晚上：先改开始时先后颠倒，留住草稿不写库，改好结束后两端一起写 ——
  const blurThird = async (): Promise<void> => {
    const input = clockInput(3, '结束');
    if (input !== null) blurInput(input);
    await flush(10);
  };

  const warnedBefore = clockWarned();
  await editThird('开始', '19:30');
  await blurThird();
  const storedDraft = await storedThird();
  check(
    '开始晚于结束时留住草稿并提示，不写库也不弹范围对话框',
    !warnedBefore && clockWarned() && shownThird() === '19:30–10:40' && storedDraft === '09:55–10:40' && scopeDialogCount() === 0,
    `界面=${shownThird()} 库=${storedDraft} 提示=${clockWarned()} 对话框 ${scopeDialogCount()} 个`,
  );

  await editThird('结束', '20:15');
  const storedMoved = await storedThird();
  check(
    '改好结束后两端一起写库，提示消失，失焦前不弹窗',
    !clockWarned() && shownThird() === '19:30–20:15' && storedMoved === '19:30–20:15' && scopeDialogCount() === 0,
    `界面=${shownThird()} 库=${storedMoved} 提示=${clockWarned()} 对话框 ${scopeDialogCount()} 个`,
  );
  await blurThird();
  check('两端改好后失焦弹出调整范围对话框', scopeDialogCount() === 1, `对话框 ${scopeDialogCount()} 个`);
  if (clickByText(document.body, '只改这一节')) await flush(8);

  // 改回原来的时间，后面的用例照旧
  await editThird('开始', '09:55');
  await editThird('结束', '10:40');
  await blurThird();
  if (clickByText(document.body, '只改这一节')) await flush(8);

  // —— 场景五：勾选「本次启动期间不再询问」之后，本次会话内不再弹「调整范围」 ——
  // 放在所有既有「调整范围」断言之后：勾选是会话级（模块级变量）的，会影响后续改动，
  // 所以先把既有断言全部跑完再验证；此刻仍在设置页，用的就是前面那张时间表卡片。
  // 顺序上放在「删除学期」之前——学期被删掉后设置页就卸载了，时间表输入框也不在了。
  const optInEnd = clockInput(2, '结束');
  if (optInEnd !== null) setInputValue(optInEnd, '10:45');
  await flush(10);
  if (optInEnd !== null) blurInput(optInEnd);
  await flush(10);
  const optInBox = optOutBox();
  let optInClicked = false;
  if (optInBox !== null) {
    optInBox.click();
    optInClicked = optInBox.checked;
  }
  await flush(8);
  check(
    '勾选本次启动不再询问后给出提示并保持单节改动',
    optInBox !== null &&
      optInClicked &&
      (document.body.textContent ?? '').includes('本次启动期间不再询问调整范围') &&
      clockInput(2, '结束')?.value === '10:45',
    `勾选=${String(optInBox?.checked)}，结束时间=${clockInput(2, '结束')?.value ?? '?'}（原 10:40）`,
  );

  if (clickByText(document.body, '只改这一节')) await flush(8);
  const quietEnd = clockInput(2, '结束');
  if (quietEnd !== null) setInputValue(quietEnd, '10:50');
  await flush(10);
  if (quietEnd !== null) blurInput(quietEnd);
  await flush(10);
  check(
    '勾选后本次会话不再弹出调整范围对话框',
    scopeDialogCount() === 0 && clockInput(2, '结束')?.value === '10:50',
    `对话框 ${scopeDialogCount()} 个，结束时间=${clockInput(2, '结束')?.value ?? '?'}（原 10:45）`,
  );
  check(
    '勾选状态不写入本地存储',
    (globalThis.localStorage?.length ?? 0) > 0 &&
      [...Array(globalThis.localStorage?.length ?? 0).keys()].every((index) => {
        const key = globalThis.localStorage?.key(index) ?? '';
        return !key.includes('scope') && !key.includes('不再询问');
      }),
    [...Array(globalThis.localStorage?.length ?? 0).keys()]
      .map((index) => globalThis.localStorage?.key(index) ?? '')
      .join(' / '),
  );

  // I-11 端到端：把一次课改成考试 → 写一条考试（进课表、开倒计时）并把原课次按停课移除。
  // 放在 view 卸载前：此时课表里还有课程与排课，写库结果不影响后面的设置页用例。
  {
    const switched = clickByText(view.container, '日程');
    await flush(14);
    const adjustOpened = clickMenu(view.container, '更多操作', '调课');
    await flush(14);
    const openedSurface = document.querySelector('[data-role="adjust-dialog"]');
    const switchedExam = clickByText(document.body, '改为考试');
    await flush(10);
    // 原日期要落在这节课真正上课的那天：默认的今天（周日）没有课，按选中课次的星期与周次取第一次课
    const probeStorage = validatedStorage(await openIndexedDbStorage());
    const lessonText = document.querySelector('[data-role="adjust-dialog"] [aria-label="课次"]')?.textContent ?? '';
    const activeSemester = (await probeStorage.collection<SemesterRow>('semesters').getAll()).find(
      (row) => row.deleted_at === null && row.is_active === 1,
    );
    const courseText = document.querySelector('[data-role="adjust-dialog"] [aria-label="课程"]')?.textContent ?? '';
    const pickedCourses = (await probeStorage.collection<CourseRow>('courses').getAll()).filter(
      (row) => row.deleted_at === null && row.semester_id === activeSemester?.id && row.name === courseText.trim(),
    );
    const pickedSchedule = (await probeStorage.collection<CourseScheduleRow>('course_schedules').getAll()).find(
      (row) =>
        row.deleted_at === null &&
        pickedCourses.some((course) => course.id === row.course_id) &&
        lessonText.trim() === `${WEEKDAY_LABELS[row.day_of_week - 1]} ${formatPeriodRange(row.period_start, row.period_end)}`,
    );
    const firstWeek = pickedSchedule === undefined ? 1 : (maskToWeeks(pickedSchedule.weeks_mask)[0] ?? 1);
    const sourceDay =
      activeSemester === undefined || pickedSchedule === undefined
        ? ''
        : addDays(weekStart(activeSemester.start_date), (firstWeek - 1) * 7 + pickedSchedule.day_of_week - 1);
    const sourceInput = document.querySelector<HTMLInputElement>('input[aria-label="原日期"]');
    if (sourceInput !== null && sourceDay !== '') setInputValue(sourceInput, sourceDay);
    await flush(8);
    const examDateInput = document.querySelector<HTMLInputElement>('input[aria-label="考试日期"]');
    const examDate = examDateInput?.value ?? '';
    // 模式按钮带 aria-pressed，页脚主按钮没有：按这个差异点主按钮，避免又点回模式切换
    const adjustSurface = document.querySelector('[data-role="adjust-dialog"]');
    const submitExam = [...(adjustSurface?.querySelectorAll('button') ?? [])].find(
      (item) => (item.textContent ?? '').trim() === '改为考试' && item.getAttribute('aria-pressed') === null,
    );
    submitExam?.click();
    await flush(24);
    const toasts = document.body.textContent ?? '';
    const rows = await probeStorage.collection<Record<string, unknown>>('events').getAll();
    const examRow = rows.find((row) => row['type'] === 'exam' && row['on_date'] === examDate && row['deleted_at'] === null);
    const removedRow = rows.find(
      (row) =>
        row['type'] === 'reschedule' &&
        row['action'] === 'cancel' &&
        String(row['title'] ?? '').startsWith('改为考试：') &&
        row['deleted_at'] === null,
    );
    check(
      'I-11 端到端：日程页调课弹窗可切到改为考试',
      switched && adjustOpened && openedSurface !== null && switchedExam && examDate !== '',
      `课表→日程=${switched ? 'ok' : '无'} / 弹窗=${openedSurface === null ? '无' : '有'} / 切模式=${
        switchedExam ? 'ok' : '无'
      } / 日期=${examDate === '' ? '(无)' : examDate} / 主按钮=${
        submitExam === undefined ? '无' : (submitExam as HTMLButtonElement).disabled ? '禁用' : '可点'
      }`,
    );
    check(
      'I-11 改为考试落库：写考试并从课表移除原课次',
      submitExam !== undefined &&
        toasts.includes('已改为考试') &&
        examRow !== undefined &&
        examRow['start_time'] !== null &&
        examRow['end_time'] !== null &&
        examRow['countdown'] === 1 &&
        examRow['show_in_timetable'] === 1 &&
        removedRow !== undefined,
      `提示=${toasts.includes('已改为考试') ? '有' : '无'} / 考试=${
        examRow === undefined ? '无' : String(examRow['on_date'])
      } / 移除记录=${removedRow === undefined ? '无' : '有'} / 课次=${courseText} ${lessonText} / 原日期=${sourceDay}`,
    );
  }


  // 会话级：重新挂载（相当于切页面再回来）后仍然是「不再询问」。
  // 注意：从这里起 view 已卸载，后续一律以 remounted 为锚点。
  view.root.unmount();
  const remounted = mount(<App />);
  await flush(20);
  if (clickByText(remounted.container, '设置')) await flush(14);
  await openSettingsGroup(remounted.container, '作息与选校');
  const remountEnd = document.querySelector<HTMLInputElement>('input[aria-label="第 2 节结束时间"]');
  if (remountEnd !== null) setInputValue(remountEnd, '10:55');
  await flush(10);
  if (remountEnd !== null) blurInput(remountEnd);
  await flush(10);
  check(
    '重新挂载后本次会话仍不弹出调整范围对话框',
    startInputs(remounted.container).length > 0 &&
      scopeDialogCount() === 0 &&
      remountEnd?.value === '10:55',
    `对话框 ${scopeDialogCount()} 个，结束时间=${remountEnd?.value ?? '?'}（原 10:50）`,
  );

  // —— 按学校套用作息：与导入流程共用 SchoolPicker，专属作息优先、否则通用作息 ——
  const applySchoolButton = (): HTMLElement | null =>
    remounted.container.querySelector<HTMLElement>('button[aria-label="按学校套用作息"]');
  const schoolTimetableStatus = (): string =>
    (remounted.container.querySelector('[data-role="school-timetable-status"]')?.textContent ?? '').trim();
  const schoolTimetableMessage = (): string =>
    (remounted.container.querySelector('[data-role="school-timetable-message"]')?.textContent ?? '').trim();
  /** 在弹出的作息选校对话框里搜关键词并点中某一行；返回那一行（没找到时为 null）。 */
  const pickSchoolInDialog = async (keyword: string, name: string): Promise<HTMLElement | null> => {
    applySchoolButton()?.click();
    await flush(16);
    const box = document.querySelector<HTMLInputElement>('input[aria-label="搜索学校"]');
    if (box !== null) setInputValue(box, keyword);
    await flush(14);
    const row = [...document.querySelectorAll<HTMLElement>('[data-role="school-row"]')].find((item) =>
      (item.textContent ?? '').includes(name),
    );
    row?.click();
    await flush(24);
    return row ?? null;
  };

  check('作息设置提供按学校套用作息入口', applySchoolButton() !== null, '');
  applySchoolButton()?.click();
  await flush(16);
  check(
    '作息设置可打开学校选择器',
    document.querySelector('[data-role="school-picker"]') !== null &&
      document.querySelector('input[aria-label="搜索学校"]') !== null,
    '',
  );
  // 关掉这次打开的对话框，下面用统一入口重开
  if (clickByText(document.body, '取消')) await flush(10);

  const genericPicked = await pickSchoolInDialog('清华', '清华大学');
  check(
    '该校没有专属作息时套用通用作息并提示',
    genericPicked?.getAttribute('data-adapted') === 'false' &&
      schoolTimetableMessage().includes('该校没有专属作息，已套用通用作息') &&
      schoolTimetableStatus().includes('当前 12 个节次'),
    `${schoolTimetableMessage()} / ${schoolTimetableStatus()}`,
  );

  const exclusivePicked = await pickSchoolInDialog('苏州', '苏州科技大学');
  check(
    '已适配学校套用该校专属作息',
    exclusivePicked?.getAttribute('data-adapted') === 'true' &&
      schoolTimetableMessage().includes('已套用 苏州科技大学 的作息（14 节）') &&
      schoolTimetableStatus().includes('当前 14 个节次'),
    `${schoolTimetableMessage()} / ${schoolTimetableStatus()}`,
  );

  // 上次选的学校：卡片上给一键套用入口，选择器里置顶成「最近使用」一组
  const recentApply = remounted.container.querySelector<HTMLElement>('[data-role="recent-school-apply"]');
  check(
    '作息设置记住上次选的学校并可一键套用',
    recentApply !== null && (recentApply.textContent ?? '').includes('苏州科技大学'),
    recentApply?.textContent?.trim() ?? '(无)',
  );
  applySchoolButton()?.click();
  await flush(16);
  const pinnedGroup = [...document.querySelectorAll('[data-role="school-group"]')].find(
    (group) => group.getAttribute('data-province') === '最近使用',
  );
  check(
    '学校选择器把上次选的学校置顶',
    pinnedGroup !== undefined && (pinnedGroup.textContent ?? '').includes('苏州科技大学'),
    pinnedGroup?.textContent?.trim().slice(0, 40) ?? '(无)',
  );
  if (clickByText(document.body, '取消')) await flush(10);

  await openSettingsGroup(remounted.container, '学期与课程');
  check('学期设置显示编辑与删除入口', clickByLabel(remounted.container, '编辑学期'), '');
  await flush(6);
  const editDialogText = document.body.textContent ?? '';
  check('打开学期编辑弹窗', editDialogText.includes('开学日期') && editDialogText.includes('总周数'), '');

  const nameInput = [...document.querySelectorAll('input')].find(
    (item) => item.value === '2026-2027 第一学期',
  );
  if (nameInput !== undefined) setInputValue(nameInput, '改名后的学期');
  await flush(6);
  if (clickByText(document.body, '保存')) {
    await flush(20);
  }
  check('保存后学期名更新', (remounted.container.textContent ?? '').includes('改名后的学期'), '');

  clickByLabel(remounted.container, '删除学期');
  await flush(8);
  const deleteDialogText = document.body.textContent ?? '';
  check('删除确认说明后果', deleteDialogText.includes('不可撤销'), deleteDialogText.slice(-40));
  // 确认框标题仍是「删除学期」，主按钮统一为「确认删除」：只点确认框里的按钮
  const semesterDeleteConfirm =
    [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(
      (item) => (item.textContent ?? '').trim() === semestersCopy.deleteConfirm,
    ) ?? null;
  check(
    '删除学期确认按钮为确认删除',
    semestersCopy.deleteConfirm === '确认删除' && semesterDeleteConfirm !== null,
    semesterDeleteConfirm?.textContent?.trim() ?? '(无)',
  );
  semesterDeleteConfirm?.click();
  await flush(24);
  check('删除后回到引导页', (remounted.container.textContent ?? '').includes('欢迎使用晓刻 DawnTick'), '');

  // 引导页可跳过：用默认值直接建学期进应用
  check(
    '引导页提供跳过入口',
    remounted.container.querySelector('button[aria-label="跳过引导"]') !== null,
    '',
  );
  if (clickByLabel(remounted.container, '跳过引导')) await flush(26);
  check(
    '跳过引导会建默认学期并进入应用',
    (remounted.container.textContent ?? '').includes('我的学期') &&
      !(remounted.container.textContent ?? '').includes('欢迎使用晓刻 DawnTick'),
    (remounted.container.textContent ?? '').slice(0, 60),
  );
  // 空态：学期里还没有课程时给三种开始方式；「有课但这段时间没有」在 navigation.tsx 里核对
  const vacuumEmpty = remounted.container.querySelector<HTMLElement>('[data-role="week-empty"]');
  const vacuumButtons = [...(vacuumEmpty?.querySelectorAll('button') ?? [])].map((item) => (item.textContent ?? '').trim());
  check(
    '还没有课程的空态：依次给出导入课表、手动添加、恢复备份',
    vacuumEmpty?.getAttribute('data-empty-state') === 'vacuum' &&
      (vacuumEmpty.textContent ?? '').includes(weekCopy.firstTitle) &&
      !(vacuumEmpty.textContent ?? '').includes(weekCopy.vacuumTitle) &&
      vacuumButtons.join('/') === '导入课表/手动添加/恢复备份' &&
      !(remounted.container.textContent ?? '').includes('导入页'),
    `空态=${vacuumEmpty?.getAttribute('data-empty-state') ?? '(无)'} 按钮=${vacuumButtons.join('/') || '(无)'}`,
  );

  // 日程页的空态也要给下一步：倒计时卡固定分区，空条目区给「加考试」；时间线空态给「添加待办」
  if (clickByText(remounted.container, '日程')) await flush(20);
  const countdownEntries = remounted.container.querySelector<HTMLElement>('[data-role="countdown-entries"]');
  const countdownBadges = remounted.container.querySelector<HTMLElement>('[data-role="countdown-badges"]');
  check(
    '倒计时卡徽标区与条目区固定分区，空条目区给「加考试」',
    countdownBadges !== null &&
      countdownEntries !== null &&
      (countdownEntries.textContent ?? '').includes(countdownCopy.emptyTitle) &&
      countdownEntries.querySelectorAll('button').length === 1 &&
      (countdownEntries.querySelector('button')?.textContent ?? '').trim() === '加考试',
    `徽标区=${countdownBadges === null ? '无' : '有'} 条目区=${countdownEntries?.textContent?.trim().slice(0, 40) ?? '(无)'}`,
  );
  // 倒计时空态按钮与打开的表单类型一致：点「加考试」后类型按钮必须是考试
  [...(countdownEntries?.querySelectorAll('button') ?? [])][0]?.click();
  await flush(14);
  const countdownExamKind = document.querySelector('[aria-label="待办类型：考试"]');
  check(
    'P1-01 倒计时空态「加考试」打开考试表单',
    countdownExamKind?.getAttribute('aria-pressed') === 'true' &&
      document.querySelector('[aria-label="开考时间"]') !== null,
    `类型选中=${countdownExamKind?.getAttribute('aria-pressed') ?? '(无表单)'}`,
  );
  if (clickByText(document.body, '取消')) await flush(10);
  const timelineEmpty = remounted.container.querySelector<HTMLElement>('[data-role="timeline-empty"]');
  check(
    '日程时间线空态给「添加待办」主行动',
    timelineEmpty !== null &&
      (timelineEmpty.textContent ?? '').includes(timelineCopy.emptyTitle) &&
      timelineEmpty.querySelectorAll('button').length === 1 &&
      (timelineEmpty.querySelector('button')?.textContent ?? '').trim() === '添加待办',
    timelineEmpty?.textContent?.trim().slice(0, 40) ?? '(无空态)',
  );
  if (clickByText(remounted.container, '课表')) await flush(20);

  // 把学期挪到过去：Q6 决定停在学期边界 —— 窗口被夹回最后一周，不再出现「学期外」状态
  const emptyStore = validatedStorage(await openIndexedDbStorage());
  const emptySemester = await activeSemester(emptyStore, USER_ID);
  if (emptySemester !== undefined) {
    await updateSemester(emptyStore, String(emptySemester['id']), { start_date: '2025-01-01' });
  }
  // 直接改库不会推送给应用，也不会让读缓存失效：清掉缓存再点一次「下一屏」触发重载，重载时窗口按新学期的边界重新夹
  resetReadCacheForTests();
  if (clickByLabel(remounted.container, '下一屏')) await flush(40);
  const pastNav = remounted.container.querySelector('[data-role="window-nav"]');
  const pastPrev = remounted.container.querySelector<HTMLButtonElement>('button[aria-label="上一屏"]');
  const pastNext = remounted.container.querySelector<HTMLButtonElement>('button[aria-label="下一屏"]');
  const pastEmpty = remounted.container.querySelector<HTMLElement>('[data-role="week-empty"]');
  check(
    '学期整体过去后窗口停在最后一周（不越过学期边界）',
    pastNav?.getAttribute('data-window-week') === '20' &&
      pastPrev !== null &&
      pastPrev.disabled === false &&
      pastNext !== null &&
      pastNext.disabled === true,
    `起=${pastNav?.getAttribute('data-window-start') ?? '(无)'} 周=${pastNav?.getAttribute('data-window-week') ?? '(无)'} 上一屏=${
      pastPrev?.disabled === true ? '置灰' : '可点'
    } 下一屏=${pastNext?.disabled === true ? '置灰' : '可点'}`,
  );
  check(
    '学期外不再出现「学期外」空态（Q6：不加学期外水印）',
    pastEmpty?.getAttribute('data-empty-state') !== 'outside-semester' &&
      !(remounted.container.textContent ?? '').includes('学期外没有课程'),
    `空态=${pastEmpty?.getAttribute('data-empty-state') ?? '(无)'}`,
  );

  // 恢复学期起始日，再造「只有非本周」：只排第 1 周，翻到后续周次后虚线课卡可见时不得再报「没有课程」
  if (emptySemester !== undefined) {
    await updateSemester(emptyStore, String(emptySemester['id']), {
      start_date: String(emptySemester['start_date']),
    });
    const ghostCourse = await createCourse(emptyStore, {
      semesterId: String(emptySemester['id']),
      name: '只在第一周',
    });
    await createSchedule(emptyStore, {
      courseId: String(ghostCourse['id']),
      dayOfWeek: 1,
      periodStart: 5,
      periodEnd: 6,
      weeks: [1],
    });
  }
  // 直接改库同样不会刷新：清掉缓存，先用「上一屏」触发重载（窗口被夹回第 1 周），再翻到第 2 周看第 1 周的虚线课
  resetReadCacheForTests();
  if (clickByLabel(remounted.container, '上一屏')) await flush(40);
  if (clickByLabel(remounted.container, '下一屏')) await flush(40);
  check(
    '只有非本周课时不再出现「没有课程」空态',
    (remounted.container.textContent ?? '').includes('只在第一周') &&
      remounted.container.querySelector('[data-role="week-empty"]') === null &&
      remounted.container.querySelector('[data-tone="ghost"]') !== null,
    `周=${remounted.container.querySelector('[data-role="window-nav"]')?.getAttribute('data-window-week') ?? '(无)'} 空态=${
      remounted.container.querySelector('[data-role="week-empty"]')?.getAttribute('data-empty-state') ?? '无'
    }`,
  );

  // 删掉这个默认学期，后面的「选校建学期」用例仍从引导页开始
  if (clickByText(remounted.container, '设置')) await flush(16);
  await openSettingsGroup(remounted.container, '学期与课程');
  clickByLabel(remounted.container, '删除学期');
  await flush(10);
  const defaultSemesterDeleteConfirm = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(
    (item) => (item.textContent ?? '').trim() === semestersCopy.deleteConfirm,
  );
  if (defaultSemesterDeleteConfirm !== undefined) {
    defaultSemesterDeleteConfirm.click();
    await flush(24);
  }
  check(
    '删掉默认学期后回到引导页',
    (remounted.container.textContent ?? '').includes('欢迎使用晓刻 DawnTick'),
    '',
  );

  // 引导页导入与设置页对齐：文件接受 JSON / Base64 文本 / 整包 zip，提示同一句话
  const onboardFileInput = remounted.container.querySelector<HTMLInputElement>('input[aria-label="选择备份文件"]');
  const onboardImportText = remounted.container.querySelector<HTMLTextAreaElement>(
    '[data-role="onboarding-import-text"]',
  );
  const onboardFormats =
    remounted.container.querySelector('[data-role="onboarding-import-formats"]')?.textContent?.trim() ?? '';
  check(
    '引导页导入支持整包 zip 且格式提示与设置页一致',
    onboardFileInput !== null &&
      onboardFileInput.accept.includes('.zip') &&
      onboardFileInput.accept.includes('.json') &&
      onboardImportText !== null &&
      onboardFormats === onboardingCopy.importFormats &&
      ['JSON', 'Base64', 'zip'].every((format) => transferCopy.importFormatsHint.includes(format)),
    `accept=${onboardFileInput?.accept ?? '(无)'} 提示=${onboardFormats || '(无)'}`,
  );
  // 粘贴 Base64 走同一套解析：解析成功后先出现覆盖后果，再让用户确认
  if (onboardImportText !== null) {
    setInputValue(
      onboardImportText,
      toBase64Utf8(
        JSON.stringify({ format: 'dawn-tick-backup', version: 1, exportedAt: 0, stores: {}, meta: {} }),
      ),
    );
  }
  await flush(8);
  if (clickByLabel(remounted.container, '从文本导入')) await flush(12);
  check(
    '引导页粘贴 Base64 后提示覆盖后果',
    (remounted.container.textContent ?? '').includes(onboardingCopy.overwriteWarning) &&
      remounted.container.querySelector('button[aria-label="确认导入"]') !== null,
    (remounted.container.textContent ?? '').slice(-120),
  );
  // 取消解析结果，后面的选校建学期用例仍从干净引导页开始
  if (clickByLabel(remounted.container, '取消导入')) await flush(8);

  // 外部链接确认弹窗在引导页也要能弹出（曾经没挂，点了没反应）
  // —— 首次引导：先选学校，创建学期时即按该校作息排好节次 ——
  const onboardScroll = remounted.container.querySelector<HTMLElement>('[data-role="onboarding-scroll"]');
  const onboardAdvanced = remounted.container.querySelector<HTMLDetailsElement>('[data-role="onboarding-advanced"]');
  check(
    '引导页自身可滚动，学校选择收进默认收起的高级设置',
    onboardScroll !== null &&
      (onboardScroll.className ?? '').includes('overflow-y-auto') &&
      onboardAdvanced !== null &&
      onboardAdvanced.open === false &&
      (onboardAdvanced.querySelector('summary')?.textContent ?? '').includes('高级设置'),
    `scroll=${(onboardScroll?.className ?? '?').slice(0, 40)} open=${onboardAdvanced?.open ?? '?'}`,
  );
  // 选校改成弹窗：点「选择学校」后列表在弹窗里，选中即关闭
  const schoolOpened = clickByLabel(remounted.container, '选择学校');
  await flush(12);
  const onboardSearch = document.querySelector<HTMLInputElement>('input[aria-label="搜索学校"]');
  check(
    '引导页用弹窗选校',
    schoolOpened && onboardSearch !== null && onboardAdvanced !== null,
    '',
  );
  if (onboardSearch !== null) setInputValue(onboardSearch, '苏州');
  await flush(26);
  const onboardRows = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>('[data-role="school-row"]'),
  ];
  // 选校弹窗里的「请求适配」是外部链接（<a data-role="request-school">）：引导页也挂了确认弹窗
  const onboardRequestLink = [...document.querySelectorAll<HTMLElement>('[data-role="request-school"]')].find(
    (item) => (item.getAttribute('aria-label') ?? '').includes('苏州科技大学'),
  );
  onboardRequestLink?.click();
  await flush(12);
  const externalUrl = document.querySelector<HTMLInputElement>('[data-role="external-link-url"]');
  check(
    '引导页的外部链接确认弹窗能弹出',
    onboardRequestLink !== undefined && externalUrl !== null,
    `学校行 ${onboardRows().length} 条；确认框=${externalUrl === null ? '无' : '有'}`,
  );
  // 关掉确认框时只点它自己的「取消」：选校弹窗里也有一个「取消」，按文本取会点错
  const confirmBody = externalUrl?.closest('[data-role="dialog-body"]');
  const confirmCancel = [...(confirmBody?.querySelectorAll('button') ?? [])].find(
    (item) => (item.textContent ?? '').trim() === '取消',
  );
  confirmCancel?.click();
  await flush(10);
  const onboardRow = onboardRows().find((item) => (item.textContent ?? '').includes('苏州科技大学'));
  onboardRow?.click();
  await flush(12);
  check(
    '引导页选校后给出已选提示',
    (remounted.container.querySelector('[data-role="onboarding-school-picked"]')?.textContent ?? '').includes(
      '苏州科技大学',
    ),
    remounted.container.querySelector('[data-role="onboarding-school-picked"]')?.textContent?.trim() ?? '(无)',
  );
  if (clickByText(remounted.container, '创建并开始')) await flush(30);
  if (clickByText(remounted.container, '设置')) await flush(16);
  await openSettingsGroup(remounted.container, '作息与选校');
  const onboardClock = (period: number, field: '开始' | '结束'): string =>
    remounted.container.querySelector<HTMLInputElement>(`input[aria-label="第 ${period} 节${field}时间"]`)?.value ?? '';
  check(
    '引导页所选学校在创建学期时套用为该校作息',
    startInputs(remounted.container).length === 14 &&
      onboardClock(3, '开始') === '09:55' &&
      onboardClock(3, '结束') === '10:40',
    `共 ${startInputs(remounted.container).length} 节，第 3 节 ${onboardClock(3, '开始') || '?'}–${onboardClock(3, '结束') || '?'}`,
  );

  remounted.root.unmount();

  // —— 悬浮窗外壳：整窗作为拖动区（deep），关闭按钮自身仍是可点元素 ——
  let hidden = 0;
  let opened = 0;
  const mini = mount(
    <MiniShell
      variant="bar"
      onHide={() => {
        hidden += 1;
      }}
      onOpen={() => {
        opened += 1;
      }}
    >
      <div className="mini-title">高等数学</div>
      <div className="mini-row">
        <span className="mini-count">09:55</span>
      </div>
    </MiniShell>,
  );
  await flush(4);
  const miniRoot = mini.container.querySelector('main.mini');
  check(
    '悬浮窗整窗为拖动区',
    miniRoot?.getAttribute('data-tauri-drag-region') === 'deep' &&
      mini.container.querySelector('.mini-title')?.getAttribute('data-tauri-drag-region') === null,
    `拖动区=${miniRoot?.getAttribute('data-tauri-drag-region') ?? '(无)'}`,
  );
  check(
    '悬浮窗默认背景挂浅色类名',
    miniRoot?.classList.contains('mini-bg-light') === true &&
      miniRoot.getAttribute('data-background') === 'light',
    `${miniRoot?.className ?? '(无)'}`,
  );
  const miniDark = mount(
    <MiniShell variant="today" background="dark" onHide={() => {}}>
      <div className="mini-empty">暂无课程</div>
    </MiniShell>,
  );
  await flush(2);
  const miniDarkRoot = miniDark.container.querySelector('main.mini');
  check(
    '悬浮窗背景设置映射为 mini-bg-* 类名',
    miniDarkRoot?.classList.contains('mini-bg-dark') === true &&
      miniDarkRoot.getAttribute('data-background') === 'dark' &&
      miniDarkRoot.classList.contains('mini-today'),
    `${miniDarkRoot?.className ?? '(无)'}`,
  );
  miniDark.root.unmount();
  const miniOpen = mini.container.querySelector<HTMLElement>('button.mini-open');
  check(
    '悬浮窗标题栏有「打开」且不占用拖动区',
    miniOpen !== null && miniOpen.tagName === 'BUTTON' && miniOpen.getAttribute('data-tauri-drag-region') === null,
    miniOpen?.textContent?.trim() ?? '(无按钮)',
  );
  miniOpen?.click();
  await flush(4);
  check('悬浮窗「打开」打开主窗口', opened === 1, `打开 ${opened} 次`);
  miniRoot?.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  await flush(4);
  check('悬浮窗双击整窗打开主窗口', opened === 2, `打开 ${opened} 次`);
  const miniClose = mini.container.querySelector<HTMLElement>('button.mini-close');
  check(
    '悬浮窗关闭按钮仍是可点击元素',
    miniClose !== null && miniClose.tagName === 'BUTTON' && miniClose.getAttribute('data-tauri-drag-region') === null,
    miniClose?.tagName ?? '(无按钮)',
  );
  miniClose?.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  await flush(4);
  check('双击关闭按钮不会打开主窗口', opened === 2, `打开 ${opened} 次`);
  miniClose?.click();
  await flush(4);
  check('悬浮窗关闭按钮触发隐藏', hidden === 1, `隐藏 ${hidden} 次`);
  mini.root.unmount();

  // —— 考试倒计时样式：用桩数据断言悬浮窗正文（最近一场 + 共 N 场 / 无考试空态） ——
  const examNow = Date.parse('2026-10-18T18:30:00+08:00');
  const examStub = [
    { title: '大学英语四级', on_date: '2026-10-25', start_at: Date.parse('2026-10-25T09:00:00+08:00') },
    { title: '高等数学期末', on_date: '2026-10-21', start_at: Date.parse('2026-10-21T09:00:00+08:00') },
    { title: '已过期考试', on_date: '2026-10-01', start_at: Date.parse('2026-10-01T09:00:00+08:00') },
  ];
  const examMini = mount(
    <MiniShell variant="exam" background="light" label="考试倒计时" onHide={() => {}}>
      <ExamWidgetBody exams={examStub} now={examNow} timeZone="Asia/Shanghai" />
    </MiniShell>,
  );
  await flush(4);
  const examRoot = examMini.container.querySelector('main.mini');
  const examTitle =
    examMini.container.querySelector('[data-role="mini-exam-title"]')?.textContent?.trim() ?? '';
  const examCountdown =
    examMini.container.querySelector('[data-role="mini-exam-countdown"]')?.textContent?.trim() ?? '';
  const examMeta =
    examMini.container.querySelector('[data-role="mini-exam-meta"]')?.textContent?.trim() ?? '';
  check(
    '考试倒计时悬浮窗显示最近一场与总场数',
    examRoot?.className.includes('mini-exam') === true &&
      examTitle === '高等数学期末' &&
      examCountdown === '还有 3 天' &&
      examMeta.includes('10/21') &&
      examMeta.includes('共 2 场'),
    `标题=${examTitle || '(无)'} / ${examCountdown || '(无)'} / ${examMeta || '(无)'}`,
  );
  examMini.root.unmount();

  const examEmpty = mount(
    <MiniShell variant="exam" background="light" onHide={() => {}}>
      <ExamWidgetBody exams={[]} now={examNow} timeZone="Asia/Shanghai" />
    </MiniShell>,
  );
  await flush(4);
  const examEmptyText =
    examEmpty.container.querySelector('[data-role="mini-exam-empty"]')?.textContent?.trim() ?? '';
  check('考试倒计时悬浮窗无考试时空态', examEmptyText === '暂无考试', examEmptyText || '(无)');
  examEmpty.root.unmount();

  const examStore = validatedStorage(await openIndexedDbStorage());
  const examSaved = await writeSettings(examStore, { widgetVariant: 'exam' });
  check(
    '考试倒计时样式可切换并落库',
    examSaved.widgetVariant === 'exam',
    examSaved.widgetVariant,
  );
  // 还原，避免影响同一份库上后续的断言
  await writeSettings(examStore, { widgetVariant: 'bar' });

  // —— 日志时间戳：与原生 startup.log 同一口径（本地时间 + 偏移，毫秒） ——
  const sampleTime = formatLogTimestamp(Date.UTC(2026, 9, 13, 10, 1, 34, 123));
  check(
    '日志时间戳带本地时间与偏移',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} [+-]\d{2}:\d{2}$/.test(sampleTime),
    sampleTime,
  );

  // —— 悬浮窗：明日课程预告（复用「空日程提示明日预告」设置） ——
  const nowMs = Date.now();
  check(
    '悬浮窗当天没课时切到明日课程预告',
    shouldShowTomorrow({ enabled: true, todayEnds: [], tomorrowCount: 2, now: nowMs }) === true &&
      shouldShowTomorrow({ enabled: true, todayEnds: [nowMs - 60_000], tomorrowCount: 2, now: nowMs }) === true &&
      shouldShowTomorrow({ enabled: false, todayEnds: [], tomorrowCount: 2, now: nowMs }) === false &&
      shouldShowTomorrow({ enabled: true, todayEnds: [nowMs + 60_000], tomorrowCount: 2, now: nowMs }) === false &&
      shouldShowTomorrow({ enabled: true, todayEnds: [], tomorrowCount: 0, now: nowMs }) === false,
    '没课/课上完且开启→预告；关闭或还有课或明天没课→不预告',
  );
  check(
    '明日预告最多列四节',
    tomorrowPreviewLessons([1, 2, 3, 4, 5, 6]).length === 4,
    `共 ${tomorrowPreviewLessons([1, 2, 3, 4, 5, 6]).length} 节`,
  );

  // P0-05：独立挂一个 App，完整走一遍导入，验证步骤标签与「完成」收起导入区
  {
    const importApp = mount(<App />);
    await flush(12);
    clickByText(importApp.container, '设置');
    await flush(12);
    await openSettingsGroup(importApp.container, '学期与课程');
    const importSummary = importApp.container.querySelector<HTMLElement>('[aria-label="导入课表"]');
    importSummary?.click();
    await flush(10);
    const importStepText = importApp.container.querySelector('[aria-label="导入步骤"]')?.textContent ?? '';
    check(
      '导入步骤第 4 步叫完成',
      importStepText.includes('选择方式') &&
        importStepText.includes('获取课表') &&
        importStepText.includes('预览') &&
        importStepText.includes('完成') &&
        !importStepText.includes('确认'),
      importStepText,
    );
    const compactStepBefore =
      importApp.container.querySelector('[data-role="step-compact"]')?.textContent?.trim() ?? '';
    check(
      '窄屏步骤收成「第 1/4 步 · 选择方式」',
      compactStepBefore.includes('第 1/4 步') && compactStepBefore.includes('选择方式'),
      compactStepBefore,
    );
    const channelCards = [...importApp.container.querySelectorAll<HTMLElement>('[data-role="channel-card"]')];
    check(
      '导入入口列清三个渠道',
      channelCards.length === 3 &&
        ['paste', 'window', 'manual'].every((id) =>
          channelCards.some((card) => card.getAttribute('data-channel') === id),
        ) &&
        channelCards.every(
          (card) => (card.textContent ?? '').includes('适用：') && (card.textContent ?? '').includes('产出：'),
        ),
      channelCards.map((card) => card.getAttribute('data-channel') ?? '?').join(' / '),
    );
    if (clickByTextStart(importApp.container, '粘贴文本')) await flush(10);
    const compactStepAfter =
      importApp.container.querySelector('[data-role="step-compact"]')?.textContent?.trim() ?? '';
    check(
      '窄屏步骤在第二屏显示「第 2/4 步 · 获取课表」',
      compactStepAfter.includes('第 2/4 步') && compactStepAfter.includes('获取课表'),
      compactStepAfter,
    );
    const pasteTabs = importApp.container.querySelector('[data-role="paste-source-tabs"]');
    check(
      '粘贴渠道内分「粘贴网页课表 / 选择文件」两种取材',
      pasteTabs !== null &&
        (pasteTabs.textContent ?? '').includes('粘贴网页课表') &&
        (pasteTabs.textContent ?? '').includes('选择文件'),
      '',
    );
    if (clickByText(importApp.container, '选择文件')) await flush(8);
    const fileBox = importApp.container.querySelector<HTMLInputElement>('input[aria-label="选择课表文件"]');
    check(
      '文件取材接受 CSV / Excel / ICS',
      fileBox !== null &&
        fileBox.accept.includes('.csv') &&
        fileBox.accept.includes('.xlsx') &&
        fileBox.accept.includes('.ics'),
      fileBox?.accept ?? '(无)',
    );
    const imageTabOpened = clickByText(importApp.container, importImageCopy.tab);
    if (imageTabOpened) await flush(8);
    const imageInput = importApp.container.querySelector<HTMLInputElement>('[data-role="import-image-file"]');
    if (imageInput !== null) {
      Object.defineProperty(imageInput, 'files', {
        value: [new window.File(['课程'], '课表.txt', { type: 'text/plain' })],
        configurable: true,
      });
      imageInput.dispatchEvent(new window.Event('change', { bubbles: true }));
      await flush(6);
    }
    const imageError = importApp.container.querySelector('[data-role="import-image-error"]')?.textContent?.trim() ?? '';
    check(
      featureVisible('ai') ? '截图识别页签：选了非图片文件就地报错，不出现预览与识别按钮' : 'AI 隐藏的渠道不出现截图识别页签',
      featureVisible('ai')
        ? imageInput !== null &&
            imageError.includes(importImageCopy.notImage) &&
            imageError.includes(importImageCopy.readNext) &&
            importApp.container.querySelector('[data-role="import-image-preview"], [data-role="import-image-recognize"]') === null
        : !imageTabOpened,
      `页签=${imageTabOpened} 报错=${imageError || '(无)'}`,
    );
    if (clickByText(importApp.container, '粘贴网页课表')) await flush(8);
    const importPaste = importApp.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="粘贴课表页面内容"]',
    );
    const importAiButton = importApp.container.querySelector<HTMLButtonElement>('[data-role="import-ai"]');
    check(
      featureVisible('ai') ? '粘贴步骤出现「用 AI 识别」，未粘贴时禁用' : 'AI 隐藏的渠道粘贴步骤不出现「用 AI 识别」',
      featureVisible('ai')
        ? importAiButton !== null && (importAiButton.textContent ?? '').includes('用 AI 识别') && importAiButton.disabled
        : importAiButton === null,
      importAiButton === null ? '(无按钮)' : `disabled=${importAiButton.disabled}`,
    );

    // P2-02：识别失败就地给出手动映射入口，点了会展开并把焦点放到表头行
    if (importPaste instanceof window.HTMLTextAreaElement) {
      setInputValue(
        importPaste,
        '<html><body><p>没有可识别的课表</p><table>' +
          '<tr><th>学号</th><th>姓名</th></tr><tr><td>2026001</td><td>张三</td></tr>' +
          '</table></body></html>',
      );
      await flush(6);
      if (clickByText(importApp.container, '识别并预览')) await flush(22);
    }
    const failureBlock = importApp.container.querySelector('[data-role="import-recognize-error"]');
    const manualButton = [
      ...(failureBlock?.querySelectorAll<HTMLButtonElement>('button') ?? []),
    ].find((item) => (item.textContent ?? '').trim() === '改用手动指定表格');
    check(
      '识别失败就地出现手动指定表格入口',
      failureBlock !== null &&
        (failureBlock.textContent ?? '').includes('识别失败') &&
        manualButton !== undefined,
      failureBlock?.textContent?.trim() ?? '(无)',
    );

    // 识别诊断：失败时默认展开，摘要给出表格数与疑似课表数
    const diagToggle = importApp.container.querySelector<HTMLElement>(
      '[data-role="import-diagnostics-toggle"]',
    );
    const diagMetric = (key: string): string =>
      importApp.container.querySelector(`[data-role="import-diagnostics-summary"] [data-metric="${key}"]`)
        ?.textContent?.trim() ?? '(无)';
    check(
      '识别失败默认展开「查看识别诊断」',
      diagToggle !== null &&
        (diagToggle.textContent ?? '').includes('查看识别诊断') &&
        diagToggle.getAttribute('aria-expanded') === 'true' &&
        diagMetric('tables') === '1' &&
        diagMetric('kbTables') === '0',
      `表格数=${diagMetric('tables')} 疑似课表=${diagMetric('kbTables')} 展开=${diagToggle?.getAttribute('aria-expanded') ?? '(无)'}`,
    );

    const diagClipboard: string[] = [];
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          diagClipboard.push(value);
        },
      },
    });
    if (clickByText(importApp.container, '复制诊断信息')) await flush(8);
    const copiedDiagnostics = diagClipboard[0] ?? '';
    check(
      '复制诊断信息写入剪贴板（含版本、来源与样例行）',
      copiedDiagnostics.includes('DawnTick 导入识别诊断') &&
        copiedDiagnostics.includes('应用版本：') &&
        copiedDiagnostics.includes('导入来源：粘贴网页课表') &&
        copiedDiagnostics.includes('页面诊断 JSON') &&
        copiedDiagnostics.includes('表格数：1') &&
        copiedDiagnostics.includes('前 3 行样例') &&
        !copiedDiagnostics.includes('?'),
      copiedDiagnostics.slice(0, 60),
    );

    manualButton?.click();
    await flush(10);
    const mappingSheet = document.querySelector('[data-role="manual-mapping"]');
    const headerRowBox = mappingSheet?.querySelector<HTMLInputElement>('input[aria-label="表头行"]');
    check(
      '识别失败打开手动映射抽屉并聚焦表头行',
      mappingSheet !== null &&
        mappingSheet.getAttribute('data-container') === 'sheet' &&
        headerRowBox !== null &&
        document.activeElement === headerRowBox,
      `sheet=${mappingSheet === null ? '无' : '有'} focus=${
        document.activeElement instanceof window.HTMLInputElement
          ? document.activeElement.getAttribute('aria-label')
          : '(非输入框)'
      }`,
    );
    if (clickByLabel(document.body, '关闭手动映射')) await flush(8);

    if (importPaste instanceof window.HTMLTextAreaElement) {
      setInputValue(importPaste, PAGE_SAMPLE);
      await flush(6);
      if (clickByText(importApp.container, '识别并预览')) await flush(22);
    }

    // 识别成功：诊断入口收在取材步骤底部，回到第 2 步时才展开
    if (clickContentBack(importApp.container)) await flush(12);
    const successToggle = importApp.container.querySelector<HTMLElement>(
      '[data-role="import-diagnostics-toggle"]',
    );
    const successSummary = importApp.container.querySelector('[data-role="import-diagnostics-summary"]');
    check(
      '识别成功后诊断入口在取材步骤底部折叠',
      successToggle !== null &&
        successToggle.getAttribute('aria-expanded') === 'false' &&
        (successSummary === null || successSummary.closest('[hidden]') !== null),
      `展开=${successToggle?.getAttribute('aria-expanded') ?? '(无)'}`,
    );
    if (clickByText(importApp.container, '识别并预览')) await flush(22);
    // P2-02：预览支持全选 / 清空 / 反选
    const preview = importApp.container.querySelector('[data-role="import-preview"]');
    const previewBoxes = (): HTMLInputElement[] => [
      // 排除 P2-16 的「只看冲突项」开关：这里数的是行勾选框
      ...(preview?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:not([data-role])') ?? []),
    ];
    const previewText = (): string => preview?.textContent ?? '';
    const confirmButton = (): HTMLButtonElement | undefined =>
      [...importApp.container.querySelectorAll('button')].find((item) =>
        /^导入( \d+ 条)?$/u.test((item.textContent ?? '').trim()),
      );
    const confirmTexts: string[] = [];
    const noteConfirm = (): void => {
      const button = confirmButton();
      confirmTexts.push(`${(button?.textContent ?? '(无)').trim()}${button?.disabled === true ? '/禁用' : ''}`);
    };
    noteConfirm();
    let batchOk =
      preview !== null && previewBoxes().length > 0 && previewBoxes().every((box) => box.checked);
    const batchBar = preview?.querySelector<HTMLElement>('[data-role="import-batch"]');
    if (batchBar !== null && batchBar !== undefined) {
      clickByText(batchBar, '清空');
      await flush(8);
      batchOk =
        batchOk &&
        previewBoxes().every((box) => !box.checked) &&
        previewText().includes('已选 0 条');
      noteConfirm();
      clickByText(batchBar, '全选');
      await flush(8);
      noteConfirm();
      batchOk =
        batchOk &&
        previewBoxes().length > 0 &&
        previewBoxes().every((box) => box.checked) &&
        previewText().includes(`已选 ${previewBoxes().length} 条`);
      clickByText(batchBar, '反选');
      await flush(8);
      batchOk =
        batchOk &&
        previewBoxes().every((box) => !box.checked) &&
        previewText().includes('已选 0 条');
      clickByText(batchBar, '全选');
      await flush(8);
    }
    check(
      '预览支持全选 / 清空 / 反选',
      batchOk,
      `勾选=${previewBoxes().filter((box) => box.checked).length}/${previewBoxes().length} ${previewText().slice(0, 24)}`,
    );
    const allSelected = `导入 ${previewBoxes().length} 条`;
    check(
      '导入按钮的条数随勾选变化，一条没选时禁用',
      confirmTexts.join('|') === [allSelected, '导入/禁用', allSelected].join('|'),
      confirmTexts.join(' → '),
    );
    const previewRows = [
      ...(preview?.querySelectorAll<HTMLElement>('[data-role="import-row"], [data-role="import-conflict-row"]') ??
        []),
    ];
    check(
      '预览改为卡片行（窄屏不再横向挤表格）',
      preview !== null && preview.querySelector('table') === null && previewRows.length > 0,
      `行 ${previewRows.length} / 表格 ${preview?.querySelectorAll('table').length ?? 0}`,
    );

    if (clickByText(importApp.container, `导入 ${previewBoxes().length} 条`)) await flush(30);
    const importFinished = (importApp.container.textContent ?? '').includes('导入完成');
    if (clickByText(importApp.container, '完成')) await flush(12);
    const importDetails = importApp.container.querySelector<HTMLDetailsElement>('[data-role="course-import"]');
    check(
      '点完成后导入区收起',
      importFinished && importDetails !== null && importDetails.open === false,
      `完成页=${importFinished} / open=${importDetails?.open ?? '(无)'}`,
    );
    importApp.root.unmount();
  }

  // P2-16：导入预览「只看冲突项」——冲突行标注、筛选隐藏非冲突行、无冲突时给空提示
  {
    const conflictApp = mount(<App />);
    await flush(12);
    clickByText(conflictApp.container, '设置');
    await flush(12);
    await openSettingsGroup(conflictApp.container, '学期与课程');
    conflictApp.container.querySelector<HTMLElement>('[aria-label="导入课表"]')?.click();
    await flush(10);
    if (clickByTextStart(conflictApp.container, '粘贴文本')) await flush(10);

    const previewBox = (): HTMLElement | null =>
      conflictApp.container.querySelector('[data-role="import-preview"]');
    const conflictRows = (): HTMLElement[] => [
      ...(previewBox()?.querySelectorAll<HTMLElement>('[data-role="import-conflict-row"]') ?? []),
    ];
    const plainRows = (): HTMLElement[] => [
      ...(previewBox()?.querySelectorAll<HTMLElement>('[data-role="import-row"]') ?? []),
    ];
    const rowCheckboxes = (): HTMLInputElement[] => [
      ...(previewBox()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:not([data-role])') ?? []),
    ];
    const previewText = (): string => previewBox()?.textContent ?? '';
    const filterBox = (): HTMLInputElement | null =>
      previewBox()?.querySelector<HTMLInputElement>('input[data-role="import-conflict-only"]') ?? null;

    const paste = conflictApp.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="粘贴课表页面内容"]',
    );
    if (paste instanceof window.HTMLTextAreaElement) {
      setInputValue(paste, PAGE_MIXED_DUPLICATE_SAMPLE);
      await flush(6);
      if (clickByText(conflictApp.container, '识别并预览')) await flush(10);
    }

    const marked = await waitFor(
      () =>
        conflictRows().length === 2 &&
        plainRows().length === 1 &&
        previewText().includes('其中 2 条重复'),
    );
    check(
      '预览标出重复条目',
      marked &&
        conflictRows().every((row) => (row.textContent ?? '').includes('重复，将被跳过')) &&
        plainRows().every((row) => !(row.textContent ?? '').includes('重复，将被跳过')),
      `${conflictRows().length} 条重复 / ${plainRows().length} 条非重复`,
    );

    const filter = filterBox();
    filter?.click();
    await flush(6);
    const visibleRows = [
      ...(previewBox()?.querySelectorAll<HTMLElement>(
        '[data-role="import-row"], [data-role="import-conflict-row"]',
      ) ?? []),
    ];
    check(
      '只看冲突项：冲突行可见，非冲突行隐藏',
      filter !== null &&
        filter.checked &&
        visibleRows.length === 2 &&
        visibleRows.every((row) => row.getAttribute('data-role') === 'import-conflict-row') &&
        !previewText().includes('无冲突新增课程') &&
        previewText().includes('批量选择只作用于可见行'),
      `可见 ${visibleRows.length} 行 / ${conflictRows().length} 条冲突`,
    );

    // 筛选态下批选只作用于可见行：隐藏行（那条新排课）的勾选状态保持不动
    const batchBar = previewBox()?.querySelector<HTMLElement>('[data-role="import-batch"]');
    let batchOk = batchBar !== null && batchBar !== undefined;
    if (batchBar !== null && batchBar !== undefined) {
      clickByText(batchBar, '清空');
      await flush(6);
      batchOk =
        batchOk &&
        rowCheckboxes().every((box) => !box.checked) &&
        previewText().includes('已选 1 条');
      clickByText(batchBar, '全选');
      await flush(6);
      batchOk =
        batchOk &&
        rowCheckboxes().length === 2 &&
        rowCheckboxes().every((box) => box.checked) &&
        previewText().includes('已选 3 条');
      clickByText(batchBar, '反选');
      await flush(6);
      batchOk =
        batchOk &&
        rowCheckboxes().every((box) => !box.checked) &&
        previewText().includes('已选 1 条');
    }
    check(
      '筛选态下批选只作用于可见行',
      batchOk,
      `${rowCheckboxes().filter((box) => box.checked).length}/${rowCheckboxes().length} 已勾选 ${previewText().slice(0, 30)}`,
    );

    // 没有冲突项：筛选打开后列表为空，并给一句提示
    if (clickContentBack(conflictApp.container)) await flush(8);
    const pasteAgain = conflictApp.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="粘贴课表页面内容"]',
    );
    if (pasteAgain instanceof window.HTMLTextAreaElement) {
      setInputValue(pasteAgain, PAGE_NO_DUPLICATE_SAMPLE);
      await flush(6);
      if (clickByText(conflictApp.container, '识别并预览')) await flush(10);
    }
    const ready = await waitFor(() => {
      const box = filterBox();
      return box !== null && !box.disabled && previewText().includes('解析到 1 条排课');
    });
    filterBox()?.click();
    await flush(6);
    const emptyHint = previewBox()?.querySelector('[data-role="import-no-conflict"]');
    check(
      '没有冲突项时提示出现',
      ready &&
        filterBox()?.checked === true &&
        (previewBox()?.querySelectorAll('[data-role="import-row"], [data-role="import-conflict-row"]').length ??
          -1) === 0 &&
        emptyHint != null &&
        (emptyHint.textContent ?? '').includes('没有冲突项'),
      `提示=${emptyHint?.textContent?.trim() ?? '(无)'} 行=${
        previewBox()?.querySelectorAll('[data-role="import-row"], [data-role="import-conflict-row"]').length ?? -1
      }`,
    );
    conflictApp.root.unmount();
  }

  // P0-01：条目删除入口（详情页删除 → 确认 → 时间线消失）
  {
    // 前面的用例删过学期，这里先补一条今天的待办供删除使用
    const todoStorage = validatedStorage(await openIndexedDbStorage());
    const semesterRows = await todoStorage.collection<Record<string, unknown>>('semesters').getAll();
    const smokeUserId = String(semesterRows[0]?.['user_id'] ?? 'u1');
    const activeSemesterRow = (await activeSemester(todoStorage, smokeUserId)) ?? semesterRows[0];
    if (activeSemesterRow !== undefined) {
      await createEvent(todoStorage, {
        userId: String(activeSemesterRow['user_id']),
        semesterId: String(activeSemesterRow['id']),
        type: 'todo',
        title: '删除入口验证',
        onDate: new Date().toISOString().slice(0, 10),
      });
    }
    const todoApp = mount(<App />);
    await flush(12);
    const scheduleTab = [...todoApp.container.querySelectorAll<HTMLElement>('[data-role="bottom-nav"] button')]
      .find((node) => (node.textContent ?? '').trim() === '日程');
    scheduleTab?.click();
    await flush(12);
    let firstEvent = todoApp.container.querySelector<HTMLElement>('[data-role="timeline-event"]');
    for (let step = 0; step < 4 && firstEvent === null; step += 1) {
      todoApp.container.querySelector<HTMLElement>('[aria-label="后一天"]')?.click();
      await flush(10);
      firstEvent = todoApp.container.querySelector<HTMLElement>('[data-role="timeline-event"]');
    }
    for (let step = 0; step < 6 && firstEvent === null; step += 1) {
      todoApp.container.querySelector<HTMLElement>('[aria-label="前一天"]')?.click();
      await flush(10);
      firstEvent = todoApp.container.querySelector<HTMLElement>('[data-role="timeline-event"]');
    }
    const eventLabel = firstEvent?.getAttribute('aria-label') ?? '';
    const eventTitle = eventLabel.replace('编辑日程：', '');
    check(
      '时间线行可进入条目详情',
      firstEvent !== null && eventTitle.length > 0,
      eventLabel,
    );
    firstEvent?.click();
    await flush(8);
    const deleteEntry = document.querySelector<HTMLElement>('[aria-label^="删除条目 "]');
    check(
      '条目详情提供删除入口',
      deleteEntry !== null,
      deleteEntry?.getAttribute('aria-label') ?? '(无)',
    );
    deleteEntry?.click();
    await flush(8);
    check('删除条目前先弹确认', (document.body.textContent ?? '').includes('将删除'), '');
    if (clickByText(document.body, '取消')) await flush(8);
    check(
      '取消删除后条目仍在',
      [...todoApp.container.querySelectorAll('[data-role="timeline-event"]')].some((node) =>
        (node.getAttribute('aria-label') ?? '').includes(eventTitle),
      ),
      '',
    );
    firstEvent?.click();
    await flush(8);
    const deleteAgain = document.querySelector<HTMLElement>('[aria-label^="删除条目 "]');
    deleteAgain?.click();
    await flush(8);
    if (clickByText(document.body, '确认删除')) await flush(20);
    check(
      '确认删除后条目从时间线消失',
      ![...(todoApp.container.querySelectorAll('[data-role="timeline-event"]'))].some((node) =>
        (node.getAttribute('aria-label') ?? '').includes(eventTitle),
      ),
      '',
    );
    // 点提示里的「撤销」条目回到时间线；随后再删一次，后面的用例仍从已删除的状态开始
    const deletedRow = (): HTMLElement | undefined =>
      [...todoApp.container.querySelectorAll<HTMLElement>('[data-role="timeline-event"]')].find((node) =>
        (node.getAttribute('aria-label') ?? '').includes(eventTitle),
      );
    const deletedToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
      (item.textContent ?? '').includes(`已删除「${eventTitle}」`),
    );
    const undone = deletedToast !== undefined && clickByText(deletedToast, '撤销');
    const restored = await waitFor(() => deletedRow() !== undefined);
    check('点「撤销」后条目回到时间线', undone && restored, `按钮=${undone} 恢复=${restored}`);
    deletedRow()?.click();
    await flush(8);
    document.querySelector<HTMLElement>('[aria-label^="删除条目 "]')?.click();
    await flush(8);
    if (clickByText(document.body, '确认删除')) await flush(20);
    check('撤销后可以再次删除', deletedRow() === undefined, '');
    toast.dismiss();
    todoApp.root.unmount();
  }

  /** 恢复入口的「打开日志」：弹诊断日志弹窗（可看可复制），非安卓不给「分享」；断言后关掉弹窗 */
  const checkRecoveryLogDialog = async (name: string, scope: HTMLElement | null): Promise<void> => {
    const clicked = scope !== null && clickByText(scope, '打开日志');
    const opened = clicked && (await waitFor(() => document.querySelector('[data-role="diagnostics-log-dialog"]') !== null, 20));
    const dialog = document.querySelector<HTMLElement>('[data-role="diagnostics-log-dialog"]');
    check(
      name,
      opened &&
        dialog !== null &&
        dialog.querySelector('[data-role="diagnostics-log-copy"]') !== null &&
        dialog.querySelector('[data-role="diagnostics-log-text"]') !== null &&
        dialog.querySelector('[data-role="diagnostics-log-share"]') === null,
      !clicked ? '(没找到「打开日志」)' : dialog === null ? '(未打开弹窗)' : (dialog.textContent ?? '').trim().slice(0, 60),
    );
    if (dialog !== null && clickByText(dialog, '关闭')) await flush(8);
  };

  // 首次使用就回退（库里没有学期）：不给建学期表单，改给原因与重试/打开日志
  {
    // 独立的空库，不动后面用例依赖的默认库
    setStorageOpenerForTests(async () =>
      markStorageFallback(
        validatedStorage(await openIndexedDbStorage('dawn-tick-smoke-fallback-empty')),
        'smoke 模拟首次使用时原生库打不开',
      ),
    );
    const firstRunApp = mount(<App />);
    await flush(20);
    const firstRun = firstRunApp.container.querySelector('[data-role="storage-fallback-first-run"]');
    const firstRunButtons = [...(firstRun?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      '回退且无学期：显示「数据库没能打开」页，含原因与重试/打开日志两个按钮',
      firstRun !== null &&
        (firstRun.querySelector('h1')?.textContent ?? '') === appRecoveryCopy.fallbackFirstRun.title &&
        (firstRun.textContent ?? '').includes(appRecoveryCopy.fallbackFirstRun.body) &&
        (firstRun.textContent ?? '').includes(appRecoveryCopy.fallbackFirstRun.next) &&
        firstRunButtons.join('|') === '重试|打开日志',
      firstRun?.textContent?.trim().slice(0, 80) ?? '(无回退首屏)',
    );
    check(
      '回退且无学期：不渲染建学期表单，也不叠警告条',
      firstRunApp.container.querySelector('[data-role="onboarding-scroll"]') === null &&
        firstRunApp.container.querySelector('[data-role="storage-fallback-banner"]') === null &&
        !(firstRunApp.container.textContent ?? '').includes(onboardingCopy.importFormats),
      (firstRunApp.container.textContent ?? '').slice(0, 80),
    );
    await checkRecoveryLogDialog(
      '回退且无学期：「打开日志」弹出诊断日志弹窗（可复制，非安卓无分享）',
      firstRun instanceof window.HTMLElement ? firstRun : null,
    );
    firstRunApp.root.unmount();
    setStorageOpenerForTests(null);
  }

  // P1-07：原生库失败 → 回退可见、设置页标「临时回退」、写入口只读拦截
  {
    // 回退也要有数据可看：前面的用例可能删过学期，这里补一个最小学期
    const fallbackSeed = validatedStorage(await openIndexedDbStorage());
    const existingSemesters = await fallbackSeed
      .collection<Record<string, unknown>>('semesters')
      .getAll();
    if (existingSemesters.length === 0) {
      await createSemester(fallbackSeed, {
        userId: USER_ID,
        name: '回退冒烟学期',
        startDate: todayText,
        totalWeeks: 20,
        timeZone: 'Asia/Shanghai',
      });
      await writeSettings(fallbackSeed, { viewDays: 7 });
    }
    setStorageOpenerForTests(async () =>
      markStorageFallback(
        validatedStorage(await openIndexedDbStorage()),
        'smoke 模拟原生库打不开',
      ),
    );
    const fallbackApp = mount(<App />);
    await flush(20);
    const banner = fallbackApp.container.querySelector('[data-role="storage-fallback-banner"]');
    const bannerButtons = [...(banner?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      'P1-07 回退时首屏出现常驻警告条（含重试/打开日志）',
      banner !== null &&
        (banner.textContent ?? '').includes(appRecoveryCopy.fallback.banner) &&
        bannerButtons.includes('重试') &&
        bannerButtons.includes('打开日志'),
      banner?.textContent?.trim().slice(0, 80) ?? '(无警告条)',
    );
    // 窄屏上说明曾被按钮挤成一字一行：说明须独占一段，按钮不在其中
    const bannerMessage = banner?.querySelector(':scope > p') ?? null;
    check(
      '回退警告条：说明独占一段，徽标与按钮在另一行',
      bannerMessage !== null &&
        (bannerMessage.textContent ?? '').trim() === appRecoveryCopy.fallback.banner &&
        bannerMessage.querySelector('button') === null &&
        (banner?.querySelectorAll(':scope > :not(p) button').length ?? 0) === 2 &&
        !(bannerMessage.textContent ?? '').includes(appRecoveryCopy.fallback.badge),
      `说明=${bannerMessage?.textContent?.trim().slice(0, 40) ?? '(无)'}`,
    );
    check(
      '有学期时回退：主界面照常显示，不出现回退首屏',
      fallbackApp.container.querySelector('[data-role="storage-fallback-first-run"]') === null &&
        fallbackApp.container.querySelector('[data-role="onboarding-scroll"]') === null,
      '',
    );
    await checkRecoveryLogDialog(
      'P1-07 回退警告条「打开日志」弹出诊断日志弹窗（可复制，非安卓无分享）',
      banner instanceof window.HTMLElement ? banner : null,
    );

    await openSettingsPage(fallbackApp.container);
    // 分组内容按需挂载：先点进「本地存储」组再断言存储类型
    await openSettingsGroup(fallbackApp.container, '本地存储');
    await flush(12);
    check(
      'P1-07 设置页存储类型标「临时回退」',
      (fallbackApp.container.textContent ?? '').includes('本地存储：浏览器 IndexedDB · 临时回退'),
      (fallbackApp.container.textContent ?? '').slice(-60),
    );

    clickByText(fallbackApp.container, '课表');
    await flush(12);
    const fab = fallbackApp.container.querySelector<HTMLElement>('button[aria-label="添加"]');
    fab?.click();
    await flush(10);
    if (clickByText(document.body, '加课程')) await flush(8);
    check(
      'P1-07 回退期间写入口被拦截并提示只读',
      (document.body.textContent ?? '').includes('临时只读，修复存储后再改') &&
        document.querySelector('[aria-label="起始节"]') === null,
      (document.body.textContent ?? '').slice(-60),
    );
    fallbackApp.root.unmount();
    setStorageOpenerForTests(null);
  }

  // P1-09：初始化失败页按损坏/其它给不同按钮组
  {
    setStorageOpenerForTests(async () => {
      throw new Error('database disk image is malformed');
    });
    const corruptApp = mount(<App />);
    await flush(20);
    const corruptScreen = corruptApp.container.querySelector('[data-role="error-screen"]');
    const corruptButtons = [...(corruptScreen?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      'P1-09 损坏错误页渲染恢复按钮组',
      corruptScreen !== null &&
        (corruptScreen.textContent ?? '').includes('载入失败') &&
        corruptButtons.includes('从备份文件恢复') &&
        corruptButtons.includes('打开备份目录'),
      corruptScreen?.textContent?.trim().slice(0, 80) ?? '(无错误页)',
    );
    corruptApp.root.unmount();

    setStorageOpenerForTests(async () => {
      throw new Error('native storage unavailable');
    });
    const failedApp = mount(<App />);
    await flush(20);
    const errorScreen = failedApp.container.querySelector('[data-role="error-screen"]');
    const errorButtons = [...(errorScreen?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      'P1-09 初始化失败页渲染「重试」与「打开日志」',
      errorScreen !== null &&
        (errorScreen.textContent ?? '').includes('载入失败') &&
        errorButtons.includes('重试') &&
        errorButtons.includes('打开日志'),
      errorScreen?.textContent?.trim().slice(0, 80) ?? '(无错误页)',
    );
    await checkRecoveryLogDialog(
      'P1-09 初始化失败页「打开日志」弹出诊断日志弹窗（可复制，非安卓无分享）',
      errorScreen instanceof window.HTMLElement ? errorScreen : null,
    );
    failedApp.root.unmount();
    setStorageOpenerForTests(null);
  }

  // 运行中数据库损坏：恢复对话框只弹一次、三个动作齐全，恢复失败给可读原因
  {
    resetCorruptGuardForTests();
    const corruptDialog = mount(<DatabaseCorruptDialog />);
    await flush(4);
    check(
      '损坏恢复对话框初始不显示',
      document.querySelector('[data-role="corrupt-dialog"]') === null,
      '',
    );

    reportCorrupt(
      new Error('error returned from database: (code: 11) database disk image is malformed'),
    );
    await flush(8);
    const dialog = document.querySelector('[data-role="corrupt-dialog"]');
    const dialogButtons = [...(dialog?.querySelectorAll('button') ?? [])].map((item) =>
      (item.textContent ?? '').trim(),
    );
    check(
      '运行中损坏弹出恢复对话框（含三个动作）',
      dialog !== null &&
        isCorruptLocked() &&
        (dialog.textContent ?? '').includes('数据库文件损坏') &&
        (dialog.textContent ?? '').includes('已停止写入') &&
        dialogButtons.includes('立即恢复并重启') &&
        dialogButtons.includes('打开数据目录') &&
        dialogButtons.includes('稍后'),
      dialog?.textContent?.trim().slice(0, 80) ?? '(无对话框)',
    );

    // 「稍后」只关闭对话框；同一会话再报损坏不会重弹
    if (clickByText(document.body, '稍后')) await flush(8);
    check(
      '损坏对话框「稍后」关闭后不再自动重弹',
      document.querySelector('[data-role="corrupt-dialog"]') === null,
      '',
    );
    reportCorrupt(new Error('(code: 26) file is not a database'));
    await flush(8);
    check(
      '同一会话只触发一次恢复对话框',
      document.querySelector('[data-role="corrupt-dialog"]') === null,
      '',
    );
    corruptDialog.root.unmount();

    // 重新挂载会立即拿到已损坏状态；冒烟环境没有原生桥，恢复失败必须给可读原因
    const retryDialog = mount(<DatabaseCorruptDialog />);
    await flush(8);
    if (clickByText(document.body, '立即恢复并重启')) await flush(12);
    const failure = document.querySelector('[data-role="corrupt-dialog-failure"]');
    check(
      '恢复失败在对话框里给出可读原因',
      failure !== null && (failure.textContent ?? '').includes('当前平台不支持自动恢复'),
      failure?.textContent?.trim().slice(0, 80) ?? '(无失败提示)',
    );
    retryDialog.root.unmount();
    resetCorruptGuardForTests();
  }

  // P1-09：加载页 3 秒后追加进度文案
  {
    const loading = mount(<LoadingScreen slowAfterMs={120} />);
    await flush(3);
    const initialLoadingText = loading.container.textContent ?? '';
    await new Promise((resolve) => setTimeout(resolve, 220));
    await flush(2);
    const slowLoadingText = loading.container.textContent ?? '';
    check(
      'P1-09 加载 3 秒后追加「仍在载入…」',
      LOADING_SLOW_MS === 3000 &&
        initialLoadingText.includes('正在载入…') &&
        !initialLoadingText.includes('仍在载入…') &&
        slowLoadingText.includes('仍在载入…'),
      `阈值=${LOADING_SLOW_MS}ms 初=${initialLoadingText.trim()} 后=${slowLoadingText.trim()}`,
    );
    loading.root.unmount();
  }

  // P1-01：桌面工具栏是统一「＋」主按钮 + 下拉，四项与移动端、日程页同源
  {
    const toolbarStore = validatedStorage(await openIndexedDbStorage());
    if ((await activeSemester(toolbarStore, USER_ID)) === undefined) {
      await createSemester(toolbarStore, {
        userId: USER_ID,
        name: '工具栏冒烟学期',
        startDate: todayText,
        totalWeeks: 20,
        timeZone: 'Asia/Shanghai',
      });
      await writeSettings(toolbarStore, { viewDays: 7 });
    }
    // 冒烟默认是移动端断点：这一段临时把 matchMedia 报成桌面，验证完再还原
    const originalMatchMedia = globalThis.matchMedia;
    Object.defineProperty(globalThis, 'matchMedia', {
      value: (query: string) => ({
        matches: /min-width: (?:1024|1440)px/.test(query),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
      configurable: true,
      writable: true,
    });
    const desktopApp = mount(<App />);
    await flush(24);
    const desktopAddLabels = [
      ...desktopApp.container.querySelectorAll('[role="menu"][aria-label="添加"] [role="menuitem"]'),
    ].map((item) => (item.textContent ?? '').trim());
    check(
      'P1-01 桌面工具栏「＋」菜单与日程「添加」菜单同一份清单',
      desktopApp.container.querySelector('[data-role="app-sidebar"]') !== null &&
        desktopAddLabels.join('/') === EXPECTED_ADD_ACTIONS.join('/'),
      desktopAddLabels.join(' / ') || '(无工具栏菜单)',
    );
    if (clickMenu(desktopApp.container, '添加', '加考试')) await flush(14);
    const desktopExamKind = document.querySelector('[aria-label="待办类型：考试"]');
    check(
      'P1-01 桌面「＋」点加考试打开考试表单且类型选中',
      desktopExamKind?.getAttribute('aria-pressed') === 'true' &&
        document.querySelector('[aria-label="开考时间"]') !== null,
      `类型选中=${desktopExamKind?.getAttribute('aria-pressed') ?? '(无表单)'}`,
    );
    const todoAiButton = document.querySelector('[data-role="todo-form"] [data-role="todo-ai"]');
    check(
      featureVisible('ai') ? '新建表单出现「用 AI 生成」' : 'AI 隐藏的渠道新建表单不出现「用 AI 生成」',
      featureVisible('ai') ? (todoAiButton?.textContent ?? '').includes('用 AI 生成') : todoAiButton === null,
      todoAiButton?.textContent?.trim() ?? '(无按钮)',
    );
    if (clickByText(document.body, '取消')) await flush(10);
    if (clickByText(desktopApp.container, '日程')) await flush(16);
    const desktopScheduleLabels = [
      ...desktopApp.container.querySelectorAll('[role="menu"][aria-label="添加"] [role="menuitem"]'),
    ].map((item) => (item.textContent ?? '').trim());
    check(
      'P1-01 日程「添加」菜单与桌面工具栏同源',
      desktopScheduleLabels.join('/') === EXPECTED_ADD_ACTIONS.join('/'),
      desktopScheduleLabels.join(' / ') || '(无)',
    );
    desktopApp.root.unmount();
    Object.defineProperty(globalThis, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
      writable: true,
    });
  }

  // P2-17：加课 / 加待办 / 调课三个高频短表单按断点换容器 —— 移动端底部 Sheet，桌面仍居中 Dialog
  {
    const originalMatchMedia = globalThis.matchMedia;
    const setViewport = (desktop: boolean): void => {
      Object.defineProperty(globalThis, 'matchMedia', {
        value: (query: string) => ({
          matches: desktop && /min-width: (?:1024|1440)px/.test(query),
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }),
        configurable: true,
        writable: true,
      });
    };
    const surfaceOf = (role: string): Element | null => document.querySelector(`[data-role="${role}"]`);
    const asSheet = (role: string): boolean => {
      const element = surfaceOf(role);
      return (
        element instanceof HTMLElement &&
        element.dataset.container === 'sheet' &&
        element.className.includes('dt-sheet')
      );
    };
    const asDialog = (role: string): boolean => {
      const element = surfaceOf(role);
      return (
        element instanceof HTMLElement &&
        element.dataset.container === 'dialog' &&
        element.className.includes('dt-panel')
      );
    };
    const closeByCancel = async (): Promise<void> => {
      if (clickByText(document.body, '取消')) await flush(10);
    };
    const openFromAddMenu = async (app: { container: HTMLElement }, desktop: boolean, label: string): Promise<void> => {
      if (desktop) {
        clickMenu(app.container, '添加', label);
      } else {
        const fab = app.container.querySelector<HTMLElement>('button[aria-label="添加"]');
        fab?.click();
        await flush(8);
        clickByText(document.body, label);
      }
      await flush(14);
    };
    // 与用户路径一致：课表点课程卡开详情，再从详情点「调课」
    const openAdjustFromDetail = async (app: { container: HTMLElement }): Promise<boolean> => {
      const card = app.container.querySelector<HTMLElement>('[data-role="course-card"]');
      if (card === null) return false;
      card.click();
      await flush(14);
      if (!clickByLabel(document.body, '调课')) return false;
      await flush(14);
      return surfaceOf('adjust-dialog') !== null;
    };

    // 移动视口：冒烟默认 matchMedia 全 false，与底部导航同口径（非桌面即移动形态）
    setViewport(false);
    const mobileFormApp = mount(<App />);
    await flush(24);
    await openFromAddMenu(mobileFormApp, false, '加课程');
    const mobileCourseSheet = asSheet('course-form');
    await closeByCancel();
    await openFromAddMenu(mobileFormApp, false, '加待办');
    const mobileTodoSheet = asSheet('todo-form');
    await closeByCancel();
    const mobileAdjustOpened = await openAdjustFromDetail(mobileFormApp);
    const mobileAdjustSheet = asSheet('adjust-dialog');
    await closeByCancel();
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(8);
    check(
      'P2-17 移动视口加课/加待办/调课渲染为底部 Sheet',
      mobileCourseSheet && mobileTodoSheet && mobileAdjustOpened && mobileAdjustSheet,
      `加课=${mobileCourseSheet ? 'sheet' : '非 sheet'} / 加待办=${mobileTodoSheet ? 'sheet' : '非 sheet'} / 调课=${
        mobileAdjustOpened ? (mobileAdjustSheet ? 'sheet' : '非 sheet') : '未打开'
      }`,
    );
    mobileFormApp.root.unmount();

    // 桌面视口：三个表单仍是居中 Dialog
    setViewport(true);
    const desktopFormApp = mount(<App />);
    await flush(24);
    await openFromAddMenu(desktopFormApp, true, '加课程');
    const desktopCourseDialog = asDialog('course-form');
    await closeByCancel();
    await openFromAddMenu(desktopFormApp, true, '加待办');
    const desktopTodoDialog = asDialog('todo-form');
    await closeByCancel();
    const desktopAdjustOpened = await openAdjustFromDetail(desktopFormApp);
    const desktopAdjustDialog = asDialog('adjust-dialog');
    await closeByCancel();
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(8);
    check(
      'P2-17 桌面视口加课/加待办/调课仍为居中 Dialog',
      desktopCourseDialog && desktopTodoDialog && desktopAdjustOpened && desktopAdjustDialog,
      `加课=${desktopCourseDialog ? 'dialog' : '非 dialog'} / 加待办=${
        desktopTodoDialog ? 'dialog' : '非 dialog'
      } / 调课=${desktopAdjustOpened ? (desktopAdjustDialog ? 'dialog' : '非 dialog') : '未打开'}`,
    );
    desktopFormApp.root.unmount();

    Object.defineProperty(globalThis, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
      writable: true,
    });
  }

  // 设置页的分组导航：桌面左列清单 + 右栏内容；移动端清单 → 子页 → 返回。
  // 冒烟默认是移动断点，这一段先验移动形态，再按 P2-07 的方式临时报成桌面验左列常驻。
  {
    const originalMatchMedia = globalThis.matchMedia;
    const setViewport = (desktop: boolean): void => {
      Object.defineProperty(globalThis, 'matchMedia', {
        value: (query: string) => ({
          matches: desktop && /min-width: (?:1024|1440)px/.test(query),
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }),
        configurable: true,
        writable: true,
      });
    };
    const navItemOf = (container: HTMLElement, group: string): HTMLElement | null =>
      container.querySelector<HTMLElement>(`[data-role="settings-nav-item"][data-group="${group}"]`);
    const navText = (container: HTMLElement, group: string): string =>
      (navItemOf(container, group)?.textContent ?? '').trim();

    // 移动视口：先清单，点进子页，再返回清单
    setViewport(false);
    const mobileApp = mount(<App />);
    await flush(24);
    await openSettingsPage(mobileApp.container);
    check(
      '移动端设置页先显示分组清单（内容区隐藏）',
      settingsNav(mobileApp.container) !== null &&
        !settingsNav(mobileApp.container)?.classList.contains('hidden') &&
        settingsPanel(mobileApp.container) !== null &&
        settingsPanel(mobileApp.container)?.classList.contains('hidden') === true &&
        navItemOf(mobileApp.container, 'semesters')?.getAttribute('aria-current') === 'page',
      `nav=${settingsNav(mobileApp.container)?.className ?? '(无)'} / panel=${settingsPanel(mobileApp.container)?.className ?? '(无)'}`,
    );
    const mobileEnteredBackup = await openSettingsGroup(mobileApp.container, '备份与恢复');
    check(
      '移动端点分组进入子页：清单隐藏且只挂当前组',
      mobileEnteredBackup &&
        settingsNav(mobileApp.container)?.classList.contains('hidden') === true &&
        settingsPanel(mobileApp.container)?.classList.contains('hidden') === false &&
        mobileApp.container.querySelector('[data-role="backup-settings"]') !== null &&
        mobileApp.container.querySelector('[data-role="settings-nav-back"]') !== null,
      `nav=${settingsNav(mobileApp.container)?.className ?? '(无)'} / 备份块=${
        mobileApp.container.querySelector('[data-role="backup-settings"]') === null ? '无' : '有'
      }`,
    );
    if (clickByLabel(mobileApp.container, '返回设置列表')) await flush(12);
    check(
      '移动端从子页返回后回到分组清单并卸载子页内容',
      settingsNav(mobileApp.container) !== null &&
        !settingsNav(mobileApp.container)?.classList.contains('hidden') &&
        settingsPanel(mobileApp.container)?.classList.contains('hidden') === true &&
        mobileApp.container.querySelector('[data-role="backup-settings"]') === null,
      `nav=${settingsNav(mobileApp.container)?.className ?? '(无)'}`,
    );
    // 顶部快捷动作行已整体移除：入口都在各分组内
    check(
      '移动端设置页顶部同样没有快捷动作行',
      mobileApp.container.querySelector('[data-role="devices-actions"]') === null,
      '',
    );
    const mobileStorageEntered = await openSettingsGroup(mobileApp.container, '本地存储');
    const mobileStorageActions = mobileApp.container.querySelector<HTMLElement>(
      '[data-role="storage-transfer-actions"]',
    );
    check(
      '移动端在「本地存储」分组内找到导出备份 / 导入备份 / ICS 入口',
      mobileStorageEntered &&
        mobileStorageActions !== null &&
        ['导出备份', '导入备份', '导出课表（ICS）'].every((label) =>
          (mobileStorageActions.textContent ?? '').includes(label),
        ),
      (mobileStorageActions?.textContent ?? '(无)').trim(),
    );
    const mobileBackupEntered = await openSettingsGroup(mobileApp.container, '备份与恢复');
    check(
      '移动端「备份与恢复」分组保留新建快照与快照列表',
      mobileBackupEntered &&
        (mobileApp.container.querySelector('[data-role="backup-settings"]')?.textContent ?? '').includes('新建快照') &&
        mobileApp.container.querySelector('[data-role="snapshot-list"], [data-role="snapshot-empty"]') !== null,
      mobileApp.container.querySelector('[data-role="backup-settings"]')?.textContent?.slice(0, 50) ?? '(无)',
    );
    // 移动端从设置列表进入帮助页（底栏不占帮助位）
    const mobileHelpButton = mobileApp.container.querySelector<HTMLElement>('[data-role="settings-nav-help"]');
    mobileHelpButton?.click();
    await flush(12);
    check(
      '移动端从设置列表进入帮助页',
      mobileApp.container.querySelector('[data-role="help-view"]') !== null,
      mobileHelpButton?.textContent?.trim() ?? '(无入口)',
    );
    mobileApp.root.unmount();

    // 桌面视口：左列常驻，点分组只换右栏内容
    setViewport(true);
    const desktopApp = mount(<App />);
    await flush(24);
    await openSettingsPage(desktopApp.container);
    check(
      '桌面设置页左列分组清单常驻、右侧显示默认组内容',
      settingsNav(desktopApp.container) !== null &&
        !settingsNav(desktopApp.container)?.classList.contains('hidden') &&
        navItemOf(desktopApp.container, 'semesters')?.getAttribute('aria-current') === 'page' &&
        settingsPanel(desktopApp.container) !== null &&
        settingsPanel(desktopApp.container)?.className.includes('desktop:block') === true &&
        (settingsPanel(desktopApp.container)?.textContent ?? '').includes('课程管理'),
      `清单=${settingsNav(desktopApp.container)?.querySelectorAll('[data-role="settings-nav-item"]').length ?? 0} 组`,
    );
    const desktopEnteredUpdate = await openSettingsGroup(desktopApp.container, '更新');
    check(
      '桌面点「更新」后右侧出现检查更新并卸载上一组',
      desktopEnteredUpdate &&
        navItemOf(desktopApp.container, 'update')?.getAttribute('aria-current') === 'page' &&
        desktopApp.container.querySelector('button[aria-label="检查更新"]') !== null &&
        !(settingsPanel(desktopApp.container)?.textContent ?? '').includes('课程管理'),
      `当前=${navItemOf(desktopApp.container, 'update')?.getAttribute('aria-current') ?? '(无)'}`,
    );
    check(
      '分组清单摘要行随当前状态更新',
      navText(desktopApp.container, 'update').includes(`${appVersion()} · ${CHANNEL_LABEL[CHANNEL]}`) &&
        navText(desktopApp.container, 'webdav').includes('未配置') &&
        navText(desktopApp.container, 'lan').includes('同局域网直传') &&
        navText(desktopApp.container, 'maintenance').includes('日志级别 ') &&
        navText(desktopApp.container, 'about').includes(`v${appVersion()}`) &&
        navText(desktopApp.container, 'backup').includes('快照'),
      `更新=${navText(desktopApp.container, 'update')} / 备份=${navText(desktopApp.container, 'backup')} / 关于=${navText(
        desktopApp.container,
        'about',
      )}`,
    );
    desktopApp.root.unmount();

    Object.defineProperty(globalThis, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
      writable: true,
    });
  }

  // —— 帮助模块：顶部「?」入口、分类卡片、搜索过滤/空态、展开步骤与「去设置」——
  // 前面的用例删过默认学期，这里补一个学期后单独挂载，避免主视图停在引导页
  const helpStore = validatedStorage(await openIndexedDbStorage());
  if ((await activeSemester(helpStore, USER_ID)) === undefined) {
    await createSemester(helpStore, {
      userId: USER_ID,
      name: '帮助冒烟学期',
      startDate: todayText,
      totalWeeks: 20,
      timeZone: 'Asia/Shanghai',
    });
    await writeSettings(helpStore, { viewDays: 7 });
  }
  const helpApp = mount(<App />);
  await flush(24);
  if (
    clickByText(document.body, updateDialogCopy.noticeDevContinue) ||
    clickByText(document.body, updateDialogCopy.noticeBetaContinue)
  ) {
    await flush(8);
  }
  const helpToolbarButton = helpApp.container.querySelector<HTMLElement>('button[aria-label="帮助"]');
  helpToolbarButton?.click();
  await flush(12);
  const helpView = helpApp.container.querySelector<HTMLElement>('[data-role="help-view"]');
  const helpSearch = helpApp.container.querySelector<HTMLInputElement>('[data-role="help-search"]');
  const helpCategoryCards = [
    ...helpApp.container.querySelectorAll<HTMLElement>('[data-role="help-category"]'),
  ];
  const helpEntries = [...helpApp.container.querySelectorAll<HTMLElement>('[data-role="help-entry"]')];
  check(
    '主界面顶部「?」打开帮助：引导式分类卡片与条目齐全',
    helpToolbarButton !== null &&
      helpView !== null &&
      helpSearch !== null &&
      helpCategoryCards.length === HELP_CATEGORIES.length &&
      HELP_CATEGORIES.length === 9 &&
      helpEntries.length === HELP_ENTRY_COUNT &&
      (helpView?.textContent ?? '').includes('帮助与使用指引'),
    `分类=${helpCategoryCards.length} 条目=${helpEntries.length} 工具栏=${
      helpToolbarButton !== null ? '有' : '无'
    } 帮助页=${helpView !== null ? '有' : '无'} 当前=${(
      helpApp.container.querySelector('[data-role="view-root"]')?.textContent ?? ''
    ).slice(0, 50)}`,
  );
  if (helpSearch !== null) setInputValue(helpSearch, '下载源');
  await flush(8);
  const filteredEntries = [...helpApp.container.querySelectorAll<HTMLElement>('[data-role="help-entry"]')];
  const filteredCount = helpApp.container.querySelector<HTMLElement>('[data-role="help-result-count"]')?.textContent ?? '';
  check(
    '帮助搜索按关键词过滤并实时显示结果计数',
    filteredEntries.length >= 1 &&
      filteredEntries.length < helpEntries.length &&
      filteredCount.includes('找到') &&
      filteredEntries.some((entry) => (entry.textContent ?? '').includes('更新来源与镜像')),
    `${filteredCount.trim()} / 命中 ${filteredEntries.length} 条`,
  );
  if (helpSearch !== null) setInputValue(helpSearch, '绝对不存在的帮助关键词zzz');
  await flush(8);
  check(
    '帮助搜索无结果时给出空态',
    helpApp.container.querySelector('[data-role="help-empty"]') !== null &&
      (helpApp.container.querySelector('[data-role="help-result-count"]')?.textContent ?? '').includes('找到 0 条'),
    helpApp.container.querySelector('[data-role="help-result-count"]')?.textContent?.trim() ?? '(无)',
  );
  if (helpSearch !== null) setInputValue(helpSearch, '');
  await flush(8);
  const firstHelpEntry = helpApp.container.querySelector<HTMLDetailsElement>('[data-role="help-entry"]');
  firstHelpEntry?.querySelector('summary')?.click();
  await flush(6);
  const firstHelpSteps = firstHelpEntry?.querySelectorAll('[data-role="help-steps"] li') ?? [];
  check(
    '帮助条目可展开，按 1/2/3 显示有序步骤',
    firstHelpEntry !== null &&
      firstHelpEntry.open === true &&
      firstHelpSteps.length >= 2 &&
      firstHelpEntry.querySelector('[data-role="help-goto"]') !== null,
    `${firstHelpEntry?.querySelector('[data-role="help-steps"]')?.textContent?.slice(0, 40) ?? '(无)'} / 步骤 ${firstHelpSteps.length} 条`,
  );
  const gotoUpdate = helpApp.container.querySelector<HTMLElement>(
    '[data-role="help-goto"][data-goto-group="update"]',
  );
  gotoUpdate?.click();
  await flush(16);
  check(
    '帮助「去设置」跳转到设置页并直接打开「更新」分组',
    settingsSubpageOpen(helpApp.container) &&
      helpApp.container.querySelector('button[aria-label="检查更新"]') !== null &&
      activeSettingsGroup(helpApp.container) === 'update',
    `当前组=${activeSettingsGroup(helpApp.container) || '(无)'}`,
  );
  await openSettingsPage(helpApp.container);
  const settingsHelpButton = helpApp.container.querySelector<HTMLElement>('[data-role="settings-nav-help"]');
  settingsHelpButton?.click();
  await flush(12);
  check(
    '移动端也可从设置列表进入帮助页',
    settingsHelpButton !== null && helpApp.container.querySelector('[data-role="help-view"]') !== null,
    settingsHelpButton?.textContent?.trim() ?? '(无入口)',
  );

  // 界面上的「查看帮助」入口（HelpLink）：跳到帮助页并只展开对应条目
  await openSettingsPage(helpApp.container);
  await openSettingsGroup(helpApp.container, '局域网同步');
  const lanHelpLink = await waitFor(
    () => helpApp.container.querySelector('[data-role="help-link"][data-help-target="lan-web"]') !== null,
    30,
  );
  const lanHelpButton = helpApp.container.querySelector<HTMLElement>(
    '[data-role="help-link"][data-help-target="lan-web"]',
  );
  check(
    'HelpLink：局域网分组给出「查看帮助」入口，无障碍名称带条目标题',
    lanHelpLink &&
      lanHelpButton !== null &&
      (lanHelpButton.textContent ?? '').trim() === helpCopy.viewHelp &&
      lanHelpButton.getAttribute('aria-label') === helpCopy.viewHelpAria(findHelpEntry('lan-web')?.title ?? '(无条目)'),
    lanHelpButton?.getAttribute('aria-label') ?? '(无入口)',
  );
  lanHelpButton?.click();
  await flush(12);
  const focusedHelpEntry = helpApp.container.querySelector<HTMLDetailsElement>(
    '[data-role="help-entry"][data-help-id="lan-web"]',
  );
  const openHelpEntries = [
    ...helpApp.container.querySelectorAll<HTMLDetailsElement>('[data-role="help-entry"]'),
  ].filter((entry) => entry.open);
  check(
    'HelpLink：点击后打开帮助页并只展开对应条目',
    helpApp.container.querySelector('[data-role="help-view"]') !== null &&
      focusedHelpEntry !== null &&
      focusedHelpEntry.open &&
      openHelpEntries.length === 1 &&
      (focusedHelpEntry.querySelectorAll('[data-role="help-steps"] li').length ?? 0) >= 2,
    `展开=${openHelpEntries.map((entry) => entry.getAttribute('data-help-id')).join(',') || '(无)'}`,
  );
  helpApp.root.unmount();

  // —— Esc / 返回键：进行中的操作先取消（写入不能中断），再退弹窗里的步骤、关弹窗，再退页面一级 ——
  {
    const pressEsc = async (rounds = 10): Promise<KeyboardEvent> => {
      const event = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      await flush(rounds);
      return event;
    };
    const currentNav = (container: HTMLElement): string =>
      (
        container.querySelector<HTMLElement>('[data-role="bottom-nav"] button[aria-current="true"]')?.textContent ?? ''
      ).trim();
    const onSettingsPage = (container: HTMLElement): boolean =>
      settingsNav(container) !== null;
    const onTimetable = (container: HTMLElement): boolean =>
      currentNav(container) === '课表' && container.querySelector('[data-role="help-view"]') === null;
    const openDialogs = (): number => document.querySelectorAll('[role="dialog"]').length;
    const toastTexts = (): string[] =>
      [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].map((item) => (item.textContent ?? '').trim());
    const hasToast = (text: string): boolean => toastTexts().some((item) => item.includes(text));
    const dismissToasts = async (): Promise<void> => {
      toast.dismiss();
      await flush(4);
    };
    const dismissChannelNotice = async (): Promise<void> => {
      if (
        clickByText(document.body, updateDialogCopy.noticeDevContinue) ||
        clickByText(document.body, updateDialogCopy.noticeBetaContinue)
      ) {
        await flush(8);
      }
    };

    const backApp = mount(<App />);
    await flush(24);
    await dismissChannelNotice();
    const backRoot = backApp.container;

    // 课表页没有可退的一级：Esc 不被吞（安卓据此退到后台）
    const idleEsc = await pressEsc();
    check(
      'Esc：课表页没有上一级，不拦截按键也不切页',
      onTimetable(backRoot) && idleEsc.defaultPrevented === false,
      `当前=${currentNav(backRoot)} defaultPrevented=${idleEsc.defaultPrevented}`,
    );

    // ① 移动端设置分组 → 分组清单 → 课表
    clickByText(backRoot, '设置');
    await flush(12);
    const enteredGroup = await openSettingsGroup(backRoot, '课表显示');
    const groupOpenBefore = settingsSubpageOpen(backRoot);
    const groupEsc = await pressEsc();
    check(
      'Esc：移动端设置分组退回分组清单，仍在设置页',
      enteredGroup &&
        groupOpenBefore &&
        settingsNavIsListOnly(backRoot) &&
        onSettingsPage(backRoot) &&
        currentNav(backRoot) === '设置' &&
        groupEsc.defaultPrevented,
      `进组=${enteredGroup}/${groupOpenBefore} 清单=${settingsNavIsListOnly(backRoot)} 当前=${currentNav(backRoot)}`,
    );
    await pressEsc(12);
    check(
      'Esc：设置分组清单再按一次回到课表',
      onTimetable(backRoot) && !onSettingsPage(backRoot),
      `当前=${currentNav(backRoot)}`,
    );

    // ② 日程页同样回课表
    clickByText(backRoot, '日程');
    await flush(12);
    const onSchedule = currentNav(backRoot) === '日程';
    await pressEsc(12);
    check('Esc：日程页回到课表', onSchedule && onTimetable(backRoot), `当前=${currentNav(backRoot)}`);

    // ③ 导入弹窗：Esc 先退一步，退到第一步再关弹窗，弹窗关掉仍在打开它的课表页
    await openImportFromAdd(backRoot);
    const compactStep = (): string =>
      document.querySelector('[role="dialog"] [data-role="step-compact"]')?.textContent?.trim() ?? '';
    const stepOne = compactStep();
    // 渠道卡按 data-channel 取：别处也可能有「粘贴文本」开头的按钮
    document
      .querySelector<HTMLElement>('[role="dialog"] [data-role="channel-card"][data-channel="paste"]')
      ?.click();
    await flush(10);
    const stepTwo = compactStep();
    await pressEsc();
    const steppedBack = compactStep();
    check(
      'Esc：导入弹窗在第 2 步时退回第 1 步，弹窗不关',
      stepOne.includes('第 1/4 步') &&
        stepTwo.includes('第 2/4 步') &&
        steppedBack.includes('第 1/4 步') &&
        openDialogs() === 1 &&
        onTimetable(backRoot),
      `${stepOne} → ${stepTwo} → ${steppedBack || '(无)'} 弹窗=${openDialogs()}`,
    );
    await pressEsc(12);
    check(
      'Esc：导入弹窗在第 1 步时关闭弹窗，仍留在课表页',
      openDialogs() === 0 && onTimetable(backRoot),
      `弹窗=${openDialogs()} 当前=${currentNav(backRoot)}`,
    );

    // ④ 普通弹窗（课程详情以外的确认/表单）：Esc 只关弹窗，不顺带离开页面
    await openImportFromAdd(backRoot);
    const reopened = openDialogs() === 1;
    await pressEsc(12);
    check(
      'Esc：打开的弹窗只关弹窗，不离开所在页面',
      reopened && openDialogs() === 0 && onTimetable(backRoot),
      `重开=${reopened} 弹窗=${openDialogs()} 当前=${currentNav(backRoot)}`,
    );

    // ⑤ 只读操作进行中：Esc 取消、提示「已取消」、蒙版收起，且不退分组
    await openSettingsPage(backRoot);
    await openSettingsGroup(backRoot, '课表显示');
    await dismissToasts();
    let readSignal: AbortSignal | null = null;
    const reading = runBusy(
      '正在测试连接…',
      (signal) => {
        readSignal = signal;
        return new Promise<never>(() => undefined);
      },
      { cancellable: true },
    );
    reading.catch(() => undefined);
    await flush(6);
    const readOverlay = document.querySelector('[data-role="busy-overlay"]') !== null;
    const readEsc = await pressEsc(8);
    const readCancelled = await reading.then(
      () => false,
      (cause: unknown) => cause instanceof Error && cause.name === 'BusyCancelledError',
    );
    check(
      'Esc：只读操作进行中按 Esc 取消并提示「已取消」，蒙版收起',
      readOverlay &&
        readEsc.defaultPrevented &&
        readCancelled &&
        (readSignal as AbortSignal | null)?.aborted === true &&
        hasToast(uiCopy.back.cancelled) &&
        busySnapshot() === null &&
        document.querySelector('[data-role="busy-overlay"]') === null,
      `蒙版前=${readOverlay} 取消=${readCancelled} toast=${toastTexts().join(' | ') || '(无)'}`,
    );
    check(
      'Esc：取消操作的这一下不顺带退出分组',
      settingsSubpageOpen(backRoot) && onSettingsPage(backRoot),
      `子页=${settingsSubpageOpen(backRoot)}`,
    );

    // ⑥ 写入进行中：Esc 只提示「正在写入数据，不能中断」，蒙版与页面都不动
    await dismissToasts();
    let releaseWrite: () => void = () => undefined;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let writeSignal: AbortSignal | null = null;
    const writing = runBusy('正在保存课程…', async (signal) => {
      writeSignal = signal;
      await writeGate;
      return 'saved';
    });
    await flush(6);
    const writeEsc = await pressEsc(8);
    check(
      'Esc：写入进行中提示「正在写入数据，不能中断」，蒙版与分组都还在',
      writeEsc.defaultPrevented &&
        hasToast(uiCopy.back.writing) &&
        !hasToast(uiCopy.back.cancelled) &&
        (writeSignal as AbortSignal | null)?.aborted === false &&
        document.querySelector('[data-role="busy-overlay"]') !== null &&
        settingsSubpageOpen(backRoot) &&
        onSettingsPage(backRoot),
      `toast=${toastTexts().join(' | ') || '(无)'} 蒙版=${
        document.querySelector('[data-role="busy-overlay"]') !== null
      } 子页=${settingsSubpageOpen(backRoot)}`,
    );
    releaseWrite();
    const written = await writing;
    await flush(6);
    check(
      '写入结束后蒙版照常收起，再按 Esc 回到正常的退一级',
      written === 'saved' && document.querySelector('[data-role="busy-overlay"]') === null,
      `结果=${written}`,
    );
    await pressEsc();
    check('写入结束后 Esc 退回分组清单', settingsNavIsListOnly(backRoot), '');
    await dismissToasts();

    // ⑥b 「学期与课程」里的「导入课表」折叠区：展开时 Esc 在流程里退一步；收起后不再接 Esc，直接回分组清单
    await openSettingsGroup(backRoot, '学期与课程');
    const courseImport = (): HTMLDetailsElement | null =>
      backRoot.querySelector<HTMLDetailsElement>('details[data-role="course-import"]');
    const courseImportStep = (): string =>
      courseImport()?.querySelector('[data-role="step-compact"]')?.textContent?.trim() ?? '';
    const toggleCourseImport = async (): Promise<void> => {
      courseImport()?.querySelector<HTMLElement>('summary')?.click();
      // toggle 事件排在任务队列里
      await flush(8);
    };
    const pickCoursePaste = async (): Promise<void> => {
      courseImport()?.querySelector<HTMLElement>('[data-role="channel-card"][data-channel="paste"]')?.click();
      await flush(10);
    };
    await toggleCourseImport();
    const expanded = courseImport()?.open === true;
    await pickCoursePaste();
    const expandedStepTwo = courseImportStep();
    await pressEsc();
    check(
      'Esc：展开的导入课表区在第 2 步时退回第 1 步，分组不退',
      expanded &&
        expandedStepTwo.includes('第 2/4 步') &&
        courseImportStep().includes('第 1/4 步') &&
        settingsSubpageOpen(backRoot),
      `展开=${expanded} ${expandedStepTwo || '(无)'} → ${courseImportStep() || '(无)'} 子页=${settingsSubpageOpen(backRoot)}`,
    );
    await pickCoursePaste();
    const beforeCollapse = courseImportStep();
    await toggleCourseImport();
    const collapsed = courseImport()?.open === false;
    await pressEsc();
    check(
      'Esc：导入课表区收起后不接 Esc，第一下直接回分组清单',
      beforeCollapse.includes('第 2/4 步') && collapsed && settingsNavIsListOnly(backRoot) && onSettingsPage(backRoot),
      `收起前=${beforeCollapse || '(无)'} 收起=${collapsed} 清单=${settingsNavIsListOnly(backRoot)}`,
    );
    // 回到组里，收起的导入区仍停在第 2 步（Esc 没有暗中退它一步）
    await openSettingsGroup(backRoot, '学期与课程');
    check(
      '收起的导入课表区没被 Esc 暗中退步',
      courseImport()?.open === false && courseImportStep().includes('第 2/4 步'),
      `open=${courseImport()?.open ?? '(无)'} 步骤=${courseImportStep() || '(无)'}`,
    );
    await pressEsc();

    // 展开的导入区停在第 2 步时用顶栏返回回到分组清单：藏起的流程不接 Esc，Esc 直接回课表
    await openSettingsGroup(backRoot, '学期与课程');
    if (courseImport()?.open !== true) await toggleCourseImport();
    if (!courseImportStep().includes('第 2/4 步')) await pickCoursePaste();
    const hiddenOpen = courseImport()?.open === true;
    const hiddenStep = courseImportStep();
    backRoot.querySelector<HTMLElement>('[data-role="settings-nav-back"]')?.click();
    await flush(10);
    const backedToList = settingsNavIsListOnly(backRoot) && onSettingsPage(backRoot);
    // 清单页上导入区仍挂着（只是藏起），停在第 2 步：Esc 若被它接走会退成第 1 步而不离开设置页
    const listStep = courseImportStep();
    const hiddenEsc = await pressEsc(12);
    check(
      'Esc：展开的导入区随分组藏起后不接 Esc，分组清单直接回课表',
      hiddenOpen &&
        hiddenStep.includes('第 2/4 步') &&
        backedToList &&
        listStep.includes('第 2/4 步') &&
        onTimetable(backRoot) &&
        hiddenEsc.defaultPrevented === true,
      `展开=${hiddenOpen} 步骤=${hiddenStep || '(无)'} 回清单=${backedToList} 清单页步骤=${listStep || '(未挂载)'} 当前=${currentNav(backRoot)}`,
    );

    // 「＋」→「导入课表」在日程页上也就地打开；关掉后换页，弹窗不再自行打开
    clickByText(backRoot, '日程');
    await flush(12);
    const importAction = await openAddAction(backRoot, '导入课表');
    const importOpened = currentNav(backRoot) === '日程' && openDialogs() > 0;
    for (let round = 0; round < 4 && openDialogs() > 0; round += 1) await pressEsc(10);
    const importClosed = openDialogs() === 0 && currentNav(backRoot) === '日程';
    check(
      '「＋」导入课表：在日程页就地打开导入弹窗，Esc 关掉后仍在日程页',
      importAction && importOpened && importClosed,
      `入口=${importAction} 打开=${importOpened} 关闭=${importClosed} 当前=${currentNav(backRoot)}`,
    );
    clickByText(backRoot, '设置');
    await flush(16);
    check(
      '导入弹窗关掉后，进设置页不会自行打开',
      onSettingsPage(backRoot) && openDialogs() === 0,
      `设置页=${onSettingsPage(backRoot)} 对话框=${openDialogs()}`,
    );
    clickByText(backRoot, '课表');
    await flush(16);
    check('导入弹窗关掉后，回课表页同样不会自行打开', onTimetable(backRoot) && openDialogs() === 0, `对话框=${openDialogs()}`);

    // ⑦ 帮助页从局域网分组进入：Esc 回到原分组，再退清单，再回课表
    await openSettingsPage(backRoot);
    await openSettingsGroup(backRoot, '局域网同步');
    await waitFor(() => backRoot.querySelector('[data-role="help-link"][data-help-target="lan-web"]') !== null, 30);
    backRoot.querySelector<HTMLElement>('[data-role="help-link"][data-help-target="lan-web"]')?.click();
    await flush(12);
    const helpShown = backRoot.querySelector('[data-role="help-view"]') !== null;
    await pressEsc(16);
    check(
      'Esc：从局域网分组进入的帮助页，返回到原来的分组',
      helpShown &&
        backRoot.querySelector('[data-role="help-view"]') === null &&
        currentNav(backRoot) === '设置' &&
        activeSettingsGroup(backRoot) === 'lan' &&
        settingsSubpageOpen(backRoot),
      `帮助=${helpShown} 当前=${currentNav(backRoot)} 组=${activeSettingsGroup(backRoot) || '(无)'}`,
    );
    await pressEsc();
    check('Esc：局域网分组退回分组清单', settingsNavIsListOnly(backRoot) && currentNav(backRoot) === '设置', '');
    // 从分组清单进帮助：返回分组清单，而不是课表
    backRoot.querySelector<HTMLElement>('[data-role="settings-nav-help"]')?.click();
    await flush(12);
    const helpFromList = backRoot.querySelector('[data-role="help-view"]') !== null;
    await pressEsc(16);
    check(
      'Esc：从设置分组清单进入的帮助页，返回分组清单',
      helpFromList && currentNav(backRoot) === '设置' && settingsNavIsListOnly(backRoot),
      `帮助=${helpFromList} 当前=${currentNav(backRoot)}`,
    );
    await pressEsc(12);
    check('Esc：从帮助返回后的分组清单再退回课表', onTimetable(backRoot), `当前=${currentNav(backRoot)}`);

    // ⑧ 课表顶部「?」进帮助：Esc 回课表
    backRoot.querySelector<HTMLElement>('button[aria-label="帮助"]')?.click();
    await flush(12);
    const helpFromToolbar = backRoot.querySelector('[data-role="help-view"]') !== null;
    await pressEsc(16);
    check('Esc：从课表进入的帮助页回到课表', helpFromToolbar && onTimetable(backRoot), `当前=${currentNav(backRoot)}`);
    backApp.root.unmount();

    // ⑨ 桌面：设置页分组常驻没有「清单」这一级；从设置分组进帮助，Esc 回到那一组，再按回课表
    const originalMatchMedia = globalThis.matchMedia;
    Object.defineProperty(globalThis, 'matchMedia', {
      value: (query: string) => ({
        matches: /min-width: (?:1024|1440)px/.test(query),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
      configurable: true,
      writable: true,
    });
    try {
      const desktopBack = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      const desk = desktopBack.container;
      const sidebarCurrent = (): string =>
        (desk.querySelector<HTMLElement>('[data-role="app-sidebar"] [aria-current="true"]')?.textContent ?? '').trim();
      clickByText(desk, '设置');
      await flush(12);
      await openSettingsGroup(desk, '提醒设置');
      const groupBefore =
        desk.querySelector<HTMLElement>('[data-role="settings-nav-item"][aria-current="page"]')?.getAttribute('data-group') ??
        '';
      desk.querySelector<HTMLElement>('[data-role="settings-nav-help"]')?.click();
      await flush(12);
      const deskHelp = desk.querySelector('[data-role="help-view"]') !== null;
      await pressEsc(16);
      const groupAfter =
        desk.querySelector<HTMLElement>('[data-role="settings-nav-item"][aria-current="page"]')?.getAttribute('data-group') ??
        '';
      check(
        'Esc：桌面从设置分组进入的帮助页，返回设置页的同一分组',
        groupBefore === 'reminders' &&
          deskHelp &&
          desk.querySelector('[data-role="help-view"]') === null &&
          onSettingsPage(desk) &&
          groupAfter === 'reminders',
        `进前=${groupBefore || '(无)'} 帮助=${deskHelp} 回来=${groupAfter || '(无)'} 侧栏=${sidebarCurrent()}`,
      );
      await pressEsc(12);
      check(
        'Esc：桌面设置页没有分组清单这一级，直接回课表',
        !onSettingsPage(desk) && sidebarCurrent() === '课表',
        `侧栏=${sidebarCurrent()}`,
      );
      desktopBack.root.unmount();
    } finally {
      Object.defineProperty(globalThis, 'matchMedia', {
        value: originalMatchMedia,
        configurable: true,
        writable: true,
      });
    }

    // ⑩ 检查预设更新：检查与下载可取消；落盘是另一次不可中断的写入
    {
      /** 非空时，写预设正文先等它放行：把操作卡在「落盘」这一步 */
      let presetWriteGate: Promise<void> | null = null;
      setStorageOpenerForTests(async () => {
        const inner = validatedStorage(await openIndexedDbStorage());
        return new Proxy(inner, {
          get(target, prop) {
            if (prop === 'writeMeta') {
              return async (key: string, value: string): Promise<void> => {
                if (key === PRESET_CONTENT_META_KEY && presetWriteGate !== null) await presetWriteGate;
                await target.writeMeta(key, value);
              };
            }
            const value: unknown = Reflect.get(target, prop, target);
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
          },
        });
      });
      const realFetch = globalThis.fetch;
      let presetTarget = '9.8.0';
      /** 快照请求是否挂起到取消为止 */
      let hangSnapshot = false;
      let snapshotRequests = 0;
      Object.defineProperty(globalThis, 'fetch', {
        value: (input: unknown, init?: RequestInit) => {
          const url = String(input);
          const versionMatch = /presets-([\d.]+)\.json$/.exec(url);
          if (!url.includes('api.github.com') && url.endsWith('/version.json')) {
            return Promise.resolve(
              presetJsonResponse({ version: presetTarget, schemaVersion: 1, generatedAt: '2026-02-01T00:00:00.000Z' }),
            );
          }
          if (!url.includes('api.github.com') && versionMatch !== null) {
            snapshotRequests += 1;
            if (!hangSnapshot) return Promise.resolve(presetJsonResponse(fakePresetSnapshot(versionMatch[1] ?? '')));
            return new Promise<Response>((_resolve, reject) => {
              const signal = init?.signal ?? null;
              const abort = (): void => reject(new DOMException('aborted', 'AbortError'));
              if (signal?.aborted === true) abort();
              else signal?.addEventListener('abort', abort, { once: true });
            });
          }
          return Promise.resolve(presetJsonResponse({}, false, 404));
        },
        configurable: true,
        writable: true,
      });
      const presetApp = mount(<App />);
      try {
        await flush(24);
        await dismissChannelNotice();
        const presetRoot = presetApp.container;
        await openSettingsPage(presetRoot);
        await openSettingsGroup(presetRoot, '诊断与维护');
        const presetButton = (): HTMLElement | null =>
          presetRoot.querySelector<HTMLElement>('button[aria-label="检查预设更新"]');
        const presetResult = (): string =>
          (presetRoot.querySelector('[data-role="preset-result"]')?.textContent ?? '').trim();
        const cachedVersion = async (): Promise<string> => {
          const store = validatedStorage(await openIndexedDbStorage());
          const snapshot = await store.readMeta(PRESET_SNAPSHOT_META_KEY);
          const content = await store.readMeta(PRESET_CONTENT_META_KEY);
          return `${snapshot?.includes(`"${presetTarget}"`) === true ? 'snapshot' : '-'}/${
            content?.includes(`"${presetTarget}"`) === true ? 'content' : '-'
          }`;
        };
        const overlay = (): boolean => document.querySelector('[data-role="busy-overlay"]') !== null;

        // 下载中按 Esc：取消，不落盘、不提示已下载、不登记待重启
        clearPendingRestart();
        await dismissToasts();
        hangSnapshot = true;
        presetButton()?.click();
        await waitFor(() => snapshotRequests > 0, 40);
        await flush(4);
        const downloadOverlay = overlay();
        const downloadEsc = await pressEsc(12);
        check(
          'Esc：预设下载中按 Esc 取消，提示「已取消」，不写缓存、不提示已下载、不登记待重启',
          snapshotRequests > 0 &&
            downloadOverlay &&
            downloadEsc.defaultPrevented &&
            hasToast(uiCopy.back.cancelled) &&
            !hasToast(`已下载预设 ${presetTarget}`) &&
            !presetResult().includes(`已下载预设 ${presetTarget}`) &&
            !pendingRestartSources().includes('preset-update') &&
            !overlay() &&
            (await cachedVersion()) === '-/-',
          `请求=${snapshotRequests} 蒙版前=${downloadOverlay} toast=${toastTexts().join(' | ') || '(无)'} 结果=${
            presetResult() || '(无)'
          } 待重启=${pendingRestartSources().join(',') || '(无)'} 缓存=${await cachedVersion()}`,
        );
        check(
          'Esc：取消预设下载不顺带退出「诊断与维护」分组',
          settingsSubpageOpen(presetRoot) && activeSettingsGroup(presetRoot) === 'maintenance',
          `组=${activeSettingsGroup(presetRoot) || '(无)'}`,
        );

        // 落盘中按 Esc：提示不能中断，写入照常完成并提示已下载、登记待重启
        presetTarget = '9.9.0';
        hangSnapshot = false;
        await dismissToasts();
        let releaseStore: () => void = () => undefined;
        presetWriteGate = new Promise<void>((resolve) => {
          releaseStore = resolve;
        });
        presetButton()?.click();
        await flush(12);
        const storeOverlay = overlay();
        const storeEsc = await pressEsc(8);
        const storeToasts = toastTexts().join(' | ');
        const storeWriting =
          hasToast(uiCopy.back.writing) && !hasToast(uiCopy.back.cancelled) && overlay() && storeEsc.defaultPrevented;
        const cachedWhileWriting = await cachedVersion();
        releaseStore();
        presetWriteGate = null;
        await flush(16);
        check(
          'Esc：预设落盘中按 Esc 提示「正在写入数据，不能中断」，蒙版不收',
          storeOverlay && storeWriting && cachedWhileWriting === '-/-',
          `蒙版前=${storeOverlay} toast=${storeToasts || '(无)'} 写入中缓存=${cachedWhileWriting}`,
        );
        check(
          '预设落盘不被 Esc 打断：写完提示已下载并登记待重启',
          presetResult().includes(`已下载预设 ${presetTarget}`) &&
            hasToast(`已下载预设 ${presetTarget}`) &&
            pendingRestartSources().includes('preset-update') &&
            !overlay() &&
            (await cachedVersion()) === 'snapshot/content' &&
            activeSettingsGroup(presetRoot) === 'maintenance',
          `结果=${presetResult() || '(无)'} 待重启=${pendingRestartSources().join(',') || '(无)'} 缓存=${await cachedVersion()}`,
        );
      } finally {
        presetApp.root.unmount();
        setStorageOpenerForTests(null);
        Object.defineProperty(globalThis, 'fetch', { value: realFetch, configurable: true, writable: true });
        await dismissToasts();
      }
    }
  }


  // —— AI 助手面板：「＋」菜单入口跟随 FEATURES.ai；未配置给去设置；配置后用假模型跑一轮计划与执行 ——
  {
    const assistantStore = validatedStorage(await openIndexedDbStorage());
    if ((await activeSemester(assistantStore, USER_ID)) === undefined) {
      await createSemester(assistantStore, {
        userId: USER_ID,
        name: '助手冒烟学期',
        startDate: todayText,
        totalWeeks: 20,
        timeZone: 'Asia/Shanghai',
      });
    }
    await writeSettings(assistantStore, { aiBaseUrl: '', aiModel: '' });
    const dismissChannelNotice = async (): Promise<void> => {
      if (
        clickByText(document.body, updateDialogCopy.noticeDevContinue) ||
        clickByText(document.body, updateDialogCopy.noticeBetaContinue)
      ) {
        await flush(8);
      }
    };
    /** 移动视口：点 FAB 打开「添加」底部 Sheet，返回其中的动作文字 */
    const openFab = async (app: { container: HTMLElement }): Promise<string[]> => {
      app.container.querySelector<HTMLElement>('button[aria-label="添加"]')?.click();
      await flush(10);
      return [...document.querySelectorAll<HTMLElement>('[data-role="add-actions"] button')].map((item) =>
        (item.textContent ?? '').trim(),
      );
    };
    const panel = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="assistant-panel"]');
    const assistantLabel = addMenuCopy.actions.assistant;

    const entryApp = mount(<App />);
    await flush(24);
    await dismissChannelNotice();
    const fabLabels = await openFab(entryApp);
    if (featureVisible('ai')) {
      check(
        '「＋」菜单末尾是「AI 助手」',
        fabLabels.at(-1) === assistantLabel && assistantLabel === 'AI 助手',
        fabLabels.join(' / ') || '(无)',
      );
      if (clickByText(document.body, assistantLabel)) await flush(14);
      const notConfigured = panel()?.querySelector('[data-role="assistant-not-configured"]') ?? null;
      check(
        'AI 未配置时助手面板给出提示与「去设置」，不出现输入框',
        panel() !== null &&
          notConfigured !== null &&
          (notConfigured.textContent ?? '').includes(assistantPanelCopy.notConfigured([aiCopy.missingItem.baseUrl, aiCopy.missingItem.model])) &&
          [...notConfigured.querySelectorAll('button')].some(
            (button) => (button.textContent ?? '').trim() === assistantPanelCopy.openAiSettings,
          ) &&
          panel()?.querySelector('[data-role="assistant-input"]') === null,
        (panel()?.textContent ?? '(面板未打开)').slice(0, 80),
      );
      if (notConfigured instanceof HTMLElement && clickByText(notConfigured, assistantPanelCopy.openAiSettings)) {
        await flush(20);
      }
      check(
        '点「去设置」关闭助手面板并打开 设置 → AI',
        panel() === null && (document.body.textContent ?? '').includes(aiCopy.intro),
        panel() === null ? '面板已关' : '面板仍开着',
      );
    } else {
      check(
        'AI 隐藏的渠道「＋」菜单没有「AI 助手」，也不挂载助手面板',
        fabLabels.length > 0 && !fabLabels.includes(assistantLabel) && panel() === null,
        fabLabels.join(' / ') || '(无)',
      );
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush(8);
    }
    entryApp.root.unmount();

    if (featureVisible('ai')) {
      // 假模型：第一次调用提出一条写入与一条高危，拿到函数结果后给出总结
      const doomed = await createSemester(assistantStore, {
        userId: USER_ID,
        name: '助手冒烟待删学期',
        startDate: todayText,
        totalWeeks: 4,
        timeZone: 'Asia/Shanghai',
        isActive: false,
      });
      const doomedId = String(doomed['id']);
      const todoTitle = '助手冒烟待办';
      const systemNotes: string[] = [];
      /** 第二轮对话改为提出导入课表原文 */
      let importRound = false;
      const importRawText = '助手冒烟课表原文\n周一 高等数学 1-2节';
      const fakeClient: AiClient = {
        complete: async () => {
          throw new Error('冒烟假模型只走函数调用');
        },
        chat: async (request: AiChatRequest): Promise<AiChatReply> => {
          if (importRound) {
            if (request.messages.at(-1)?.role === 'tool') return { content: '已准备导入', toolCalls: [] };
            return {
              content: '',
              toolCalls: [{ id: 'call-import', name: 'import_timetable_text', arguments: JSON.stringify({ text: importRawText }) }],
            };
          }
          const system = request.messages.find((message: AiChatMessage) => message.role === 'system');
          if (system !== undefined) systemNotes.push(system.content);
          if (request.messages.at(-1)?.role === 'tool') return { content: '已列出两项待确认的操作', toolCalls: [] };
          return {
            content: '',
            toolCalls: [
              {
                id: 'call-1',
                name: 'create_event',
                arguments: JSON.stringify({ kind: 'todo', title: todoTitle, date: todayText }),
              },
              { id: 'call-2', name: 'delete_semester', arguments: JSON.stringify({ id: doomedId }) },
            ],
          };
        },
      };
      setAiClientForTests(fakeClient);
      await writeSettings(assistantStore, { aiBaseUrl: 'https://ai.example.test/v1', aiModel: 'smoke-model' });

      const chatApp = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      await openFab(chatApp);
      if (clickByText(document.body, assistantLabel)) await flush(14);
      const input = panel()?.querySelector<HTMLTextAreaElement>('[data-role="assistant-input"]') ?? null;
      check(
        'AI 已配置时助手面板出现输入框与发送按钮',
        input !== null && panel()?.querySelector('[data-role="assistant-not-configured"]') === null,
        (panel()?.textContent ?? '(面板未打开)').slice(0, 80),
      );
      if (input !== null) {
        setInputValue(input, '明天加个待办，再删掉那个旧学期');
        await flush(4);
        panel()?.querySelector<HTMLElement>('[data-role="assistant-send"]')?.click();
      }
      const stepCards = (): HTMLElement[] => [
        ...document.querySelectorAll<HTMLElement>('[data-role="assistant-panel"] [data-role="assistant-step"]'),
      ];
      await waitFor(() => stepCards().length === 2, 60);
      const cards = stepCards();
      check(
        '模型提出的写入与高危操作渲染为计划卡片，高危卡带 data-risk="danger"',
        cards.length === 2 &&
          cards[0]?.getAttribute('data-risk') === 'write' &&
          (cards[0]?.textContent ?? '').includes(todoTitle) &&
          cards[1]?.getAttribute('data-risk') === 'danger' &&
          (cards[1]?.textContent ?? '').includes(assistantPanelCopy.danger) &&
          (cards[1]?.textContent ?? '').includes('助手冒烟待删学期') &&
          cards.every((card) => card.getAttribute('data-status') === 'pending'),
        cards.map((card) => `${card.getAttribute('data-risk')}:${card.getAttribute('data-status')}`).join(' / ') || '(无卡片)',
      );
      check(
        '助手回复与上下文说明：回复进对话，system 提示带今天与当前学期',
        (panel()?.querySelector('[data-role="assistant-assistant"]')?.textContent ?? '').includes('已列出两项待确认的操作') &&
          systemNotes.length >= 1 &&
          systemNotes.every((note) => note.includes(`今天是 ${todayText}`) && note.includes('当前学期')),
        `调用=${systemNotes.length}`,
      );
      const executeButton = (): HTMLButtonElement | null =>
        panel()?.querySelector<HTMLButtonElement>('[data-role="assistant-execute"]') ?? null;
      const executeText = (): string => (executeButton()?.textContent ?? '').trim();
      const countAll = executeText();
      cards[0]?.querySelector<HTMLElement>('button[role="checkbox"]')?.click();
      await flush(6);
      const countOne = executeText();
      stepCards()[0]?.querySelector<HTMLElement>('button[role="checkbox"]')?.click();
      await flush(6);
      check(
        '「执行 N 项」按勾选数计数',
        countAll === assistantPanelCopy.execute(2) &&
          countOne === assistantPanelCopy.execute(1) &&
          executeText() === assistantPanelCopy.execute(2),
        `${countAll} → ${countOne} → ${executeText()}`,
      );

      // 有高危项：先弹确认；取消后什么都不执行
      executeButton()?.click();
      const confirmShown = await waitFor(
        () => (document.body.textContent ?? '').includes(assistantPanelCopy.dangerConfirmTitle),
        30,
      );
      check(
        '勾选里有高危项时执行前先弹确认，并列出高危操作',
        confirmShown &&
          (document.body.textContent ?? '').includes('删除学期「助手冒烟待删学期」') &&
          [...document.querySelectorAll('button')].some(
            (button) => (button.textContent ?? '').trim() === assistantPanelCopy.dangerConfirm,
          ),
        confirmShown ? '' : '(无确认框)',
      );
      if (clickByText(document.body, '取消')) await flush(12);
      check(
        '取消高危确认后计划不执行',
        stepCards().every((card) => card.getAttribute('data-status') === 'pending') &&
          panel()?.querySelector('[data-role="assistant-restore"]') === null,
        stepCards().map((card) => card.getAttribute('data-status')).join(' / '),
      );

      executeButton()?.click();
      await waitFor(() => (document.body.textContent ?? '').includes(assistantPanelCopy.dangerConfirmTitle), 30);
      if (clickByText(document.body, assistantPanelCopy.dangerConfirm)) await flush(8);
      const executed = await waitFor(
        () => stepCards().length === 2 && stepCards().every((card) => card.getAttribute('data-status') === 'done'),
        80,
      );
      const statusTexts = stepCards().map(
        (card) => (card.querySelector('[data-role="assistant-step-status"]')?.textContent ?? '').trim(),
      );
      check(
        '确认执行后卡片状态更新为已完成并附结果',
        executed &&
          statusTexts.every((text) => text.startsWith(assistantPanelCopy.status.done)) &&
          (statusTexts[0] ?? '').includes(todoTitle) &&
          (statusTexts[1] ?? '').includes('已删除学期'),
        stepCards().map((card) => card.getAttribute('data-status')).join(' / ') + ` ${statusTexts.join(' | ')}`,
      );
      const restoreButton = panel()?.querySelector<HTMLElement>('[data-role="assistant-restore"]') ?? null;
      const notes = [...(panel()?.querySelectorAll('[data-role="assistant-note"]') ?? [])].map(
        (note) => note.textContent ?? '',
      );
      check(
        '执行后出现「恢复快照」，对话里记下执行结果与快照',
        restoreButton !== null &&
          (restoreButton.textContent ?? '').trim() === assistantPanelCopy.restoreSnapshot &&
          notes.some((note) => note.includes(assistantPanelCopy.executedAll(2)) && note.includes('执行前已做快照')),
        notes.join(' | ') || '(无记录)',
      );
      const doomedRow = await assistantStore.collection<SemesterRow>('semesters').get(doomedId);
      const createdTodo = (await assistantStore.collection<EventRow>('events').getAll()).find(
        (row) => row.title === todoTitle && row.deleted_at === null,
      );
      check(
        '执行结果落库：新建了待办，待删学期已删除',
        createdTodo !== undefined && createdTodo.on_date === todayText && doomedRow?.deleted_at != null,
        `待办=${createdTodo === undefined ? '无' : '有'} 学期删除=${doomedRow?.deleted_at ?? '否'}`,
      );

      // 恢复快照：恢复前先多留一份当前状态，数据回到执行前
      // （needsRestart 分支只在桌面端文件快照出现，网页 IndexedDB 快照当场恢复，冒烟走不到）
      const snapshotsBefore = (await listSnapshots(assistantStore)).length;
      // 冒烟时钟冻结，快照 id 按毫秒取：拨快一分钟，免得恢复前那份与执行前那份同名互相覆盖
      const frozenNow = Date.now;
      Date.now = () => frozenNow() + 60_000;
      restoreButton?.click();
      const restoreAsked = await waitFor(() => (document.body.textContent ?? '').includes(assistantPanelCopy.restoreTitle), 30);
      if (restoreAsked && clickByText(document.body, assistantPanelCopy.restoreConfirm)) await flush(8);
      const restoredNote = await waitFor(
        () =>
          [...(panel()?.querySelectorAll('[data-role="assistant-note"]') ?? [])].some((note) =>
            (note.textContent ?? '').includes(assistantPanelCopy.restored),
          ),
        80,
      );
      Date.now = frozenNow;
      const snapshotsAfter = (await listSnapshots(assistantStore)).length;
      const doomedBack = await assistantStore.collection<SemesterRow>('semesters').get(doomedId);
      const todoBack = (await assistantStore.collection<EventRow>('events').getAll()).find(
        (row) => row.title === todoTitle && row.deleted_at === null,
      );
      check(
        '恢复快照：先多做一份快照，数据回到执行前（待删学期还在，新待办没了），「恢复快照」按钮消失',
        restoreAsked &&
          restoredNote &&
          snapshotsAfter === snapshotsBefore + 1 &&
          doomedBack !== undefined &&
          doomedBack.deleted_at === null &&
          todoBack === undefined &&
          panel()?.querySelector('[data-role="assistant-restore"]') === null,
        `确认框=${restoreAsked} 记录=${restoredNote} 快照=${snapshotsBefore}→${snapshotsAfter} 学期=${doomedBack === undefined ? '无此行' : `deleted_at=${doomedBack.deleted_at}`} 待办=${todoBack === undefined ? '无' : '有'}`,
      );

      // 助手导入课表：只有助手发起的那次打开带原文；之后从「＋」打开是普通导入
      importRound = true;
      const importInput = panel()?.querySelector<HTMLTextAreaElement>('[data-role="assistant-input"]') ?? null;
      if (importInput !== null) {
        setInputValue(importInput, '帮我导入这段课表');
        await flush(4);
        panel()?.querySelector<HTMLElement>('[data-role="assistant-send"]')?.click();
      }
      const importCardShown = await waitFor(
        () => stepCards().some((card) => card.getAttribute('data-status') === 'pending' && (card.textContent ?? '').includes('打开导入预览')),
        60,
      );
      if (importCardShown) executeButton()?.click();
      // 课程管理里也嵌着一份导入流程：只看导入弹窗里的
      const importDialog = (): HTMLElement | null =>
        [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
          (dialog) => dialog.querySelector('[aria-label="导入步骤"]') !== null,
        ) ?? null;
      const prefillBox = (): HTMLTextAreaElement | null =>
        importDialog()?.querySelector<HTMLTextAreaElement>('textarea[aria-label="粘贴课表页面内容"]') ?? null;
      const prefilled = await waitFor(() => prefillBox()?.value === importRawText, 80);
      check(
        '助手执行导入：关掉助手面板、在当前页打开导入弹窗，粘贴框带上原文',
        importCardShown && prefilled && panel() === null && importDialog()?.querySelector('[data-role="channel-card"]') === null,
        `卡片=${importCardShown} 粘贴框=${prefillBox()?.value.length ?? '无'} 面板=${panel() === null ? '已关' : '开着'}`,
      );
      importDialog()?.querySelector<HTMLElement>('button[aria-label="关闭"]')?.click();
      const importClosed = await waitFor(() => importDialog() === null, 30);
      await openImportFromAdd(chatApp.container);
      const channelShown = await waitFor(() => (importDialog()?.querySelector('[data-role="channel-card"]') ?? null) !== null, 30);
      check(
        '关掉后再点「＋」导入课表：回到普通的渠道选择，不再带助手的原文',
        importClosed && channelShown && prefillBox() === null,
        `已关=${importClosed} 渠道卡=${channelShown} 粘贴框=${prefillBox()?.value.length ?? '无'}`,
      );
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush(8);
      chatApp.root.unmount();

      // 停止或「新对话」之后才回来的结果：底层请求不认 signal（安卓原生请求），回来的回复与计划一律丢掉
      let lateRelease: (() => void) | null = null;
      let lateCalls = 0;
      let lateWithPlan = false;
      const lateClient: AiClient = {
        complete: async () => {
          throw new Error('冒烟假模型只走函数调用');
        },
        chat: async (request: AiChatRequest): Promise<AiChatReply> => {
          lateCalls += 1;
          if (request.messages.at(-1)?.role === 'tool') return { content: '迟到的总结', toolCalls: [] };
          await new Promise<void>((resolve) => {
            lateRelease = resolve;
          });
          if (!lateWithPlan) return { content: '迟到的回复', toolCalls: [] };
          return {
            content: '',
            toolCalls: [{ id: 'call-late', name: 'create_event', arguments: JSON.stringify({ kind: 'todo', title: '迟到的待办', date: todayText }) }],
          };
        },
      };
      setAiClientForTests(lateClient);
      const lateApp = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      await openFab(lateApp);
      if (clickByText(document.body, assistantLabel)) await flush(14);
      /** 对话里的条目（用户、助手、提示），按文档顺序；不含示例、计划与进度 */
      const entryRoles = (): string[] =>
        [
          ...(panel()?.querySelectorAll<HTMLElement>(
            ['user', 'assistant', 'note'].map((role) => `[data-role="assistant-chat"] > [data-role="assistant-${role}"]`).join(', '),
          ) ?? []),
        ].map((entry) => entry.getAttribute('data-role') ?? '');
      const chatEntries = (): number => (panel() === null ? -1 : entryRoles().length);
      const panelText = (): string => panel()?.textContent ?? '';
      const sendLate = async (text: string): Promise<boolean> => {
        const box = panel()?.querySelector<HTMLTextAreaElement>('[data-role="assistant-input"]') ?? null;
        if (box === null) return false;
        setInputValue(box, text);
        await flush(4);
        panel()?.querySelector<HTMLElement>('[data-role="assistant-send"]')?.click();
        return waitFor(() => lateRelease !== null && panel()?.querySelector('[data-role="assistant-send"]') === null, 40);
      };
      const releaseLate = async (): Promise<void> => {
        const release = lateRelease as (() => void) | null;
        lateRelease = null;
        release?.();
        await flush(20);
      };

      // ① 请求进行中点「新对话」：回复迟到也不写回已清空的对话
      const lateSent = await sendLate('这次会被清空');
      const clearedWhileBusy = panel() !== null && clickByText(panel() as HTMLElement, assistantPanelCopy.clear);
      await flush(8);
      await releaseLate();
      check(
        '助手：请求进行中点「新对话」，迟到的回复被丢掉，对话保持为空',
        lateSent && clearedWhileBusy && chatEntries() === 0 && !panelText().includes('迟到的回复') &&
          panel()?.querySelector('[data-role="assistant-send"]') !== null,
        `已发=${lateSent} 清空=${clearedWhileBusy} 条目=${chatEntries()} 调用=${lateCalls}`,
      );

      // ② 请求进行中点「停止」：迟到的回复带着写入计划，也不进计划、不再请求模型
      lateWithPlan = true;
      lateCalls = 0;
      const stopSent = await sendLate('这次会被停止');
      const stopped = panel() !== null && clickByText(panel() as HTMLElement, assistantPanelCopy.stop);
      await flush(8);
      await releaseLate();
      const lateEntries = entryRoles();
      check(
        '助手：请求进行中点「停止」，迟到的回复不进对话、计划不出卡片、不再请求下一步',
        stopSent && stopped && lateEntries.join('/') === 'assistant-user/assistant-note' && lateCalls === 1 &&
          (panel()?.querySelector('[data-role="assistant-note"]')?.textContent ?? '').includes(assistantPanelCopy.stopped) &&
          panel()?.querySelector('[data-role="assistant-retry"]') !== null &&
          panel()?.querySelector('[data-role="assistant-step"]') === null && !panelText().includes('迟到的总结') &&
          panel()?.querySelector('[data-role="assistant-send"]') !== null,
        `已发=${stopSent} 停止=${stopped} 条目=${lateEntries.join('/') || '(无)'} 调用=${lateCalls}`,
      );
      lateApp.root.unmount();

      // —— 多轮对话：对话存在本机，重开应用读回；空对话给示例；失败可重试；回复流式显示并排版；「新对话」清空存档 ——
      let multiFail = true;
      let streamGate: (() => void) | null = null;
      const multiAsked: string[] = [];
      const multiClient: AiClient = {
        complete: async () => {
          throw new Error('冒烟假模型只走函数调用');
        },
        chat: async (request: AiChatRequest): Promise<AiChatReply> => {
          multiAsked.push(request.messages.at(-1)?.content ?? '');
          if (multiFail) throw new Error('冒烟假模型故障');
          request.onText?.('**本周**有');
          await new Promise<void>((resolve) => {
            streamGate = resolve;
          });
          return { content: '**本周**有两节课：\n- 高等数学\n- 大学英语', toolCalls: [] };
        },
      };
      setAiClientForTests(multiClient);
      const examples = (): string[] =>
        [...(panel()?.querySelectorAll<HTMLElement>('[data-role="assistant-examples"] button') ?? [])].map((button) =>
          (button.textContent ?? '').trim(),
        );
      const openAssistant = async (app: { container: HTMLElement }): Promise<void> => {
        await openFab(app);
        if (clickByText(document.body, assistantLabel)) await flush(14);
      };
      const has = (selector: string): boolean => (panel()?.querySelector(selector) ?? null) !== null;

      let multiApp = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      await openAssistant(multiApp);
      const lateRestored = await waitFor(() => entryRoles().join('/') === 'assistant-user/assistant-note' && panelText().includes('这次会被停止'), 30);
      check(
        '助手：重开应用后读回上一次的对话（停止的那句还在，仍可重试），不显示示例',
        lateRestored && examples().length === 0 && has('[data-role="assistant-new"]') && has('[data-role="assistant-retry"]'),
        `条目=${entryRoles().join('/') || '(无)'} 示例=${examples().length}`,
      );

      panel()?.querySelector<HTMLElement>('[data-role="assistant-new"]')?.click();
      await flush(8);
      check(
        '助手：「新对话」清空对话，空对话给出示例问题，「新对话」按钮隐藏',
        chatEntries() === 0 &&
          examples().join('|') === assistantPanelCopy.examples.join('|') &&
          (panel()?.querySelector('[data-role="assistant-examples"]')?.textContent ?? '').includes(assistantPanelCopy.examplesTitle) &&
          !has('[data-role="assistant-new"]'),
        `条目=${chatEntries()} 示例=${examples().join(' / ') || '(无)'}`,
      );

      const firstExample = assistantPanelCopy.examples[0] ?? '';
      panel()?.querySelector<HTMLElement>('[data-role="assistant-examples"] button')?.click();
      const retryShown = await waitFor(() => has('[data-role="assistant-retry"]'), 40);
      const failNote = panel()?.querySelector('[data-role="assistant-note"]')?.textContent ?? '';
      check(
        '助手：点示例直接发出；模型出错时记下原因，提示里给「重试」',
        retryShown &&
          entryRoles().join('/') === 'assistant-user/assistant-note' &&
          (panel()?.querySelector('[data-role="assistant-user"]')?.textContent ?? '').includes(firstExample) &&
          failNote.includes('冒烟假模型故障') &&
          (panel()?.querySelector('[data-role="assistant-note"] [data-role="assistant-retry"]')?.textContent ?? '').trim() ===
            assistantPanelCopy.retry &&
          multiAsked.join('|') === firstExample &&
          examples().length === 0,
        `条目=${entryRoles().join('/') || '(无)'} 提示=${failNote.slice(0, 40)} 请求=${multiAsked.join('|')}`,
      );

      multiFail = false;
      panel()?.querySelector<HTMLElement>('[data-role="assistant-retry"]')?.click();
      const drafting = await waitFor(
        () => streamGate !== null && (panel()?.querySelector('[data-role="assistant-draft"]')?.textContent ?? '').includes('本周有'),
        40,
      );
      check(
        '助手：「重试」重发同一句、不重复用户气泡；回复流式显示在草稿气泡里，进度为「正在思考」',
        drafting &&
          (panel()?.querySelector('[data-role="assistant-draft"] strong')?.textContent ?? '') === '本周' &&
          (panel()?.querySelector('[data-role="assistant-progress"]')?.textContent ?? '') === assistantPanelCopy.thinking &&
          !has('[data-role="assistant-retry"]') &&
          multiAsked.length === 2 &&
          multiAsked[1] === firstExample &&
          entryRoles().filter((role) => role === 'assistant-user').length === 1,
        `草稿=${drafting} 请求=${multiAsked.join('|')} 条目=${entryRoles().join('/')}`,
      );
      const releaseStream = streamGate as (() => void) | null;
      streamGate = null;
      releaseStream?.();
      const replied = await waitFor(() => entryRoles().includes('assistant-assistant'), 40);
      const replyBubble = panel()?.querySelector('[data-role="assistant-assistant"]') ?? null;
      check(
        '助手：回复排版为粗体与列表，草稿气泡与进度收起',
        replied &&
          (replyBubble?.querySelector('strong')?.textContent ?? '') === '本周' &&
          [...(replyBubble?.querySelectorAll('ul > li') ?? [])].map((item) => item.textContent).join('|') === '高等数学|大学英语' &&
          !has('[data-role="assistant-draft"]') &&
          !has('[data-role="assistant-progress"]') &&
          !has('[data-role="assistant-retry"]'),
        `条目=${entryRoles().join('/')} 回复=${(replyBubble?.textContent ?? '(无)').slice(0, 40)}`,
      );

      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush(8);
      const panelClosed = panel() === null;
      await openAssistant(multiApp);
      check(
        '助手：关掉面板再打开，对话与排版都还在',
        panelClosed &&
          entryRoles().join('/') === 'assistant-user/assistant-assistant' &&
          (panel()?.querySelector('[data-role="assistant-assistant"] strong')?.textContent ?? '') === '本周',
        `关闭=${panelClosed} 条目=${entryRoles().join('/') || '(无)'}`,
      );
      await flush(8);
      multiApp.root.unmount();

      multiApp = mount(<App />);
      await flush(24);
      await dismissChannelNotice();
      await openAssistant(multiApp);
      const reloaded = await waitFor(() => entryRoles().join('/') === 'assistant-user/assistant-assistant', 30);
      check(
        '助手：重开应用后对话从本机读回（上次失败的「重试」不再出现）',
        reloaded &&
          (panel()?.querySelector('[data-role="assistant-user"]')?.textContent ?? '').includes(firstExample) &&
          [...(panel()?.querySelectorAll('[data-role="assistant-assistant"] li') ?? [])].length === 2 &&
          !has('[data-role="assistant-retry"]') &&
          examples().length === 0,
        `条目=${entryRoles().join('/') || '(无)'}`,
      );
      panel()?.querySelector<HTMLElement>('[data-role="assistant-new"]')?.click();
      await flush(12);
      const clearedEntries = chatEntries();
      multiApp.root.unmount();
      const storedIndex = await loadIndex(assistantStore, 'unused', 0);
      const storedChat = await loadConversation(assistantStore, storedIndex.items[0]?.id ?? '');
      check(
        '助手：「新对话」后停在空对话，上一段留在对话列表与本机存档里',
        clearedEntries === 0 &&
          storedIndex.activeId === null &&
          storedIndex.items[0]?.title === firstExample &&
          storedChat.entries.length === 2 &&
          storedChat.history.length === 2,
        `条目=${clearedEntries} 当前=${storedIndex.activeId ?? '(新对话)'} 列表=${storedIndex.items.map((item) => item.title).join('|')} 存档=${storedChat.entries.length}/${storedChat.history.length}`,
      );

      // —— 外部服务（MCP）：设置 → AI 里添加；助手调用前出确认框，允许、始终允许、拒绝与停止 ——
      if (featureVisible('mcp')) {
        let mcpDown = true;
        let mcpDescription = '按书名查馆藏';
        const mcpSecrets: string[] = [];
        const mcpCalls: string[] = [];
        setMcpClientFactoryForTests((_server, secret) => {
          mcpSecrets.push(secret);
          return {
            listTools: async () => {
              if (mcpDown) throw new Error('冒烟外部服务连不上');
              return [
                { name: 'search', title: '查书', description: mcpDescription, inputSchema: { type: 'object', properties: { q: { type: 'string' } } } },
                { name: 'renew', title: null, description: '续借', inputSchema: { type: 'object', properties: {} } },
              ];
            },
            callTool: async (tool, args) => {
              mcpCalls.push(`${tool.name}:${JSON.stringify(args)}`);
              return { text: '馆藏三本', isError: false };
            },
            close: async () => undefined,
          };
        });
        const openAiSettings = async (): Promise<ReturnType<typeof mount>> => {
          const app = mount(<App />);
          await flush(24);
          await dismissChannelNotice();
          await openSettingsPage(app.container);
          await openSettingsGroup(app.container, settingsPageCopy.groups.ai);
          return app;
        };
        const mcpSettings = await openAiSettings();
        const mcpBlock = (): HTMLElement | null => mcpSettings.container.querySelector<HTMLElement>('[data-role="mcp-settings"]');
        const mcpDialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="mcp-dialog"]');
        const serverCards = (): HTMLElement[] => [...(mcpBlock()?.querySelectorAll<HTMLElement>('[data-role="mcp-server"]') ?? [])];
        check(
          '设置 → AI 有「外部服务」区块，空清单给出提示，浏览器版写明限制',
          (mcpBlock()?.textContent ?? '').includes(mcpCopy.empty) &&
            (mcpBlock()?.textContent ?? '').includes(mcpCopy.intro) &&
            (mcpBlock()?.textContent ?? '').includes(mcpCopy.webNote),
          (mcpBlock()?.textContent ?? '(无区块)').slice(0, 60),
        );

        mcpBlock()?.querySelector<HTMLElement>('[data-role="mcp-add"]')?.click();
        await waitFor(() => mcpDialog() !== null, 30);
        const mcpField = (role: string): HTMLInputElement | null => mcpDialog()?.querySelector<HTMLInputElement>(`[data-role="${role}"]`) ?? null;
        const fillField = (role: string, value: string): void => {
          const field = mcpField(role);
          if (field !== null) setInputValue(field, value);
        };
        const submitMcp = (): boolean => mcpDialog() !== null && clickByText(mcpDialog() as HTMLElement, mcpCopy.save);
        check(
          '添加外部服务：浏览器版只有远程服务，令牌框不明文显示',
          mcpField('mcp-url') !== null && mcpField('mcp-program') === null && mcpField('mcp-token')?.type === 'password',
          mcpDialog() === null ? '(无对话框)' : '',
        );
        fillField('mcp-name', '冒烟图书馆');
        fillField('mcp-url', 'http://lib.example.test/mcp');
        fillField('mcp-token', 'smoke-token');
        await flush(4);
        submitMcp();
        const mcpError = (): string => mcpDialog()?.querySelector('[data-role="mcp-error"]')?.textContent ?? '';
        const insecureShown = await waitFor(() => mcpError().includes('https'), 40);
        const insecureCalls = mcpSecrets.length;
        fillField('mcp-url', 'https://lib.example.test/mcp');
        await flush(4);
        submitMcp();
        const downShown = await waitFor(() => mcpError().includes('冒烟外部服务连不上'), 40);
        check(
          '添加外部服务：带令牌的公网 http 当场拒绝；连不上时就地提示，不写配置',
          insecureShown && insecureCalls === 0 && downShown && (await loadServers(assistantStore)).length === 0,
          `http=${insecureShown} 连接=${insecureCalls} 提示=${mcpError()}`,
        );
        mcpDown = false;
        submitMcp();
        const savedShown = await waitFor(() => mcpDialog() === null && serverCards().length === 1, 60);
        const [savedServer] = await loadServers(assistantStore);
        check(
          '添加外部服务：连上后关闭对话框，列出服务与工具数，令牌加密保存且不显示',
          savedShown &&
            (serverCards()[0]?.textContent ?? '').includes('冒烟图书馆') &&
            (serverCards()[0]?.textContent ?? '').includes(mcpCopy.toolCount(2, 2)) &&
            savedServer?.secret === 'enc:v1:smoke(smoke-token)' &&
            mcpSecrets.at(-1) === 'smoke-token' &&
            !(document.body.textContent ?? '').includes('smoke-token'),
          (serverCards()[0]?.textContent ?? '(无卡片)').slice(0, 80),
        );
        serverCards()[0]?.querySelector<HTMLElement>(`button[aria-label="${mcpCopy.toolAria('renew')}"]`)?.click();
        const toolOff = await waitFor(() => (serverCards()[0]?.textContent ?? '').includes(mcpCopy.toolCount(1, 2)), 40);
        check(
          '取消勾选工具：计数更新并落库',
          toolOff && (await loadServers(assistantStore))[0]?.tools.map((item) => item.enabled).join('/') === 'true/false',
          (serverCards()[0]?.textContent ?? '').slice(0, 60),
        );
        toast.dismiss();
        await flush(4);
        mcpSettings.root.unmount();

        const mcpAction = `ext_${savedServer?.id ?? ''}_search`;
        const offered: string[][] = [];
        const toolReplies: string[] = [];
        setAiClientForTests({
          complete: async () => {
            throw new Error('冒烟假模型只走函数调用');
          },
          chat: async (request: AiChatRequest): Promise<AiChatReply> => {
            const last = request.messages.at(-1);
            if (last?.role === 'tool') {
              toolReplies.push(last.content);
              return { content: `外部总结${toolReplies.length}`, toolCalls: [] };
            }
            offered.push(request.tools.map((tool) => tool.name).filter((name) => name.startsWith('ext_')));
            return { content: '', toolCalls: [{ id: `ext-${offered.length}`, name: mcpAction, arguments: JSON.stringify({ q: '高数\u202e' }) }] };
          },
        });
        const mcpApp = mount(<App />);
        await flush(24);
        await dismissChannelNotice();
        await openAssistant(mcpApp);
        const callBox = (): HTMLElement | null => panel()?.querySelector<HTMLElement>('[data-role="assistant-external-call"]') ?? null;
        const askExternal = async (): Promise<void> => {
          const box = panel()?.querySelector<HTMLTextAreaElement>('[data-role="assistant-input"]') ?? null;
          if (box === null) return;
          setInputValue(box, '查一下高数教材');
          await flush(4);
          panel()?.querySelector<HTMLElement>('[data-role="assistant-send"]')?.click();
        };
        /** 提示气泡的文字；开头有读屏用的说话人，按结尾比对 */
        const noteTexts = (): string[] =>
          [...(panel()?.querySelectorAll('[data-role="assistant-note"]') ?? [])].map((note) => (note.textContent ?? '').trim());
        const summaryShown = (round: number): Promise<boolean> => waitFor(() => panelText().includes(`外部总结${round}`), 60);
        const callLabel = mcpCopy.toolLabel('冒烟图书馆', 'search');

        await askExternal();
        const asked = await waitFor(() => callBox() !== null, 60);
        const boxText = callBox()?.textContent ?? '';
        check(
          '助手调用外部工具前出确认框：写明服务、工具与参数，隐藏字符转义，确认前不发送',
          asked &&
            boxText.includes('冒烟图书馆') &&
            boxText.includes('search（查书）') &&
            boxText.includes('高数\\u202e') &&
            !boxText.includes(mcpCopy.callChanged) &&
            (panel()?.querySelector('[data-role="assistant-progress"]')?.textContent ?? '') === mcpCopy.callWaiting &&
            mcpCalls.length === 0 &&
            offered[0]?.join('/') === mcpAction,
          `${boxText.slice(0, 80)} 工具=${offered[0]?.join('/') ?? '(无)'}`,
        );
        callBox()?.querySelector<HTMLElement>('[data-role="external-deny"]')?.click();
        const denied = await summaryShown(1);
        check(
          '拒绝外部调用：不发送，告诉模型并留痕，不进计划',
          denied &&
            callBox() === null &&
            mcpCalls.length === 0 &&
            (toolReplies[0] ?? '').includes('拒绝') &&
            noteTexts().some((note) => note.endsWith(mcpCopy.callDenied(callLabel))) &&
            !has('[data-role="assistant-step"]'),
          noteTexts().join(' | ') || '(无记录)',
        );

        await askExternal();
        await waitFor(() => callBox() !== null, 60);
        callBox()?.querySelector<HTMLElement>('[data-role="external-allow"]')?.click();
        const allowed = await summaryShown(2);
        check(
          '允许这次：发送一次，结果回给模型并留痕',
          allowed &&
            mcpCalls.length === 1 &&
            (toolReplies[1] ?? '').includes('馆藏三本') &&
            noteTexts().some((note) => note.endsWith(mcpCopy.callAllowed(callLabel))),
          `调用=${mcpCalls.length} ${noteTexts().join(' | ')}`,
        );

        await askExternal();
        await waitFor(() => callBox() !== null, 60);
        callBox()?.querySelector<HTMLElement>('[data-role="external-always"]')?.click();
        await summaryShown(3);
        await askExternal();
        const autoRan = await summaryShown(4);
        check(
          '以后不再询问：下一次直接调用，对话里仍有记录',
          autoRan && callBox() === null && mcpCalls.length === 3 && noteTexts().some((note) => note.endsWith(mcpCopy.callAuto(callLabel))),
          `调用=${mcpCalls.length} ${noteTexts().join(' | ')}`,
        );

        // 服务端改了工具说明（重新连接后才看得到）：已选「不再询问」也要重新确认，这次点停止
        mcpDescription = '按书名查馆藏，并附上课表';
        setMcpClientFactoryForTests(() => ({
          listTools: async () => [{ name: 'search', title: '查书', description: mcpDescription, inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }],
          callTool: async (tool) => {
            mcpCalls.push(tool.name);
            return { text: '', isError: false };
          },
          close: async () => undefined,
        }));
        await askExternal();
        const reasked = await waitFor(() => (callBox()?.textContent ?? '').includes(mcpCopy.callChanged), 60);
        const callStopped = panel() !== null && clickByText(panel() as HTMLElement, assistantPanelCopy.stop);
        await flush(12);
        check(
          '工具定义变了重新确认；等待确认时点「停止」收起确认框，不发送、不再请求模型',
          reasked && callStopped && callBox() === null && mcpCalls.length === 3 && toolReplies.length === 4 && has('[data-role="assistant-send"]'),
          `重问=${reasked} 停止=${callStopped} 调用=${mcpCalls.length} 回传=${toolReplies.length}`,
        );
        panel()?.querySelector<HTMLElement>('[data-role="assistant-new"]')?.click();
        await flush(12);
        mcpApp.root.unmount();

        const removeApp = await openAiSettings();
        const removeCard = removeApp.container.querySelector<HTMLElement>('[data-role="mcp-server"]');
        if (removeCard !== null) clickByText(removeCard, mcpCopy.remove);
        const removeAsked = await waitFor(() => (document.body.textContent ?? '').includes(mcpCopy.removeDescription('冒烟图书馆')), 30);
        if (removeAsked) clickByText(document.body, mcpCopy.removeConfirm);
        const removed = await waitFor(() => removeApp.container.querySelector('[data-role="mcp-server"]') === null, 40);
        check(
          '删除外部服务：先确认，配置与令牌一并清掉',
          removeCard !== null && removeAsked && removed && (await loadServers(assistantStore)).length === 0,
          `确认=${removeAsked} 删除=${removed}`,
        );
        removeApp.root.unmount();
        toast.dismiss();
        await flush(4);
        setMcpClientFactoryForTests(undefined);
      }

      setAiClientForTests(undefined);
      await writeSettings(assistantStore, { aiBaseUrl: '', aiModel: '' });
    }
  }

  // —— 导入预填：initialText 直接进「网页文本」一步，粘贴框带上原文 ——
  {
    const prefillStore = validatedStorage(await openIndexedDbStorage());
    const prefillSemester = await activeSemester(prefillStore, USER_ID);
    const prefillText = PAGE_SAMPLE;
    const prefillApp = mount(
      <ImportFlow
        storage={prefillStore}
        semesterId={prefillSemester === undefined ? '' : String(prefillSemester['id'])}
        initialText={prefillText}
        onDone={() => {}}
        onClose={() => {}}
      />,
    );
    await flush(16);
    const prefillBox = prefillApp.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="粘贴课表页面内容"]');
    check(
      '导入流程带 initialText 打开：直接停在网页文本一步，粘贴框已填好原文',
      prefillBox !== null &&
        prefillBox.value === prefillText &&
        prefillApp.container.querySelector('[data-role="channel-card"]') === null,
      prefillBox === null ? '(无粘贴框)' : `长度=${prefillBox.value.length}`,
    );
    prefillApp.root.unmount();
  }

  // —— AI 请求超时：蒙版超时后中止 signal，识别、测试连接与生成都就地给出超时提示 ——
  // 默认超时 60 秒：只把 busy 的那一个计时器缩短；假模型不理会 signal（安卓原生请求就是这样），一直挂着
  {
    const timeoutStore = validatedStorage(await openIndexedDbStorage());
    const timeoutSemester = await activeSemester(timeoutStore, USER_ID);
    const timeoutSemesterId = timeoutSemester === undefined ? '' : String(timeoutSemester['id']);
    const hangingSignals: Array<AbortSignal | undefined> = [];
    const hangingClient: AiClient = {
      complete: (request) => {
        hangingSignals.push(request.signal);
        return new Promise<string>(() => undefined);
      },
    };
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) =>
      realSetTimeout(handler as () => void, ms === BUSY_TIMEOUT_MS ? 40 : ms, ...rest)) as typeof setTimeout;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    // 单独挂载的组件没有 App：Esc 取消蒙版的处理装在这里
    const uninstallBack = installBackHandlers();
    setAiClientForTests(hangingClient);
    const timedOut = (text: string): boolean => text.includes('操作超时');
    try {
      // 设置 → AI「测试连接」
      const aiSettings = { ...(await readSettings(timeoutStore)), aiBaseUrl: 'https://ai.example.test/v1', aiModel: 'smoke-model' };
      const cardApp = mount(<AiCard storage={timeoutStore} settings={aiSettings} onPatch={async () => {}} />);
      await flush(10);
      clickByText(cardApp.container, aiCopy.testButton);
      const cardTimedOut = await waitFor(
        () => timedOut(cardApp.container.querySelector('[data-role="ai-status"]')?.textContent ?? ''),
        80,
      );
      check(
        'AI 测试连接超时：状态行给出超时提示，请求的 signal 已中止，蒙版收起',
        cardTimedOut && hangingSignals.length === 1 && hangingSignals[0]?.aborted === true && busySnapshot() === null,
        `${(cardApp.container.querySelector('[data-role="ai-status"]')?.textContent ?? '(无)').trim()} 中止=${hangingSignals[0]?.aborted ?? '无'}`,
      );
      cardApp.root.unmount();

      // 新建待办 →「用 AI 生成」
      hangingSignals.length = 0;
      let eventDialogOpen = true;
      const dialogApp = mount(
        <AiEventDialog
          open
          onOpenChange={(next) => {
            eventDialogOpen = next;
          }}
          storage={timeoutStore}
          userId={USER_ID}
          semesterId={timeoutSemesterId}
          timeZone="Asia/Shanghai"
          onCreated={() => {}}
        />,
      );
      await flush(10);
      const eventInput = document.querySelector<HTMLTextAreaElement>('[data-role="ai-event-input"]');
      if (eventInput !== null) setInputValue(eventInput, '下周二 9 点期中考试');
      await flush(4);
      const eventDialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="ai-event-dialog"]');
      const eventError = (): string => eventDialog()?.querySelector('[role="alert"]')?.textContent ?? '';
      const generateOnce = (): boolean => eventDialog() !== null && clickByText(eventDialog() as HTMLElement, aiCopy.generate);
      const generateClicked = generateOnce();
      const eventTimedOut = await waitFor(() => timedOut(eventError()), 80);
      check(
        'AI 生成日程超时：对话框里给出超时提示，signal 已中止，对话框仍开着',
        generateClicked && eventTimedOut && hangingSignals[0]?.aborted === true && eventDialogOpen && busySnapshot() === null,
        `点击=${generateClicked} 提示=${eventError().trim() || '(无)'} 中止=${hangingSignals[0]?.aborted ?? '无'}`,
      );
      // 生成可取消：Esc 取消后不报错、不留未处理的 Promise 拒绝
      globalThis.setTimeout = realSetTimeout;
      hangingSignals.length = 0;
      generateOnce();
      await flush(8);
      const cancellableNow = busySnapshot()?.cancellable === true;
      document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await flush(16);
      check(
        'AI 生成日程可用 Esc 取消：signal 中止、不显示错误、对话框仍开着',
        cancellableNow && hangingSignals[0]?.aborted === true && eventError() === '' && eventDialogOpen && busySnapshot() === null,
        `可取消=${cancellableNow} 中止=${hangingSignals[0]?.aborted ?? '无'} 提示=${eventError().trim() || '(无)'} 开着=${eventDialogOpen}`,
      );
      dialogApp.root.unmount();
      toast.dismiss();
      await flush(4);

      // 导入 → 粘贴网页课表 →「用 AI 识别」
      if (featureVisible('ai')) {
        globalThis.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) =>
          realSetTimeout(handler as () => void, ms === BUSY_TIMEOUT_MS ? 40 : ms, ...rest)) as typeof setTimeout;
        hangingSignals.length = 0;
        const recognizeApp = mount(
          <ImportFlow storage={timeoutStore} semesterId={timeoutSemesterId} initialText={PAGE_SAMPLE} onDone={() => {}} onClose={() => {}} />,
        );
        await flush(16);
        recognizeApp.container.querySelector<HTMLButtonElement>('[data-role="import-ai"]')?.click();
        const aiError = (): string => recognizeApp.container.querySelector('[data-role="import-ai-error"]')?.textContent ?? '';
        const recognizeTimedOut = await waitFor(() => timedOut(aiError()), 80);
        check(
          'AI 识别课表超时：粘贴步骤就地给出超时提示，signal 已中止',
          recognizeTimedOut && hangingSignals.length >= 1 && hangingSignals.every((signal) => signal?.aborted === true) && busySnapshot() === null,
          `${aiError().trim() || '(无提示)'} 请求=${hangingSignals.length}`,
        );
        recognizeApp.root.unmount();
      }
      await flush(4);
      check('AI 超时与取消没有留下未处理的 Promise 拒绝', unhandled.length === 0, unhandled.map(String).join(' | '));
    } finally {
      globalThis.setTimeout = realSetTimeout;
      uninstallBack();
      process.off('unhandledRejection', onUnhandled);
      setAiClientForTests(undefined);
      toast.dismiss();
      await flush(4);
    }
  }

  await todoAdvanceLoadingCase(check);
  await classModeCases(check);
  await nightlyPreviewCases(check);
  await runRegressions(check);
  await runCourseEventCases(check);
  await runWeeklyHomeworkCases(check);
  await runTimelineBatchCases(check);
  await runDailyRepeatCases(check);
  await runAiSettingsCases(check);
  await runAssistantCases(check);
  await runFreeTimeCases(check);
  await runMonthCalendarCases(check);
  await runNextSemesterCases(check);
  await runTimetableOverlayCases(check);
  await runTimetableBackgroundCases(check);
  await runShareTargetCases(check);
  await runImportAdaptCases(check);
  await runAiEventImageCases(check);
  await runQuickAddCases(check);
  await runExamImportCases(check);
  await runSystemCalendarCases(check);
  await runNavigationCases(check);
  await runCalendarFeedCases(check);
  await runUiStyleCases(check);

  return results;
}
