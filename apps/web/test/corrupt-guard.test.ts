import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage, readReminderRows, validatedStorage, type Collection, type Storage } from '@dawn-tick/core';
import { countReads } from '@dawn-tick/core/testing';
import {
  CorruptWriteBlockedError,
  DATABASE_CORRUPT_MESSAGE,
  EXPORT_CORRUPT_MESSAGE,
  corruptReadOnlyStorage,
  guardStorage,
  isCorruptLocked,
  isCorruptWriteBlockedError,
  reportCorrupt,
  resetCorruptGuardForTests,
  subscribeCorrupt,
} from '../src/db/corrupt-guard.ts';
import { readOnlyStorage } from '../src/db/fallback.ts';
import { exportConfig } from '../src/data-management.ts';

/** SQLite/sqlx 的典型损坏文案。 */
function corruptError(): Error {
  return new Error('error returned from database: (code: 11) database disk image is malformed');
}

/** 让 `getAll` 抛指定错误的存储：模拟读到一半才发现损坏。 */
function failingStorage(message: string): Storage {
  const base = new MemoryStorage();
  // MemoryStorage 的方法在原型上，展开会丢失，这里逐个委托
  return {
    kind: base.kind,
    readMeta: (key) => base.readMeta(key),
    writeMeta: (key, value) => base.writeMeta(key, value),
    close: () => base.close(),
    collection: <T,>(name: Parameters<Storage['collection']>[0]): Collection<T> => {
      const inner = base.collection<T>(name);
      return {
        name: inner.name,
        get: (key) => inner.get(key),
        getAll: async () => {
          throw new Error(message);
        },
        put: (value) => inner.put(value),
        putMany: (values) => inner.putMany(values),
        delete: (key) => inner.delete(key),
        clear: () => inner.clear(),
      };
    },
  };
}

test('损坏错误首次触发一次，之后不再重复通知', () => {
  resetCorruptGuardForTests();
  const events: string[] = [];
  const off = subscribeCorrupt((event) => events.push(event.message));
  assert.equal(isCorruptLocked(), false);

  // 锁冲突/权限不是损坏：不锁定、不通知
  assert.equal(reportCorrupt(new Error('database is locked')), false);
  assert.equal(reportCorrupt(new Error('attempt to write a readonly database')), false);
  assert.equal(isCorruptLocked(), false);
  assert.equal(events.length, 0);

  assert.equal(reportCorrupt(corruptError()), true);
  assert.equal(isCorruptLocked(), true);
  assert.equal(events.length, 1, '首次损坏通知一次');

  // 同会话后续损坏（另一种文案）仍返回 true，但不再通知第二次
  assert.equal(reportCorrupt(new Error('(code: 26) file is not a database')), true);
  assert.equal(events.length, 1, '同一会话只触发一次');
  off();

  // 晚订阅的组件仍能拿到当前损坏状态（对话框挂载晚于首错时靠这个补齐）
  const late: string[] = [];
  const offLate = subscribeCorrupt((event) => late.push(event.message));
  assert.equal(late.length, 1);
  offLate();

  resetCorruptGuardForTests();
  assert.equal(isCorruptLocked(), false);
});

test('guardStorage 先放行写入，损坏后锁死写入并保留读取', async () => {
  resetCorruptGuardForTests();
  const base = new MemoryStorage();
  const guarded = guardStorage(base);

  await guarded.collection<Record<string, unknown>>('courses').put({ id: 'c-1', name: '高等数学' });
  assert.equal((await guarded.collection('courses').getAll()).length, 1);

  assert.equal(reportCorrupt(corruptError()), true);

  await assert.rejects(
    guarded.collection<Record<string, unknown>>('courses').put({ id: 'c-2', name: '线性代数' }),
    (cause: unknown) => isCorruptWriteBlockedError(cause),
  );
  await assert.rejects(guarded.writeMeta('theme', 'dark'), (cause: unknown) => cause instanceof CorruptWriteBlockedError);
  // 读取仍转发：用户还能把看得见的数据导出来
  assert.equal((await guarded.collection('courses').getAll()).length, 1);

  resetCorruptGuardForTests();
});

