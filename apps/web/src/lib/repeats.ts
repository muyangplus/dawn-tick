import { isDateRepeat, isRepeating, weekOfDate, type EventRow } from '@dawn-tick/core';
import type { AppData } from '../data.ts';
import { isCountdownVisible } from './countdown-visibility.ts';

/**
 * 展开后的条目里，每条重复条目只留该处理的几次：过期未完成的都留，未到期的只留最近一次未完成。
 * 按日期重复的日程过期后只留最近一次，且只在需要手动确认时留。
 * `rows` 按时间升序；不重复的条目原样保留。
 */
export function currentRepeats(rows: readonly EventRow[], now: number): EventRow[] {
  const upcoming = new Set<string>();
  /** 按日期重复的日程：最近一次过期未完成的时刻，更早的不再列，免得每天重复的占满列表 */
  const lastMissed = new Map<string, number>();
  for (const row of rows) {
    const at = row.due_at ?? row.start_at;
    if (isDateRepeat(row) && row.done !== 1 && row.manual_done === 1 && at !== null && at <= now) lastMissed.set(row.id, at);
  }
  return rows.filter((row) => {
    if (!isRepeating(row)) return true;
    if (row.done === 1) return false;
    const at = row.due_at ?? row.start_at;
    if (at !== null && at <= now) return !isDateRepeat(row) || lastMissed.get(row.id) === at;
    if (upcoming.has(row.id)) return false;
    upcoming.add(row.id);
    return true;
  });
}

/**
 * 倒计时要显示的行：每条重复条目只占一行，取最近一次未完成；
 * 它前一次刚勾完成、还没到隐藏时刻时先显示那一次，勾错了可以取消。
 */
export function countdownRows(rows: readonly EventRow[], now: number, timeZone: string): EventRow[] {
  const visible = rows.filter((row) => isCountdownVisible(row, now, timeZone));
  const byId = new Map<string, EventRow[]>();
  for (const row of visible) byId.set(row.id, [...(byId.get(row.id) ?? []), row]);
  const picked = new Set<EventRow>();
  for (const list of byId.values()) {
    const next = list.findIndex((row) => row.done !== 1);
    const row = list[next === -1 ? list.length - 1 : Math.max(0, next - 1)];
    if (row !== undefined) picked.add(row);
  }
  return visible.filter((row) => picked.has(row));
}

/**
 * 顶部统计的待办数：每周重复的每周算一次，只计到本周为止；按日期重复的日程整条算一次。
 * 考试只计还没考、没勾选完成的。
 */
export function countTodos(
  data: Pick<AppData, 'exams' | 'todos' | 'semester' | 'week' | 'timeZone'>,
  now: number,
): number {
  const { semester } = data;
  const counted = new Set<string>();
  const first = (id: string): boolean => !counted.has(id) && counted.add(id).size > 0;
  return [...data.exams, ...data.todos].filter((row) => {
    if (row.type === 'exam') return row.done !== 1 && isCountdownVisible(row, now, data.timeZone);
    if (isDateRepeat(row)) return first(row.id);
    return (
      !isRepeating(row) ||
      semester === null ||
      row.on_date === null ||
      weekOfDate(row.on_date, semester.start_date) <= data.week
    );
  }).length;
}
