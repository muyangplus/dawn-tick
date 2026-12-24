// 用户、学期与节次表。
import { isStepRow } from '../event-steps.ts';
import { DEFAULT_TIME_ZONE } from '../time.ts';
import { MAX_PERIODS, parseClock, periodClock, periodEndMinutes, sectionOf } from '../timetable.ts';
import type { Storage } from '../storage.ts';
import type { EventRow, PeriodSection } from '../types.ts';
import {
  context,
  insert,
  isAlive,
  patch,
  patchedRow,
  remindersOf,
  remove,
  removeMany,
  removedRow,
  withDescendants,
  writeMany,
  type Context,
  type Row,
  type WriteOptions,
} from './base.ts';

export async function ensureUser(
  storage: Storage,
  userId: string,
  nickname = '我',
  options: WriteOptions = {},
): Promise<Row> {
  const ctx = context(storage, options);
  const existing = await storage.collection<Row>('users').get(userId);
  if (existing !== undefined) return existing;
  return insert(ctx, 'users', {
    id: userId,
    nickname,
    created_at: ctx.now(),
    updated_at: ctx.now(),
    deleted_at: null,
    rev: 0,
    dirty: 1,
  });
}

export interface CreateSemesterInput {
  userId: string;
  name: string;
  startDate: string;
  totalWeeks?: number;
  timeZone?: string;
  isActive?: boolean;
  withDefaultTimeSlots?: boolean;
  /** 沿用这个学期的节次表；它没有节次时用默认节次 */
  timeSlotsFrom?: string;
}

/** 默认节次模板：上午 4 节、下午 4 节、晚上 2 节。 */
export const DEFAULT_PERIODS: ReadonlyArray<{
  periodNo: number;
  startTime: string;
  endTime: string;
  section: 'am' | 'pm' | 'night';
}> = [
  { periodNo: 1, startTime: '08:00', endTime: '08:45', section: 'am' },
  { periodNo: 2, startTime: '08:55', endTime: '09:40', section: 'am' },
  { periodNo: 3, startTime: '10:00', endTime: '10:45', section: 'am' },
  { periodNo: 4, startTime: '10:55', endTime: '11:40', section: 'am' },
  { periodNo: 5, startTime: '14:00', endTime: '14:45', section: 'pm' },
  { periodNo: 6, startTime: '14:55', endTime: '15:40', section: 'pm' },
  { periodNo: 7, startTime: '16:00', endTime: '16:45', section: 'pm' },
  { periodNo: 8, startTime: '16:55', endTime: '17:40', section: 'pm' },
  { periodNo: 9, startTime: '19:00', endTime: '19:45', section: 'night' },
  { periodNo: 10, startTime: '19:55', endTime: '20:40', section: 'night' },
];

export async function seedDefaultTimeSlots(
  storage: Storage,
  semesterId: string,
  options: WriteOptions = {},
): Promise<Row[]> {
  return replaceTimeSlots(storage, semesterId, DEFAULT_PERIODS, options);
}

export interface PeriodInput {
  periodNo: number;
  startTime: string;
  endTime: string;
  section: PeriodSection;
  label?: string | null;
}

/** 整张节次表的校验：有一节不对就整体拒绝，不留下只写了一半的时间表。 */
function assertPeriods(periods: readonly PeriodInput[]): void {
  const seen = new Set<number>();
  for (const { periodNo, startTime, endTime } of periods) {
    if (!Number.isInteger(periodNo) || periodNo < 1 || periodNo > MAX_PERIODS) {
      throw new Error(`节次编号应在 1 到 ${MAX_PERIODS} 之间：${periodNo}`);
    }
    if (seen.has(periodNo)) throw new Error(`节次编号重复：${periodNo}`);
    seen.add(periodNo);
    assertPeriodOrder(periodNo, startTime, endTime);
  }
}

function assertPeriodOrder(periodNo: number, startTime: string, endTime: string): void {
  if (parseClock(endTime) <= parseClock(startTime)) {
    throw new Error(`第 ${periodNo} 节的下课时间要晚于上课时间，且不能过零点（${startTime}-${endTime}）`);
  }
}

