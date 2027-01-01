import { addDays, dateWallClockToEpoch, formatDate, formatTime, type EventRow } from '@dawn-tick/core';
import type { AppData } from '../data.ts';
import { formatDayCountdown } from './format.ts';
import { currentRepeats } from './repeats.ts';

/** 课程详情里的一条作业或考试。 */
export interface CourseEventItem {
  event: EventRow;
  kind: 'homework' | 'exam';
  /** 日期与时刻；没有排期为 null */
  when: string | null;
  /** 剩余天数；已到时间或没有排期为 null */
  countdown: string | null;
  /** 过了截止时间但还要手动确认完成 */
  overdue: boolean;
}

/** 作业看截止，考试看开考。 */
function anchorOf(row: EventRow): number | null {
  return row.type === 'homework' ? (row.due_at ?? row.end_at ?? row.start_at) : row.start_at;
}

/** 不再算未完成的时刻：考试考完；作业不需要手动确认时到截止。没有排期为 null。 */
function endOf(row: EventRow, timeZone: string): number | null {
  if (row.type === 'homework' && row.manual_done === 1) return null;
  const end = row.type === 'homework' ? anchorOf(row) : (row.end_at ?? row.start_at);
  if (end !== null || row.on_date === null) return end;
  // 只有日期的过完当天才算结束
  return dateWallClockToEpoch(addDays(row.on_date, 1), '00:00', timeZone);
}

/** 关联到这门课且未完成的作业与考试，按时间升序，没有排期的在最后；重复的作业不列后面几周。 */
export function courseEventsOf(
  data: Pick<AppData, 'exams' | 'todos' | 'timeZone'>,
  courseId: string,
  now: number,
): CourseEventItem[] {
  return [...data.exams, ...currentRepeats(data.todos, now)]
    .filter((row) => (row.type === 'homework' || row.type === 'exam') && row.subject === courseId && row.done !== 1)
    .filter((row) => {
      const end = endOf(row, data.timeZone);
      return end === null || end > now;
    })
    .sort((left, right) => (anchorOf(left) ?? Infinity) - (anchorOf(right) ?? Infinity) || left.created_at - right.created_at)
    .map((event) => {
      const at = anchorOf(event);
      return {
        event,
        kind: event.type === 'exam' ? ('exam' as const) : ('homework' as const),
        when: at === null ? event.on_date : `${formatDate(at, data.timeZone)} ${formatTime(at, data.timeZone)}`,
        countdown: at === null || at <= now ? null : formatDayCountdown(at, now, data.timeZone),
        overdue: event.type === 'homework' && at !== null && at <= now,
      };
    });
}
