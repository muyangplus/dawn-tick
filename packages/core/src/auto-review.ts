// 复习日程的 id 约定：不加列也能认出是哪场考试的复习、是不是自动排的。
import type { EventRow } from './types.ts';

const PREFIX = 'review';
const MANUAL = 'm';

/**
 * 自动排的第 `index` 次复习。同一场考试的 id 固定：两台设备各排一次，合并后不会成双；
 * 删除是软删，行还在，不会再排回来。
 */
export function autoReviewId(examId: string, index: number): string {
  return `${PREFIX}_${examId}_${index}`;
}

/** 用户在「安排复习」里确认写入的复习。 */
export function manualReviewId(examId: string, unique: string): string {
  return `${PREFIX}_${examId}_${MANUAL}${unique}`;
}

export interface ReviewRef {
  examId: string;
  auto: boolean;
}

/** 从 id 认出复习日程；不是复习时返回 null。 */
export function reviewRefOf(id: string): ReviewRef | null {
  const match = /^review_(.+)_(\d+|m[^_]+)$/.exec(id);
  if (match === null) return null;
  return { examId: match[1] as string, auto: !(match[2] as string).startsWith(MANUAL) };
}

/**
 * 自动排好后用户没动过、也还没开始的复习，只有这种可以由程序挪动或删除。
 * 程序写入时两个时间戳相同，用户的任何修改都会让 `updated_at` 变大。
 */
export function isMovableReview(
  row: Pick<EventRow, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'done' | 'start_at'>,
  now: number,
): boolean {
  return (
    row.deleted_at === null &&
    row.done !== 1 &&
    row.created_at === row.updated_at &&
    row.start_at !== null &&
    row.start_at > now &&
    reviewRefOf(row.id)?.auto === true
  );
}
