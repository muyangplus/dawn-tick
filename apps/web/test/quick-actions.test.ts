import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { QuickActionsPlugin } from '../src/lib/plugins.ts';
import { QUICK_ACTION_EVENT } from '../src/lib/native.ts';
import { QUICK_ACTIONS, connectQuickActions, normalizeQuickAction, type QuickAction } from '../src/lib/quick-actions.ts';
import { clearLogs, logEntries } from '../src/log.ts';

/** 假插件：pending 模拟原生侧留着的动作，take 取走即清空。 */
function fakePlugin(options: { pending?: string; removeError?: Error } = {}) {
  const listeners = new Set<() => void>();
  const state = { pending: options.pending, takes: 0, removes: 0, takeError: undefined as Error | undefined };
  const plugin: QuickActionsPlugin = {
    async take() {
      state.takes += 1;
      if (state.takeError !== undefined) throw state.takeError;
      const action = state.pending;
      state.pending = undefined;
      return action === undefined ? {} : { action };
    },
    async addListener(name, listener) {
      assert.equal(name, 'quickAction');
      listeners.add(listener);
      return {
        remove: async () => {
          state.removes += 1;
          listeners.delete(listener);
          if (options.removeError !== undefined) throw options.removeError;
        },
      };
    },
  };
  /** 应用已打开时又点了入口：先留下动作，再发事件。 */
  const tap = (action: string): void => {
    state.pending = action;
    for (const listener of [...listeners]) listener();
  };
  return { plugin, listeners, state, tap };
}

/** 让已排队的微任务与回调都跑完；未处理的拒绝也在这之前报给 node:test，用例随之失败。 */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** 由测试决定何时完成的 Promise，用来卡在某一步中间。 */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const warnings = (): string[] =>
  logEntries()
    .filter((entry) => entry.level === 'warn' && entry.message === '快捷入口读取失败')
    .map((entry) => String(entry.detail?.message));

test('动作归一：只认已知的三个取值', () => {
  for (const action of QUICK_ACTIONS) assert.equal(normalizeQuickAction(action), action);
  for (const value of ['', 'Today', ' todo', 'settings', undefined, null, 0, {}, ['scan']]) {
    assert.equal(normalizeQuickAction(value), null);
  }
});

test('冷启动：接上后取走留着的动作，只执行一次', async () => {
  const fake = fakePlugin({ pending: 'todo' });
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => fake.plugin);
  await flush();
  assert.deepEqual(seen, ['todo']);
  assert.equal(fake.state.takes, 1);
  assert.equal(fake.listeners.size, 1);
  stop();
});

test('没有留着的动作时不执行', async () => {
  const fake = fakePlugin();
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => fake.plugin);
  await flush();
  assert.equal(fake.state.takes, 1);
  assert.deepEqual(seen, []);
  stop();
});

test('事件到来时再取一次，按点击顺序执行', async () => {
  const fake = fakePlugin({ pending: 'today' });
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => fake.plugin);
  await flush();
  fake.tap('scan');
  await flush();
  fake.tap('todo');
  await flush();
  assert.deepEqual(seen, ['today', 'scan', 'todo']);
  assert.equal(fake.state.takes, 3);
  stop();
});

test('未知动作取走后忽略，之后的动作照常执行', async () => {
  const fake = fakePlugin({ pending: 'settings' });
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => fake.plugin);
  await flush();
  assert.deepEqual(seen, []);
  assert.equal(fake.state.pending, undefined);
  fake.tap('today');
  await flush();
  assert.deepEqual(seen, ['today']);
  stop();
});

test('停止后移除监听，动作留给下一个监听者', async () => {
  const fake = fakePlugin();
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => fake.plugin);
  await flush();
  const [late] = [...fake.listeners];
  stop();
  await flush();
  assert.equal(fake.state.removes, 1);
  assert.equal(fake.listeners.size, 0);

  // 移除完成前已派发的事件也不再取
  fake.state.pending = 'scan';
  late!();
  await flush();
  assert.equal(fake.state.takes, 1);
  assert.deepEqual(seen, []);

  const next: QuickAction[] = [];
  const stopNext = connectQuickActions((action) => next.push(action), async () => fake.plugin);
  await flush();
  assert.deepEqual(next, ['scan']);
  stopNext();
});

test('重复停止只移除一次监听', async () => {
  const fake = fakePlugin();
  const stop = connectQuickActions(() => undefined, async () => fake.plugin);
  await flush();
  stop();
  stop();
  await flush();
  assert.equal(fake.state.removes, 1);
});

