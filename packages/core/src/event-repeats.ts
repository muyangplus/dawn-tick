import { dateList, dateListText, expandEventDates, ruleDates } from './event-dates.ts';
import { addDays, dateWallClockToEpoch, diffDays, formatDate, formatTime, weekOfDate, weekStart } from './time.ts';
import type { EventRow, SemesterRow } from './types.ts';
import { hasWeek, MAX_WEEKS, maskToWeeks, setWeek } from './weeks.ts';

type RepeatSemester = Pick<SemesterRow, 'start_date' | 'total_weeks'>;
type RuleColumns = Pick<EventRow, 'on_date'> &
  Partial<Pick<EventRow, 'repeat_freq' | 'repeat_until' | 'done_dates' | 'skip_dates'>>;
type DoneColumns = Pick<EventRow, 'done' | 'weeks_mask'> & Partial<Pick<EventRow, 'done_mask' | 'repeat_freq' | 'done_dates'>>;

/** 按日期重复（每天、每周、每月）的日程：完成状态按日期记。 */
export function isDateRepeat(row: Partial<Pick<EventRow, 'repeat_freq'>>): boolean {
  return row.repeat_freq !== null && row.repeat_freq !== undefined;
}

/** 会重复的条目：按日期重复的日程，或按周次重复的作业与实验。 */
export function isRepeating(row: Pick<EventRow, 'weeks_mask'> & Partial<Pick<EventRow, 'repeat_freq'>>): boolean {
  return isDateRepeat(row) || (row.weeks_mask !== null && row.weeks_mask !== undefined && row.weeks_mask !== 0);
}

/** 已完成的周次位图；done = 1 表示全部周次（按周完成之前的旧数据只有这一列）。 */
export function doneMaskOf(row: Pick<DoneColumns, 'done' | 'weeks_mask' | 'done_mask'>): number {
  return row.done === 1 ? (row.weeks_mask ?? 0) : (row.done_mask ?? 0);
}

/** 按日期重复的日程已完成的日期；done = 1 表示每一次都完成。 */
export function doneDatesOf(row: RuleColumns & Pick<EventRow, 'done'>): string[] {
  return row.done === 1 ? (ruleDates(row) ?? []) : dateList(row.done_dates);
}

/** 某一天的这一次是否完成；不重复的条目只看 done。 */
export function isDoneOn(row: DoneColumns, date: string, semester: Pick<SemesterRow, 'start_date'> | null | undefined): boolean {
  if (isDateRepeat(row)) return row.done === 1 || dateList(row.done_dates).includes(date);
  if (!isRepeating(row) || semester === null || semester === undefined) return row.done === 1;
  return hasWeek(doneMaskOf(row), weekOfDate(date, semester.start_date));
}

/** 按完成的日期得出完成列：不在重复日期里的丢掉，每一次都完成才算整条完成。 */
export function doneDateColumns(row: RuleColumns, done: Iterable<string>): { done: 0 | 1; done_mask: 0; done_dates: string } {
  const dates = ruleDates(row) ?? [];
  const wanted = new Set(done);
  const kept = dates.filter((date) => wanted.has(date));
  return { done: dates.length > 0 && kept.length === dates.length ? 1 : 0, done_mask: 0, done_dates: dateListText(kept) };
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
export function repeatOn(row: EventRow, date: string, semester: RepeatSemester | null | undefined, timeZone: string): EventRow {
  return occurrenceOf(row, date, isDoneOn(row, date, semester), timeZone);
}

function occurrenceOf(row: EventRow, date: string, done: boolean, timeZone: string): EventRow {
  return { ...row, ...eventDateColumns(row, date, timeZone), done: done ? 1 : 0 };
}

/** 把重复的条目展开成一次一行；其余原样返回。按周次重复的没有学期时算不出日期，也原样返回。 */
export function expandRepeats(
  rows: readonly EventRow[],
  semester: RepeatSemester | null | undefined,
  timeZone: string,
): EventRow[] {
  return rows.flatMap((row) => {
    if (isDateRepeat(row)) {
      // 每天重复可到七百多次：完成日期只拆一次
      const done = row.done === 1 ? null : new Set(dateList(row.done_dates));
      return expandEventDates(row, semester).map((date) => occurrenceOf(row, date, done === null || done.has(date), timeZone));
    }
    if (!isRepeating(row) || semester === null || semester === undefined) return [row];
    return expandEventDates(row, semester).map((date) => repeatOn(row, date, semester, timeZone));
  });
}

/**
 * 重复条目里某个开始时刻对应哪一次的日期。显示时区与创建时不同，钟点换算后可能差一天，
 * 所以在前后一天里找时刻对得上的那次；找不到就用时刻当天。
 */
export function repeatDateAt(row: EventRow, at: number, semester: RepeatSemester | null | undefined, timeZone: string): string {
  const day = formatDate(at, timeZone);
  if (!isDateRepeat(row)) return day;
  const dates = new Set(expandEventDates(row, semester));
  for (const date of [day, addDays(day, -1), addDays(day, 1)]) {
    if (!dates.has(date)) continue;
    const once = repeatOn(row, date, semester, timeZone);
    if ((once.start_at ?? once.due_at) === at) return date;
  }
  return day;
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
  before: Omit<DoneColumns, 'repeat_freq' | 'done_dates'> & Pick<EventRow, 'on_date'>,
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

/**
 * 按日期重复的规则或首次日期改了之后的完成与跳过：仍在重复日期里的保留，其余丢掉。
 * 单次改重复时算原来那一天；重复改单次时取新日期那一次。
 */
export function rowAfterRuleChange(
  before: EventRow,
  after: EventRow,
  semester: Pick<SemesterRow, 'start_date'> | null | undefined,
): Pick<EventRow, 'done' | 'done_mask' | 'done_dates' | 'skip_dates'> {
  if (!isDateRepeat(after)) {
    const date = after.on_date ?? before.on_date;
    const done = !isRepeating(after) && date !== null && isDoneOn(before, date, semester);
    return { done: done ? 1 : 0, done_mask: 0, done_dates: '', skip_dates: '' };
  }
  const all = new Set(ruleDates({ ...after, skip_dates: '' }) ?? []);
  const skipped = isDateRepeat(before) ? dateList(before.skip_dates).filter((date) => all.has(date)) : [];
  const skip_dates = skipped.length === all.size ? '' : dateListText(skipped);
  const done = isDateRepeat(before) ? doneDatesOf(before) : before.on_date !== null && isDoneOn(before, before.on_date, semester) ? [before.on_date] : [];
  return { ...doneDateColumns({ ...after, skip_dates }, done), skip_dates };
}
