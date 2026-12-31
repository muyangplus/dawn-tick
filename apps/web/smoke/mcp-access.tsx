// 设置 → AI 的「外部 AI 访问」与写入确认框：桌面端桥是桩，挂载真实的区块、对话框与 useMcpAccess。
import {
  createCourse,
  createSemester,
  DEFAULT_SETTINGS,
  MemoryStorage,
  validatedStorage,
  type CourseRow,
  type SqlDriver,
  type Storage,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import type { AssistantHost } from '../src/assistant/host.ts';
import { McpAccessDialog } from '../src/components/mcp-access-dialog.tsx';
import { ConfirmDialogHost } from '../src/components/ui/confirm-dialog.tsx';
import { toast, Toaster } from '../src/components/ui/toaster.tsx';
import { mcpAccessCopy as copy } from '../src/copy/mcp-access.ts';
import { activeSqlDriver, setActiveSqlDriver } from '../src/db/active-driver.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { MCP_ACCESS_EVENT } from '../src/lib/native.ts';
import { loadAccessConfig } from '../src/mcp-access/config.ts';
import { accessState, connectAccess, updateAccess } from '../src/mcp-access/service.ts';
import { useMcpAccess } from '../src/mcp-access/use-mcp-access.ts';
import { McpAccessBlock } from '../src/screens/settings/mcp-access-block.tsx';
import { clickByText, flush, mount, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

interface Listen {
  port: number;
  lan: boolean;
  token: string;
}

/** 装上只认外部 AI 命令的桌面端桥；`send` 相当于外部软件发来一次工具调用。 */
function installDesktop() {
  const callbacks: Array<(event: unknown) => void> = [];
  const starts: Listen[] = [];
  const replies = new Map<number, string>();
  const queue: Array<{ id: number; body: string }> = [];
  let handler: number | null = null;
  let nextId = 0;
  const invoke = async (command: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    switch (command) {
      case 'plugin:event|listen':
        if (args['event'] === MCP_ACCESS_EVENT) handler = args['handler'] as number;
        return 1;
      case 'mcp_access_start':
        starts.push(args as unknown as Listen);
        return { port: args['port'], lanHost: null, program: 'C:\\DawnTick\\dawn-tick.exe' };
      case 'backup_target':
        return { name: 'smoke.db', path: 'smoke.db', sqlLiteral: "'smoke.db'" };
      case 'list_backups':
        return [];
      case 'mcp_access_poll':
        return queue.shift() ?? null;
      case 'mcp_access_respond':
        replies.set(args['id'] as number, args['body'] as string);
        return undefined;
      default:
        return undefined;
    }
  };
  const internals = { invoke, transformCallback: (callback: (event: unknown) => void) => callbacks.push(callback) - 1 };
  const scopes = [globalThis, window] as unknown as Array<{ __TAURI_INTERNALS__?: unknown; __TAURI_EVENT_PLUGIN_INTERNALS__?: unknown }>;
  for (const scope of scopes) {
    scope.__TAURI_INTERNALS__ = internals;
    // 撤掉桥之后才卸载的界面还会来注销监听，这个留着
    scope.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  }
  return {
    starts,
    replies,
    send(name: string, args: Record<string, unknown>): number {
      nextId += 1;
      queue.push({ id: nextId, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
      if (handler !== null) callbacks[handler]?.({ event: MCP_ACCESS_EVENT, id: 1, payload: null });
      return nextId;
    },
    restore(): void {
      for (const scope of scopes) delete scope.__TAURI_INTERNALS__;
    },
  };
}

function Harness({ storage }: { storage: Storage }) {
  useMcpAccess({ storage, userId: USER_ID, settings: DEFAULT_SETTINGS, timeZone: 'Asia/Shanghai', onDataChanged: () => undefined });
  return (
    <>
      <McpAccessBlock />
      <McpAccessDialog />
      <ConfirmDialogHost />
      <Toaster mode="light" />
    </>
  );
}

const byRole = <T extends HTMLElement = HTMLElement>(role: string): T | null => document.querySelector<T>(`[data-role="${role}"]`);

/** 已有学期的主界面里也要弹出确认框：服务直接接上，界面是完整的 App。 */
async function mainScreenCase(check: Check, storage: Storage, courseId: string): Promise<void> {
  const requests = [{ id: 1, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delete_course', arguments: { id: courseId } } }) }];
  let notify = (): void => undefined;
  setStorageOpenerForTests(async () => storage);
  const app = mount(<App />);
  const disconnect = connectAccess({
    storage,
    bridge: {
      start: async ({ port }) => ({ port }),
      stop: async () => undefined,
      poll: async () => requests.shift() ?? null,
      respond: async () => undefined,
      onRequest: async (listener) => {
        notify = listener;
        return () => undefined;
      },
    },
    context: () => ({ storage, userId: USER_ID, now: () => Date.now(), timeZone: 'Asia/Shanghai', host: {} as AssistantHost }),
    canWrite: () => true,
    snapshot: async () => true,
    onDataChanged: () => undefined,
    onWaiting: () => undefined,
    waitMs: () => 0,
  });
  try {
    const main = await waitFor(() => app.container.querySelector('[data-role="view-root"]') !== null, 80);
    await updateAccess({ enabled: true });
    notify();
    const pending = await waitFor(() => accessState().view.waiting.length === 1, 60);
    const shown = await waitFor(() => byRole('mcp-access-dialog') !== null, 40);
    check('外部 AI 请求改动：在主界面（已有学期）弹出确认框', main && pending && shown, `主界面=${main} 等待=${pending} 弹出=${shown}`);
  } finally {
    disconnect();
    await flush(8);
    app.root.unmount();
    app.container.remove();
    setStorageOpenerForTests(null);
    toast.dismiss();
    await flush(4);
  }
}

export async function runMcpAccessCases(check: Check): Promise<void> {
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, { userId: USER_ID, name: '外部访问', startDate: '2026-09-07', totalWeeks: 20, timeZone: 'Asia/Shanghai' });
  const course = await createCourse(storage, { semesterId: String(semester['id']), name: '高等数学' });
  const courseId = String(course['id']);
  const courseName = async (): Promise<string | undefined> => (await storage.collection<CourseRow>('courses').get(courseId))?.name;

  const desktop = installDesktop();
  // 桌面端快照走 SQLite：记下做快照时的课程名，核对先后
  const snapshots: Array<string | undefined> = [];
  const previousDriver = activeSqlDriver();
  setActiveSqlDriver({
    all: async (sql: string) => {
      if (sql.startsWith('VACUUM INTO')) snapshots.push(await courseName());
      return [];
    },
  } as unknown as SqlDriver);
  const app = mount(<Harness storage={storage} />);
  try {
    await flush(12);
    const toggle = byRole('mcp-access-enable');
    check(
      '外部 AI 访问：桌面端显示区块，默认关闭，不监听',
      toggle?.getAttribute('aria-checked') === 'false' && byRole('mcp-access-status') === null && desktop.starts.length === 0,
      `开关=${toggle?.getAttribute('aria-checked') ?? '(无)'} 监听=${desktop.starts.length}`,
    );

    toggle?.click();
    const asked = await waitFor(() => (document.body.textContent ?? '').includes(copy.enableDescription), 30);
    const startsBefore = desktop.starts.length;
    clickByText(document.body, copy.enableConfirm);
    const status = (): string => byRole('mcp-access-status')?.textContent ?? '';
    const listening = await waitFor(() => status().includes(copy.listening(0)), 60);
    const token = desktop.starts[0]?.token ?? '';
    check(
      '外部 AI 访问：开启前先确认，之后显示状态与本机地址，不显示令牌',
      asked &&
        startsBefore === 0 &&
        listening &&
        token.length === 64 &&
        (app.container.textContent ?? '').includes(`http://127.0.0.1:${desktop.starts[0]?.port}/mcp`) &&
        !(document.body.textContent ?? '').includes(token) &&
        (await loadAccessConfig(storage)).enabled,
      `确认=${asked} 状态=${status() || '(无)'} 令牌长度=${token.length}`,
    );

    const allow = (): HTMLButtonElement | null => byRole<HTMLButtonElement>('mcp-access-allow');
    const first = desktop.send('update_course', { id: courseId, name: '高数' });
    const shown = await waitFor(() => byRole('mcp-access-dialog') !== null, 60);
    const dialogText = byRole('mcp-access-dialog')?.textContent ?? '';
    const lockedAtFirst = allow()?.disabled === true;
    const nameBefore = await courseName();
    const ready = await waitFor(() => allow()?.disabled === false, 400);
    allow()?.click();
    const applied = await waitFor(() => desktop.replies.has(first) && byRole('mcp-access-dialog') === null, 100);
    check(
      '外部 AI 请求修改：弹出确认框，刚弹出时不能点允许；允许后先做快照再写入并答复',
      shown && dialogText.includes('高等数学') && lockedAtFirst && nameBefore === '高等数学' && ready && applied && snapshots.join('|') === '高等数学' && (await courseName()) === '高数',
      `弹出=${shown} 锁定=${lockedAtFirst} 可点=${ready} 答复=${applied} 快照=${snapshots.join('|') || '(无)'} 课程=${await courseName()}`,
    );

    const second = desktop.send('delete_course', { id: courseId });
    await waitFor(() => byRole('mcp-access-deny') !== null, 60);
    byRole('mcp-access-deny')?.click();
    const denied = await waitFor(() => desktop.replies.has(second) && byRole('mcp-access-dialog') === null, 100);
    const row = await storage.collection<CourseRow>('courses').get(courseId);
    check(
      '外部 AI 请求删除：全部拒绝后不写入，访问记录留痕',
      denied && (desktop.replies.get(second) ?? '').includes('拒绝') && row?.deleted_at === null && (byRole('mcp-access-log')?.textContent ?? '').includes(copy.logKind.denied),
      `答复=${desktop.replies.get(second) ?? '(无)'}`,
    );
  } finally {
    app.root.unmount();
    app.container.remove();
    toast.dismiss();
    // 断开在后台进行，要用到桥
    await flush(8);
    setActiveSqlDriver(previousDriver);
    desktop.restore();
  }
  await mainScreenCase(check, storage, courseId);
}
