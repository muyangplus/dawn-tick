// 事件（日程、待办、调课、假期）与提醒。
import type { Storage } from '../storage.ts';
import { dateList, dateListText, ruleDates } from '../event-dates.ts';
import {
  doneAfterRepeatChange,
  doneColumns,
  doneDateColumns,
  doneDatesOf,
  doneMaskOf,
  isDateRepeat,
  isRepeating,
  rowAfterRuleChange,
} from '../event-repeats.ts';
import { isMovableReview, reviewRefOf } from '../auto-review.ts';
import { isStepRow } from '../event-steps.ts';
import { weekOfDate } from '../time.ts';
import { clearWeek, hasWeek, setWeek } from '../weeks.ts';
import type { EventNature, EventRow, EventType, HolidaySource, ReminderTargetType, RepeatFreq, SemesterRow } from '../types.ts';
import {
  context,
  insert,
  patch,
  remove,
  removeMany,
  removeEventsDeep,
  withDescendants,
  writeMany,
  type Context,
  type Row,
  type WriteOptions,
} from './base.ts';

export interface CreateEventInput {
  userId: string;
  type: EventType;
  title: string;
  semesterId?: string | null;
  onDate?: string | null;
  startAt?: number | null;
  endAt?: number | null;
  location?: string | null;
  note?: string | null;
  /** 1 高、2 中、3 低 */
  priority?: number | null;
  dueAt?: number | null;
  subject?: string | null;
  seatNo?: string | null;
  parentId?: string | null;
  source?: HolidaySource | null;
  asDayOfWeek?: number | null;
  done?: boolean;
  /** 开启倒计时：在倒计时卡片里显示剩余天数 */
  countdown?: boolean;
  /** 需要手动确认完成：不自动完成，过期也留在待办列表 */
  manualDone?: boolean;
  /** 性质标签覆盖（课程 / 实验） */
  nature?: EventNature | null;
  /** 实验节次（type = 'lab' 时必填） */
  periodStart?: number | null;
  periodEnd?: number | null;
  /** 实验与作业的重复周次位图；为空表示只这一次 */
  weeksMask?: number | null;
  /** 日程按日期重复：从 onDate 起到 repeatUntil 当天，两项一起给 */
  repeatFreq?: RepeatFreq | null;
  repeatUntil?: string | null;
  /** 自定义时间（HH:MM）：非空时该条按真实时间展示，不按节次 */
  startTime?: string | null;
  endTime?: string | null;
  /** 是否显示在课表上：日程/作业/考试用开关控制，实验默认显示 */
  showInTimetable?: boolean;
}

export async function createEvent(
  storage: Storage,
  input: CreateEventInput,
  options: WriteOptions = {},
): Promise<Row> {
  const ctx = context(storage, options);
  return insert(ctx, 'events', newEventRow(ctx, input));
}

/** 一次写入多条事件：整批校验，任一条不过时一条都不写。 */
export async function createEvents(
  storage: Storage,
  inputs: ReadonlyArray<CreateEventInput & { id?: string }>,
  options: WriteOptions = {},
): Promise<Row[]> {
  const ctx = context(storage, options);
  const rows = inputs.map((input) => {
    const row = newEventRow(ctx, input);
    return input.id === undefined ? row : { ...row, id: input.id };
  });
  await writeMany(ctx, 'events', rows);
  return rows;
}

function newEventRow(ctx: Context, input: CreateEventInput): Row {
  return {
    id: ctx.id(),
    user_id: input.userId,
    semester_id: input.semesterId ?? null,
    parent_id: input.parentId ?? null,
    type: input.type,
    title: input.title,
    on_date: input.onDate ?? null,
    start_at: input.startAt ?? null,
    end_at: input.endAt ?? null,
    all_day: 0,
    location: input.location ?? null,
    note: input.note ?? null,
    done: input.done === true ? 1 : 0,
    countdown: input.countdown === true ? 1 : 0,
    manual_done: input.manualDone === true ? 1 : 0,
    nature: input.nature ?? null,
    priority: input.priority ?? null,
    due_at: input.dueAt ?? null,
    subject: input.subject ?? null,
    seat_no: input.seatNo ?? null,
    period_start: input.periodStart ?? null,
    period_end: input.periodEnd ?? null,
    weeks_mask: input.weeksMask ?? null,
    start_time: input.startTime ?? null,
    end_time: input.endTime ?? null,
    show_in_timetable: input.showInTimetable === true ? 1 : 0,
    done_mask: 0,
    repeat_freq: input.repeatFreq ?? null,
    repeat_until: input.repeatUntil ?? null,
    done_dates: '',
    skip_dates: '',
    ref_schedule_id: null,
    action: null,
    new_date: null,
    new_period_start: null,
    new_period_end: null,
    new_room: null,
    as_day_of_week: input.asDayOfWeek ?? null,
    source: input.source ?? null,
    created_at: ctx.now(),
    updated_at: ctx.now(),
    deleted_at: null,
    rev: 0,
    dirty: 1,
  };
}

