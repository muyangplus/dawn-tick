import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { shareTargetCopy } from '../src/copy/share-target.ts';
import { exportFileName } from '../src/data-management.ts';
import { encryptBackup } from '../src/lib/backup-crypto.ts';
import type { ShareTargetPlugin } from '../src/lib/plugins.ts';
import {
  connectShareTarget,
  incomingShareOf,
  routeShare,
  type IncomingShare,
  type ShareRoute,
} from '../src/lib/share-target.ts';
import { clearLogs, logEntries } from '../src/log.ts';
import { fileKind } from '../src/screens/import/import-flow-model.ts';

const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';
const BACKUP = '{"format":"dawn-tick-backup","version":1}';
const SHARE = '{"format":"dawn-tick-share","version":1}';
const OCTET = 'application/octet-stream';

const routeFile = (name: string, type = '', content: BlobPart = 'x', ai = true): Promise<ShareRoute> =>
  routeShare({ type: 'file', file: new File([content], name, { type }) }, { ai });
const routeText = (text: string): Promise<ShareRoute> => routeShare({ type: 'text', text }, { ai: true });

function fileOf(route: ShareRoute): File {
  assert.ok('file' in route, `没有文件：${route.to}`);
  return route.file;
}

/* ---------- 文件去向 ---------- */

test('文件按扩展名分流，大写扩展名与 octet-stream 同样认得', async () => {
  const cases: Array<[string, ShareRoute['to']]> = [
    ['课表.ics', 'schedule-file'],
    ['课表.ICS', 'schedule-file'],
    ['课表.Csv', 'schedule-file'],
    ['课表.XLSX', 'schedule-file'],
    ['备份.json', 'backup'],
    ['备份.ZIP', 'backup'],
    ['课表.txt', 'schedule-file'],
    ['课表.HTML', 'schedule-text'],
    ['课表.htm', 'schedule-text'],
    ['截图.PNG', 'schedule-image'],
    ['照片.HEIC', 'schedule-image'],
    ['a.b.c.jpeg', 'schedule-image'],
  ];
  for (const [name, to] of cases) {
    for (const type of ['', OCTET]) assert.equal((await routeFile(name, type)).to, to, `${name} ${type}`);
  }
});

test('文件名没有扩展名或只是编号：按类型补上，下游能认出来', async () => {
  const cases: Array<[string, string, ShareRoute['to'], string]> = [
    ['1000012345', 'text/calendar', 'schedule-file', '1000012345.ics'],
    ['document:42', 'text/csv', 'schedule-file', 'document:42.csv'],
    ['', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'schedule-file', 'share.xlsx'],
    ['课表 v1.2', 'text/comma-separated-values', 'schedule-file', '课表 v1.2.csv'],
    ['课表.ics.1', 'text/calendar', 'schedule-file', '课表.ics.1.ics'],
    ['msf:7', 'application/json', 'backup', 'msf:7.json'],
    ['7', 'application/x-zip-compressed', 'backup', '7.zip'],
  ];
  for (const [name, type, to, expected] of cases) {
    const route = await routeFile(name, type, '内容');
    assert.equal(route.to, to, `${name} ${type}`);
    const file = fileOf(route);
    assert.equal(file.name, expected);
    assert.equal(await file.text(), '内容');
    if (to === 'schedule-file') assert.notEqual(fileKind(file.name), 'unknown');
  }
  assert.equal((await routeFile('1000012345', 'image/jpeg')).to, 'schedule-image');
});

test('类型带参数、大小写混写也认得', async () => {
  for (const type of ['text/calendar; charset=utf-8', 'TEXT/Calendar', 'text/calendar ;method=PUBLISH']) {
    const route = await routeFile('1000012345', type);
    assert.equal(route.to, 'schedule-file', type);
    assert.equal(fileOf(route).name, '1000012345.ics');
  }
  assert.equal((await routeFile('1', 'IMAGE/JPEG')).to, 'schedule-image');
});

