import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteEvent, setReminders, type EventRow, type ReminderRow, type Storage } from '@dawn-tick/core';
import { USER_ID, createStorage, seedStorage } from '@dawn-tick/core/testing';
import { skipOccurrence } from '../src/lib/skip-occurrence.ts';
import { eventRowOf } from './kit/app-data.ts';

/** 2026-09-10 起每天一次、共三次的日程，带一条提醒。 */
async function seeded(overrides: Partial<EventRow> = {}): Promise<{ storage: Storage; event: EventRow }> {
  const storage = createStorage();
  await seedStorage(storage);
  const event = eventRowOf({
    id: 'run', type: 'temp', title: '晨跑', on_date: '2026-09-10', repeat_freq: 'day', repeat_until: '2026-09-12', done_dates: '', skip_dates: '', ...overrides,
  });
  await storage.collection<EventRow>('events').put(event);
  await setReminders(storage, { userId: USER_ID, targetType: 'event', targetId: 'run', advances: [10] });
  return { storage, event };
}

/** 完成、完成日期、跳过日期、是否还在。 */
async function stateOf(storage: Storage): Promise<unknown[]> {
  const row = await storage.collection<EventRow>('events').get('run');
  return [row?.done, row?.done_dates, row?.skip_dates, row?.deleted_at === null];
}

test('跳过一次再撤销：未勾选的恢复为未勾选', async () => {
  const { storage, event } = await seeded({ done_dates: '2026-09-10' });
  const undo = await skipOccurrence(storage, event, '2026-09-11');
  assert.deepEqual(await stateOf(storage), [0, '2026-09-10', '2026-09-11', true]);
  assert.equal(await undo(), 1);
  assert.deepEqual(await stateOf(storage), [0, '2026-09-10', '', true]);
});

test('跳过已勾选的一次再撤销：勾选一起恢复', async () => {
  const { storage, event } = await seeded({ done_dates: '2026-09-11' });
  const undo = await skipOccurrence(storage, event, '2026-09-11');
  assert.deepEqual(await stateOf(storage), [0, '', '2026-09-11', true]);
  assert.equal(await undo(), 1);
  assert.deepEqual(await stateOf(storage), [0, '2026-09-11', '', true]);
});

test('整条都已完成时跳过一次再撤销：仍是整条完成', async () => {
  const all = '2026-09-10,2026-09-11,2026-09-12';
  const { storage, event } = await seeded({ done: 1, done_dates: all });
  const undo = await skipOccurrence(storage, event, '2026-09-12');
  assert.deepEqual(await stateOf(storage), [1, '2026-09-10,2026-09-11', '2026-09-12', true]);
  await undo();
  assert.deepEqual(await stateOf(storage), [1, all, '', true]);
});

test('撤销只恢复这一次，期间跳过与勾选的其他日期不动', async () => {
  const { storage, event } = await seeded();
  const undoFirst = await skipOccurrence(storage, event, '2026-09-10');
  // 界面里的行可能是跳过之前读到的
  await skipOccurrence(storage, event, '2026-09-11');
  assert.deepEqual(await stateOf(storage), [0, '', '2026-09-10,2026-09-11', true]);
  await undoFirst();
  assert.deepEqual(await stateOf(storage), [0, '', '2026-09-11', true]);
});

test('跳过最后一次：整条连同提醒删除，撤销后恢复', async () => {
  const skipped = '2026-09-10,2026-09-11';
  const { storage, event } = await seeded({ skip_dates: skipped });
  const reminders = async () =>
    (await storage.collection<ReminderRow>('reminders').getAll()).filter((row) => row.deleted_at === null).length;
  const undo = await skipOccurrence(storage, event, '2026-09-12');
  assert.equal((await stateOf(storage))[3], false);
  assert.equal(await reminders(), 0);
  assert.equal(await undo(), 2);
  assert.deepEqual(await stateOf(storage), [0, '', skipped, true]);
  assert.equal(await reminders(), 1);
});

test('跳过后整条被删除：撤销返回 0，不把条目带回来', async () => {
  const { storage, event } = await seeded();
  const undo = await skipOccurrence(storage, event, '2026-09-11');
  await deleteEvent(storage, 'run');
  assert.equal(await undo(), 0);
  assert.equal((await stateOf(storage))[3], false);
});
