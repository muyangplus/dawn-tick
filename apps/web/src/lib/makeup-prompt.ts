import { addDays, builtinWorkdayName, weekOfDate } from '@dawn-tick/core';
import type { AppData } from '../data.ts';
import { dayRangeOf } from './day-nav.ts';

/** 提前几天提示 */
export const MAKEUP_PROMPT_DAYS = 7;

export interface MakeupOption {
  /** 1–7，周一为 1 */
  dayOfWeek: number;
  /** 选它后这一天要上几节课 */
  lessons: number;
}

export interface MakeupPrompt {
  date: string;
  /** 调休说明，如「国庆节调休上班」 */
  reason: string;
  options: MakeupOption[];
}

type PromptSource = Pick<AppData, 'today' | 'semester' | 'courses' | 'undecidedWorkdays'>;

/**
 * 今天起 7 天内最近一个还没决定的调休上班日。各校补课安排不同，只列选项，不推断补哪天。
 * 周一到周五始终可选，周末只在当周有课时列出；整周没有课时不提示。
 */
export function makeupPromptOf(data: PromptSource): MakeupPrompt | null {
  const { semester, today } = data;
  if (semester === null) return null;
  const range = dayRangeOf(semester);
  const last = addDays(today, MAKEUP_PROMPT_DAYS);
  const date = data.undecidedWorkdays.find(
    (item) => item >= today && item <= last && item >= range.first && item <= range.last,
  );
  if (date === undefined) return null;

  const week = weekOfDate(date, semester.start_date);
  const counts = new Map<number, number>();
  for (const course of data.courses) {
    for (const schedule of course.schedules) {
      if (!schedule.weeks.includes(week)) continue;
      counts.set(schedule.dayOfWeek, (counts.get(schedule.dayOfWeek) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return null;
  const options = [1, 2, 3, 4, 5, 6, 7]
    .map((dayOfWeek) => ({ dayOfWeek, lessons: counts.get(dayOfWeek) ?? 0 }))
    .filter((option) => option.dayOfWeek <= 5 || option.lessons > 0);
  return { date, reason: builtinWorkdayName(date) ?? '', options };
}
