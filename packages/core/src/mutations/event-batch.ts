// 多条事件一次写入：完成与改期。整批算好再写，校验不过时一条都不改。
import type { Storage } from '../storage.ts';
import { eventDateColumns, eventDateOf, isRepeating } from '../event-repeats.ts';
import { addDays } from '../time.ts';
import type { EventRow, SemesterRow } from '../types.ts';
import { assertValid, isValidatedStorage } from '../validation.ts';
import { context, isAlive, type Context, type Row, type WriteOptions } from './base.ts';
import { eventDoneColumns, semesterOfEvent } from './events.ts';

/** 选中的一条；重复条目用 `date` 指明是哪一次。 */
export interface EventPick {
  id: string;
  date: string | null;
}

/** 改期方式：都改到某一天，或各自推迟若干天。 */
export type EventMove = { date: string } | { days: number };

async function aliveEvents(storage: Storage, ids: Iterable<string>): Promise<Map<string, EventRow>> {
  const wanted = new Set(ids);
  const rows = await storage.collection<EventRow>('events').getAll();
  return new Map(rows.filter((row) => wanted.has(row.id) && isAlive(row as unknown as Row)).map((row) => [row.id, row]));
}

async function writeEvents(ctx: Context, changed: ReadonlyMap<string, EventRow>): Promise<number> {
  const rows: Row[] = [...changed.values()].map((row) => ({
    ...row,
    updated_at: ctx.now(),
    rev: Number(row.rev ?? 0) + 1,
    dirty: 1,
  }));
  if (rows.length === 0) return 0;
  if (!isValidatedStorage(ctx.storage)) for (const row of rows) await assertValid(ctx.storage, 'events', row);
  await ctx.storage.collection<Row>('events').putMany(rows);
  return rows.length;
}

/** 一起勾选或取消完成；已经删掉的跳过，返回改动的行数。 */
export async function setEventsDone(
  storage: Storage,
  picks: readonly EventPick[],
  done: boolean,
  options: WriteOptions = {},
): Promise<number> {
  const rows = await aliveEvents(storage, picks.map((pick) => pick.id));
  const semesters = new Map<string, SemesterRow | undefined>();
  const changed = new Map<string, EventRow>();
  for (const pick of picks) {
    // 同一条重复条目可能选了几周，接着上一次的结果改
    const row = changed.get(pick.id) ?? rows.get(pick.id);
    if (row === undefined) continue;
    const key = row.semester_id ?? '';
    if (!semesters.has(key)) semesters.set(key, await semesterOfEvent(storage, row));
    const columns = eventDoneColumns(row, done, pick.date, semesters.get(key));
    if (!Object.entries(columns).every(([name, value]) => row[name as keyof EventRow] === value)) {
      changed.set(row.id, { ...row, ...columns });
    }
  }
  return writeEvents(context(storage, options), changed);
}

/**
 * 一起改期，钟点不变，返回改动的行数。
 * 重复的条目不改；推迟时跳过没有日期的条目。
 */
export async function moveEvents(
  storage: Storage,
  ids: readonly string[],
  move: EventMove,
  timeZone: string,
  options: WriteOptions = {},
): Promise<number> {
  const changed = new Map<string, EventRow>();
  for (const row of (await aliveEvents(storage, ids)).values()) {
    if (isRepeating(row)) continue;
    const from = eventDateOf(row, timeZone);
    const to = 'date' in move ? move.date : from === null ? null : addDays(from, move.days);
    if (to === null || to === from) continue;
    changed.set(row.id, { ...row, ...eventDateColumns(row, to, timeZone) });
  }
  return writeEvents(context(storage, options), changed);
}
