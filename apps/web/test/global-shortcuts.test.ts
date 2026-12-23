import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import {
  applyGlobalShortcuts,
  globalShortcutBindings,
  resumeGlobalShortcuts,
  suspendGlobalShortcuts,
  useGlobalShortcutFailures,
  type GlobalShortcutAction,
  type GlobalShortcutBinding,
  type GlobalShortcutSettings,
} from '../src/lib/global-shortcuts.ts';
import { QUICK_ACTION_EVENT } from '../src/lib/native.ts';
import { QUICK_ACTIONS } from '../src/lib/quick-actions.ts';
import { clearLogs, logEntries } from '../src/log.ts';

const ON: GlobalShortcutSettings = {
  globalShortcuts: true,
  globalShortcutShow: 'Ctrl+Alt+K',
  globalShortcutTodo: 'Ctrl+Alt+N',
};
const OFF: GlobalShortcutSettings = { ...ON, globalShortcuts: false };
const BOTH: GlobalShortcutBinding[] = [
  { action: 'show', keys: 'Ctrl+Alt+K' },
  { action: 'todo', keys: 'Ctrl+Alt+N' },
];

type Respond = (bindings: GlobalShortcutBinding[]) => unknown;

// 失败集合只经 hook 对外，要真实挂载才读得到；本文件独占进程，不必还原
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document });

/** 伪装成桌面端，记下每次下发的内容；用例结束时恢复模块内的状态。 */
function installDesktop(t: TestContext, initial: Respond = () => []) {
  const sent: GlobalShortcutBinding[][] = [];
  const state = { sent, respond: initial };
  const internals = {
    invoke: async (command: string, args: { bindings: GlobalShortcutBinding[] }) => {
      if (command !== 'set_global_shortcuts') return undefined;
      sent.push(args.bindings);
      return state.respond(args.bindings);
    },
  };
  // 平台判断读 globalThis，invoke 读 window
  const scopes = [globalThis, dom.window] as object[];
  for (const scope of scopes) Object.assign(scope, { __TAURI_INTERNALS__: internals });
  t.after(async () => {
    state.respond = () => [];
    resumeGlobalShortcuts();
    await applyGlobalShortcuts(OFF);
    for (const scope of scopes) Reflect.deleteProperty(scope, '__TAURI_INTERNALS__');
  });
  return state;
}

/** 等已排队的下发与渲染跑完。 */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

/** 挂一个探针，返回读取当前失败项的函数。 */
async function mountFailures(t: TestContext): Promise<() => GlobalShortcutAction[]> {
  const { createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(dom.window.document.body.appendChild(dom.window.document.createElement('div')));
  let current: ReadonlySet<GlobalShortcutAction> = new Set();
  function Probe(): null {
    current = useGlobalShortcutFailures();
    return null;
  }
  root.render(createElement(Probe));
  await flush();
  t.after(() => root.unmount());
  return () => [...current].toSorted();
}

test('绑定：总开关关闭时为空，没设按键的项跳过', () => {
  assert.deepEqual(globalShortcutBindings(ON), BOTH);
  assert.deepEqual(globalShortcutBindings(OFF), []);
  assert.deepEqual(globalShortcutBindings({ ...ON, globalShortcutShow: '' }), [BOTH[1]]);
  assert.deepEqual(globalShortcutBindings({ ...ON, globalShortcutTodo: '' }), [BOTH[0]]);
  assert.deepEqual(globalShortcutBindings({ ...ON, globalShortcutShow: '', globalShortcutTodo: '' }), []);
});

test('非桌面端不调用原生命令', async (t) => {
  let calls = 0;
  // 只给 invoke 的出口，不给平台标记
  Object.assign(dom.window, { __TAURI_INTERNALS__: { invoke: async () => void (calls += 1) } });
  t.after(() => Reflect.deleteProperty(dom.window, '__TAURI_INTERNALS__'));
  await applyGlobalShortcuts(ON);
  suspendGlobalShortcuts();
  resumeGlobalShortcuts();
  await flush();
  assert.equal(calls, 0);
});

test('桌面端：从没启用过时不调用，录制也不调用', async (t) => {
  const { sent } = installDesktop(t);
  await applyGlobalShortcuts(OFF);
  suspendGlobalShortcuts();
  resumeGlobalShortcuts();
  await flush();
  assert.deepEqual(sent, []);
});

test('桌面端：启用后整组下发，改动后重新下发，关闭后下发空数组', async (t) => {
  const { sent } = installDesktop(t);
  await applyGlobalShortcuts(ON);
  assert.deepEqual(sent, [BOTH]);
  await applyGlobalShortcuts({ ...ON, globalShortcutTodo: '' });
  assert.deepEqual(sent.at(-1), [BOTH[0]]);
  await applyGlobalShortcuts(OFF);
  assert.deepEqual(sent.at(-1), []);
  assert.equal(sent.length, 3);
  await applyGlobalShortcuts(OFF);
  assert.equal(sent.length, 3, '已经停用，不再调用');
});

test('桌面端：连续改动逐次下发，前一次没完成时后一次等着', async (t) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = installDesktop(t, async () => {
    await gate;
    return [];
  });
  void applyGlobalShortcuts(ON);
  const last = applyGlobalShortcuts(OFF);
  await flush();
  assert.deepEqual(state.sent, [BOTH]);
  release();
  await last;
  assert.deepEqual(state.sent, [BOTH, []]);
});

