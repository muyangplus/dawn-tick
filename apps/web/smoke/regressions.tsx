// 需要真实渲染才能看出对错的回归用例：每条独立挂载，不依赖前面用例留下的界面。
import { useState } from 'react';
import {
  createSemester,
  maskToWeeks,
  MemoryStorage,
  readSettings,
  setPresetOverride,
  validatedStorage,
  writeSettings,
  type AppSettings,
  type CourseRow,
  type CourseScheduleRow,
  type EventRow,
  type Storage,
  type StoreName,
} from '@dawn-tick/core';
import { RemoteNewerDialog } from '../src/components/app-dialogs.tsx';
import { GlobalShortcutSettings } from '../src/components/global-shortcut-settings.tsx';
import { lazyScreen } from '../src/components/lazy-screen.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { appShellCopy } from '../src/copy/app-shell.ts';
import { courseFormCopy } from '../src/copy/timetable-course-form.ts';
import { importPasteCopy } from '../src/copy/import-paste.ts';
import { lanSyncPanelCopy } from '../src/copy/sync-lan-panel.ts';
import { webdavCopy } from '../src/copy/sync-webdav.ts';
import { globalShortcutsCopy } from '../src/copy/settings-global-shortcuts.ts';
import { storageCopy } from '../src/copy/backup-storage.ts';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { applyGlobalShortcuts } from '../src/lib/global-shortcuts.ts';
import { useTextDraft } from '../src/lib/use-text-draft.ts';
import { createPairing, handleLanRequest, hashToken, type LanServerContext, type TrustedToken } from '../src/lan-sync.ts';
import { clearPendingRestart, pendingRestartSources } from '../src/pending-restart.ts';
import { CourseForm } from '../src/screens/course-form.tsx';
import { ImportFlow } from '../src/screens/import/import-flow-view.tsx';
import { LanSyncBlock } from '../src/screens/settings/lan-sync-block.tsx';
import { StorageCard } from '../src/screens/settings/storage-card.tsx';
import { WebdavBlock } from '../src/screens/settings/webdav-block.tsx';
import { TodoForm } from '../src/screens/todo-form.tsx';
import { blurInput, clickByText, flush, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const SAMPLE_PAGE = `<table id="kbtable"><tr>
  <td id="1-1"><div><span class="title">整学期课程</span><p>张老师</p><p>教三-401</p><p>1-20周</p></div></td>
</tr></table>`;

async function newStorage(totalWeeks: number): Promise<{ storage: Storage; semesterId: string }> {
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '测试学期',
    startDate: '2026-09-07',
    totalWeeks,
    timeZone: 'Asia/Shanghai',
  });
  return { storage, semesterId: String(semester['id']) };
}

async function liveRows<T extends { deleted_at: number | null }>(storage: Storage, name: StoreName): Promise<T[]> {
  return (await storage.collection<T>(name).getAll()).filter((row) => row.deleted_at === null);
}

/** 指定的表第一次写入失败，之后恢复。 */
function failFirstWrite(storage: Storage, name: StoreName): Storage {
  let broken = true;
  const wrap = Object.create(storage) as Storage;
  wrap.collection = ((store: StoreName) => {
    const inner = storage.collection(store);
    if (store !== name || !broken) return inner;
    const copy = Object.create(inner) as typeof inner;
    const refuse = async (): Promise<never> => {
      broken = false;
      throw new Error('磁盘已满');
    };
    copy.put = refuse;
    copy.putMany = refuse;
    return copy;
  }) as Storage['collection'];
  return wrap;
}

/** 装上桌面端桥，返回还原函数。 */
function installTauri(invoke: (command: string, args: Record<string, unknown>) => unknown): () => void {
  const internals = {
    invoke: async (command: string, args: Record<string, unknown> = {}) => invoke(command, args),
    transformCallback: (callback: (event: unknown) => void) => {
      callbacks.push(callback);
      return callbacks.length - 1;
    },
  };
  for (const scope of [globalThis, window] as object[]) {
    Object.defineProperty(scope, '__TAURI_INTERNALS__', { value: internals, configurable: true });
    Object.defineProperty(scope, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
      value: { unregisterListener: () => {} },
      configurable: true,
    });
  }
  return () => {
    for (const scope of [globalThis, window] as object[]) {
      Reflect.deleteProperty(scope, '__TAURI_INTERNALS__');
      Reflect.deleteProperty(scope, '__TAURI_EVENT_PLUGIN_INTERNALS__');
    }
  };
}

