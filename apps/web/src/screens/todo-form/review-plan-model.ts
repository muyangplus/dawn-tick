import {
  createEvents,
  dateWallClockToEpoch,
  deleteEvents,
  diffDays,
  expandEventDates,
  formatDate,
  formatTime,
  isClockText,
  isMovableReview,
  manualReviewId,
  overlapsBusy,
  planReview,
  reviewRefOf,
  uuidv7,
  type BusyRange,
  type CreateEventInput,
  type EventRow,
  type ReviewDayPart,
  type ReviewSession,
  type Storage,
} from '@dawn-tick/core';
import type { AppData } from '../../data.ts';
import { periodClockOf } from '../../lib/period-clock.ts';
import { reviewPlanCopy } from '../../copy/review-plan.ts';
import { eventTypeFor } from '../todo-form-model.ts';

export interface ReviewExam {
  /** 已保存的考试才有 */
  id?: string;
  title: string;
  date: string;
  courseId: string | null;
}

export interface ReviewOptions {
  count: number;
  minutes: number;
  maxPerDay: number;
  prefer: ReviewDayPart;
}

/** 没写结束时间的考试按两小时占用 */
const EXAM_DEFAULT_MS = 120 * 60_000;

/** 默认每天一次、最多 6 次；离考试不到 6 天时按天数。 */
export function defaultReviewOptions(today: string, examDate: string): ReviewOptions {
  return { count: Math.min(6, Math.max(1, diffDays(examDate, today))), minutes: 90, maxPerDay: 1, prefer: 'evening' };
}

/** 每天已占用的钟点：课、实验、考试，以及有起止时间的未完成条目。 */
export function busyRangesOf(
  data: Pick<AppData, 'lessonsByDate' | 'exams' | 'todos' | 'labs' | 'semester' | 'slots' | 'timeZone'>,
): Map<string, BusyRange[]> {
  const busy = new Map<string, BusyRange[]>();
  const add = (date: string, startTime: string, endTime: string): void => {
    const list = busy.get(date) ?? [];
    // 结束不晚于开始的视为跨零点，占到当天结束
    list.push({ startTime, endTime: endTime > startTime ? endTime : '23:59' });
    busy.set(date, list);
  };
  const addSpan = (start: number, end: number): void =>
    add(formatDate(start, data.timeZone), formatTime(start, data.timeZone), formatTime(end, data.timeZone));

  for (const lessons of data.lessonsByDate.values()) {
    for (const lesson of lessons) addSpan(lesson.startAt, lesson.endAt);
  }
  for (const row of [...data.exams, ...data.todos]) {
    if (row.done === 1 || row.start_at === null) continue;
    const end = row.end_at ?? (row.type === 'exam' ? row.start_at + EXAM_DEFAULT_MS : null);
    if (end !== null && end > row.start_at) addSpan(row.start_at, end);
  }
  for (const row of data.labs) {
    if (row.type !== 'lab' || row.period_start === null) continue;
    const clock =
      row.start_time !== null && row.end_time !== null
        ? { startTime: row.start_time, endTime: row.end_time }
        : periodClockOf(data.slots, row.period_start, row.period_end ?? row.period_start);
    if (clock === null) continue;
    for (const date of expandEventDates(row, data.semester)) add(date, clock.startTime, clock.endTime);
  }
  return busy;
}

export function generateSessions(
  options: ReviewOptions,
  examDate: string,
  busy: ReadonlyMap<string, readonly BusyRange[]>,
  now: number,
  timeZone: string,
): ReviewSession[] {
  return planReview({
    ...options,
    examDate,
    busy,
    today: formatDate(now, timeZone),
    nowTime: formatTime(now, timeZone),
  });
}

export type SessionProblem = keyof typeof reviewPlanCopy.problem;

/** 一条的问题：前三种不能写入，重叠只提示。 */
export function sessionProblem(
  sessions: readonly ReviewSession[],
  index: number,
  context: { today: string; examDate: string; busy: ReadonlyMap<string, readonly BusyRange[]> },
): SessionProblem | null {
  const session = sessions[index];
  if (session === undefined || session.date === '' || !isClockText(session.startTime) || !isClockText(session.endTime)) {
    return 'incomplete';
  }
  if (session.endTime <= session.startTime) return 'order';
  if (session.date < context.today || session.date >= context.examDate) return 'afterExam';
  const others = sessions.filter(
    (item, at) => at !== index && item.date === session.date && isClockText(item.startTime) && isClockText(item.endTime),
  );
  return overlapsBusy(session, [...(context.busy.get(session.date) ?? []), ...others]) ? 'overlap' : null;
}

/** 复习时段 → 日程：有起止时间，显示在课表上，关联考试的课程。 */
export function reviewEventInput(
  session: ReviewSession,
  exam: ReviewExam,
  context: { userId: string; semesterId: string; timeZone: string },
): CreateEventInput & { id?: string } {
  const linked = exam.courseId !== null;
  const endAt = dateWallClockToEpoch(session.date, session.endTime, context.timeZone);
  return {
    ...(exam.id === undefined ? {} : { id: manualReviewId(exam.id, uuidv7()) }),
    userId: context.userId,
    semesterId: context.semesterId,
    type: eventTypeFor('todo', linked),
    title: reviewPlanCopy.eventTitle(exam.title),
    onDate: session.date,
    startAt: dateWallClockToEpoch(session.date, session.startTime, context.timeZone),
    endAt,
    dueAt: linked ? endAt : null,
    subject: exam.courseId,
    startTime: session.startTime,
    endTime: session.endTime,
    showInTimetable: true,
  };
}

/** 这场考试自动排好、没动过也没开始的复习：手动安排时替换掉它们。 */
export function replaceableReviews(todos: readonly EventRow[], examId: string | undefined, now: number): EventRow[] {
  return todos.filter((row) => reviewRefOf(row.id)?.examId === examId && isMovableReview(row, now));
}

/** 整批写入，任一条不过时一条都不写；写好后再删掉被替换的。 */
export async function writeReviewSessions(
  storage: Storage,
  inputs: ReadonlyArray<CreateEventInput & { id?: string }>,
  replaced: readonly string[] = [],
): Promise<void> {
  await createEvents(storage, inputs);
  if (replaced.length > 0) await deleteEvents(storage, replaced);
}
