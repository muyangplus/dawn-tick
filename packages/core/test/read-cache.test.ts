import test from 'node:test';
import assert from 'node:assert/strict';
import { readReminderRows, readSemesterSnapshot } from '../src/repository.ts';
import type { ReuseOptions } from '../src/read-cache.ts';
import type { MetaRow, Storage, StoreName } from '../src/storage.ts';
import type { CourseRow, ReminderRow } from '../src/types.ts';
import { validatedStorage } from '../src/validation.ts';
import { NOW, SEMESTER_ID, USER_ID, countReads, courseRow, createStorage, seedStorage } from './kit/index.ts';

function reminderRow(id: string, deletedAt: number | null = null): ReminderRow {
  return {
    id,
    user_id: USER_ID,
    target_type: 'course',
    target_id: 'c-1',
    advance_minutes: 10,
    enabled: 1,
    skip_holidays: 1,
    sound: 1,
    vibrate: 1,
    dnd: 0,
    snooze_minutes: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: deletedAt,
    rev: 0,
    dirty: 0,
  };
}

async function open(): Promise<{ raw: Storage; storage: Storage; reads: StoreName[] }> {
  const { storage: raw, reads } = countReads(createStorage());
  const storage = validatedStorage(raw);
  await seedStorage(storage);
  await storage.collection<ReminderRow>('reminders').putMany([reminderRow('r-1'), reminderRow('r-2', NOW)]);
  reads.length = 0;
  return { raw, storage, reads };
}

const READERS: Array<[string, (storage: Storage, options?: ReuseOptions) => Promise<unknown>]> = [
  ['readSemesterSnapshot', (storage, options) => readSemesterSnapshot(storage, SEMESTER_ID, options)],
  ['readReminderRows', readReminderRows],
];

for (const [name, read] of READERS) {
  test(`${name}：没写过业务表时复用`, async () => {
    const { storage, reads } = await open();
    const first = await read(storage);
    const once = reads.length;
    assert.ok(once > 0);

    await storage.writeMeta('log', '一条日志');
    await storage.collection<MetaRow>('app_meta').put({ key: 'widget', value: '{}' });
    reads.length = 0;
    assert.equal(await read(storage), first);
    assert.deepEqual(reads, []);

    await read(storage, { reuse: false });
    assert.equal(reads.length, once, 'reuse: false 重读');
  });

  test(`${name}：超过 maxAgeMs 重读`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const { storage, reads } = await open();
    await read(storage);
    reads.length = 0;
    t.mock.timers.setTime(NOW + 1000);
    await read(storage, { maxAgeMs: 1000 });
    assert.deepEqual(reads, []);
    t.mock.timers.setTime(NOW + 1001);
    await read(storage, { maxAgeMs: 1000 });
    assert.ok(reads.length > 0);
  });

  test(`${name}：未包装的存储每次都读`, async () => {
    const { raw, reads } = await open();
    await read(raw);
    const once = reads.length;
    await read(raw);
    assert.equal(reads.length, once * 2);
  });
}

test('写过之后读到新数据', async () => {
  const { storage } = await open();
  await readSemesterSnapshot(storage, SEMESTER_ID);
  assert.deepEqual((await readReminderRows(storage)).map((row) => row.id), ['r-1'], '不含已删除的');

  await storage.collection<CourseRow>('courses').put(courseRow('c-4', '线性代数'));
  await storage.collection<ReminderRow>('reminders').put(reminderRow('r-3'));
  const snapshot = await readSemesterSnapshot(storage, SEMESTER_ID);
  assert.ok(snapshot?.courses.some((row) => row.id === 'c-4'));
  assert.deepEqual((await readReminderRows(storage)).map((row) => row.id), ['r-1', 'r-3']);
});

test('读到一半时有写入：这次的结果不留给下次', async () => {
  const { storage: counted } = countReads(createStorage());
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hold = false;
  const slow: Storage = {
    ...counted,
    collection: (name) => {
      const base = counted.collection(name);
      if (name !== 'reminders') return base as never;
      return {
        ...base,
        getAll: async () => {
          const rows = await base.getAll();
          if (hold) await gate;
          return rows;
        },
      } as never;
    },
  };
  const storage = validatedStorage(slow);
  await seedStorage(storage);

  hold = true;
  const stale = readReminderRows(storage);
  await new Promise((resolve) => setImmediate(resolve));
  hold = false;
  await storage.collection<ReminderRow>('reminders').put(reminderRow('r-1'));
  release();
  assert.deepEqual(await stale, []);
  assert.deepEqual((await readReminderRows(storage)).map((row) => row.id), ['r-1']);
});

test('validatedStorage 转发 readMetaMany，底层没有时逐个读', async () => {
  const inner = createStorage();
  await inner.writeMeta('a', '1');
  assert.deepEqual(await validatedStorage(inner).readMetaMany?.(['missing', 'a']), [undefined, '1']);

  const calls: Array<readonly string[]> = [];
  const batched: Storage = Object.assign(Object.create(inner) as Storage, {
    readMetaMany: async (keys: readonly string[]) => {
      calls.push(keys);
      return ['批量'];
    },
  });
  assert.deepEqual(await validatedStorage(batched).readMetaMany?.(['a']), ['批量']);
  assert.deepEqual(calls, [['a']]);
});
