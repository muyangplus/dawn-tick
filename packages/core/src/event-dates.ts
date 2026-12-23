import { addDays, dayOfWeek, parseDate, weekStart } from './time.ts';
import { maskToWeeks } from './weeks.ts';
import type { EventRow, SemesterRow } from './types.ts';

/** 重复日程从首次到截止最多跨多少天（两年）。 */
export const REPEAT_MAX_DAYS = 731;

type RuleColumns = Pick<EventRow, 'on_date'> & Partial<Pick<EventRow, 'repeat_freq' | 'repeat_until' | 'skip_dates'>>;

/** 逗号分隔的日期列 → 数组；没有时为空。 */
export function dateList(text: string | null | undefined): string[] {
  return text === null || text === undefined || text === '' ? [] : text.split(',');
}

/** 日期数组 → 列里的写法：去重、升序、逗号分隔。 */
export function dateListText(dates: Iterable<string>): string {
  return [...new Set(dates)].sort().join(',');
}

/** 第 `index` 个月的同一天；那个月没有这一天返回 null。 */
function sameDayOfMonth(date: string, index: number): string | null {
  const { year, month, day } = parseDate(date);
  const at = new Date(Date.UTC(year, month - 1 + index, day));
  return at.getUTCDate() === day ? at.toISOString().slice(0, 10) : null;
}

/**
 * 按日期重复的全部日期（升序），已去掉跳过的那几次；不重复返回 null。
 * 每月重复取首次日期的那一天，没有这一天的月份（如 31 日）不排。
 */
export function ruleDates(event: RuleColumns): string[] | null {
  const { on_date: start, repeat_freq: freq, repeat_until: until } = event;
  if (freq === null || freq === undefined || start === null || until === null || until === undefined) return null;
  const last = addDays(start, REPEAT_MAX_DAYS);
  const end = until < last ? until : last;
  const skipped = new Set(dateList(event.skip_dates));
  const out: string[] = [];
  if (freq === 'month') {
    for (let index = 0; index * 28 <= REPEAT_MAX_DAYS; index += 1) {
      const date = sameDayOfMonth(start, index);
      if (date !== null && date <= end && !skipped.has(date)) out.push(date);
    }
    return out;
  }
  const step = freq === 'week' ? 7 : 1;
  for (let date = start; date <= end; date = addDays(date, step)) if (!skipped.has(date)) out.push(date);
  return out;
}

/**
 * 条目落在哪些日期（YYYY-MM-DD，升序）。
 * 按日期重复的日程按规则展开，不看学期；带周次位图的按位图在各周的同一天展开；
 * 没有位图、位图为空或没有学期时只有 `on_date` 这一天。
 */
export function expandEventDates(
  event: RuleColumns & Pick<EventRow, 'weeks_mask'> & Partial<Pick<EventRow, 'as_day_of_week'>>,
  semester: Pick<SemesterRow, 'start_date' | 'total_weeks'> | null | undefined,
): string[] {
  const byRule = ruleDates(event);
  if (byRule !== null) return byRule;
  const date = event.on_date;
  if (date === null) return [];
  const mask = event.weeks_mask;
  if (mask === null || mask === 0 || semester === null || semester === undefined) return [date];
  const weeks = maskToWeeks(mask, semester.total_weeks);
  if (weeks.length === 0) return [date];
  const day = event.as_day_of_week ?? dayOfWeek(date);
  const monday = weekStart(semester.start_date);
  return weeks.map((week) => addDays(monday, (week - 1) * 7 + day - 1));
}