/** 用给定课次替换整个时间表；被课次引用的排课不会被删除。先校验整张表，再动已有节次。 */
export async function replaceTimeSlots(
  storage: Storage,
  semesterId: string,
  periods: readonly PeriodInput[],
  options: WriteOptions = {},
): Promise<Row[]> {
  assertPeriods(periods);
  const ctx = context(storage, options);
  const existing = await aliveTimeSlots(storage, semesterId);
  const rows = periods.map((period): Row => ({
    id: ctx.id(),
    semester_id: semesterId,
    period_no: period.periodNo,
    start_time: period.startTime,
    end_time: period.endTime,
    label: period.label ?? null,
    section: period.section,
    created_at: ctx.now(),
    updated_at: ctx.now(),
    deleted_at: null,
    rev: 0,
    dirty: 1,
  }));
  // 旧节次先删，腾出节次编号；一次写入，中途失败时原表不动
  await writeMany(ctx, 'time_slots', [...existing.map((row) => removedRow(ctx, row)), ...rows]);
  for (const row of existing) ctx.removed?.push({ store: 'time_slots', id: String(row['id']) });
  return rows;
}

async function aliveTimeSlots(storage: Storage, semesterId: string): Promise<Row[]> {
  const rows = (await storage.collection<Row>('time_slots').getAll()).filter(
    (row) => isAlive(row) && row['semester_id'] === semesterId,
  );
  return rows.sort((left, right) => Number(left['period_no']) - Number(right['period_no']));
}

export interface AppendTimeSlotOptions extends WriteOptions {
  /** 指定起止时间；不给时按时长与课间接在最后一节之后 */
  clock?: { startTime: string; endTime: string };
}

/** 在末尾追加一节；时间取最后一节的结束时间加课间，时长为固定上课时长。 */
export async function appendTimeSlot(
  storage: Storage,
  semesterId: string,
  durationMinutes: number,
  breakMinutes: number,
  options: AppendTimeSlotOptions = {},
): Promise<Row> {
  const ctx = context(storage, options);
  const existing = await aliveTimeSlots(storage, semesterId);
  const last = existing.at(-1);
  const duration = Math.max(10, Math.round(durationMinutes));
  const gap = Math.max(0, Math.round(breakMinutes));
  const periodNo = last === undefined ? 1 : Number(last['period_no']) + 1;
  if (periodNo > MAX_PERIODS) throw new Error(`节次不能超过 ${MAX_PERIODS} 节`);
  const start =
    last === undefined ? 8 * 60 : periodEndMinutes(String(last['start_time']), String(last['end_time'])) + gap;
  const { startTime, endTime } = options.clock ?? periodClock(periodNo, start, duration);
  assertPeriodOrder(periodNo, startTime, endTime);
  return insert(ctx, 'time_slots', {
    id: ctx.id(),
    semester_id: semesterId,
    period_no: periodNo,
    start_time: startTime,
    end_time: endTime,
    label: null,
    section: sectionOf(startTime),
    created_at: ctx.now(),
    updated_at: ctx.now(),
    deleted_at: null,
    rev: 0,
    dirty: 1,
  });
}

/** 修改单节课次的时间；用于大课间等个别调整。只给一端时与库里的另一端一起校验，跨度大的改动要两端一起给。 */
export async function updateTimeSlot(
  storage: Storage,
  id: string,
  changes: { startTime?: string; endTime?: string; label?: string | null },
  options: WriteOptions = {},
): Promise<Row> {
  const ctx = context(storage, options);
  const patchRow: Row = {};
  if (changes.startTime !== undefined) {
    parseClock(changes.startTime);
    patchRow['start_time'] = changes.startTime;
    patchRow['section'] = sectionOf(changes.startTime);
  }
  if (changes.endTime !== undefined) {
    parseClock(changes.endTime);
    patchRow['end_time'] = changes.endTime;
  }
  if (changes.label !== undefined) patchRow['label'] = changes.label;
  const existing = await storage.collection<Row>('time_slots').get(id);
  if (existing === undefined) throw new Error(`time_slots 不存在: ${id}`);
  if (Object.keys(patchRow).length === 0) return existing;
  if (changes.startTime !== undefined || changes.endTime !== undefined) {
    assertPeriodOrder(
      Number(existing['period_no']),
      changes.startTime ?? String(existing['start_time']),
      changes.endTime ?? String(existing['end_time']),
    );
  }
  return patch(ctx, 'time_slots', id, patchRow);
}

