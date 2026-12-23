import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { systemCalendarCopy } from '../src/copy/system-calendar.ts';
import { PLUGIN_METHODS, PLUGIN_NAMES, type ClassSessionPayload } from '../src/lib/plugins.ts';

/**
 * Capacitor 插件是跨语言手写同构：TS 侧改名或 Android 侧改名都不会编译报错，
 * 只会在运行时静默拿到 undefined。这里做静态核对，Android 编译仍在打包机上跑。
 */
const ANDROID_ROOT = new URL('../../mobile/android/app/src/main/java/com/dawntick/app/', import.meta.url);
const CONTRACT_DOC = new URL('../../mobile/docs/plugins.contract.md', import.meta.url);
const STRINGS_XML = new URL('../../mobile/android/app/src/main/res/values/strings.xml', import.meta.url);
const MANIFEST_XML = new URL('../../mobile/android/app/src/main/AndroidManifest.xml', import.meta.url);

const SOURCES = [
  { name: PLUGIN_NAMES.systemActions, file: 'system/SystemActionsPlugin.java' },
  { name: PLUGIN_NAMES.schoolWindow, file: 'school/SchoolWindowPlugin.kt' },
  { name: PLUGIN_NAMES.widgetPin, file: 'widget/WidgetPinPlugin.kt' },
  { name: PLUGIN_NAMES.widgetRefresh, file: 'widget/WidgetRefreshPlugin.kt' },
  { name: PLUGIN_NAMES.apkInstaller, file: 'install/ApkInstallerPlugin.kt' },
  { name: PLUGIN_NAMES.fileShare, file: 'share/FileSharePlugin.kt' },
  { name: PLUGIN_NAMES.lanSync, file: 'lan/LanSyncPlugin.kt' },
  { name: PLUGIN_NAMES.reminderActions, file: 'reminder/ReminderActionsPlugin.kt' },
  { name: PLUGIN_NAMES.secretStore, file: 'secret/SecretStorePlugin.kt' },
  { name: PLUGIN_NAMES.aiStream, file: 'ai/AiStreamPlugin.kt' },
  { name: PLUGIN_NAMES.quickActions, file: 'quick/QuickActionsPlugin.kt' },
  { name: PLUGIN_NAMES.classSession, file: 'session/ClassSessionPlugin.kt' },
  { name: PLUGIN_NAMES.shareTarget, file: 'share/ShareTargetPlugin.kt' },
  { name: PLUGIN_NAMES.systemCalendar, file: 'calendar/SystemCalendarPlugin.kt' },
] as const;

function readAndroid(file: string): string {
  return readFileSync(fileURLToPath(new URL(file, ANDROID_ROOT)), 'utf8');
}

test('Capacitor 插件方法名与 Android 实现、契约文档一致', () => {
  const doc = readFileSync(fileURLToPath(CONTRACT_DOC), 'utf8');
  for (const item of SOURCES) {
    const source = readAndroid(item.file);
    assert.match(
      source,
      // name 固定写在第一项：后面可以跟 permissions，注解可以跨行
      new RegExp(`@CapacitorPlugin\\(\\s*name = "${item.name}"\\s*[,)]`),
      `${item.file} 的插件名与 PLUGIN_NAMES.${item.name} 不一致`,
    );
    assert.ok(doc.includes(item.name), `契约文档缺少插件 ${item.name}`);
    assert.ok(doc.includes(item.file), `契约文档缺少实现文件 ${item.file}`);

    const methods = PLUGIN_METHODS[item.name];
    assert.ok(methods.length > 0, `${item.name} 没有登记方法`);
    for (const method of methods) {
      assert.match(
        source,
        new RegExp(`(?:fun|void)\\s+${method}\\s*\\(`),
        `${item.file} 缺少 @PluginMethod ${method}（或已改名）`,
      );
      assert.ok(doc.includes(method), `契约文档缺少方法 ${method}`);
    }
  }
});

test('插件名与加载入口集中在 lib/plugins.ts', () => {
  assert.deepEqual(Object.values(PLUGIN_NAMES).toSorted(), [
    'AiStream',
    'ApkInstaller',
    'ClassSession',
    'DawnTickWidget',
    'FileShare',
    'LanSync',
    'QuickActions',
    'ReminderActions',
    'SchoolWindow',
    'SecretStore',
    'ShareTarget',
    'SystemActions',
    'SystemCalendar',
    'WidgetRefresh',
  ]);
  // 每个插件名都要有方法清单，避免只登记插件名不登记方法
  assert.deepEqual(Object.keys(PLUGIN_METHODS).toSorted(), Object.values(PLUGIN_NAMES).toSorted());
});

