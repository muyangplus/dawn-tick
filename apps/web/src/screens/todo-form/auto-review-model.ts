import {
  addDays,
  autoReviewId,
  createEvents,
  dateWallClockToEpoch,
  deleteEvents,
  diffDays,
  formatDate,
  formatTime,
  isMovableReview,
  overlapsBusy,
  planReview,
  restoreRemoved,
  reviewRefOf,
  updateEvent,
  type BusyRange,
  type EventRow,
  type RemovedRow,
  type ReviewSession,
  type Storage,
} from '@dawn-tick/core';
import { reviewPlanCopy } from '../../copy/review-plan.ts';
import { readMetaJson } from '../../lib/meta.ts';
import { AUTO_REVIEW_DISMISSED_META_KEY } from '../../lib/meta-keys.ts';
import { busyRangesOf, defaultReviewOptions, generateSessions, reviewEventInput, type ReviewExam } from './review-plan-model.ts';

/** 考前几天开始排 */
export const AUTO_REVIEW_DAYS = 14;
/** 几场考试合计每天最多几次 */
export const AUTO_REVIEW_PER_DAY = 2;
/** 考试推迟后，最后一次复习离考试超过这么多天就重新分布 */
const STALE_GAP_DAYS = 3;
const FULL_DAY: BusyRange = { startTime: '00:00', endTime: '23:59' };

export interface AutoReviewExam extends ReviewExam {
  id: string;
}

/** 一场考试排好、还没写入的复习。 */
export interface AutoReviewPlan {
  exam: AutoReviewExam;
  sessions: ReviewSession[];
}

export interface ReviewUpdate {
  id: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  /** 时间变了；否则只是跟着考试改了名称或课程 */
  moved: boolean;
}

export interface ReviewAdjustment {
  updates: ReviewUpdate[];
  removals: string[];
}

type PlanData = Parameters<typeof busyRangesOf>[0];

/** 有日期、没勾选完成的考试；其余不参与。 */
function examOf(row: EventRow, timeZone: string): AutoReviewExam | null {
  const title = row.title.trim();
  const anchor = row.start_at ?? row.due_at;
  const date = row.on_date ?? (anchor === null ? null : formatDate(anchor, timeZone));
  if (row.type !== 'exam' || row.deleted_at !== null || row.done === 1 || title === '' || date === null) return null;
  return { id: row.id, title, date, courseId: row.subject };
}

/** 每天已占用的钟点，加上「当天复习够多了」的限制。 */
class DayBook {
  private readonly busy: Map<string, BusyRange[]>;
  private readonly counts = new Map<string, number>();
  private readonly byExam = new Map<string, Set<string>>();

  constructor(busy: Map<string, BusyRange[]>) {
    this.busy = busy;
  }

  /** 记一次复习；已算进占用的只计数。 */
  count(examId: string | null, date: string): void {
    this.counts.set(date, (this.counts.get(date) ?? 0) + 1);
    if (examId === null) return;
    const days = this.byExam.get(examId) ?? new Set();
    this.byExam.set(examId, days.add(date));
  }

  place(examId: string, session: ReviewSession): void {
    this.busy.set(session.date, [...(this.busy.get(session.date) ?? []), session]);
    this.count(examId, session.date);
  }

  overlaps(session: ReviewSession): boolean {
    return overlapsBusy(session, this.busy.get(session.date) ?? []);
  }

  /** 给这场考试排复习时用的占用：满额的日子、已有这场考试复习的日子整天不可用。 */
  forExam(examId: string): Map<string, BusyRange[]> {
    const out = new Map(this.busy);
    for (const [date, count] of this.counts) if (count >= AUTO_REVIEW_PER_DAY) out.set(date, [FULL_DAY]);
    for (const date of this.byExam.get(examId) ?? []) out.set(date, [FULL_DAY]);
    return out;
  }
}