/** 占用某一节的安排数：排课、改到这一节的调课，以及按节次安排的实验等日程。 */
export async function countPeriodUse(storage: Storage, semesterId: string, periodNo: number): Promise<number> {
  const covers = (start: unknown, end: unknown): boolean =>
    typeof start === 'number' && start <= periodNo && (typeof end === 'number' ? end : start) >= periodNo;
  const courseIds = new Set(
    (await storage.collection<Row>('courses').getAll())
      .filter((row) => isAlive(row) && row['semester_id'] === semesterId)
      .map((row) => String(row['id'])),
  );
  const schedules = new Map(
    (await storage.collection<Row>('course_schedules').getAll())
      .filter((row) => isAlive(row) && courseIds.has(String(row['course_id'])))
      .map((row) => [String(row['id']), row]),
  );
  const events = (await storage.collection<Row>('events').getAll()).filter((row) => {
    if (!isAlive(row)) return false;
    // 调课挂在排课上，semester_id 可能为空；没改节次的那一端沿用排课
    const schedule = schedules.get(String(row['ref_schedule_id']));
    const moved = row['new_period_start'] != null || row['new_period_end'] != null;
    if (row['type'] === 'reschedule' && schedule !== undefined && moved) {
      return covers(
        row['new_period_start'] ?? schedule['period_start'],
        row['new_period_end'] ?? schedule['period_end'],
      );
    }
    return row['semester_id'] === semesterId && covers(row['period_start'], row['period_end']);
  });
  return (
    [...schedules.values()].filter((row) => covers(row['period_start'], row['period_end'])).length + events.length
  );
}

/** 删除一节；仍被排课、调课或实验占用时拒绝，返回占用数量。 */
export async function deleteTimeSlot(
  storage: Storage,
  semesterId: string,
  periodNo: number,
  options: WriteOptions = {},
): Promise<{ deleted: boolean; usedBy: number }> {
  const ctx = context(storage, options);
  const usedBy = await countPeriodUse(storage, semesterId, periodNo);
  if (usedBy > 0) return { deleted: false, usedBy };

  const target = (await aliveTimeSlots(storage, semesterId)).find(
    (row) => Number(row['period_no']) === periodNo,
  );
  if (target === undefined) return { deleted: false, usedBy: 0 };
  await remove(ctx, 'time_slots', String(target['id']));
  return { deleted: true, usedBy: 0 };
}

/** 某学期现有的节次表，形状与 `replaceTimeSlots` 的入参一致。 */
async function periodsOf(storage: Storage, semesterId: string): Promise<PeriodInput[]> {
  return (await aliveTimeSlots(storage, semesterId)).map((row) => ({
    periodNo: Number(row['period_no']),
    startTime: String(row['start_time']),
    endTime: String(row['end_time']),
    section: row['section'] as PeriodSection,
    label: typeof row['label'] === 'string' ? row['label'] : null,
  }));
}

/** 取消当前标记后的学期行，不写入；`exceptId` 不动。 */
async function deactivatedRows(ctx: Context, userId: string, exceptId?: string): Promise<Row[]> {
  return (await ctx.storage.collection<Row>('semesters').getAll())
    .filter((row) => isAlive(row) && row['user_id'] === userId && row['is_active'] === 1 && row['id'] !== exceptId)
    .map((row) => patchedRow(ctx, 'semesters', row, { is_active: 0 }));
}

/** 切换当前学期：取消旧的与设为新的一次写入，中途失败时仍是原来的学期。 */
export async function activateSemester(storage: Storage, id: string, options: WriteOptions = {}): Promise<void> {
  const ctx = context(storage, options);
  const target = await storage.collection<Row>('semesters').get(id);
  if (target === undefined || !isAlive(target)) throw new Error(`semesters 不存在: ${id}`);
  const rows = await deactivatedRows(ctx, String(target['user_id']), id);
  if (target['is_active'] !== 1) rows.push(patchedRow(ctx, 'semesters', target, { is_active: 1 }));
  await writeMany(ctx, 'semesters', rows);
}