test('SystemCalendar 声明的权限与 AndroidManifest 一致，插件已在 MainActivity 注册', () => {
  const source = readAndroid('calendar/SystemCalendarPlugin.kt');
  const manifest = readFileSync(fileURLToPath(new URL('../../mobile/android/app/src/main/AndroidManifest.xml', import.meta.url)), 'utf8');
  for (const permission of ['READ_CALENDAR', 'WRITE_CALENDAR']) {
    assert.ok(source.includes(`Manifest.permission.${permission}`), permission);
    assert.ok(manifest.includes(`<uses-permission android:name="android.permission.${permission}" />`), permission);
  }
  // 授权回调按名字查找，改名后系统授权框关掉也不会有回音
  const callback = /requestPermissionForAlias\(\w+, call, "(\w+)"\)/.exec(source)?.[1];
  assert.match(source, new RegExp(`@PermissionCallback\\s+(?:private )?fun ${callback}\\(call: PluginCall\\)`));
  const activity = readAndroid('MainActivity.java');
  assert.match(activity, /registerPlugin\(SystemCalendarPlugin\.class\)/);
  assert.match(activity, /"SystemCalendar"/);
});

test('SystemCalendar 原生侧读取的字段与 SystemCalendarEvent 一致，文案与 Web 一致', () => {
  const source = readAndroid('calendar/SystemCalendarPlugin.kt');
  const read = [...source.matchAll(/item\.(?:get|opt)\w+\("(\w+)"\)/g)].map((match) => match[1]).toSorted();
  assert.deepEqual(read, ['allDay', 'description', 'end', 'key', 'location', 'start', 'timeZone', 'title']);
  const strings = readFileSync(fileURLToPath(STRINGS_XML), 'utf8');
  assert.ok(strings.includes(`<string name="calendar_no_access">${systemCalendarCopy.noAccess}</string>`));
});

test('AiStream 的 status 事件带小写键的响应头，不含 Set-Cookie', () => {
  const source = readAndroid('ai/AiStreamPlugin.kt');
  assert.match(source, /put\("status", status\)\.put\("headers", /);
  assert.match(source, /lowercase\(Locale\.ROOT\)/);
  assert.match(source, /name\.equals\("Set-Cookie", ignoreCase = true\)\) continue/);
  assert.match(readFileSync(fileURLToPath(CONTRACT_DOC), 'utf8'), /`headers\?: Record<string, string>`/);
});