test('加载插件途中停止：不挂监听也不取', async () => {
  const fake = fakePlugin({ pending: 'today' });
  const loading = deferred<QuickActionsPlugin | null>();
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), () => loading.promise);
  stop();
  loading.resolve(fake.plugin);
  await flush();
  assert.equal(fake.listeners.size, 0);
  assert.equal(fake.state.takes, 0);
  assert.equal(fake.state.pending, 'today');
  assert.deepEqual(seen, []);
});

test('挂监听途中停止：挂上后立即移除，不取', async () => {
  const fake = fakePlugin({ pending: 'today' });
  const gate = deferred<void>();
  const plugin: QuickActionsPlugin = {
    take: fake.plugin.take,
    addListener: async (name, listener) => {
      await gate.promise;
      return fake.plugin.addListener(name, listener);
    },
  };
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => plugin);
  await flush();
  stop();
  gate.resolve();
  await flush();
  assert.equal(fake.state.removes, 1);
  assert.equal(fake.listeners.size, 0);
  assert.equal(fake.state.takes, 0);
  assert.deepEqual(seen, []);
});

test('取动作途中停止：取回后不执行', async () => {
  const fake = fakePlugin();
  const taking = deferred<{ action?: string }>();
  const plugin: QuickActionsPlugin = { take: () => taking.promise, addListener: fake.plugin.addListener };
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => plugin);
  await flush();
  stop();
  taking.resolve({ action: 'today' });
  await flush();
  assert.deepEqual(seen, []);
});

test('加载失败不抛出，只记日志；之后停止也不报错', async () => {
  await clearLogs();
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => {
    throw new Error('插件加载失败');
  });
  await flush();
  stop();
  await flush();
  assert.deepEqual(seen, []);
  assert.deepEqual(warnings(), ['插件加载失败']);
});

test('take 失败不抛出，监听保留，下次事件照常执行', async () => {
  await clearLogs();
  const fake = fakePlugin();
  fake.state.takeError = new Error('原生调用失败');
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => fake.plugin);
  await flush();
  fake.tap('scan');
  await flush();
  assert.deepEqual(warnings(), ['原生调用失败', '原生调用失败']);
  assert.deepEqual(seen, []);

  fake.state.takeError = undefined;
  fake.tap('todo');
  await flush();
  assert.deepEqual(seen, ['todo']);
  stop();
});

test('移除监听失败不抛出，只记日志', async () => {
  await clearLogs();
  const fake = fakePlugin({ removeError: new Error('移除失败') });
  const stop = connectQuickActions(() => undefined, async () => fake.plugin);
  await flush();
  stop();
  await flush();
  assert.deepEqual(warnings(), ['移除失败']);
});

test('没有插件时安静结束；缺省加载在非安卓环境同样如此', async () => {
  await clearLogs();
  const seen: QuickAction[] = [];
  const stops = [
    connectQuickActions((action) => seen.push(action), async () => null),
    connectQuickActions((action) => seen.push(action)),
  ];
  await flush();
  for (const stop of stops) stop();
  await flush();
  assert.deepEqual(seen, []);
  assert.deepEqual(logEntries(), []);
});