const callbacks: Array<(event: unknown) => void> = [];

async function textDraftCases(check: Check): Promise<void> {
  const saves: string[] = [];
  /** 每次保存都停在这里，由用例决定成功还是失败 */
  let settle: Array<(ok: boolean) => void> = [];
  function Probe() {
    const [saved, setSaved] = useState('原值');
    const draft = useTextDraft(saved, (value) => {
      saves.push(value);
      return new Promise<void>((resolve, reject) => {
        settle.push((ok) => {
          if (!ok) return reject(new Error('磁盘已满'));
          setSaved(value);
          resolve();
        });
      });
    });
    return <input data-role="draft-probe" {...draft.input} />;
  }
  const open = async (): Promise<{ input: HTMLInputElement; unmount: () => void }> => {
    saves.length = 0;
    settle = [];
    const view = mount(<Probe />);
    await flush(2);
    return { input: view.container.querySelector('input') as HTMLInputElement, unmount: () => view.root.unmount() };
  };
  const finish = async (ok = true): Promise<void> => {
    settle.shift()?.(ok);
    await flush(2);
  };

  const typing = await open();
  setInputValue(typing.input, '甲');
  setInputValue(typing.input, '甲乙');
  await flush(2);
  const whileTyping = saves.length;
  blurInput(typing.input);
  await flush(2);
  await finish();
  blurInput(typing.input);
  await flush(2);
  check(
    '设置文本框：输入时不保存，离开输入框只保存一次',
    whileTyping === 0 && saves.join() === '甲乙' && typing.input.value === '甲乙',
    `输入时=${whileTyping} 保存=${saves.join('|')} 显示=${typing.input.value}`,
  );
  setInputValue(typing.input, '丙');
  await flush(2);
  typing.unmount();
  await flush(2);
  check('设置文本框：没离开输入框就切走页面，补存最后的内容', saves.join() === '甲乙,丙', saves.join('|'));

  const racing = await open();
  setInputValue(racing.input, '甲');
  blurInput(racing.input);
  await flush(2);
  setInputValue(racing.input, '原值');
  blurInput(racing.input);
  await finish();
  await finish();
  check(
    '设置文本框：保存途中改回原值，以最后输入的为准',
    saves.at(-1) === '原值' && racing.input.value === '原值',
    `保存=${saves.join('|')} 显示=${racing.input.value}`,
  );
  racing.unmount();

  const failing = await open();
  setInputValue(failing.input, '甲');
  blurInput(failing.input);
  await flush(2);
  await finish(false);
  const kept = failing.input.value;
  blurInput(failing.input);
  await flush(2);
  await finish();
  check(
    '设置文本框：保存失败时内容留在框里，再次离开重新保存',
    kept === '甲' && saves.join() === '甲,甲' && failing.input.value === '甲',
    `失败后=${kept} 保存=${saves.join('|')}`,
  );
  failing.unmount();
}

