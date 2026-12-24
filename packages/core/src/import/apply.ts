import { DEFAULT_COURSE_COLOR, DEFAULT_COURSE_COLORS } from '../colors.ts';
import { describeWeeks, weeksToMask } from '../weeks.ts';
import { context, writeMany, type Row, type WriteOptions } from '../mutations/base.ts';
import { courseRow, scheduleRow } from '../mutations/courses.ts';
import type { Storage } from '../storage.ts';
import type { CourseRow, CourseScheduleRow } from '../types.ts';
import { ValidationError, validateRow } from '../validation.ts';

export interface ImportedSchedule {
  courseName: string;
  dayOfWeek: number;
  periodStart: number;
  periodEnd: number;
  weeks: number[];
  room: string | null;
  teacher: string | null;
}

export interface ApplyImportOptions extends WriteOptions {
  colorPalette?: readonly string[];
}

export interface ApplyImportResult {
  createdCourses: number;
  createdSchedules: number;
  skippedSchedules: number;
  warnings: string[];
}

/**
 * 重复判定键：同一课程 + 同一星期 + 同一节次区间 + 同一周次掩码。
 * 写入（`applyImport`）与预检（`previewDuplicates`）共用这一口径，避免两处规则漂移。
 */
function duplicateKey(
  courseId: string,
  dayOfWeek: number,
  periodStart: number,
  periodEnd: number,
  mask: number,
): string {
  return `${courseId}|${dayOfWeek}|${periodStart}|${periodEnd}|${mask}`;
}

/**
 * 现有排课的重复判定集合。
 * 跨学期共用一个集合不会误判：键里带 `course_id`，课程 id 本身属于某个学期。
 */
function existingDuplicateKeys(rows: readonly CourseScheduleRow[]): Set<string> {
  return new Set(
    rows.map((row) =>
      duplicateKey(row.course_id, row.day_of_week, row.period_start, row.period_end, row.weeks_mask),
    ),
  );
}

/**
 * 只读预检：按 `applyImport` 的重复判定逐条回答「写入时会不会因重复被跳过」。
 * 返回数组与 `incoming` 下标一一对应；无名称或无周次的条目不算重复（它们走警告跳过）。
 *
 * 不写存储、不改写入策略；同一批里同名课程用名字占位（`pending:名字`），
 * 与 `applyImport` 先建课程再判重的顺序一致。
 */
export async function previewDuplicates(
  storage: Storage,
  semesterId: string,
  incoming: readonly ImportedSchedule[],
): Promise<boolean[]> {
  const courses = await storage.collection<CourseRow>('courses').getAll();
  const courseIdByName = new Map(
    courses
      .filter((row) => row.semester_id === semesterId && row.deleted_at === null)
      .map((row) => [row.name.trim(), row.id]),
  );
  const schedules = await storage.collection<CourseScheduleRow>('course_schedules').getAll();
  const seen = existingDuplicateKeys(schedules.filter((row) => row.deleted_at === null));

  return incoming.map((item) => {
    const name = item.courseName.trim();
    if (name.length === 0 || item.weeks.length === 0) return false;
    const courseId = courseIdByName.get(name) ?? `pending:${name}`;
    const key = duplicateKey(
      courseId,
      item.dayOfWeek,
      item.periodStart,
      item.periodEnd,
      weeksToMask(item.weeks),
    );
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
}

/** 把解析出的排课写入存储。同一课程同一星期同一节次同一周次的排课被跳过（重复导入幂等）。 */
export async function applyImport(
  storage: Storage,
  semesterId: string,
  incoming: readonly ImportedSchedule[],
  options: ApplyImportOptions = {},
): Promise<ApplyImportResult> {
  const palette = options.colorPalette ?? DEFAULT_COURSE_COLORS;
  const warnings: string[] = [];
  const courses = await storage.collection<CourseRow>('courses').getAll();
  const existingCourses = courses.filter((row) => row.semester_id === semesterId && row.deleted_at === null);
  const schedules = await storage.collection<CourseScheduleRow>('course_schedules').getAll();
  const existingSchedules = schedules.filter((row) => row.deleted_at === null);

  const ctx = context(storage, options);
  const idByName = new Map(existingCourses.map((row) => [row.name.trim(), row.id]));
  const newCourses: Row[] = [];
  const newSchedules: Row[] = [];
  const seen = existingDuplicateKeys(existingSchedules);
  let skippedSchedules = 0;

  for (const item of incoming) {
    const name = item.courseName.trim();
    if (name.length === 0 || item.weeks.length === 0) {
      warnings.push(`跳过无名称或无周次的条目: ${item.courseName}`);
      continue;
    }

    let courseId = idByName.get(name);
    if (courseId === undefined) {
      const color = palette[idByName.size % palette.length] ?? DEFAULT_COURSE_COLOR;
      const course = courseRow(ctx, { semesterId, name, teacher: item.teacher, location: item.room, color });
      courseId = String(course['id']);
      idByName.set(name, courseId);
      newCourses.push(course);
    }

    const mask = weeksToMask(item.weeks);
    const key = duplicateKey(courseId, item.dayOfWeek, item.periodStart, item.periodEnd, mask);
    if (seen.has(key)) {
      skippedSchedules += 1;
      continue;
    }
    // 本次写入的排课也要进集合：同一批里重复的条目随后同样被跳过
    seen.add(key);

    newSchedules.push(
      scheduleRow(ctx, {
        courseId,
        dayOfWeek: item.dayOfWeek,
        periodStart: item.periodStart,
        periodEnd: item.periodEnd,
        weeks: item.weeks,
        weeksRaw: describeWeeks(mask, 30),
        room: item.room,
      }),
    );
  }

  // 排课先校验再写课程：有一条不对就整批不写，不留下没有排课的课程
  const violations = newSchedules.flatMap((row) => validateRow('course_schedules', row));
  if (violations.length > 0) throw new ValidationError(violations);
  await writeMany(ctx, 'courses', newCourses);
  await writeMany(ctx, 'course_schedules', newSchedules);

  return { createdCourses: newCourses.length, createdSchedules: newSchedules.length, skippedSchedules, warnings };
}
