import { isDoneOn, restoreRemoved, setEventDone, setEventSkipped, type EventRow, type RemovedRow, type Storage } from '@dawn-tick/core';

/**
 * 跳过重复日程的某一次，返回撤销用的恢复函数。
 * 恢复时连同这一次原来的完成状态；跳过的是最后一次时整条已删除，改为恢复整条。
 */
export async function skipOccurrence(storage: Storage, event: EventRow, date: string): Promise<() => Promise<number>> {
  const before = await storage.collection<EventRow>('events').get(event.id);
  const wasDone = before !== undefined && isDoneOn(before, date, null);
  const removed: RemovedRow[] = [];
  const kept = await setEventSkipped(storage, event.id, date, true, { removed });
  if (!kept) return () => restoreRemoved(storage, removed);
  return async () => {
    const current = await storage.collection<EventRow>('events').get(event.id);
    if (current === undefined || current.deleted_at !== null) return 0;
    await setEventSkipped(storage, event.id, date, false);
    if (wasDone) await setEventDone(storage, event.id, true, date);
    return 1;
  };
}