async function webdavAddressCase(check: Check): Promise<void> {
  const { storage } = await newStorage(16);
  const initial = await readSettings(storage);
  const patches: Array<Partial<AppSettings>> = [];
  function Host() {
    const [settings, setSettings] = useState(initial);
    return (
      <WebdavBlock
        storage={storage}
        settings={settings}
        onPatch={async (patch) => {
          patches.push(patch);
          await writeSettings(storage, patch);
          setSettings(await readSettings(storage));
        }}
        onChanged={() => {}}
        onSettingsReplaced={async () => {}}
        onSnapshotsChanged={async () => {}}
      />
    );
  }
  const view = mount(<Host />);
  await flush(4);
  const input = view.container.querySelector<HTMLInputElement>('[data-role="webdav-url"]') as HTMLInputElement;
  for (const text of ['https://d', 'https://dav.example.com', 'https://dav.example.com/dav']) setInputValue(input, text);
  await flush(4);
  const early = patches.length;
  blurInput(input);
  await flush(4);
  check(
    'WebDAV 地址：逐字输入不写设置，离开后写入完整地址',
    early === 0 && patches.length === 1 && (await readSettings(storage)).webdavUrl === 'https://dav.example.com/dav',
    `输入时=${early} 写入=${patches.length}`,
  );
  const labels = (): string[] =>
    [...document.querySelectorAll('[role="dialog"] button')].map((button) => button.getAttribute('aria-label') ?? '');
  view.container.querySelector<HTMLElement>(`button[aria-label="${webdavCopy.downloadLabel}"]`)?.click();
  await waitFor(() => labels().length > 0);
  check(
    'WebDAV 下载对话框可选合并、只应用设置与恢复整库',
    ['下载并合并', webdavCopy.applySettingsLabel, webdavCopy.restoreAllLabel].every((label) => labels().includes(label)),
    labels().join('|'),
  );
  view.root.unmount();
  await flush(4);

  const applied: string[] = [];
  const newer = mount(
    <RemoteNewerDialog info={{ name: 'DawnTick-backup.zip', detail: null }} onClose={() => {}} onApply={(mode) => applied.push(mode)} />,
  );
  await waitFor(() => labels().length > 0);
  const offered = labels();
  document.querySelector<HTMLElement>('[role="dialog"] button[aria-label="下载并合并"]')?.click();
  check(
    '「远端有较新的备份」有「下载并合并」，点击按合并应用',
    offered.includes('下载并合并') && applied.join() === 'merge',
    `按钮=${offered.join('|')} 应用=${applied.join()}`,
  );
  newer.root.unmount();
  await flush(4);
}

async function lanSessionCase(check: Check): Promise<void> {
  const remote = await newStorage(16);
  const local = await newStorage(16);
  const pairing = createPairing();
  let context: LanServerContext = { storage: remote.storage, pairing, tokens: [] as TrustedToken[] };
  const seen: string[] = [];
  /** 每次拉取用的是不是服务端当前这枚令牌；旧令牌在新的用上之前也能通过，只看状态码分不出来 */
  const latest: boolean[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const token = (new Headers(init.headers).get('authorization') ?? '').replace('Bearer ', '');
    if (url.pathname === '/export') latest.push(context.tokens.some((item) => item.tokenHash === hashToken(token)));
    const reply = await handleLanRequest(context, {
      method: init.method ?? 'GET',
      path: url.pathname,
      query: url.search.slice(1),
      authorization: new Headers(init.headers).get('authorization'),
      body: typeof init.body === 'string' ? init.body : '',
    });
    context = {
      ...context,
      pairing: reply.consumePairing === true ? null : context.pairing,
      tokens: reply.tokens ?? context.tokens,
    };
    seen.push(`${url.pathname} ${reply.status}`);
    return new Response(reply.body, { status: reply.status });
  }) as typeof fetch;
  window.localStorage.removeItem('dt.lan.pairings.v1');
  try {
    // 扫码带来对方的真实设备 id：记录 id 不再是「地址:端口」
    const view = mount(
      <LanSyncBlock
        storage={local.storage}
        onSettingsReplaced={async () => {}}
        onChanged={() => {}}
        pendingPair={{ id: 1, payload: { host: '192.168.1.77', port: 8765, code: pairing.code, name: '书房电脑', deviceId: 'dev-smoke77' } }}
      />,
    );
    const probed = await waitFor(() => seen.includes('/pair/refresh 200'), 80);
    await flush(8);
    const pull = view.container.querySelector<HTMLButtonElement>(`button[aria-label="${lanSyncPanelCopy.pullButton}"]`);
    pull?.click();
    await waitFor(() => seen.some((item) => item.startsWith('/export')), 40);
    await flush(4);
    pull?.click();
    await waitFor(() => seen.filter((item) => item.startsWith('/export')).length >= 2, 40);
    const exports = seen.filter((item) => item.startsWith('/export'));
    check(
      '局域网同步：配对后自动探测换了令牌，面板仍能连续拉取',
      probed && exports.length >= 2 && exports.every((item) => item === '/export 200') && latest.every(Boolean),
      `${seen.join(' → ')} 新令牌=${latest.join()}`,
    );
    view.root.unmount();
  } finally {
    globalThis.fetch = original;
    window.localStorage.removeItem('dt.lan.pairings.v1');
    toast.dismiss();
    await flush(4);
  }
}