test('扩展名已可用时不改文件，类型与扩展名冲突以扩展名为准', async () => {
  const file = new File(['x'], '课表.ics', { type: 'text/plain' });
  const route = await routeShare({ type: 'file', file }, { ai: true });
  assert.equal(route.to, 'schedule-file');
  assert.equal(fileOf(route), file);
  // 不少应用把 xlsx 标成 zip
  assert.equal((await routeFile('课表.xlsx', 'application/zip')).to, 'schedule-file');
});

test('不支持的文件说明是哪个，没有文件名也有称呼', async () => {
  for (const [name, type] of [['论文.pdf', 'application/pdf'], ['1000012345', OCTET], ['课表.xls', OCTET], ['.', '']] as const) {
    assert.deepEqual(await routeFile(name, type), { to: 'unsupported', reason: shareTargetCopy.unsupported(name) });
  }
  assert.deepEqual(await routeFile('', OCTET), {
    to: 'unsupported',
    reason: shareTargetCopy.unsupported(shareTargetCopy.unnamed),
  });
});

test('没有开放 AI 时图片不进识别，其他文件不受影响', async () => {
  assert.deepEqual(await routeFile('截图.png', 'image/png', 'x', false), {
    to: 'unsupported',
    reason: shareTargetCopy.imageNeedsAi,
  });
  assert.equal((await routeFile('课表.ics', 'text/calendar', ICS, false)).to, 'schedule-file');
});

test('txt 文件先看内容：日历、晓刻 JSON、网页课表各归各处，其余当表格', async () => {
  const calendar = await routeFile('日历.txt', 'text/plain', `\uFEFF${ICS}`);
  assert.equal(calendar.to, 'schedule-file');
  assert.equal(fileKind(fileOf(calendar).name), 'ics');
  assert.ok((await fileOf(calendar).text()).startsWith('BEGIN:VCALENDAR'));

  assert.equal((await routeFile('备份.txt', 'text/plain', BACKUP)).to, 'backup');
  assert.equal((await routeFile('1000012345', 'text/plain', SHARE)).to, 'backup');
  assert.equal((await routeFile('页面.txt', 'text/plain', '<TABLE class="a">')).to, 'schedule-text');

  const plain = await routeFile('表.txt', 'text/plain', '周一,周二');
  assert.equal(plain.to, 'schedule-file');
  assert.equal(fileOf(plain).name, '表.txt');
});

test('网页文件整份送去粘贴框', async () => {
  const html = '<html><body><p>没有表格</p></body></html>';
  assert.deepEqual(await routeFile('课表.html', 'text/html', html), { to: 'schedule-text', text: html });
  assert.deepEqual(await routeFile('1000012345', 'text/html', html), { to: 'schedule-text', text: html });
});

test('加密备份：json 与 zip 进恢复，内容不改', async () => {
  const sealed = await encryptBackup(BACKUP, 'correct-horse-42');
  for (const name of ['备份.json', '备份.zip']) {
    const route = await routeFile(name, OCTET, sealed);
    assert.equal(route.to, 'backup');
    assert.equal(await fileOf(route).text(), sealed);
  }
});

test('加密备份：晓刻自己导出的 .enc.txt 进恢复', async () => {
  const name = exportFileName('json', 0, true);
  assert.match(name, /\.enc\.txt$/);
  const route = await routeFile(name, 'text/plain', await encryptBackup(BACKUP, 'correct-horse-42'));
  assert.equal(route.to, 'backup');
});

test('加密备份：信封文本直接分享也进恢复', async () => {
  assert.equal((await routeText(await encryptBackup(BACKUP, 'correct-horse-42'))).to, 'backup');
});

/* ---------- 文字去向 ---------- */

