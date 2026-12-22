import { addDays, diffDays } from './time.ts';
import { formatClock, parseClock } from './timetable.ts';

/** 复习安排的一次：某天的一段钟点。 */
export interface ReviewSession {
  date: string;
  startTime: string;
  endTime: string;
}

/** 某天已占用的钟点段。 */
export interface BusyRange {
  startTime: string;
  endTime: string;
}

export type ReviewDayPart = 'morning' | 'afternoon' | 'evening';

export interface ReviewPlanInput {
  /** 今天与此刻的钟点：今天只用还没过去的时间 */
  today: string;
  nowTime: string;
  /** 考试日期；复习排在这之前，考试当天不排 */
  examDate: string;
  busy: ReadonlyMap<string, readonly BusyRange[]>;
  /** 一共几次 */
  count: number;
  minutes: number;
  maxPerDay: number;
  prefer: ReviewDayPart;
}

export const REVIEW_COUNT_MAX = 30;
export const REVIEW_MINUTES_MIN = 15;
export const REVIEW_MINUTES_MAX = 240;
export const REVIEW_PER_DAY_MAX = 5;

/** 只在这段钟点里安排 */
const DAY_START = 8 * 60;
const DAY_END = 22 * 60;
const STEP = 30;
/** 与课和其他安排之间留的间隔 */
const GAP = 10;
const PREFERRED_START: Record<ReviewDayPart, number> = { morning: 8 * 60, afternoon: 14 * 60, evening: 19 * 60 };

/** 首尾相接不算重叠。 */
function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** 与已有安排是否重叠；只比钟点，不算间隔。 */
export function overlapsBusy(session: ReviewSession, busy: readonly BusyRange[]): boolean {
  const start = parseClock(session.startTime);
  const end = parseClock(session.endTime);
  return busy.some((item) => overlaps(start, end, parseClock(item.startTime), parseClock(item.endTime)));
}

/** 某天离偏好时段最近的一个空档开始分钟；排不下返回 null。 */
function pickStart(
  input: ReviewPlanInput,
  date: string,
  taken: ReadonlyArray<{ start: number; end: number }>,
): number | null {
  const earliest = date === input.today ? Math.max(DAY_START, parseClock(input.nowTime) + GAP) : DAY_START;
  const blocks = [
    ...(input.busy.get(date) ?? []).map((item) => ({ start: parseClock(item.startTime), end: parseClock(item.endTime) })),
    ...taken,
  ];
  const wanted = PREFERRED_START[input.prefer];
  let best: number | null = null;
  for (let start = DAY_START; start + input.minutes <= DAY_END; start += STEP) {
    if (start < earliest) continue;
    if (blocks.some((block) => overlaps(start - GAP, start + input.minutes + GAP, block.start, block.end))) continue;
    if (best === null || Math.abs(start - wanted) < Math.abs(best - wanted)) best = start;
  }
  return best;
}

/**
 * 按考试日期与空档排复习：次数均匀分到考前各天，离考试近的优先；
 * 某天排不下时换到最近的有空的一天。空档不够时返回的次数少于 `count`。
 */
export function planReview(input: ReviewPlanInput): ReviewSession[] {
  const total = diffDays(input.examDate, input.today);
  if (total <= 0 || input.count <= 0 || input.minutes <= 0) return [];
  const days = Array.from({ length: total }, (_, index) => addDays(input.today, index));
  const taken = days.map((): Array<{ start: number; end: number }> => []);

  for (let index = 0; index < input.count; index += 1) {
    // 从考前一天往回按等距取目标日
    const target = total - 1 - Math.floor((index * total) / input.count);
    const order = days
      .map((_, day) => day)
      .filter((day) => (taken[day] as unknown[]).length < input.maxPerDay)
      .sort(
        (left, right) =>
          Math.abs(left - target) - Math.abs(right - target) ||
          (taken[left] as unknown[]).length - (taken[right] as unknown[]).length ||
          right - left,
      );
    for (const day of order) {
      const start = pickStart(input, days[day] as string, taken[day] as Array<{ start: number; end: number }>);
      if (start === null) continue;
      (taken[day] as Array<{ start: number; end: number }>).push({ start, end: start + input.minutes });
      break;
    }
  }

  return days.flatMap((date, day) =>
    [...(taken[day] as Array<{ start: number; end: number }>)]
      .sort((left, right) => left.start - right.start)
      .map(({ start, end }) => ({ date, startTime: formatClock(start), endTime: formatClock(end) })),
  );
}
