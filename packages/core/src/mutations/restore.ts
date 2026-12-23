// 撤销刚才的删除：把软删的行恢复回来。
import { STORE_NAMES, type Storage } from '../storage.ts';
import { assertValid, isValidatedStorage } from '../validation.ts';
import { context, isAlive, type RemovedRow, type Row, type WriteOptions } from './base.ts';

/**
 * 恢复 `removed` 里仍处于删除状态的行，返回恢复的行数。
 * 期间已经恢复或被彻底清掉的行跳过；`updated_at` 晚于删除时刻，同步合并时以恢复为准。
 */
export async function restoreRemoved(
  storage: Storage,
  removed: readonly RemovedRow[],
  options: WriteOptions = {},
): Promise<number> {
  const ctx = context(storage, options);
  let restored = 0;
  // 按表的先后写：父表在前
  for (const store of STORE_NAMES) {
    const rows: Row[] = [];
    for (const item of removed) {
      if (item.store !== store) continue;
      const current = await storage.collection<Row>(store).get(item.id);
      if (current === undefined || isAlive(current)) continue;
      rows.push({
        ...current,
        deleted_at: null,
        updated_at: Math.max(ctx.now(), Number(current['updated_at']) + 1),
        rev: Number(current['rev'] ?? 0) + 1,
        dirty: 1,
      });
    }
    if (rows.length === 0) continue;
    if (!isValidatedStorage(storage)) for (const row of rows) await assertValid(storage, store, row);
    await storage.collection<Row>(store).putMany(rows);
    restored += rows.length;
  }
  return restored;
}