async function formRetryCases(check: Check): Promise<void> {
  const course = await newStorage(16);
  const courseView = mount(
    <CourseForm
      open
      onOpenChange={() => {}}
      storage={failFirstWrite(course.storage, 'course_schedules')}
      semesterId={course.semesterId}
      semesterStart="2026-09-07"
      totalWeeks={16}
      preset="vivid"
      slots={[]}
      onCreated={() => {}}
    />,
  );
  await flush(6);
  const courseForm = document.querySelector<HTMLElement>('[data-role="course-form"]');
  const nameInput = courseForm?.querySelector<HTMLInputElement>('input');
  if (nameInput !== null && nameInput !== undefined) setInputValue(nameInput, '高等数学');
  await flush(2);
  if (courseForm !== null) clickByText(courseForm, courseFormCopy.save);
  await flush(8);
  const courseError = (courseForm?.textContent ?? '').includes('磁盘已满');
  if (courseForm !== null) clickByText(courseForm, courseFormCopy.save);
  await flush(8);
  const courses = await liveRows<CourseRow>(course.storage, 'courses');
  check(
    '课程表单：保存失败后再点保存，只留一门课',
    courseError && courses.length === 1 && (await liveRows<CourseScheduleRow>(course.storage, 'course_schedules')).length === 1,
    `报错=${courseError} 课程=${courses.length}`,
  );
  courseView.root.unmount();
  await flush(4);

  const todo = await newStorage(16);
  const todoView = mount(
    <TodoForm
      open
      onOpenChange={() => {}}
      storage={failFirstWrite(todo.storage, 'reminders')}
      userId={USER_ID}
      semesterId={todo.semesterId}
      timeZone="Asia/Shanghai"
      onCreated={() => {}}
    />,
  );
  await flush(6);
  const titleInput = document.querySelector<HTMLInputElement>(`input[aria-label="${todoFormCopy.titleLabel.todo}"]`);
  if (titleInput !== null) setInputValue(titleInput, '交材料');
  await flush(2);
  clickByText(document.body, todoFormCopy.saveButton);
  await flush(8);
  const afterFailure = (await liveRows<EventRow>(todo.storage, 'events')).length;
  clickByText(document.body, todoFormCopy.saveButton);
  await flush(8);
  const events = await liveRows<EventRow>(todo.storage, 'events');
  check(
    '待办表单：提醒写失败后再点保存，只留一条',
    afterFailure === 0 && events.length === 1 && events[0]?.title === '交材料',
    `失败后=${afterFailure} 重试后=${events.length}`,
  );
  todoView.root.unmount();
  toast.dismiss();
  await flush(4);
}

