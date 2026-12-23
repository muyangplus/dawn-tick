import { addDays, type SemesterRow } from '@dawn-tick/core';
import { dayRangeOf } from './day-nav.ts';

export interface NextSemesterPrompt {
  semesterId: string;
  name: string;
  /** 学期已结束；false 表示正在最后一周 */
  ended: boolean;
}

type SemesterLike = Pick<SemesterRow, 'id' | 'name' | 'start_date' | 'total_weeks'>;

/** 当前学期最后一周的周一起提示新建下学期；已有更晚开学的学期时不提示。 */
export function nextSemesterPromptOf(input: {
  today: string;
  semester: SemesterLike | null;
  semesters: readonly SemesterLike[];
}): NextSemesterPrompt | null {
  const { today, semester, semesters } = input;
  if (semester === null) return null;
  const { last } = dayRangeOf(semester);
  if (today < addDays(last, -6)) return null;
  if (semesters.some((item) => item.id !== semester.id && item.start_date > semester.start_date)) return null;
  return { semesterId: semester.id, name: semester.name, ended: today > last };
}
