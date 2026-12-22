import { registerHooks } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage, createSemester, validatedStorage, writeSettings, type Storage } from '@dawn-tick/core';
import { SNAPSHOT_META_PREFIX } from '../src/lib/meta-keys.ts';

// `*.sql?raw` 是 Vite 的写法；这里不开真实数据库，换成空文本即可
registerHooks({
  resolve: (specifier, context, next) =>
    specifier.endsWith('?raw') ? { url: 'data:text/javascript,export default ""', shortCircuit: true } : next(specifier, context),
});
const { setStorageOpenerForTests } = await import('../src/db/platform.ts');
const { runBootstrap } = await import('../src/app/bootstrap.ts');

function replaceGlobal(name: 'document' | 'fetch', value: unknown): () => void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return () => {
    if (previous === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, previous);
  };
}

test('启动顺序：首屏数据、自动备份、自动同步', async (t) => {
  const events: string[] = [];
  const base = new MemoryStorage();
  const recording: Storage = Object.assign(Object.create(base) as Storage, {
    writeMeta: async (key: string, value: string) => {
      await base.writeMeta(key, value);
      if (key.startsWith(SNAPSHOT_META_PREFIX)) events.push('备份');
    },
  });
  const storage = validatedStorage(recording);
  await createSemester(storage, { userId: 'u1', name: '第一学期', startDate: '2026-09-07' });
  await writeSettings(storage, {
    autoBackup: true,
    backupOnStart: true,
    webdavAuto: true,
    webdavOnStart: true,
    webdavUrl: 'https://dav.example.com/',
    webdavUser: 'me',
  });

  let synced: () => void = () => undefined;
  const syncStarted = new Promise<void>((resolve) => {
    synced = resolve;
  });
  const restores = [
    replaceGlobal('document', { documentElement: { dataset: {}, style: { setProperty: () => undefined } } }),
    replaceGlobal('fetch', async () => {
      events.push('同步');
      synced();
      return new Response(null, { status: 403 });
    }),
  ];
  setStorageOpenerForTests(async () => storage);
  t.after(() => {
    setStorageOpenerForTests(null);
    for (const restore of restores) restore();
  });

  const result = await runBootstrap({
    onReady: () => events.push('就绪'),
    loadData: async () => {
      events.push('首屏开始');
      await new Promise((resolve) => setTimeout(resolve, 20));
      events.push('首屏完成');
    },
  });
  assert.deepEqual(result, { ok: true });
  await syncStarted;
  const order = events.filter((event, index) => event !== events[index - 1]);
  assert.deepEqual(order, ['就绪', '首屏开始', '首屏完成', '备份', '同步']);
});
