import { createEvent, deleteEvent, updateEvent, type EventRow, type Storage } from '@dawn-tick/core';

const DEFAULT_USER_ID = 'u1';

/** 一天的手动判定：假日、上课日，或按某个星期的课表补课。 */
export interface DayKindInput {
  semesterId: string;
  userId?: string;
  dates: readonly string[];
  type: 'holiday' | 'workday' | 'makeup';
  title: string;
  /** `makeup` 必填：按星期几的课表上课 */
  asDayOfWeek?: number;
}

function isDayKind(row: EventRow): boolean {
  return row.type === 'holiday' || row.type === 'makeup' || row.type === 'workday';
}

/**
 * 逐天写假日 / 上课日 / 补课日。同一天只能有一条判定（唯一索引）：已有的就地改写，没有的新建，
 * 中途失败再点一次会接着写完。本来就是假日的日子保留原名称。
 */
export async function writeDayKind(storage: Storage, input: DayKindInput): Promise<void> {
  const existing = new Map<string, EventRow[]>();
  for (const row of await storage.collection<EventRow>('events').getAll()) {
    if (row.deleted_at !== null || row.semester_id !== input.semesterId || row.on_date === null || !isDayKind(row)) continue;
    existing.set(row.on_date, [...(existing.get(row.on_date) ?? []), row]);
  }
  for (const date of input.dates) {
    const [current, ...rest] = existing.get(date) ?? [];
    for (const row of rest) await deleteEvent(storage, row.id);
    if (current === undefined) {
      await createEvent(storage, {
        userId: input.userId ?? DEFAULT_USER_ID,
        semesterId: input.semesterId,
        type: input.type,
        title: input.title,
        onDate: date,
        ...(input.asDayOfWeek === undefined ? {} : { asDayOfWeek: input.asDayOfWeek }),
      });
      continue;
    }
    await updateEvent(storage, current.id, {
      type: input.type,
      title: current.type === input.type && input.type !== 'makeup' ? current.title : input.title,
      as_day_of_week: input.asDayOfWeek ?? null,
      source: null,
    });
  }
}