/** 改了其中任一项，按日期重复的完成与跳过要重新换算 */
const RULE_KEYS = ['repeat_freq', 'repeat_until', 'on_date'] as const;

export async function updateEvent(
  storage: Storage,
  id: string,
  changes: Row,
  options: WriteOptions = {},
): Promise<Row> {
  const ctx = context(storage, options);
  if (RULE_KEYS.some((key) => key in changes) && !('done' in changes)) {
    const row = await storage.collection<EventRow>('events').get(id);
    const next = { ...row, ...changes } as unknown as EventRow;
    if (row !== undefined && (isDateRepeat(row) || isDateRepeat(next))) {
      return patch(ctx, 'events', id, { ...changes, ...rowAfterRuleChange(row, next, await semesterOfEvent(storage, row)) });
    }
  }
  if (!('weeks_mask' in changes)) return patch(ctx, 'events', id, changes);
  // 改重复周次时一并换算完成状态，避免新加的周被当成已完成
  const before = await storage.collection<EventRow>('events').get(id);
  const weeksMask = changes['weeks_mask'] as number | null;
  if (before === undefined || (before.weeks_mask ?? null) === (weeksMask ?? null) || 'done' in changes) {
    return patch(ctx, 'events', id, changes);
  }
  const semester = await semesterOfEvent(storage, before);
  const onDate = (changes['on_date'] as string | null | undefined) ?? before.on_date;
  return patch(ctx, 'events', id, { ...changes, ...doneAfterRepeatChange(before, { weeksMask, onDate }, semester) });
}

export async function semesterOfEvent(storage: Storage, row: EventRow): Promise<SemesterRow | undefined> {
  return row.semester_id === null ? undefined : storage.collection<SemesterRow>('semesters').get(row.semester_id);
}

/** 勾选或取消完成要改的列；重复条目只改 `date` 那一次。 */
export function eventDoneColumns(
  row: EventRow,
  done: boolean,
  date: string | null,
  semester: SemesterRow | undefined,
): Partial<Pick<EventRow, 'done' | 'done_mask' | 'done_dates'>> {
  if (isDateRepeat(row)) {
    if (date === null) throw new Error('重复的条目要指明是哪一天');
    if (!(ruleDates(row) ?? []).includes(date)) throw new Error(`${date} 不在重复日期内`);
    const dates = doneDatesOf(row).filter((item) => item !== date);
    return doneDateColumns(row, done ? [...dates, date] : dates);
  }
  const weeksMask = row.weeks_mask;
  if (weeksMask === null || !isRepeating(row)) return { done: done ? 1 : 0 };
  if (date === null) throw new Error('每周重复的条目要指明是哪一天');
  if (semester === undefined) return doneColumns(weeksMask, done ? weeksMask : 0);
  const week = weekOfDate(date, semester.start_date);
  if (!hasWeek(weeksMask, week)) throw new Error(`${date} 不在重复周次内`);
  const mask = doneMaskOf(row);
  return doneColumns(weeksMask, done ? setWeek(mask, week) : clearWeek(mask, week));
}

/**
 * 勾选或取消完成。重复条目只改 `date` 那一次（按周次重复的为所在那一周），必须给日期。
 */
export async function setEventDone(
  storage: Storage,
  id: string,
  done: boolean,
  date: string | null = null,
  options: WriteOptions = {},
): Promise<Row> {
  const ctx = context(storage, options);
  const row = await storage.collection<EventRow>('events').get(id);
  if (row === undefined) throw new Error(`events 不存在: ${id}`);
  return patch(ctx, 'events', id, eventDoneColumns(row, done, date, await semesterOfEvent(storage, row)));
}

/**
 * 跳过或恢复按日期重复的日程的某一次。跳过最后剩下的一次等于删除整条。
 * 返回条目是否还在。
 */