test('原生诊断日志契约：SystemActions 可读/清空，教务窗口可探测能力', () => {
  assert.ok(PLUGIN_METHODS[PLUGIN_NAMES.systemActions].includes('readNativeLog'));
  assert.ok(PLUGIN_METHODS[PLUGIN_NAMES.systemActions].includes('clearNativeLog'));
  assert.ok(PLUGIN_METHODS[PLUGIN_NAMES.schoolWindow].includes('available'));

  const nativeLog = readAndroid('diag/NativeLog.kt');
  assert.match(nativeLog, /object NativeLog/);
  assert.match(nativeLog, /native\.log/);
  assert.match(nativeLog, /512 \* 1024/);
  assert.match(nativeLog, /fun read\(/);
  assert.match(nativeLog, /fun clear\(/);

  // 三条真机失败路径都要落日志：没有 logcat 时只能靠 native.log 定位
  const systemActions = readAndroid('system/SystemActionsPlugin.java');
  assert.match(systemActions, /NativeLog\.info/);
  assert.match(systemActions, /NativeLog\.read\(/);
  assert.match(systemActions, /NativeLog\.clear\(/);
  assert.match(readAndroid('school/SchoolWindowPlugin.kt'), /NativeLog\.info/);
  assert.match(readAndroid('MainActivity.java'), /NativeLog\.info/);

  const strings = readFileSync(fileURLToPath(STRINGS_XML), 'utf8');
  assert.match(strings, /name="widget_read_error"/);
});

test('小组件读取状态区分「无数据」与「读失败」', () => {
  const store = readAndroid('widget/WidgetStore.kt');
  assert.match(store, /enum class WidgetReadStatus/);
  assert.match(store, /NO_DATABASE/);
  assert.match(store, /NO_SNAPSHOT/);
  assert.match(store, /OPEN_FAILED/);
  assert.match(store, /PARSE_FAILED/);
  // WAL 未回放时改用读写打开再读一次
  assert.match(store, /OPEN_READWRITE/);

  const renderer = readAndroid('widget/WidgetRenderer.kt');
  assert.match(renderer, /R\.string\.widget_read_error/);
  assert.match(renderer, /R\.string\.widget_no_data/);
});

test('ClassSession 的字段名、注册与广播和原生侧一致', () => {
  const store = readAndroid('session/ClassSessionStore.kt');
  const doc = readFileSync(fileURLToPath(CONTRACT_DOC), 'utf8');
  const payload: ClassSessionPayload = { start: 1, end: 2, title: '', body: '', mute: true, notify: true };
  for (const key of Object.keys(payload)) {
    assert.match(store, new RegExp(`json\\.opt\\w+\\("${key}"`), `ClassSessionStore 没有读取 ${key}`);
    assert.match(doc, new RegExp(`sessions: \\{[^}]*\\b${key}: `), `契约文档缺少字段 ${key}`);
  }
  const plugin = readAndroid('session/ClassSessionPlugin.kt');
  for (const key of ['granted', 'opened']) assert.ok(plugin.includes(`put("${key}"`), key);
  assert.match(readAndroid('MainActivity.java'), /registerPlugin\(ClassSessionPlugin\.class\)/);

  const manifest = readFileSync(fileURLToPath(MANIFEST_XML), 'utf8');
  const receiver = /android:name="\.session\.ClassSessionReceiver"[\s\S]*?<\/receiver>/.exec(manifest)?.[0] ?? '';
  for (const action of ['BOOT_COMPLETED', 'MY_PACKAGE_REPLACED', 'TIME_SET']) {
    assert.ok(receiver.includes(`android.intent.action.${action}"`), action);
  }
  for (const permission of ['ACCESS_NOTIFICATION_POLICY', 'POST_PROMOTED_NOTIFICATIONS']) {
    assert.ok(manifest.includes(`android.permission.${permission}"`), permission);
  }
});

test('预告的 alarmAt 从插件存到通知，契约文档写明', () => {
  assert.match(readAndroid('reminder/ReminderActionsPlugin.kt'), /alarmAt = \(call\.data\.opt\("alarmAt"\) as\? Number\)\?\.toLong\(\)/);
  const store = readAndroid('reminder/ReminderStore.kt');
  assert.match(store, /alarmAt = json\.optLong\("alarmAt", 0L\)/);
  assert.match(store, /\.put\("alarmAt", record\.alarmAt\)/);
  const notifier = readAndroid('reminder/ReminderNotifier.kt');
  assert.match(notifier, /if \(record\.alarmAt > System\.currentTimeMillis\(\)\)/);
  // 安卓 12 起不许从广播打开界面
  assert.match(notifier, /Intent\(context, AlarmClockActivity::class\.java\)[\s\S]*?EXTRA_AT, record\.alarmAt[\s\S]*?PendingIntent\.getActivity\(/);
  const row = readFileSync(fileURLToPath(CONTRACT_DOC), 'utf8').split('\n').find((line) => line.startsWith('| `schedule` | `id: number`'));
  assert.match(row ?? '', /`alarmAt\?: number`/);
});

test('设闹钟的中转页已在清单声明，权限与文案齐全', () => {
  const activity = readAndroid('reminder/AlarmClockActivity.kt');
  for (const name of ['ACTION_SET_ALARM', 'EXTRA_HOUR', 'EXTRA_MINUTES', 'EXTRA_MESSAGE', 'EXTRA_SKIP_UI']) {
    assert.ok(activity.includes(`AlarmClock.${name}`), name);
  }
  // NoDisplay 的页面必须在 onCreate 里结束，否则系统抛异常
  assert.match(activity, /override fun onCreate\([^)]*\) \{[^}]*\bfinish\(\)\s*\}/);

  const manifest = readFileSync(fileURLToPath(MANIFEST_XML), 'utf8');
  const declared = /<activity\s+android:name="\.reminder\.AlarmClockActivity"[^>]*>/.exec(manifest)?.[0] ?? '';
  assert.match(declared, /android:exported="false"/);
  assert.match(declared, /Theme\.NoDisplay"/);
  assert.ok(manifest.includes('<uses-permission android:name="com.android.alarm.permission.SET_ALARM" />'));

  const strings = readFileSync(fileURLToPath(STRINGS_XML), 'utf8');
  const used = [...`${activity}${readAndroid('reminder/ReminderNotifier.kt')}`.matchAll(/R\.string\.(\w*alarm\w*)/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(used)].toSorted(), [
    'reminder_action_alarm',
    'reminder_alarm_expired',
    'reminder_alarm_failed',
    'reminder_alarm_label',
    'reminder_alarm_sent',
  ]);
  for (const name of used) assert.ok(strings.includes(`<string name="${name}">`), name);
});
