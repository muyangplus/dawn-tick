// 写入的公共底座：上下文、插入/更新/软删除与级联辅助。只给 mutations/ 内部用，不从包入口导出。
import { normalizeRow } from '../columns.ts';
import type { Storage, StoreName } from '../storage.ts';
import type { ReminderTargetType } from '../types.ts';
import { assertValid, assertValidBatch, isValidatedStorage } from '../validation.ts';

export type Row = Record<string, unknown>;

export function uuidv7(nowMs: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  const cryptoObject = (globalThis as { crypto?: { getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  if (typeof cryptoObject?.getRandomValues === 'function') cryptoObject.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);

  const stamp = BigInt(nowMs);
  bytes[0] = Number((stamp >> 40n) & 0xffn);
  bytes[1] = Number((stamp >> 32n) & 0xffn);
  bytes[2] = Number((stamp >> 24n) & 0xffn);
  bytes[3] = Number((stamp >> 16n) & 0xffn);
  bytes[4] = Number((stamp >> 8n) & 0xffn);
  bytes[5] = Number(stamp & 0xffn);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 一次删除里被软删的一行。 */
export interface RemovedRow {
  store: StoreName;
  id: string;
}

export interface WriteOptions {
  now?: () => number;
  id?: () => string;
  /** 给出后，删除时把连带删掉的行依次记进来，供 `restoreRemoved` 撤销 */
  removed?: RemovedRow[];
}

export interface Context {
  storage: Storage;
  now: () => number;
  id: () => string;
  removed: RemovedRow[] | undefined;
}

export function context(storage: Storage, options: WriteOptions = {}): Context {
  return {
    storage,
    now: options.now ?? (() => Date.now()),
    id: options.id ?? (() => uuidv7()),
    removed: options.removed,
  };
}

/** 写入前校验；存储已经由 validatedStorage 包过时由它在 put 里校验，这里不重复读表。 */
async function check(ctx: Context, store: Parameters<Storage['collection']>[0], row: Row): Promise<void> {
  if (!isValidatedStorage(ctx.storage)) await assertValid(ctx.storage, store, row);
}

/**
 * 写入前把对象键翻译成真实列名。
 * 对外输入是驼峰（shortName、startDate…），表里是下划线（short_name、start_date…），
 * 不翻译的话 SQLite 会报 `table X has no column named Y`。
 */
export async function insert(ctx: Context, store: Parameters<Storage['collection']>[0], row: Row): Promise<Row> {
  const values = normalizeRow(store, row);
  await check(ctx, store, values);
  await ctx.storage.collection(store).put(values);
  return values;
}

/** 一次写入一批行：整批校验，任一行不过时一行都不写。先腾出唯一键的行排在前面。 */
export async function writeMany(ctx: Context, store: StoreName, rows: readonly Row[]): Promise<void> {
  if (rows.length === 0) return;
  if (!isValidatedStorage(ctx.storage)) await assertValidBatch(ctx.storage, store, rows);
  await ctx.storage.collection<Row>(store).putMany([...rows]);
}

/** 改动后的整行，不写入。 */
export function patchedRow(ctx: Context, store: StoreName, existing: Row, changes: Row): Row {
  return {
    ...existing,
    ...normalizeRow(store, changes),
    updated_at: ctx.now(),
    rev: Number(existing['rev'] ?? 0) + 1,
    dirty: 1,
  };
}

/** 软删后的整行，不写入。 */
export function removedRow(ctx: Context, row: Row): Row {
  return { ...row, deleted_at: ctx.now(), updated_at: ctx.now(), rev: Number(row['rev'] ?? 0) + 1, dirty: 1 };
}

export async function patch(
  ctx: Context,
  store: Parameters<Storage['collection']>[0],
  id: string,
  changes: Row,
): Promise<Row> {
  const existing = await ctx.storage.collection<Row>(store).get(id);
  if (existing === undefined) throw new Error(`${store} 不存在: ${id}`);
  const updated = patchedRow(ctx, store, existing, changes);
  await check(ctx, store, updated);
  await ctx.storage.collection(store).put(updated);
  return updated;
}

export async function remove(
  ctx: Context,
  store: Parameters<Storage['collection']>[0],
  id: string,
): Promise<void> {
  const existing = await ctx.storage.collection<Row>(store).get(id);
  if (existing !== undefined) await removeMany(ctx, store, [existing]);
}

/** 命中的事件连同 parent_id 链上的全部子孙事件。 */
export function withDescendants(events: readonly Row[], seed: (row: Row) => boolean): Row[] {
  const alive = events.filter((row) => row['deleted_at'] === null || row['deleted_at'] === undefined);
  const picked = new Set(alive.filter(seed).map((row) => String(row['id'])));
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of alive) {
      const id = String(row['id']);
      if (!picked.has(id) && row['parent_id'] !== null && picked.has(String(row['parent_id']))) {
        picked.add(id);
        grew = true;
      }
    }
  }
  return alive.filter((row) => picked.has(String(row['id'])));
}

/** 软删一批行，一次写入；已删除的行跳过。 */
export async function removeMany(ctx: Context, store: StoreName, rows: readonly Row[]): Promise<void> {
  const alive = rows.filter(isAlive);
  await writeMany(ctx, store, alive.map((row) => removedRow(ctx, row)));
  for (const row of alive) ctx.removed?.push({ store, id: String(row['id']) });
}

/** 挂在这些目标上、还没删除的提醒。 */
export async function remindersOf(
  storage: Storage,
  targets: Partial<Record<ReminderTargetType, ReadonlySet<string>>>,
): Promise<Row[]> {
  const rows = await storage.collection<Row>('reminders').getAll();
  return rows.filter(
    (row) => isAlive(row) && targets[row['target_type'] as ReminderTargetType]?.has(String(row['target_id'])) === true,
  );
}

const idsOf = (rows: readonly Row[]): Set<string> => new Set(rows.map((row) => String(row['id'])));

/** 删除一批事件及挂在它们上面的提醒；有事件校验不过时一条都不删。 */
export async function removeEventsDeep(ctx: Context, rows: readonly Row[]): Promise<number> {
  if (rows.length === 0) return 0;
  const ids = idsOf(rows);
  const reminders = await remindersOf(ctx.storage, { event: ids });
  await removeMany(ctx, 'events', rows);
  await removeMany(ctx, 'reminders', reminders);
  return ids.size;
}

/**
 * 删除一批排课，连同挂在上面的提醒与调课、停课记录（含其子事件与提醒），不留指向已删排课的孤儿。
 * 整门课一起删时给出 `courseId`，课程级提醒随同一次写入删除。
 */
export async function removeSchedulesDeep(ctx: Context, schedules: readonly Row[], courseId?: string): Promise<void> {
  const scheduleIds = idsOf(schedules);
  if (scheduleIds.size === 0 && courseId === undefined) return;
  const events =
    scheduleIds.size === 0
      ? []
      : withDescendants(await ctx.storage.collection<Row>('events').getAll(), (row) =>
          scheduleIds.has(String(row['ref_schedule_id'])),
        );
  const reminders = await remindersOf(ctx.storage, {
    schedule: scheduleIds,
    event: idsOf(events),
    ...(courseId === undefined ? {} : { course: new Set([courseId]) }),
  });
  await removeMany(ctx, 'reminders', reminders);
  await removeMany(ctx, 'events', events);
  await removeMany(ctx, 'course_schedules', schedules);
}

export function isAlive(row: Row): boolean {
  return row['deleted_at'] === null || row['deleted_at'] === undefined;
}