test('文字：日历、备份、课表分享与网页课表按内容分流，容忍 BOM 与首尾空白', async () => {
  for (const prefix of ['', '\uFEFF', '\r\n  ', '\uFEFF\n']) {
    const calendar = await routeText(prefix + ICS);
    assert.equal(calendar.to, 'schedule-file');
    assert.equal(fileOf(calendar).name, 'share.ics');

    for (const json of [BACKUP, SHARE]) {
      const route = await routeText(prefix + json);
      assert.equal(route.to, 'backup');
      assert.equal(fileOf(route).name, 'share.json');
      assert.equal(await fileOf(route).text(), json);
    }
    assert.equal((await routeText(`${prefix}<<<DAWNTICK>>>内容`)).to, 'schedule-text');
    assert.equal((await routeText(`${prefix}<div><table>`)).to, 'schedule-text');
  }
  assert.equal((await routeText('begin:vcalendar\nend:vcalendar')).to, 'schedule-file');
});

test('文字：不是晓刻的 JSON、坏 JSON 与提到关键字的句子都当日程', async () => {
  for (const text of [
    '{"format":"other-app"}',
    '{"format":1}',
    '{"name":"dawn-tick"}',
    '{}',
    '{"format":"dawn-tick-backup"',
    '["dawn-tick-backup"]',
    'null',
    '{明天开会}',
    '日历文件以 BEGIN:VCALENDAR 开头',
    '<tablet> 发布会',
  ]) {
    assert.deepEqual(await routeText(text), { to: 'event', text });
  }
  assert.deepEqual(await routeText('\uFEFF 周五交作业 \n'), { to: 'event', text: '周五交作业' });
});

/* ---------- 原生返回值归一 ---------- */

test('归一：空文字、缺字段与未知类型都当作没有分享', () => {
  for (const raw of [
    {},
    { type: 'text' },
    { type: 'text', text: '' },
    { type: 'text', text: ' \n\t\uFEFF' },
    { type: 'file' },
    { type: 'file', name: 'a.ics' },
    { type: 'image', data: 'AA==' },
    { text: '没有类型' },
  ]) {
    assert.equal(incomingShareOf(raw), null, JSON.stringify(raw));
  }
  assert.deepEqual(incomingShareOf({ type: 'text', text: ' 原样 ' }), { type: 'text', text: ' 原样 ' });
});

test('归一：Base64 往返后每个字节不变，名称与类型保留', async () => {
  const bytes = Uint8Array.from({ length: 1027 }, (_, index) => (index * 7) % 256);
  const share = incomingShareOf({
    type: 'file',
    name: '课表🗓.xlsx',
    mimeType: 'application/zip',
    data: Buffer.from(bytes).toString('base64'),
  });
  assert.ok(share?.type === 'file');
  assert.deepEqual(new Uint8Array(await share.file.arrayBuffer()), bytes);
  assert.equal(share.file.name, '课表🗓.xlsx');
  assert.equal(share.file.type, 'application/zip');

  const text = incomingShareOf({ type: 'file', data: Buffer.from('周一 高数').toString('base64') });
  assert.ok(text?.type === 'file');
  assert.equal(await text.file.text(), '周一 高数');
  assert.deepEqual([text.file.name, text.file.type], ['', '']);

  const empty = incomingShareOf({ type: 'file', name: '空.ics', data: '' });
  assert.ok(empty?.type === 'file');
  assert.equal(empty.file.size, 0);
});

/* ---------- 监听与取走 ---------- */

type Raw = Awaited<ReturnType<ShareTargetPlugin['take']>>;

/** 假插件：pending 模拟原生侧只留最后一次的分享，take 取走即清空。 */
function fakePlugin(pending?: Raw) {
  const listeners = new Set<() => void>();
  const state = { pending, takes: 0, removes: 0, takeError: undefined as Error | undefined };
  const plugin: ShareTargetPlugin = {
    async take() {
      state.takes += 1;
      if (state.takeError !== undefined) throw state.takeError;
      const share = state.pending ?? {};
      state.pending = undefined;
      return share;
    },
    async addListener(name, listener) {
      assert.equal(name, 'shareReceived');
      listeners.add(listener);
      return {
        remove: async () => {
          state.removes += 1;
          listeners.delete(listener);
        },
      };
    },
  };
  const emit = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const receive = (share: Raw): void => {
    state.pending = share;
    emit();
  };
  return { plugin, listeners, state, emit, receive };
}