test('失败项：只记返回的动作，重新注册成功或关闭后清空', async (t) => {
  const failures = await mountFailures(t);
  const state = installDesktop(t, () => [{ action: 'todo', error: 'HotKey already registered' }]);
  await applyGlobalShortcuts(ON);
  await flush();
  assert.deepEqual(failures(), ['todo']);

  state.respond = () => [];
  await applyGlobalShortcuts({ ...ON, globalShortcutTodo: 'Ctrl+Alt+J' });
  await flush();
  assert.deepEqual(failures(), []);

  state.respond = (bindings) => bindings.map(({ action }) => ({ action, error: '占用' }));
  await applyGlobalShortcuts(ON);
  await flush();
  assert.deepEqual(failures(), ['show', 'todo']);
  await applyGlobalShortcuts(OFF);
  await flush();
  assert.deepEqual(failures(), []);
});

test('失败项：命令抛错时本次下发的全部记失败并写日志，之后仍可下发', async (t) => {
  await clearLogs();
  const failures = await mountFailures(t);
  const state = installDesktop(t, () => {
    throw '注销失败';
  });
  await applyGlobalShortcuts(ON);
  await flush();
  assert.deepEqual(failures(), ['show', 'todo']);
  const logged = logEntries().filter((entry) => entry.message === '全局快捷键设置失败');
  assert.deepEqual(logged.map((entry) => [entry.level, entry.detail?.message]), [['warn', '注销失败']]);

  await applyGlobalShortcuts({ ...ON, globalShortcutShow: '' });
  await flush();
  assert.deepEqual(failures(), ['todo'], '没下发的项不算失败');

  state.respond = () => [];
  await applyGlobalShortcuts(ON);
  await flush();
  assert.deepEqual(failures(), []);
});

test('录制：开始时停用，结束后按原设置恢复，重复调用不多发', async (t) => {
  const { sent } = installDesktop(t);
  await applyGlobalShortcuts(ON);
  suspendGlobalShortcuts();
  suspendGlobalShortcuts();
  await flush();
  assert.deepEqual(sent, [BOTH, []]);
  resumeGlobalShortcuts();
  resumeGlobalShortcuts();
  await flush();
  assert.deepEqual(sent, [BOTH, [], BOTH]);
});

test('录制：期间改设置不下发，恢复时用新的按键', async (t) => {
  const { sent } = installDesktop(t);
  await applyGlobalShortcuts(ON);
  suspendGlobalShortcuts();
  await applyGlobalShortcuts({ ...ON, globalShortcutShow: 'Ctrl+Alt+J' });
  await flush();
  assert.deepEqual(sent, [BOTH, []]);
  resumeGlobalShortcuts();
  await flush();
  assert.deepEqual(sent.slice(2), [[{ action: 'show', keys: 'Ctrl+Alt+J' }, BOTH[1]]]);
});

test('录制：期间关闭总开关，结束后保持停用', async (t) => {
  const { sent } = installDesktop(t);
  await applyGlobalShortcuts(ON);
  suspendGlobalShortcuts();
  await applyGlobalShortcuts(OFF);
  resumeGlobalShortcuts();
  await flush();
  assert.deepEqual(sent, [BOTH, []]);
});

/* ---------- 跨语言静态核对；命令名由 native-commands.test.ts 核对 ---------- */

test('事件名与动作名：Rust 与 TS 一致', () => {
  const path = new URL('../../desktop/src-tauri/src/global_shortcut.rs', import.meta.url);
  const source = readFileSync(fileURLToPath(path), 'utf8');
  const rustConst = (name: string): string | undefined => new RegExp(`const ${name}: &str = "([^"]*)";`).exec(source)?.[1];
  assert.equal(rustConst('QUICK_ACTION_EVENT'), QUICK_ACTION_EVENT);

  const showAction = rustConst('SHOW_ACTION');
  const actions = globalShortcutBindings(ON).map((item) => item.action);
  assert.ok(actions.some((action) => action === showAction), `没有动作 ${showAction}`);
  // 其余动作经快捷入口执行，不认识的会被忽略
  for (const action of actions.filter((item) => item !== showAction)) {
    assert.ok((QUICK_ACTIONS as readonly string[]).includes(action), action);
  }
});
