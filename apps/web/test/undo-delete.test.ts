import test from 'node:test';
import assert from 'node:assert/strict';
import { createEvent, deleteEvent, type EventRow, type RemovedRow, type Storage } from '@dawn-tick/core';
import { SEMESTER_ID, USER_ID, createStorage, seedStorage } from '@dawn-tick/core/testing';
import { undoCopy } from '../src/copy/undo.ts';
import { toast } from '../src/lib/toast.ts';
import { UNDO_DURATION_MS, toastDeleted, undoDelete } from '../src/lib/undo-delete.ts';

interface ShownToast {
  type?: string;
  title?: unknown;
  duration?: number;
  action?: { label: string; onClick: () => void };
}

/** 这次之后新弹出的提示。 */
function toastsSince(count: number): ShownToast[] {
  return toast.getHistory().slice(count) as unknown as ShownToast[];
}

/** 删掉当天的放假，返回收集到的行。 */
async function deletedHoliday(): Promise<{ storage: Storage; removed: RemovedRow[] }> {
  const storage = createStorage();
  await seedStorage(storage);
  await addHoliday(storage, 'day-1');
  const removed: RemovedRow[] = [];
  await deleteEvent(storage, 'day-1', { removed });
  return { storage, removed };
}

async function addHoliday(storage: Storage, id: string): Promise<void> {
  await createEvent(
    storage,
    { userId: USER_ID, semesterId: SEMESTER_ID, type: 'holiday', title: '放假', onDate: '2026-10-01', source: 'manual' },
    { id: () => id },
  );
}

async function isAlive(storage: Storage, id: string): Promise<boolean> {
  return (await storage.collection<EventRow>('events').get(id))?.deleted_at === null;
}

/** 按钮回调不返回 Promise，轮询等它做完。 */
async function until(done: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !done(); round += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(done(), '等待超时');
}

test('撤销成功：内容恢复后刷新界面并提示', async () => {
  const { storage, removed } = await deletedHoliday();
  const before = toast.getHistory().length;
  let calls = 0;
  assert.equal(await undoDelete(storage, removed, () => { calls += 1; }), true);
  assert.equal(calls, 1);
  assert.equal(await isAlive(storage, 'day-1'), true);
  assert.deepEqual(toastsSince(before).map((item) => [item.type, item.title]), [['success', undoCopy.restored]]);
});

test('没有可恢复的内容：仍刷新界面，提示内容已不在本机', async () => {
  const { storage, removed } = await deletedHoliday();
  await storage.collection('events').delete('day-1');
  const before = toast.getHistory().length;
  let calls = 0;
  assert.equal(await undoDelete(storage, removed, () => { calls += 1; }), true);
  assert.equal(calls, 1);
  assert.deepEqual(toastsSince(before).map((item) => [item.type, item.title]), [['error', undoCopy.gone]]);
});

test('撤销失败：返回 false、不刷新界面，提示里可以再点一次撤销', async () => {
  const { storage, removed } = await deletedHoliday();
  await addHoliday(storage, 'day-2');
  const before = toast.getHistory().length;
  let calls = 0;
  assert.equal(await undoDelete(storage, removed, () => { calls += 1; }), false);
  assert.equal(calls, 0);
  assert.equal(await isAlive(storage, 'day-1'), false);
  const [failed, ...others] = toastsSince(before);
  assert.equal(others.length, 0);
  assert.equal(failed?.type, 'error');
  assert.equal(failed?.action?.label, undoCopy.button);

  await deleteEvent(storage, 'day-2');
  failed?.action?.onClick();
  await until(() => calls === 1);
  assert.equal(await isAlive(storage, 'day-1'), true);
});

test('删除提示停留 8 秒，点「撤销」恢复', async () => {
  const { storage, removed } = await deletedHoliday();
  const before = toast.getHistory().length;
  let calls = 0;
  toastDeleted('已删除「放假」', { storage, removed, onRestored: () => { calls += 1; } });
  const [shown] = toastsSince(before);
  assert.equal(shown?.title, '已删除「放假」');
  assert.equal(shown?.duration, 8_000);
  assert.equal(UNDO_DURATION_MS, 8_000);
  assert.equal(shown?.action?.label, '撤销');
  assert.equal(calls, 0);
  shown?.action?.onClick();
  await until(() => calls === 1);
  assert.equal(await isAlive(storage, 'day-1'), true);
});