test('桌面端：听全局快捷键事件，未知动作忽略，停止后注销且不再执行', async (t) => {
  const scope = globalThis as Record<string, unknown>;
  const handlers: Array<(event: unknown) => void> = [];
  const listens: unknown[] = [];
  const unlistened: number[] = [];
  scope['window'] = globalThis;
  scope['__TAURI_INTERNALS__'] = {
    transformCallback: (callback: (event: unknown) => void) => handlers.push(callback) - 1,
    invoke: async (command: string, args: { event: string; eventId: number }) => {
      if (command === 'plugin:event|listen') return void listens.push(args.event);
      if (command === 'plugin:event|unlisten') unlistened.push(args.eventId);
      return undefined;
    },
  };
  scope['__TAURI_EVENT_PLUGIN_INTERNALS__'] = { unregisterListener: () => undefined };
  t.after(() => {
    for (const key of ['window', '__TAURI_INTERNALS__', '__TAURI_EVENT_PLUGIN_INTERNALS__']) delete scope[key];
  });
  const seen: QuickAction[] = [];
  const stop = connectQuickActions((action) => seen.push(action), async () => assert.fail('桌面端不加载 Android 插件'));
  // 事件模块是动态导入的
  for (let round = 0; round < 50 && listens.length === 0; round += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  await flush();
  assert.deepEqual(listens, [QUICK_ACTION_EVENT]);
  handlers[0]!({ event: QUICK_ACTION_EVENT, id: 1, payload: 'todo' });
  handlers[0]!({ event: QUICK_ACTION_EVENT, id: 1, payload: 'show' });
  assert.deepEqual(seen, ['todo']);
  stop();
  handlers[0]!({ event: QUICK_ACTION_EVENT, id: 1, payload: 'todo' });
  await flush();
  assert.deepEqual(seen, ['todo']);
  assert.equal(unlistened.length, 1);
});

/* ---------- 跨语言静态核对：资源与类名写错时，Web 侧测试和类型检查都发现不了 ---------- */

const ANDROID_MAIN = new URL('../../mobile/android/app/src/main/', import.meta.url);
const APP_ID = 'com.dawntick.app';

const readMain = (path: string): string => readFileSync(fileURLToPath(new URL(path, ANDROID_MAIN)), 'utf8');
/** 去掉注释，避免说明文字里的名字被当成声明。 */
const readXml = (path: string): string => readMain(path).replace(/<!--[\s\S]*?-->/g, '');

/** 按标签取出元素：开始标签的属性与内部内容。 */
function elements(xml: string, tag: string): Array<{ attrs: Record<string, string>; body: string }> {
  const pattern = new RegExp(`<${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g');
  return [...xml.matchAll(pattern)].map((match) => ({
    attrs: Object.fromEntries([...(match[1] ?? '').matchAll(/([\w:]+)="([^"]*)"/g)].map((item) => [item[1]!, item[2]!])),
    body: match[2] ?? '',
  }));
}

const shortcutsXml = readXml('res/xml/shortcuts.xml');
const manifest = readXml('AndroidManifest.xml');
const actionsKt = readMain('java/com/dawntick/app/quick/QuickActions.kt');
const tilesKt = readMain('java/com/dawntick/app/quick/QuickTiles.kt');

const kotlinConst = (name: string): string | undefined =>
  new RegExp(`const val ${name} = "([^"]*)"`).exec(actionsKt)?.[1];

const shortcuts = elements(shortcutsXml, 'shortcut').map((item) => ({
  ...item,
  intents: elements(item.body, 'intent'),
}));

const tileServices = elements(manifest, 'service').filter((item) =>
  item.body.includes('android.service.quicksettings.action.QS_TILE'),
);

const manifestActivity = (name: string) =>
  elements(manifest, 'activity').find((item) => item.attrs['android:name'] === name);

/** 引用的资源是否存在：values 类查声明，其余查文件（含各密度目录）。 */
function resourceExists(reference: string): boolean {
  const match = /^@(\w+)\/(\w+)$/.exec(reference);
  assert.ok(match, `不是应用内资源引用：${reference}`);
  const [, type, name] = match;
  if (type === 'string') return elements(readXml('res/values/strings.xml'), 'string').some((item) => item.attrs.name === name);
  const res = new URL('res/', ANDROID_MAIN);
  return readdirSync(fileURLToPath(res))
    .filter((dir) => dir === type || dir.startsWith(`${type}-`))
    .some((dir) => ['xml', 'png', 'webp'].some((ext) => existsSync(fileURLToPath(new URL(`${dir}/${name}.${ext}`, res)))));
}

/** 完整类名是否有声明：Kotlin 一个文件可放多个类，按包目录逐个找。 */
function classExists(fullName: string): boolean {
  const at = fullName.lastIndexOf('.');
  const dir = new URL(`java/${fullName.slice(0, at).replaceAll('.', '/')}/`, ANDROID_MAIN);
  if (!existsSync(fileURLToPath(dir))) return false;
  const declared = new RegExp(`^(?:public )?class ${fullName.slice(at + 1)}\\b`, 'm');
  return readdirSync(fileURLToPath(dir))
    .filter((file) => /\.(?:kt|java)$/.test(file))
    .some((file) => declared.test(readFileSync(fileURLToPath(new URL(file, dir)), 'utf8')));
}

test('动作取值：QUICK_ACTIONS、QuickActions.kt 与 shortcuts.xml 一致', () => {
  const expected = [...QUICK_ACTIONS].toSorted();
  const constants = [...actionsKt.matchAll(/const val (\w+) = "([^"]*)"/g)].filter((item) => item[1] !== 'EXTRA_ACTION');
  assert.deepEqual(constants.map((item) => item[2]!).toSorted(), expected);

  // KNOWN 漏掉一项时，那个入口只会打开应用，不执行动作
  const known = /KNOWN = setOf\(([^)]*)\)/.exec(actionsKt)?.[1]?.split(',').map((item) => kotlinConst(item.trim()));
  assert.deepEqual(known?.toSorted(), expected);

  const values = shortcuts.map((item) => {
    assert.equal(item.intents.length, 1);
    const extras = elements(item.intents[0]!.body, 'extra');
    assert.equal(extras.length, 1);
    assert.equal(extras[0]!.attrs['android:name'], kotlinConst('EXTRA_ACTION'));
    assert.equal(item.attrs['android:shortcutId'], extras[0]!.attrs['android:value']);
    return extras[0]!.attrs['android:value']!;
  });
  assert.deepEqual(values.toSorted(), expected);
});

