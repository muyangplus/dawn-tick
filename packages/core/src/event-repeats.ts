import { expandEventDates } from './event-dates.ts';
import { addDays, dateWallClockToEpoch, diffDays, formatDate, formatTime, weekOfDate, weekStart } from './time.ts';
import type { EventRow, SemesterRow } from './types.ts';
import { hasWeek, MAX_WEEKS, maskToWeeks, setWeek } from './weeks.ts';

type RepeatSemester = Pick<SemesterRow, 'start_date' | 'total_weeks'>;
type DoneColumns = Pick<EventRow, 'done' | 'weeks_mask'> & Partial<Pick<EventRow, 'done_mask'>>;

/** 每周重复的条目：完成状态按周记。 */
export function isRepeating(row: Pick<EventRow, 'weeks_mask'>): boolean {
  return row.weeks_mask !== null && row.weeks_mask !== undefined && row.weeks_mask !== 0;
}

/** 已完成的周次位图；done = 1 表示全部周次（按周完成之前的旧数据只有这一列）。 */
export function doneMaskOf(row: DoneColumns): number {
  return row.done === 1 ? (row.weeks_mask ?? 0) : (row.done_mask ?? 0);
}

/** 某一天的这一次是否完成；不重复的条目只看 done。 */
export function isDoneOn(row: DoneColumns, date: string, semester: Pick<SemesterRow, 'start_date'> | null | undefined): boolean {
  if (!isRepeating(row) || semester === null || semester === undefined) return row.done === 1;
  return hasWeek(doneMaskOf(row), weekOfDate(date, semester.start_date));
}

/** 按位图得出 done 与 done_mask：重复周次全部完成才算整条完成。 */
export function doneColumns(weeksMask: number, doneMask: number): { done: 0 | 1; done_mask: number } {
  const mask = (weeksMask & doneMask) >>> 0;
  return { done: mask === weeksMask >>> 0 ? 1 : 0, done_mask: mask };
}

/** 条目所在的日期；没有日期与时刻的返回 null。 */
export function eventDateOf(row: Pick<EventRow, 'on_date' | 'start_at' | 'due_at'>, timeZone: string): string | null {
  const anchor = row.start_at ?? row.due_at;
  return row.on_date ?? (anchor === null ? null : formatDate(anchor, timeZone));
}

/** 把条目移到 `date`：各时刻移动同样的天数，当地钟点不变。 */
export function eventDateColumns(
  row: EventRow,
  date: string,
  timeZone: string,
): Pick<EventRow, 'on_date' | 'start_at' | 'end_at' | 'due_at'> {
  const days = diffDays(date, eventDateOf(row, timeZone) ?? date);
  const shift = (epoch: number | null): number | null =>
    epoch === null
      ? null
      : dateWallClockToEpoch(addDays(formatDate(epoch, timeZone), days), formatTime(epoch, timeZone), timeZone);
  return { on_date: date, start_at: shift(row.start_at), end_at: shift(row.end_at), due_at: shift(row.due_at) };
}

/** 重复条目落在 `date` 的这一次：日期与各时刻移到当天，完成状态取当周；id 不变。 */
export function repeatOn(row: EventRow, date: string, semester: RepeatSemester, timeZone: string): EventRow {
  return { ...row, ...eventDateColumns(row, date, timeZone), done: isDoneOn(row, date, semester) ? 1 : 0 };
}

/** 把每周重复的条目展开成逐周一行；其余原样返回。 */
export function expandRepeats(rows: readonly EventRow[], semester: RepeatSemester, timeZone: string): EventRow[] {
  return rows.flatMap((row) =>
    isRepeating(row) ? expandEventDates(row, semester).map((date) => repeatOn(row, date, semester, timeZone)) : [row],
  );
}

/** 周次位图里第一次落在哪天；位图为空返回 null。 */
export function firstRepeatDate(weeksMask: number, weekday: number, semester: RepeatSemester): string | null {
  const week = maskToWeeks(weeksMask, semester.total_weeks)[0];
  return week === undefined ? null : addDays(weekStart(semester.start_date), (week - 1) * 7 + weekday - 1);
}

/**
 * 改了重复周次时如何保留完成状态：仍在的周保留，新加的周未完成；
 * 单次改重复时只算原来那一周，重复改单次时取原日期所在周。
 */
export function doneAfterRepeatChange(
  before: DoneColumns & Pick<EventRow, 'on_date'>,
  after: { weeksMask: number | null; onDate: string | null },
  semester: Pick<SemesterRow, 'start_date'> | null | undefined,
): { done: 0 | 1; done_mask: number } {
  const weekOf = (date: string | null): number | null =>
    date === null || semester === null || semester === undefined ? null : weekOfDate(date, semester.start_date);
  if (after.weeksMask === null || after.weeksMask === 0) {
    const date = after.onDate ?? before.on_date;
    const done = date === null ? before.done === 1 : isDoneOn(before, date, semester);
    return { done: done ? 1 : 0, done_mask: 0 };
  }
  if (isRepeating(before)) return doneColumns(after.weeksMask, doneMaskOf(before));
  const week = before.done === 1 ? weekOf(before.on_date) : null;
  return doneColumns(after.weeksMask, week === null || week < 1 || week > MAX_WEEKS ? 0 : setWeek(0, week));
}
