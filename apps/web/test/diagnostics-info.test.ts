import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, MemoryStorage, SCHEMA_VERSION_KEY } from '@dawn-tick/core';
import { diagnosticsInfoCopy as copy } from '../src/copy/diagnostics-info.ts';
import { collectDiagnosticsInfo, problemLine, RECENT_PROBLEM_LIMIT, recentProblems } from '../src/lib/diagnostics-info.ts';
import { clearLogs, formatLogTimestamp, logInfo, logWarn, type LogEntry, type LogLevel } from '../src/log.ts';

const AT = Date.UTC(2026, 9, 13, 10, 1, 34, 123);

const entryOf = (overrides: Partial<LogEntry> = {}): LogEntry => ({
  at: AT,
  level: 'error',
  scope: 'webdav',
  message: '上传失败',
  ...overrides,
});

/** 按「标签：值」取一行的值；没有这一行返回 undefined */
const valueOf = (text: string, label: string): string | undefined => {
  const head = `${label}：`;
  return text.split('\n').find((line) => line.startsWith(head))?.slice(head.length);
};

class BrokenMetaStorage extends MemoryStorage {
  override async readMeta(): Promise<string | undefined> {
    throw new Error('disk I/O error');
  }
}

class IndexedDbKindStorage extends MemoryStorage {
  override readonly kind = 'indexeddb';
}

test('collectDiagnosticsInfo：各项都有值，没有问题时写「无」', async () => {
  await clearLogs();
  const storage = new MemoryStorage();
  await storage.writeMeta(SCHEMA_VERSION_KEY, '7');
  const text = await collectDiagnosticsInfo(storage, {
    ...DEFAULT_SETTINGS,
    timeZone: 'America/New_York',
    logEnabled: false,
    logLevel: 'warn',
  });
  assert.equal(text.split('\n')[0], '晓刻 DawnTick 诊断信息');
  assert.equal(valueOf(text, copy.schema), '7');
  assert.equal(valueOf(text, copy.platform), copy.platformName.web);
  assert.equal(valueOf(text, copy.log), copy.logValue(false, 'warn'));
  assert.ok(valueOf(text, copy.timeZone)?.startsWith('America/New_York（'));
  assert.equal(valueOf(text, copy.recent), copy.noRecent);
  assert.match(valueOf(text, copy.generatedAt) ?? '', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} [+-]\d{2}:\d{2}$/);
  for (const label of [copy.version, copy.preset, copy.storage, copy.downloadSource, copy.theme]) {
    const value = valueOf(text, label);
    assert.ok(value !== undefined && value !== '' && value !== copy.unknown, label);
  }
  assert.ok(!text.includes('undefined'));
});

test('collectDiagnosticsInfo：没有窗口时写「未知」，没存过数据库版本也写「未知」', async () => {
  const text = await collectDiagnosticsInfo(new MemoryStorage(), DEFAULT_SETTINGS);
  assert.equal(valueOf(text, copy.screen), copy.unknown);
  assert.equal(valueOf(text, copy.schema), copy.unknown);
});

test('collectDiagnosticsInfo：IndexedDB 不输出数据库版本', async () => {
  const storage = new IndexedDbKindStorage();
  await storage.writeMeta(SCHEMA_VERSION_KEY, '7');
  const text = await collectDiagnosticsInfo(storage, DEFAULT_SETTINGS);
  assert.equal(valueOf(text, copy.schema), undefined);
  assert.ok(!text.includes(copy.schema));
  assert.ok(valueOf(text, copy.storage), '存储类型仍然列出');
});

test('collectDiagnosticsInfo：readMeta 抛错时写「未知」，其余照常', async () => {
  await clearLogs();
  const text = await collectDiagnosticsInfo(new BrokenMetaStorage(), DEFAULT_SETTINGS);
  assert.equal(valueOf(text, copy.schema), copy.unknown);
  assert.equal(valueOf(text, copy.platform), copy.platformName.web);
  assert.equal(valueOf(text, copy.downloadSource), DEFAULT_SETTINGS.downloadSource);
  assert.ok(text.includes('disk I/O error'), '失败原因列在最近的问题里');
});

test('collectDiagnosticsInfo：带上最近的警告，不带普通信息', async () => {
  await clearLogs();
  logInfo('app', '探针信息');
  logWarn('app', '探针警告', { message: '原因', path: '探针路径' });
  const lines = (await collectDiagnosticsInfo(new MemoryStorage(), DEFAULT_SETTINGS)).split('\n');
  const start = lines.indexOf(`${copy.recent}：`);
  assert.ok(start > 0);
  assert.equal(lines.length, start + 2);
  assert.ok(lines[start + 1]?.endsWith('[warn] app: 探针警告（原因）'));
  await clearLogs();
});

test('recentProblems：只取 error 与 warn', () => {
  const levels: LogLevel[] = ['error', 'warn', 'info', 'debug', 'trace'];
  const lines = recentProblems(levels.map((level) => entryOf({ level, message: `级别 ${level}` })));
  assert.deepEqual(lines.map((line) => /级别 (\w+)/.exec(line)?.[1]), ['error', 'warn']);
  assert.deepEqual(recentProblems([]), []);
});

test('recentProblems：最多 10 条，取最近的并保持先后', () => {
  assert.equal(RECENT_PROBLEM_LIMIT, 10);
  const entries = Array.from({ length: 13 }, (_, index) => [
    entryOf({ at: AT + index, message: `第 ${index} 条` }),
    entryOf({ at: AT + index, level: 'info', message: '普通信息' }),
  ]).flat();
  assert.deepEqual(
    recentProblems(entries).map((line) => Number(/第 (\d+) 条/.exec(line)?.[1])),
    [3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  );
});

test('problemLine：时间、级别、范围、消息与失败原因，不带其他 detail 字段', () => {
  const head = `${formatLogTimestamp(AT)} [error] webdav: 上传失败`;
  assert.equal(problemLine(entryOf()), head);
  assert.equal(problemLine(entryOf({ detail: { message: '超时' } })), `${head}（超时）`);
  assert.equal(problemLine(entryOf({ detail: { error: '断网' } })), `${head}（断网）`);
  assert.equal(problemLine(entryOf({ detail: { message: '' } })), head);
  assert.equal(problemLine(entryOf({ detail: { message: { nested: '机密' } } })), head);
  assert.equal(problemLine(entryOf({ detail: { message: '超时', course: '高等数学', stack: 'at x.ts:1' } })), `${head}（超时）`);
});

test('problemLine：链接查询串与用户目录脱敏', () => {
  const line = problemLine(
    entryOf({
      message: '读取 C:\\Users\\Zhang San\\AppData\\a.db 失败',
      detail: { message: 'GET https://alice:s3cret@dav.example.com/a.zip?token=abc 写到 /home/lisi/b.zip' },
    }),
  );
  assert.ok(line.endsWith('读取 ~\\AppData\\a.db 失败（GET https://dav.example.com 写到 ~/b.zip）'), line);
  for (const secret of ['Zhang', 'San', 'alice', 's3cret', 'token', 'lisi']) assert.ok(!line.includes(secret), secret);
});

test('problemLine：多行内容压成一行', () => {
  const line = problemLine(entryOf({ message: '第一行\n  第二行', detail: { message: '原因一\r\n\r\n原因二' } }));
  assert.ok(line.endsWith('第一行 第二行（原因一 原因二）'), line);
  assert.doesNotMatch(line, /[\r\n]/);
});
