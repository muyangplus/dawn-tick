import { addDays, dayOfWeek, weekStart } from './time.ts';
import { maskToWeeks } from './weeks.ts';
import type { EventRow, SemesterRow } from './types.ts';

/**
 * 条目落在哪些日期（YYYY-MM-DD，升序）。
 * 带周次位图的按位图在各周的同一天展开；没有位图、位图为空或没有学期时只有 `on_date` 这一天。
 */
export function expandEventDates(
  event: Pick<EventRow, 'on_date' | 'weeks_mask'> & Partial<Pick<EventRow, 'as_day_of_week'>>,
  semester: Pick<SemesterRow, 'start_date' | 'total_weeks'> | null | undefined,
): string[] {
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