async function importWeeksCases(check: Check): Promise<void> {
  // 前面的用例装过假预设，识别规则换回内置的
  setPresetOverride(null);
  const maxWeekAfterImport = async (storage: Storage, container: HTMLElement): Promise<number> => {
    await waitFor(() => container.querySelector('[data-role="import-preview"]') !== null, 40);
    clickByText(container, '导入 1 条');
    await waitFor(() => (container.textContent ?? '').includes('导入完成'), 40);
    const rows = await liveRows<CourseScheduleRow>(storage, 'course_schedules');
    return Math.max(0, ...rows.flatMap((row) => maskToWeeks(row.weeks_mask, 30)));
  };

  const pasted = await newStorage(16);
  const paste = mount(
    <ImportFlow storage={pasted.storage} semesterId={pasted.semesterId} initialText={SAMPLE_PAGE} onDone={() => {}} onClose={() => {}} />,
  );
  await flush(8);
  clickByText(paste.container, importPasteCopy.recognize);
  const pastedMax = await maxWeekAfterImport(pasted.storage, paste.container);
  check('粘贴导入：16 周的学期不写出第 17 周以后的课', pastedMax === 16, `最大周次=${pastedMax}`);
  paste.root.unmount();

  const missing = mount(
    <ImportFlow storage={pasted.storage} semesterId="不存在的学期" initialText={SAMPLE_PAGE} onDone={() => {}} onClose={() => {}} />,
  );
  await flush(8);
  clickByText(missing.container, importPasteCopy.recognize);
  await flush(8);
  const missingText = missing.container.querySelector('[data-role="import-recognize-error"]')?.textContent ?? '';
  check('粘贴导入：学期已不存在时就地提示', missingText.includes(importPasteCopy.noSemester), missingText);
  missing.root.unmount();

  const windowed = await newStorage(16);
  callbacks.length = 0;
  const listeners = new Map<string, number>();
  const uninstall = installTauri((command, args) => {
    if (command === 'plugin:event|listen') listeners.set(String(args['event']), Number(args['handler']));
    return null;
  });
  try {
    const flow = mount(
      <ImportFlow storage={windowed.storage} semesterId={windowed.semesterId} onDone={() => {}} onClose={() => {}} />,
    );
    await waitFor(() => listeners.has('import-payload'), 40);
    const handler = callbacks[listeners.get('import-payload') ?? -1];
    handler?.({ event: 'import-payload', id: 1, payload: SAMPLE_PAGE });
    const windowMax = await maxWeekAfterImport(windowed.storage, flow.container);
    check('教务窗口导入：16 周的学期不写出第 17 周以后的课', windowMax === 16, `最大周次=${windowMax}`);
    flow.root.unmount();
  } finally {
    uninstall();
    toast.dismiss();
    await flush(4);
  }
}

async function storageChoiceCase(check: Check): Promise<void> {
  const { storage } = await newStorage(16);
  const requests: unknown[] = [];
  const info = {
    dir: 'D:\\dt-data',
    activeDir: 'C:\\dawn',
    defaultDir: 'C:\\dawn',
    customPath: '',
    portable: false,
    configFile: '',
    writable: true,
    fallbackReason: null,
    dbFile: 'D:\\dt-data\\dawn-tick.db',
    dbExists: true,
    dbBytes: 4096,
    sidecars: [],
    logDir: '',
    needsChoice: false,
  };
  const uninstall = installTauri((command, args) => {
    if (command === 'storage_info') return { ...info, dir: 'C:\\dawn' };
    if (command !== 'set_storage_path') return null;
    requests.push(args['existing']);
    return { ...info, needsChoice: args['existing'] === null };
  });
  clearPendingRestart();
  try {
    const settings = await readSettings(storage);
    const view = mount(
      <StorageCard
        storage={storage}
        settings={settings}
        persistent={null}
        storageKind="SQLite"
        onPatch={async () => {}}
        onOpenExport={() => {}}
        onOpenImport={() => {}}
        onOpenIcs={() => {}}
      />,
    );
    await flush(6);
    const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="storage-existing"]');
    const save = async (): Promise<void> => {
      const input = view.container.querySelector<HTMLInputElement>('[data-role="storage-path"]');
      if (input !== null) setInputValue(input, 'D:\\dt-data');
      clickByText(view.container, storageCopy.saveButton);
      await flush(6);
    };
    await save();
    const asked = dialog() !== null;
    clickByText(document.body, storageCopy.existingCancelButton);
    await flush(6);
    check(
      '存储位置：目标已有数据库时先问，取消后什么都不改',
      asked && dialog() === null && requests.length === 1 && pendingRestartSources().length === 0,
      `弹窗=${asked} 请求=${JSON.stringify(requests)}`,
    );
    await save();
    document.querySelector<HTMLElement>('[data-role="storage-existing-use"]')?.click();
    await flush(6);
    check(
      '存储位置：选「使用已有」后带着选择保存并登记重启',
      requests.at(-1) === 'use' && dialog() === null && pendingRestartSources().includes('storage-path'),
      JSON.stringify(requests),
    );
    view.root.unmount();
  } finally {
    uninstall();
    clearPendingRestart();
    toast.dismiss();
    await flush(4);
  }
}