export async function setEventSkipped(
  storage: Storage,
  id: string,
  date: string,
  skipped: boolean,
  options: WriteOptions = {},
): Promise<boolean> {
  const ctx = context(storage, options);
  const row = await storage.collection<EventRow>('events').get(id);
  if (row === undefined) throw new Error(`events 不存在: ${id}`);
  if (!isDateRepeat(row) || !(ruleDates({ ...row, skip_dates: '' }) ?? []).includes(date)) {
    throw new Error(`${date} 不在重复日期内`);
  }
  const others = dateList(row.skip_dates).filter((item) => item !== date);
  const next = { ...row, skip_dates: dateListText(skipped ? [...others, date] : others) };
  if (skipped && (ruleDates(next) ?? []).length === 0) {
    await deleteEvent(storage, id, options);
    return false;
  }
  // 整条都完成时恢复的那一次按未完成算
  await patch(ctx, 'events', id, { skip_dates: next.skip_dates, ...doneDateColumns(next, doneDatesOf(row)) });
  return true;
}

/** 表单里的一个步骤；id 由表单生成，重复保存不会多出一条。 */
export interface StepInput {
  id: string;
  title: string;
  done: boolean;
}

/** 把条目的步骤改成给定的列表：缺的补上，多的删掉，空标题忽略。 */
export async function saveEventSteps(
  storage: Storage,
  parent: { id: string; userId: string; semesterId: string | null },
  steps: readonly StepInput[],
  options: WriteOptions = {},
): Promise<void> {
  const ctx = context(storage, options);
  const wanted = steps.map((step) => ({ ...step, title: step.title.trim() })).filter((step) => step.title.length > 0);
  const rows = (await storage.collection<EventRow>('events').getAll()).filter(
    (row) => row.deleted_at === null && isStepRow(row) && row.parent_id === parent.id,
  );
  const current = new Map(rows.map((row) => [row.id, row]));
  const keep = new Set(wanted.map((step) => step.id));
  await removeEventsDeep(ctx, rows.filter((row) => !keep.has(row.id)) as unknown as Row[]);
  // 同一次添加的步骤依次错开 1 毫秒，读出时才能保持先后
  let stamp = Math.max(ctx.now(), ...rows.map((row) => row.created_at + 1));
  for (const step of wanted) {
    const done = step.done ? 1 : 0;
    const row = current.get(step.id);
    if (row === undefined) {
      const createdAt = stamp;
      stamp += 1;
      await createEvent(
        storage,
        { userId: parent.userId, semesterId: parent.semesterId, parentId: parent.id, type: 'todo', title: step.title, done: step.done },
        { id: () => step.id, now: () => createdAt },
      );
    } else if (row.title !== step.title || row.done !== done) {
      await patch(ctx, 'events', step.id, { title: step.title, done });
    }
  }
}

export interface CreateRescheduleInput {
  userId: string;
  semesterId: string;
  refScheduleId: string;
  onDate: string;
  action: 'move' | 'cancel';
  title?: string;
  newDate?: string | null;
  newPeriodStart?: number | null;
  newPeriodEnd?: number | null;
  newRoom?: string | null;
  asDayOfWeek?: number | null;
}

/** 记录一次调课：只影响 on_date 那一天的原课次。 */
export async function createReschedule(
  storage: Storage,
  input: CreateRescheduleInput,
  options: WriteOptions = {},
): Promise<Row> {
  const ctx = context(storage, options);
  const created = await insert(ctx, 'events', {
    id: ctx.id(),
    user_id: input.userId,
    semester_id: input.semesterId,
    parent_id: null,
    type: 'reschedule',
    title: input.title ?? (input.action === 'cancel' ? '停课' : '调课'),
    on_date: input.onDate,
    start_at: null,
    end_at: null,
    all_day: 0,
    location: null,
    note: null,
    done: 0,
    priority: null,
    due_at: null,
    subject: null,
    seat_no: null,
    ref_schedule_id: input.refScheduleId,
    action: input.action,
    new_date: input.newDate ?? null,
    new_period_start: input.newPeriodStart ?? null,
    new_period_end: input.newPeriodEnd ?? null,
    new_room: input.newRoom ?? null,
    as_day_of_week: input.asDayOfWeek ?? null,
    source: null,
    created_at: ctx.now(),
    updated_at: ctx.now(),
    deleted_at: null,
    rev: 0,
    dirty: 1,
  });
  return created;
}

export async function listReschedules(
  storage: Storage,
  refScheduleId: string,
  onDate: string,
): Promise<Row[]> {
  const rows = await storage.collection<Row>('events').getAll();
  return rows.filter(
    (row) =>
      row['deleted_at'] === null &&
      row['type'] === 'reschedule' &&
      row['ref_schedule_id'] === refScheduleId &&
      row['on_date'] === onDate,
  );
}

/** 撤销某天已记录的调课，返回撤销条数。 */
export async function clearReschedules(
  storage: Storage,
  refScheduleId: string,
  onDate: string,
  options: WriteOptions = {},
): Promise<number> {
  const matched = await listReschedules(storage, refScheduleId, onDate);
  for (const row of matched) {
    await deleteEvent(storage, String(row['id']), options);
  }
  return matched.length;
}