const TITLE_PREFIX = reviewPlanCopy.eventTitle('');

/** 把库里已有的复习记进每天的次数。 */
function countReviews(book: DayBook, rows: readonly EventRow[]): void {
  for (const row of rows) {
    if (row.deleted_at !== null || row.on_date === null) continue;
    const ref = reviewRefOf(row.id);
    if (ref !== null || row.title.startsWith(TITLE_PREFIX)) book.count(ref?.examId ?? null, row.on_date);
  }
}

/**
 * 临近的考试里还没排过复习的，各排一份。排过的（哪怕已删光）与手动安排过的不再排。
 * `rows` 是事件表的全部行，含已删除的。
 */
export function planAutoReviews(
  data: PlanData,
  rows: readonly EventRow[],
  now: number,
  dismissed: ReadonlySet<string> = new Set(),
): AutoReviewPlan[] {
  const semesterId = data.semester?.id;
  if (semesterId === undefined) return [];
  const today = formatDate(now, data.timeZone);
  const last = addDays(today, AUTO_REVIEW_DAYS);
  const own = rows.filter((row) => row.semester_id === semesterId);
  const planned = new Set(rows.flatMap((row) => reviewRefOf(row.id)?.examId ?? []));
  // 旧版手动写入的复习没有带考试 id，按标题认
  const titles = new Set(own.filter((row) => row.deleted_at === null && reviewRefOf(row.id) === null).map((row) => row.title));
  const exams = own
    .flatMap((row) => examOf(row, data.timeZone) ?? [])
    .filter(
      (exam) =>
        exam.date > today &&
        exam.date <= last &&
        !planned.has(exam.id) &&
        !dismissed.has(exam.id) &&
        !titles.has(reviewPlanCopy.eventTitle(exam.title)),
    )
    .sort((left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id));
  if (exams.length === 0) return [];

  const book = new DayBook(busyRangesOf(data));
  countReviews(book, own);
  return exams.flatMap((exam) => {
    const sessions = generateSessions(defaultReviewOptions(today, exam.date), exam.date, book.forExam(exam.id), now, data.timeZone);
    for (const session of sessions) book.place(exam.id, session);
    return sessions.length === 0 ? [] : [{ exam, sessions }];
  });
}

/** 离 `target` 最近、考试之前的一个空档。 */
function slotNear(
  target: string,
  examDate: string,
  busy: ReadonlyMap<string, readonly BusyRange[]>,
  now: number,
  timeZone: string,
): ReviewSession | null {
  const today = formatDate(now, timeZone);
  const total = diffDays(examDate, today);
  const days = Array.from({ length: Math.max(0, total) }, (_, index) => addDays(today, index)).sort(
    (left, right) => Math.abs(diffDays(left, target)) - Math.abs(diffDays(right, target)) || right.localeCompare(left),
  );
  for (const day of days) {
    const options = { ...defaultReviewOptions(day, addDays(day, 1)), count: 1 };
    const nowTime = day === today ? formatTime(now, timeZone) : '00:00';
    const found = planReview({ ...options, today: day, nowTime, examDate: addDays(day, 1), busy })[0];
    if (found !== undefined) return found;
  }
  return null;
}

/** 考试改名、换课程后跟着变的列。 */
function linkColumns(input: ReturnType<typeof reviewEventInput>, endAt: number | null): Record<string, unknown> {
  return { type: input.type, title: input.title, subject: input.subject ?? null, due_at: input.dueAt == null ? null : endAt };
}

/**
 * 课表或考试变动后，自动排好且没动过的复习要怎么改：
 * 撞上别的安排或落到考试当天及以后的挪走，考试推迟的重新分布，考试没了的删掉。
 */