function recorder() {
  const seen: string[] = [];
  const errors: string[] = [];
  return {
    seen,
    errors,
    handlers: {
      onShare: (share: IncomingShare) => void seen.push(share.type === 'text' ? share.text : share.file.name),
      onError: (reason: string) => void errors.push(reason),
    },
  };
}

const text = (value: string): Raw => ({ type: 'text', text: value });
/** 由测试决定何时完成的 Promise，用来卡在某一步中间。 */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (cause: Error) => void } {
  let resolve!: (value: T) => void;
  let reject!: (cause: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test('冷启动取走留着的分享，之后每次事件再取一次，按顺序交出', async () => {
  const fake = fakePlugin(text('一'));
  const log = recorder();
  const stop = connectShareTarget(log.handlers, async () => fake.plugin);
  await flush();
  assert.deepEqual(log.seen, ['一']);
  fake.receive(text('二'));
  await flush();
  fake.receive({ type: 'file', name: '三.ics', data: '' });
  await flush();
  assert.deepEqual(log.seen, ['一', '二', '三.ics']);
  assert.deepEqual(log.errors, []);
  assert.equal(fake.state.takes, 3);
  stop();
});

test('来不及取就又分享一次：只交出后一次，不重复', async () => {
  const fake = fakePlugin();
  const log = recorder();
  const stop = connectShareTarget(log.handlers, async () => fake.plugin);
  await flush();
  // 原生侧先后收到两次，事件都在取走之前到达
  fake.state.pending = text('旧');
  fake.state.pending = text('新');
  fake.emit();
  fake.emit();
  await flush();
  assert.deepEqual(log.seen, ['新']);
  assert.equal(fake.state.takes, 3);
  stop();
});

test('没有分享时不回调也不报错', async () => {
  const fake = fakePlugin();
  const log = recorder();
  const stop = connectShareTarget(log.handlers, async () => fake.plugin);
  await flush();
  assert.deepEqual([log.seen, log.errors], [[], []]);
  stop();
});

test('停止后不再取，分享留给下一个监听者；重复停止只移除一次', async () => {
  const fake = fakePlugin();
  const log = recorder();
  const stop = connectShareTarget(log.handlers, async () => fake.plugin);
  await flush();
  const [late] = [...fake.listeners];
  stop();
  stop();
  await flush();
  assert.equal(fake.state.removes, 1);
  fake.state.pending = text('留着');
  late!();
  await flush();
  assert.equal(fake.state.takes, 1);

  const next = recorder();
  const stopNext = connectShareTarget(next.handlers, async () => fake.plugin);
  await flush();
  assert.deepEqual([log.seen, next.seen], [[], ['留着']]);
  stopNext();
});

test('取的途中停止：迟到的内容与迟到的失败都不回调', async () => {
  for (const settle of ['resolve', 'reject'] as const) {
    const fake = fakePlugin();
    const taking = deferred<Raw>();
    const log = recorder();
    const stop = connectShareTarget(log.handlers, async () => ({ ...fake.plugin, take: () => taking.promise }));
    await flush();
    stop();
    if (settle === 'resolve') taking.resolve(text('迟到'));
    else taking.reject(new Error('迟到的失败'));
    await flush();
    assert.deepEqual([log.seen, log.errors], [[], []], settle);
  }
});

test('加载或挂监听途中停止：不取，不留监听', async () => {
  const fake = fakePlugin(text('留着'));
  const loading = deferred<ShareTargetPlugin | null>();
  const log = recorder();
  connectShareTarget(log.handlers, () => loading.promise)();
  loading.resolve(fake.plugin);
  await flush();

  const gate = deferred<void>();
  const stop = connectShareTarget(log.handlers, async () => ({
    take: fake.plugin.take,
    addListener: async (name, listener) => {
      await gate.promise;
      return fake.plugin.addListener(name, listener);
    },
  }));
  await flush();
  stop();
  gate.resolve();
  await flush();
  assert.equal(fake.listeners.size, 0);
  assert.equal(fake.state.takes, 0);
  assert.deepEqual(log.seen, []);
});

test('读取失败把原因交出去，监听保留，下一次照常', async () => {
  const fake = fakePlugin();
  fake.state.takeError = new Error('文件超过 20 MB');
  const log = recorder();
  const stop = connectShareTarget(log.handlers, async () => fake.plugin);
  await flush();
  assert.deepEqual(log.errors, ['文件超过 20 MB']);
  fake.state.takeError = undefined;
  // 坏的 Base64 同样算读取失败
  fake.receive({ type: 'file', name: 'a.ics', data: '不是 Base64' });
  await flush();
  assert.equal(log.errors.length, 2);
  fake.receive(text('正常'));
  await flush();
  assert.deepEqual(log.seen, ['正常']);
  stop();
});

test('日志只记类型与大小，不带文字、文件名与内容', async () => {
  await clearLogs();
  const fake = fakePlugin(text('私密安排'));
  const stop = connectShareTarget(recorder().handlers, async () => fake.plugin);
  await flush();
  fake.receive({ type: 'file', name: '私密文件.ics', mimeType: 'text/calendar', data: 'QUJD' });
  await flush();
  stop();
  assert.deepEqual(
    logEntries().map((entry) => entry.detail),
    [{ type: 'text', size: 4 }, { type: 'file', size: 3 }],
  );
  assert.doesNotMatch(JSON.stringify(logEntries()), /私密|QUJD/);
});

test('没有插件、缺省加载在非安卓环境、加载失败：都不回调也不抛出', async () => {
  const log = recorder();
  const stops = [
    connectShareTarget(log.handlers, async () => null),
    connectShareTarget(log.handlers),
    connectShareTarget(log.handlers, async () => {
      throw new Error('插件加载失败');
    }),
  ];
  await flush();
  for (const stop of stops) stop();
  await flush();
  assert.deepEqual([log.seen, log.errors], [[], []]);
});

/* ---------- 跨语言静态核对 ---------- */

const ANDROID_MAIN = new URL('../../mobile/android/app/src/main/', import.meta.url);
const readMain = (path: string): string => readFileSync(fileURLToPath(new URL(path, ANDROID_MAIN)), 'utf8');
const withoutComments = (kotlin: string): string => kotlin.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

const manifest = readMain('AndroidManifest.xml').replace(/<!--[\s\S]*?-->/g, '');
const mainActivityXml = /<activity\s[^>]*android:name="\.MainActivity"[\s\S]*?<\/activity>/.exec(manifest)?.[0] ?? '';
const shareIntent = withoutComments(readMain('java/com/dawntick/app/share/ShareIntent.kt'));
const sharePlugin = withoutComments(readMain('java/com/dawntick/app/share/ShareTargetPlugin.kt'));

function filterOf(action: 'SEND' | 'VIEW'): { xml: string; types: string[] } {
  const found = [...mainActivityXml.matchAll(/<intent-filter>[\s\S]*?<\/intent-filter>/g)]
    .map((match) => match[0])
    .filter((xml) => xml.includes(`"android.intent.action.${action}"`));
  assert.equal(found.length, 1, `MainActivity 的 ${action} 声明`);
  const xml = found[0]!;
  assert.match(xml, /android\.intent\.category\.DEFAULT/);
  return { xml, types: [...xml.matchAll(/android:mimeType="([^"]+)"/g)].map((match) => match[1]!) };
}

test('清单接受的每个类型，只有编号没有扩展名时也有去处', async () => {
  const types = new Set([...filterOf('SEND').types, ...filterOf('VIEW').types]);
  // octet-stream 只能靠扩展名
  assert.ok(types.delete(OCTET));
  assert.ok(types.delete('image/*'));
  types.add('image/jpeg');
  for (const type of types) {
    assert.notEqual((await routeFile('1000012345', type)).to, 'unsupported', type);
  }
});

test('routeShare 认得的类型都在清单的分享声明里', () => {
  const source = readFileSync(fileURLToPath(new URL('../src/lib/share-target.ts', import.meta.url)), 'utf8');
  const table = /EXTENSION_BY_MIME[^{]*\{([\s\S]*?)\n\};/.exec(source)?.[1] ?? '';
  const known = [...table.matchAll(/'([\w.+-]+\/[\w.+-]+)':/g)].map((match) => match[1]!);
  assert.ok(known.length >= 10);
  assert.deepEqual([...known, 'image/*', OCTET].toSorted(), filterOf('SEND').types.toSorted());
});

test('「用其他应用打开」只接 content 地址，类型不超出分享声明', () => {
  const view = filterOf('VIEW');
  assert.deepEqual([...view.xml.matchAll(/android:scheme="([^"]+)"/g)].map((match) => match[1]), ['content']);
  const send = new Set(filterOf('SEND').types);
  assert.deepEqual(view.types.filter((type) => !send.has(type)), []);
  assert.doesNotMatch(filterOf('SEND').xml, /android:scheme=/);
});

test('ShareIntent 只读其他应用的 content 地址，忽略 file:// 与本应用的提供方', () => {
  const guard = /fun isForeignContent\([\s\S]*?\n {4}\}/.exec(shareIntent)?.[0] ?? '';
  // 「0@包名.fileprovider」带用户编号，也是本应用
  assert.match(guard, /authority\?\.substringAfterLast\('@'\) \?: return false/);
  assert.match(guard, /owner == context\.packageName \|\| owner\.startsWith\(context\.packageName \+ "\."\)/);
  assert.match(guard, /return source\.scheme == "content" && !own/);
  // Stream 只有一处构造，且先过这道检查
  assert.equal(shareIntent.match(/IncomingShare\.Stream\(/g)?.length, 1);
  assert.match(shareIntent, /if \(isForeignContent\(context, source\)\) IncomingShare\.Stream\(/);

  const authorities = [...manifest.matchAll(/android:authorities="([^"]+)"/g)].map((match) => match[1]!);
  assert.ok(authorities.length > 0);
  for (const authority of authorities) assert.ok(authority.startsWith('${applicationId}.'), authority);
});

test('旧 Intent 不重复处理：最近任务恢复的不算，重建时去掉，插件先于 onCreate 注册', () => {
  assert.match(shareIntent, /if \(isFromHistory\(intent\)\) null else parse\(/);
  const activity = readMain('java/com/dawntick/app/MainActivity.java');
  const register = activity.indexOf('registerPlugin(ShareTargetPlugin.class)');
  const discard = activity.indexOf('ShareIntent.discard(getIntent())');
  const create = activity.indexOf('super.onCreate(savedInstanceState)');
  assert.ok(register > 0 && register < create && discard > 0 && discard < create);
  assert.match(activity, /"ShareTarget"/);
});

test('插件的事件名、字段名与提示文字两端一致', () => {
  assert.match(sharePlugin, /notifyListeners\("shareReceived"/);
  const keys = [...sharePlugin.matchAll(/\.put\("(\w+)"/g)].map((match) => match[1]!);
  assert.deepEqual([...new Set(keys)].toSorted(), ['data', 'mimeType', 'name', 'text', 'type']);
  // 换行会让 atob 之外的解码器出错，也多占内存
  assert.match(sharePlugin, /Base64\.NO_WRAP/);
  const strings = readMain('res/values/strings.xml');
  for (const [, name] of sharePlugin.matchAll(/R\.string\.(\w+)/g)) assert.ok(strings.includes(`name="${name}"`), name);
});

test('发送方只给通配类型时改问提供方', () => {
  assert.ok(!/share\.mimeType \?: context\.contentResolver\.getType/.test(sharePlugin));
});