test('主界面登记了 shortcuts.xml，插件已注册', () => {
  const meta = elements(manifestActivity('.MainActivity')?.body ?? '', 'meta-data').find(
    (item) => item.attrs['android:name'] === 'android.app.shortcuts',
  );
  assert.equal(meta?.attrs['android:resource'], '@xml/shortcuts');
  assert.match(readMain('java/com/dawntick/app/MainActivity.java'), /registerPlugin\(QuickActionsPlugin\.class\)/);
});

test('快捷方式指向中转页而不是主界面', () => {
  assert.equal(shortcuts.length, QUICK_ACTIONS.length);
  for (const item of shortcuts) {
    const target = item.intents[0]!.attrs;
    assert.equal(target['android:targetPackage'], APP_ID);
    assert.equal(target['android:targetClass'], `${APP_ID}.quick.ShortcutActivity`);
    assert.ok(target['android:action'], '静态快捷方式的 intent 必须带 action');
  }
  const gradle = readFileSync(fileURLToPath(new URL('../../build.gradle', ANDROID_MAIN)), 'utf8');
  assert.match(gradle, new RegExp(`applicationId "${APP_ID}"`));
  assert.doesNotMatch(gradle, /applicationIdSuffix/, '包名带后缀时 targetPackage 会对不上');
});

test('中转页不导出，taskAffinity 为空', () => {
  const activity = manifestActivity('.quick.ShortcutActivity');
  assert.ok(activity, '清单缺少 ShortcutActivity');
  assert.equal(activity.attrs['android:exported'], 'false');
  assert.equal(activity.attrs['android:taskAffinity'], '');
});

test('磁贴服务：每个动作一个，只允许系统绑定', () => {
  const actions = tileServices.map((item) => {
    assert.equal(item.attrs['android:permission'], 'android.permission.BIND_QUICK_SETTINGS_TILE');
    assert.equal(item.attrs['android:exported'], 'true');
    const name = item.attrs['android:name']!.replace(/^\.quick\./, '');
    const constant = new RegExp(`class ${name} : QuickTile\\(QuickActions\\.(\\w+)\\)`).exec(tilesKt)?.[1];
    assert.ok(constant, `QuickTiles.kt 缺少 ${name}`);
    const action = kotlinConst(constant)!;
    // 同一动作的磁贴与快捷方式用同一个名称
    const shortcut = shortcuts.find((entry) => entry.attrs['android:shortcutId'] === action);
    assert.equal(item.attrs['android:label'], shortcut?.attrs['android:shortcutShortLabel']);
    return action;
  });
  assert.deepEqual(actions.toSorted(), [...QUICK_ACTIONS].toSorted());
});

test('快捷入口引用的图标、文字与类都存在', () => {
  const references = [
    ...shortcuts.flatMap(({ attrs }) => [
      attrs['android:icon'],
      attrs['android:shortcutShortLabel'],
      attrs['android:shortcutLongLabel'],
    ]),
    ...tileServices.flatMap(({ attrs }) => [attrs['android:icon'], attrs['android:label']]),
  ];
  for (const reference of references) {
    assert.ok(reference, '缺少图标或文字');
    assert.ok(resourceExists(reference), `资源不存在：${reference}`);
  }
  const classes = [
    ...shortcuts.map((item) => item.intents[0]!.attrs['android:targetClass']!),
    `${APP_ID}.quick.ShortcutActivity`,
    ...tileServices.map((item) => `${APP_ID}${item.attrs['android:name']}`),
  ];
  for (const name of classes) assert.ok(classExists(name), `类不存在：${name}`);
  // 核对本身能识别不存在的名字
  assert.equal(resourceExists('@drawable/ic_shortcut_missing'), false);
  assert.equal(classExists(`${APP_ID}.quick.MissingActivity`), false);
});