export function adjustAutoReviews(data: PlanData, rows: readonly EventRow[], now: number): ReviewAdjustment {
  const out: ReviewAdjustment = { updates: [], removals: [] };
  const semester = data.semester;
  if (semester === null) return out;
  const { timeZone } = data;
  const own = rows.filter((row) => row.semester_id === semester.id);
  const movable = own.filter((row) => isMovableReview(row, now) && row.on_date !== null && row.start_time !== null && row.end_time !== null);
  if (movable.length === 0) return out;
  const movableIds = new Set(movable.map((row) => row.id));
  const byId = new Map(rows.map((row) => [row.id, row]));

  const book = new DayBook(busyRangesOf({ ...data, todos: data.todos.filter((row) => !movableIds.has(row.id)) }));
  countReviews(book, own.filter((row) => !movableIds.has(row.id)));

  const groups = new Map<string, EventRow[]>();
  for (const row of movable) {
    const examId = reviewRefOf(row.id)?.examId as string;
    groups.set(examId, [...(groups.get(examId) ?? []), row]);
  }

  const update = (row: EventRow, exam: AutoReviewExam, session: ReviewSession | null): void => {
    const target = session ?? sessionOf(row);
    const input = reviewEventInput(target, exam, { userId: row.user_id, semesterId: semester.id, timeZone });
    const after: Record<string, unknown> = {
      ...linkColumns(input, session === null ? row.end_at : (input.endAt ?? null)),
      ...(session === null
        ? {}
        : {
            on_date: session.date,
            start_at: input.startAt,
            end_at: input.endAt,
            start_time: session.startTime,
            end_time: session.endTime,
          }),
    };
    const current = row as unknown as Record<string, unknown>;
    const changed = Object.keys(after).filter((key) => (current[key] ?? null) !== (after[key] ?? null));
    if (changed.length === 0) return;
    out.updates.push({
      id: row.id,
      before: Object.fromEntries(Object.keys(after).map((key) => [key, current[key] ?? null])),
      after,
      moved: changed.includes('on_date') || changed.includes('start_time'),
    });
  };

  const pending: Array<{ exam: AutoReviewExam; list: EventRow[]; spread: boolean }> = [];
  for (const [examId, list] of groups) {
    list.sort((left, right) => (left.start_at ?? 0) - (right.start_at ?? 0));
    const examRow = byId.get(examId);
    if (examRow === undefined || examRow.deleted_at !== null) {
      out.removals.push(...list.map((row) => row.id));
      continue;
    }
    const exam = examOf(examRow, timeZone);
    if (exam === null) {
      // 考试勾选完成或改成了别的：复习原样留着
      for (const row of list) book.place(examId, sessionOf(row));
      continue;
    }
    // 用户改过其中几次时不整体重排：间隔可能是用户自己留的
    const edited = own.some((row) => {
      const ref = reviewRefOf(row.id);
      return ref?.auto === true && ref.examId === examId && row.deleted_at === null && !movableIds.has(row.id) && (row.start_at ?? 0) > now;
    });
    if (!edited && diffDays(exam.date, lastReviewDate(rows, examId)) > STALE_GAP_DAYS) {
      pending.push({ exam, list, spread: true });
      continue;
    }
    const rest: EventRow[] = [];
    for (const row of list) {
      const session = sessionOf(row);
      if (session.date >= exam.date || book.overlaps(session)) {
        rest.push(row);
        continue;
      }
      book.place(examId, session);
      update(row, exam, null);
    }
    if (rest.length > 0) pending.push({ exam, list: rest, spread: false });
  }

  pending.sort((left, right) => left.exam.date.localeCompare(right.exam.date));
  for (const { exam, list, spread } of pending) {
    if (spread) {
      const today = formatDate(now, timeZone);
      const options = { ...defaultReviewOptions(today, exam.date), count: list.length };
      const next = generateSessions(options, exam.date, book.forExam(exam.id), now, timeZone);
      // 考前没有更晚的空档时保持原样，否则每次打开都会重排一遍
      if (next.length === list.length && (next.at(-1)?.date ?? '') > lastReviewDate(rows, exam.id)) {
        list.forEach((row, index) => {
          const session = next[index] as ReviewSession;
          book.place(exam.id, session);
          update(row, exam, session);
        });
        continue;
      }
    }
    for (const row of list) {
      const session = sessionOf(row);
      const outside = session.date >= exam.date;
      if (!outside && !book.overlaps(session)) {
        book.place(exam.id, session);
        update(row, exam, null);
        continue;
      }
      const found = slotNear(outside ? addDays(exam.date, -1) : session.date, exam.date, book.forExam(exam.id), now, timeZone);
      if (found !== null) {
        book.place(exam.id, found);
        update(row, exam, found);
      } else if (outside) {
        out.removals.push(row.id);
      } else {
        // 没有别的空档：重叠着留在原处
        book.place(exam.id, session);
        update(row, exam, null);
      }
    }
  }
  return out;
}