export async function createSemester(
  storage: Storage,
  input: CreateSemesterInput,
  options: WriteOptions = {},
): Promise<Row> {
  const ctx = context(storage, options);
  const periods = input.timeSlotsFrom === undefined ? [] : await periodsOf(storage, input.timeSlotsFrom);
  await ensureUser(storage, input.userId, '我', options);
  const created: Row = {
    id: ctx.id(),
    user_id: input.userId,
    name: input.name,
    start_date: input.startDate,
    total_weeks: input.totalWeeks ?? 20,
    time_zone: input.timeZone ?? DEFAULT_TIME_ZONE,
    is_active: input.isActive === false ? 0 : 1,
    created_at: ctx.now(),
    updated_at: ctx.now(),
    deleted_at: null,
    rev: 0,
    dirty: 1,
  };
  const deactivated = input.isActive === false ? [] : await deactivatedRows(ctx, input.userId);
  await writeMany(ctx, 'semesters', [...deactivated, created]);

  if (periods.length > 0) {
    await replaceTimeSlots(storage, String(created['id']), periods, options);
  } else if (input.withDefaultTimeSlots !== false) {
    await seedDefaultTimeSlots(storage, String(created['id']), options);
  }
  return created;
}

export async function updateSemester(
  storage: Storage,
  id: string,
  changes: Row,
  options: WriteOptions = {},
): Promise<Row> {
  return patch(context(storage, options), 'semesters', id, changes);
}

export interface SemesterDeleteReport {
  courses: number;
  schedules: number;
  slots: number;
  events: number;
  reminders: number;
}


/**
 * 删除学期并连带删除其课程、排课、节次、日程与提醒。
 * 删除当前学期后自动切到最近开学的一个；没有剩余学期时由界面回到引导页。
 */
export async function deleteSemesterDeep(
  storage: Storage,
  id: string,
  options: WriteOptions = {},
): Promise<SemesterDeleteReport> {
  const ctx = context(storage, options);
  const semester = await storage.collection<Row>('semesters').get(id);
  if (semester === undefined || !isAlive(semester)) {
    return { courses: 0, schedules: 0, slots: 0, events: 0, reminders: 0 };
  }

  const courses = (await storage.collection<Row>('courses').getAll()).filter(
    (row) => isAlive(row) && row['semester_id'] === id,
  );
  const courseIds = new Set(courses.map((row) => String(row['id'])));
  const schedules = (await storage.collection<Row>('course_schedules').getAll()).filter(
    (row) => isAlive(row) && courseIds.has(String(row['course_id'])),
  );
  const scheduleIds = new Set(schedules.map((row) => String(row['id'])));
  const slots = await aliveTimeSlots(storage, id);
  // 本学期的事件、挂在本学期排课上的调课/停课（semester_id 可能为空），以及它们的子孙事件
  const events = withDescendants(
    await storage.collection<Row>('events').getAll(),
    (row) => row['semester_id'] === id || scheduleIds.has(String(row['ref_schedule_id'])),
  );
  const reminders = await remindersOf(storage, {
    course: courseIds,
    schedule: scheduleIds,
    event: new Set(events.map((row) => String(row['id']))),
  });

  await removeMany(ctx, 'reminders', reminders);
  await removeMany(ctx, 'course_schedules', schedules);
  await removeMany(ctx, 'courses', courses);
  await removeMany(ctx, 'time_slots', slots);
  await removeMany(ctx, 'events', events);

  const next =
    semester['is_active'] !== 1
      ? undefined
      : (await storage.collection<Row>('semesters').getAll())
          .filter((row) => isAlive(row) && row['id'] !== id && row['user_id'] === semester['user_id'])
          .sort((left, right) => String(right['start_date']).localeCompare(String(left['start_date'])))[0];
  await writeMany(ctx, 'semesters', [
    removedRow(ctx, semester),
    ...(next === undefined ? [] : [patchedRow(ctx, 'semesters', next, { is_active: 1 })]),
  ]);
  ctx.removed?.push({ store: 'semesters', id });

  return {
    courses: courses.length,
    schedules: schedules.length,
    slots: slots.length,
    events: events.filter((row) => !isStepRow(row as unknown as EventRow)).length,
    reminders: reminders.length,
  };
}

/**
 * 课程名的唯一权威校验：界面禁用保存只是第一道提示，这里兜底拒绝空名，
 * 避免脚本调用或竞态绕开 UI 写出空白课卡。
 */