/** 按需加载的界面：占位、预载与失败重试。 */
async function lazyScreenCases(check: Check): Promise<void> {
  function Body({ label }: { label: string }) {
    return <p>{`内容：${label}`}</p>;
  }
  /** 占位渲染过几次：只看最终界面看不出闪过占位 */
  let placeholders = 0;
  function Placeholder() {
    placeholders += 1;
    return <p>加载中</p>;
  }

  let loads = 0;
  const load = async (): Promise<typeof Body> => {
    loads += 1;
    return Body;
  };
  const First = lazyScreen(load, { fallback: <Placeholder /> });
  const first = mount(<First label="首次" />);
  const shown = await waitFor(() => first.container.textContent === '内容：首次');
  check('按需加载：首次打开先占位，取回后显示内容', shown && placeholders > 0, first.container.textContent ?? '');
  first.root.unmount();

  const Preloaded = lazyScreen(load, { fallback: <Placeholder /> });
  await Preloaded.preload();
  placeholders = 0;
  loads = 0;
  const ready = mount(<Preloaded label="已预载" />);
  await waitFor(() => ready.container.textContent !== '');
  check(
    '按需加载：已预载时首次渲染就是内容，不再加载',
    ready.container.textContent === '内容：已预载' && placeholders === 0 && loads === 0,
    `占位=${placeholders} 加载=${loads}`,
  );
  ready.root.unmount();

  let attempts = 0;
  const Flaky = lazyScreen(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('旧文件已不在');
    return Body;
  });
  const flaky = mount(<Flaky label="重试" />);
  const failed = await waitFor(() => flaky.container.querySelector('[data-role="lazy-screen-error"]') !== null);
  check(
    '按需加载：失败时显示错误与重试',
    failed && (flaky.container.textContent ?? '').includes(appShellCopy.lazyScreen.failed) && attempts === 1,
    `次数=${attempts} ${flaky.container.textContent ?? ''}`,
  );
  clickByText(flaky.container, appShellCopy.lazyScreen.retryButton);
  const retried = await waitFor(() => flaky.container.textContent === '内容：重试');
  check('按需加载：重试成功后显示内容', retried && attempts === 2, `次数=${attempts}`);
  flaky.root.unmount();
}