function sessionOf(row: EventRow): ReviewSession {
  return { date: row.on_date as string, startTime: row.start_time as string, endTime: row.end_time as string };
}

/** 这场考试自动排过的最后一天，改过、删掉的也算。 */
function lastReviewDate(rows: readonly EventRow[], examId: string): string {
  return rows.reduce((latest, row) => {
    const ref = reviewRefOf(row.id);
    return ref?.auto === true && ref.examId === examId && row.on_date !== null && row.on_date > latest ? row.on_date : latest;
  }, '0000-01-01');
}

/** 写入排好的复习，返回写入的 id。已经开始的时段跳过。 */
export async function writeAutoReviews(
  storage: Storage,
  plans: readonly AutoReviewPlan[],
  context: { userId: string; semesterId: string; timeZone: string },
  now: number,
): Promise<string[]> {
  const inputs = plans.flatMap(({ exam, sessions }) =>
    sessions.flatMap((session, index) =>
      dateWallClockToEpoch(session.date, session.startTime, context.timeZone) <= now
        ? []
        : [{ ...reviewEventInput(session, exam, context), id: autoReviewId(exam.id, index + 1) }],
    ),
  );
  // 别的窗口可能刚写过：已有的行（含已删除的）不覆盖
  const existing = new Set((await storage.collection<EventRow>('events').getAll()).map((row) => row.id));
  const fresh = inputs.filter((input) => !existing.has(input.id));
  await createEvents(storage, fresh, { now: () => now });
  return fresh.map((input) => input.id);
}

/** 执行调整，返回撤销动作。撤销后这些复习按改过的算，不再自动挪动。 */
export async function applyAdjustment(
  storage: Storage,
  adjustment: ReviewAdjustment,
  now: number,
): Promise<() => Promise<void>> {
  const removed: RemovedRow[] = [];
  for (const { id, after } of adjustment.updates) {
    // 两个时间戳保持相同，之后仍算没动过
    await updateEvent(storage, id, { ...after, created_at: now }, { now: () => now });
  }
  if (adjustment.removals.length > 0) await deleteEvents(storage, adjustment.removals, { removed });
  return async () => {
    for (const { id, before, moved } of adjustment.updates) if (moved) await updateEvent(storage, id, before);
    await restoreRemoved(storage, removed);
  };
}

/** 「不用」记住的考试只留最近这么多场 */
const DISMISSED_MAX = 50;

export function readDismissed(storage: Storage): Promise<readonly string[]> {
  return readMetaJson<readonly string[]>(storage, AUTO_REVIEW_DISMISSED_META_KEY, {
    parse: (value) => (Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : null),
    fallback: [],
  });
}

export async function addDismissed(storage: Storage, examIds: readonly string[]): Promise<void> {
  const ids = [...new Set([...(await readDismissed(storage)), ...examIds])].slice(-DISMISSED_MAX);
  await storage.writeMeta(AUTO_REVIEW_DISMISSED_META_KEY, JSON.stringify(ids));
}
