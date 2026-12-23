import { addDays, dayOfWeek, formatDate, type EventRow } from '@dawn-tick/core';
import type { AppData } from '../data.ts';

export type MonthItemKind = 'exam' | 'homework' | 'plan';

export interface MonthItem {
  key: string;
  kind: MonthItemKind;
  title: string;
  done: boolean;
}

export interface MonthDay {
  date: string;
  inMonth: boolean;
  /** 放假名称 */
  holiday: string | null;
  /** 调休上班日 */
  workday: boolean;
  /** 补课日按星期几的课表上课；1–7，周一为 1 */
  makeup: number | null;
  /** 考试、作业、日程，考试在前 */
  items: MonthItem[];
}

type MonthSource = Pick<
  AppData,
  'timeZone' | 'exams' | 'todos' | 'holidayLabels' | 'workdayDates' | 'makeupDays'
>;

const KIND_ORDER: Record<MonthItemKind, number> = { exam: 0, homework: 1, plan: 2 };

/** `YYYY-MM` */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  const index = year * 12 + (number - 1) + delta;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

function kindOf(row: EventRow): MonthItemKind {
  if (row.type === 'exam') return 'exam';
  return row.type === 'homework' ? 'homework' : 'plan';
}

/** 与日程时间线落在同一天：先看日期，再看时刻；作业看截止，其余看开始。 */
function dateOf(row: EventRow, timeZone: string): string | null {
  if (row.on_date !== null) return row.on_date;
  const at =
    row.type === 'homework' ? (row.due_at ?? row.end_at ?? row.start_at) : (row.start_at ?? row.end_at ?? row.due_at);
  return at === null ? null : formatDate(at, timeZone);
}

/** 一个月的日历格：周一开头，按需要补上前后月的日期凑成整周。 */
export function monthDays(data: MonthSource, month: string): MonthDay[] {
  const byDate = new Map<string, MonthItem[]>();
  for (const row of [...data.exams, ...data.todos]) {
    const date = dateOf(row, data.timeZone);
    if (date === null) continue;
    const list = byDate.get(date) ?? [];
    list.push({ key: `${row.id}-${date}`, kind: kindOf(row), title: row.title, done: row.done === 1 });
    byDate.set(date, list);
  }
  const workdays = new Set(data.workdayDates);
  const first = `${month}-01`;
  const end = `${shiftMonth(month, 1)}-01`;
  const out: MonthDay[] = [];
  for (let date = addDays(first, 1 - dayOfWeek(first)); date < end || out.length % 7 !== 0; date = addDays(date, 1)) {
    out.push({
      date,
      inMonth: monthOf(date) === month,
      holiday: data.holidayLabels.get(date) ?? null,
      workday: workdays.has(date),
      makeup: data.makeupDays.get(date) ?? null,
      items: (byDate.get(date) ?? []).sort((left, right) => KIND_ORDER[left.kind] - KIND_ORDER[right.kind]),
    });
  }
  return out;
}