/** 全局快捷键：录制按键、报错与取消。 */
async function globalShortcutCases(check: Check): Promise<void> {
  const copy = globalShortcutsCopy;
  /** 每次下发给原生层的按键 */
  const sent: string[] = [];
  const uninstall = installTauri((command, args) => {
    if (command !== 'set_global_shortcuts') return undefined;
    const bindings = args['bindings'] as Array<{ action: string; keys: string }>;
    sent.push(bindings.map((item) => item.keys).join());
    // 「快速加待办」的按键总被占用
    return bindings.filter((item) => item.action === 'todo').map((item) => ({ action: item.action, error: '占用' }));
  });
  const initial = { ...(await readSettings(new MemoryStorage())), globalShortcuts: true };
  const patches: Array<Partial<AppSettings>> = [];
  function Host() {
    const [settings, setSettings] = useState(initial);
    return (
      <GlobalShortcutSettings
        supported
        settings={settings}
        onPatch={async (patch) => {
          patches.push(patch);
          const next = { ...settings, ...patch };
          setSettings(next);
          await applyGlobalShortcuts(next);
        }}
      />
    );
  }
  const leaked: string[] = [];
  const onWindowKey = (event: KeyboardEvent): void => void leaked.push(event.code);
  window.addEventListener('keydown', onWindowKey);
  await applyGlobalShortcuts(initial);
  const view = mount(<Host />);
  try {
    await flush(4);
    const field = (label: string): HTMLButtonElement | null =>
      view.container.querySelector<HTMLButtonElement>(`button[aria-label^="${label}："]`);
    const recording = (): HTMLButtonElement | null =>
      view.container.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    const alerts = (): string =>
      [...view.container.querySelectorAll('[role="alert"]')].map((item) => item.textContent ?? '').join('|');
    const start = async (label: string): Promise<void> => {
      const button = field(label);
      button?.focus();
      button?.click();
      await flush(3);
    };
    const press = async (code: string, held: KeyboardEventInit = {}): Promise<void> => {
      recording()?.dispatchEvent(new window.KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...held }));
      await flush(3);
    };
    const both = { ctrlKey: true, altKey: true };

    const occupied = alerts();
    await start(copy.actions.show);
    check(
      '全局快捷键：没注册上的项有提示；点按键进入录制并暂停已注册的',
      occupied === copy.occupied && recording()?.textContent === copy.recording && sent.at(-1) === '',
      `提示=${occupied} 按键=${recording()?.textContent ?? '(无)'} 下发=${sent.join(' / ')}`,
    );

    await press('ControlLeft', { ctrlKey: true });
    const holding = `${alerts()}${recording() === null}`;
    await press('KeyJ', { ctrlKey: true });
    const single = alerts();
    await press('KeyN', both);
    const duplicate = alerts();
    await press('Space', both);
    const unsupported = alerts();
    check(
      '全局快捷键：单个修饰键、与另一项相同、不支持的键都报错，不保存并继续录制',
      holding === 'false' &&
        single.includes('至少同时按住') &&
        duplicate === copy.duplicate(copy.actions.todo) &&
        unsupported === copy.unsupportedKey &&
        recording() !== null &&
        patches.length === 0,
      `只按修饰键=${holding} 单=${single} 同=${duplicate} 不支持=${unsupported} 保存=${JSON.stringify(patches)}`,
    );

    await press('KeyJ', both);
    check(
      '全局快捷键：按下 Ctrl+Alt+J 即保存，结束录制并按新按键注册',
      JSON.stringify(patches) === '[{"globalShortcutShow":"Ctrl+Alt+J"}]' &&
        recording() === null &&
        field(copy.actions.show)?.getAttribute('aria-label') === copy.recordAria(copy.actions.show, 'Ctrl+Alt+J') &&
        sent.at(-1) === 'Ctrl+Alt+J,Ctrl+Alt+N',
      `保存=${JSON.stringify(patches)} 下发=${sent.join(' / ')}`,
    );

    await start(copy.actions.show);
    const paused = sent.at(-1);
    await press('Escape', { key: 'Escape' });
    check(
      '全局快捷键：Esc 取消录制、不保存并恢复注册，录制中的按键不传到 window',
      paused === '' && recording() === null && patches.length === 1 && sent.at(-1) === 'Ctrl+Alt+J,Ctrl+Alt+N' && leaked.length === 0,
      `保存=${patches.length} 下发=${sent.join(' / ')} 传出=${leaked.join() || '(无)'}`,
    );

    view.container.querySelector<HTMLElement>(`button[aria-label="${copy.clearAria(copy.actions.show)}"]`)?.click();
    await flush(3);
    check(
      '全局快捷键：清除后显示未设置，只注册剩下的一项',
      field(copy.actions.show)?.textContent === copy.unset && patches.at(-1)?.globalShortcutShow === '' && sent.at(-1) === 'Ctrl+Alt+N',
      `按键=${field(copy.actions.show)?.textContent ?? '(无)'} 下发=${sent.at(-1) ?? '(无)'}`,
    );
  } finally {
    view.root.unmount();
    view.container.remove();
    window.removeEventListener('keydown', onWindowKey);
    await flush(2);
    await applyGlobalShortcuts({ ...initial, globalShortcuts: false });
    uninstall();
  }
}

export async function runRegressions(check: Check): Promise<void> {
  await textDraftCases(check);
  await webdavAddressCase(check);
  await lanSessionCase(check);
  await formRetryCases(check);
  await importWeeksCases(check);
  await storageChoiceCase(check);
  await lazyScreenCases(check);
  await globalShortcutCases(check);
}