/** 删除事件及其全部子孙事件，连同它们的提醒。 */
export async function deleteEvent(storage: Storage, id: string, options: WriteOptions = {}): Promise<void> {
  await deleteEvents(storage, [id], options);
}

/** 一次删除多条事件，规则同 `deleteEvent`。删除考试时，自动排好、没改过也没开始的复习一起删。 */
export async function deleteEvents(storage: Storage, ids: readonly string[], options: WriteOptions = {}): Promise<void> {
  const ctx = context(storage, options);
  const wanted = new Set(ids);
  const events = await storage.collection<Row>('events').getAll();
  const now = ctx.now();
  await removeEventsDeep(
    ctx,
    withDescendants(events, (row) => {
      const id = String(row['id']);
      if (wanted.has(id)) return true;
      const review = reviewRefOf(id);
      return review !== null && wanted.has(review.examId) && isMovableReview(row as unknown as EventRow, now);
    }),
  );
}

export interface SetReminderInput {
  userId: string;
  targetType: ReminderTargetType;
  targetId: string;
  advanceMinutes?: number;
  enabled?: boolean;
  skipHolidays?: boolean;
  sound?: boolean;
  vibrate?: boolean;
  dnd?: 0 | 1 | 2;
  snoozeMinutes?: number | null;
}

export interface SetRemindersInput extends Omit<SetReminderInput, 'advanceMinutes'> {
  /** 各次提醒的提前分钟；重复的只算一次，空数组删除全部提醒 */
  advances: readonly number[];
}

/** 每个目标最多几次提醒 */
export const REMINDER_LIMIT = 5;

/**
 * 把目标的提醒改成给定的若干次。提前量没变的沿用原行，其余优先改写多出来的行，
 * 再不够才新增；先写后删，中途失败不会把提醒删空。
 */
export async function setReminders(
  storage: Storage,
  input: SetRemindersInput,
  options: WriteOptions = {},
): Promise<Row[]> {
  const advances = [...new Set(input.advances)].sort((left, right) => left - right);
  const ctx = context(storage, options);
  const spare = (await storage.collection<Row>('reminders').getAll()).filter(
    (row) =>
      row['deleted_at'] === null &&
      row['target_type'] === input.targetType &&
      row['target_id'] === input.targetId,
  );
  // 两台设备合并后可能已经超过上限：允许保存减少后的结果，只拦新增
  if (advances.length > Math.max(REMINDER_LIMIT, spare.length)) throw new RangeError(`每项最多设 ${REMINDER_LIMIT} 次提醒`);
  const kept = new Map<number, Row>();
  for (const minutes of advances) {
    const index = spare.findIndex((row) => row['advance_minutes'] === minutes);
    if (index >= 0) kept.set(minutes, spare.splice(index, 1)[0] as Row);
  }

  const values: Row = {
    enabled: (input.enabled ?? true) ? 1 : 0,
    skip_holidays: (input.skipHolidays ?? true) ? 1 : 0,
    sound: (input.sound ?? true) ? 1 : 0,
    vibrate: (input.vibrate ?? true) ? 1 : 0,
    dnd: input.dnd ?? 0,
    snooze_minutes: input.snoozeMinutes ?? null,
  };
  const saved: Row[] = [];
  for (const minutes of advances) {
    const row = kept.get(minutes) ?? spare.shift();
    if (row !== undefined) {
      const next: Row = { ...values, advance_minutes: minutes };
      const changed = Object.keys(next).some((key) => row[key] !== next[key]);
      saved.push(changed ? await patch(ctx, 'reminders', String(row['id']), next) : row);
      continue;
    }
    saved.push(
      await insert(ctx, 'reminders', {
        id: ctx.id(),
        user_id: input.userId,
        target_type: input.targetType,
        target_id: input.targetId,
        ...values,
        advance_minutes: minutes,
        created_at: ctx.now(),
        updated_at: ctx.now(),
        deleted_at: null,
        rev: 0,
        dirty: 1,
      }),
    );
  }
  await removeMany(ctx, 'reminders', spare);
  return saved;
}

/** 目标只留这一次提醒，已有的多次提醒会被替换。 */
export async function setReminder(
  storage: Storage,
  input: SetReminderInput,
  options: WriteOptions = {},
): Promise<Row> {
  const { advanceMinutes = 10, ...rest } = input;
  return (await setReminders(storage, { ...rest, advances: [advanceMinutes] }, options))[0] as Row;
}

export async function deleteReminder(storage: Storage, id: string, options: WriteOptions = {}): Promise<void> {
  await remove(context(storage, options), 'reminders', id);
}