test('存储读取里第一次出现损坏也会锁定并通知', async () => {
  resetCorruptGuardForTests();
  const guarded = guardStorage(failingStorage('unsupported file format'));
  await assert.rejects(guarded.collection('courses').getAll());
  assert.equal(isCorruptLocked(), true);
  resetCorruptGuardForTests();
});

test('损坏后的只读包装拒绝所有写入口', async () => {
  resetCorruptGuardForTests();
  const readOnly = corruptReadOnlyStorage(new MemoryStorage());
  await assert.rejects(readOnly.collection('courses').put({ id: 'c-1' }), (cause: unknown) =>
    cause instanceof CorruptWriteBlockedError,
  );
  assert.ok(DATABASE_CORRUPT_MESSAGE.length > 0);
  resetCorruptGuardForTests();
});

test('导出遇到损坏时换成恢复引导文案，日志保留原始错误', async () => {
  resetCorruptGuardForTests();
  const outcome = await exportConfig(failingStorage('database disk image is malformed'), {
    modules: ['courses'],
    format: 'json',
    bundlePresets: false,
    bundleLogs: false,
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.corrupt, true, '应标记为损坏，界面才能换提示');
  assert.equal(outcome.error, EXPORT_CORRUPT_MESSAGE);
  assert.equal(outcome.error, '数据库文件损坏，请从最近快照恢复后重试');
  assert.equal(isCorruptLocked(), true, '导出入口同样会触发恢复对话框');
  resetCorruptGuardForTests();
});

test('非损坏的导出错误保持原文案', async () => {
  resetCorruptGuardForTests();
  const outcome = await exportConfig(failingStorage('磁盘已满'), {
    modules: ['courses'],
    format: 'json',
    bundlePresets: false,
    bundleLogs: false,
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.corrupt, false);
  assert.equal(outcome.error, '磁盘已满');
  assert.equal(isCorruptLocked(), false);
});

test('各层包装都把 readMetaMany 作为一次批量读转发', async () => {
  resetCorruptGuardForTests();
  for (const wrap of [guardStorage, corruptReadOnlyStorage, readOnlyStorage]) {
    const calls: Array<readonly string[]> = [];
    const base: Storage = Object.assign(new MemoryStorage(), {
      readMetaMany: async (keys: readonly string[]) => {
        calls.push(keys);
        return keys.map((key) => (key === 'a' ? '1' : undefined));
      },
    });
    assert.deepEqual(await wrap(base).readMetaMany?.(['missing', 'a']), [undefined, '1'], wrap.name);
    assert.deepEqual(calls, [['missing', 'a']], wrap.name);
  }
});

test('批量读元数据时遇到损坏也会锁定', async () => {
  resetCorruptGuardForTests();
  const broken: Storage = Object.assign(new MemoryStorage(), {
    readMetaMany: async () => {
      throw corruptError();
    },
  });
  await assert.rejects(async () => guardStorage(broken).readMetaMany?.(['a']));
  assert.equal(isCorruptLocked(), true);
  resetCorruptGuardForTests();
});

test('openStorage 的包装顺序（损坏守卫在最外层）下，读过的数据仍能复用', async () => {
  resetCorruptGuardForTests();
  const { storage: raw, reads } = countReads(new MemoryStorage());
  const storage = guardStorage(validatedStorage(raw));
  await readReminderRows(storage);
  reads.length = 0;
  await readReminderRows(storage);
  assert.deepEqual(reads, [], '没写过不应重读');
  await storage.collection('reminders').delete('r-1');
  await readReminderRows(storage);
  assert.deepEqual(reads, ['reminders'], '写过之后重读');
});
