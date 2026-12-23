/**
 * 助手新建与修改日程：字段口径与待办表单保存时一致（类型、截止时刻、地点、课表显示、提醒）。
 * 修改时先按表单的回填规则把原条目读成表单状态，再叠加模型给的字段，避免漏写的列被清空。
 */
import {
  AiArgError,
  AI_ENTRY_TYPES,
  clearableString,
  type CreateEventInput,
  dateWallClockToEpoch,
  firstRepeatDate,
  defineAction,
  listManagedCourses,
  listTimeSlots,
  MAX_PERIODS,
  REMINDER_LIMIT,
  objectSchema,
  optBool,
  optDate,
  optEnum,
  optInt,
  optInts,
  optString,
  optTime,
  REPEAT_MAX_DAYS,
  reqDate,
  reqEnum,
  reqString,
  schema,
  semesterOf,
  updateEvent,
  weeksToMask,
  WEEKDAY_LABELS,
  describeWeeks,
  addDays,
  type AiAction,
  type AiArgs,
  type AiCoreContext,
  type EventPriority,
  type EventRow,
  type RepeatFreq,
  type SemesterRow,
} from '@dawn-tick/core';
import { periodClockOf, type PeriodClock, type PeriodSlot } from '../lib/period-clock.ts';
import {
  createEventWithReminder,
  defaultRepeatUntil,
  eventTypeFor,
  kindDefaults,
  kindOfEvent,
  DEFAULT_ADVANCES,
  loadEventAdvances,
  syncEventReminders,
  todoFormFromEvent,
  type EventFormKind,
} from '../screens/todo-form-model.ts';

const KINDS: readonly EventFormKind[] = ['todo', 'homework', 'exam', 'lab'];
const KIND_NAME: Record<EventFormKind, string> = { todo: '待办', homework: '作业', exam: '考试', lab: '实验' };
/** 与待办表单里最长的一项一致：提前 1 周 */
const MAX_ADVANCE = 7 * 24 * 60;
const MAX_PERIOD = MAX_PERIODS;

/** 写入前的完整字段，与待办表单的状态一一对应。 */
export interface EventDraftFields {
  kind: EventFormKind;
  title: string;
  date: string;
  /** 不用自定义时间时的时刻 */
  time: string;
  /** 起止都有才算自定义时间 */
  startTime: string | null;
  endTime: string | null;
  courseId: string | null;
  location: string | null;
  seatNo: string | null;
  note: string | null;
  countdown: boolean;
  manualDone: boolean;
  showInTimetable: boolean;
  /** 实验节次；实验与作业的按周重复 */
  periodStart: number | null;
  periodEnd: number | null;
  weeks: number[] | null;
  dayOfWeek: number | null;
  priority: EventPriority | null;
  /** 日程按日期重复，两项同时有或同时没有 */
  repeatFreq: RepeatFreq | null;
  repeatUntil: string | null;
}

/** 起止钟点：自定义时间优先，实验按节次取作息表；只有一个时刻的返回 null。 */
function clockOf(fields: EventDraftFields, slots: readonly PeriodSlot[]): PeriodClock | null {
  if (fields.startTime !== null && fields.endTime !== null) return { startTime: fields.startTime, endTime: fields.endTime };
  if (fields.kind !== 'lab' || fields.periodStart === null) return null;
  return periodClockOf(slots, fields.periodStart, fields.periodEnd ?? fields.periodStart);
}

/** 实验与作业给了周次才按周重复。 */
function repeats(fields: EventDraftFields): boolean {
  return (fields.kind === 'lab' || fields.kind === 'homework') && fields.weeks !== null && fields.weeks.length > 0;
}

/** 日程给了重复方式才按日期重复。 */
function repeatsByDate(fields: EventDraftFields): boolean {
  return fields.kind === 'todo' && fields.repeatFreq !== null && fields.repeatUntil !== null;
}

/** 表单字段 → events 列（snake_case），新建与修改共用。 */
export function eventColumnsOf(
  fields: EventDraftFields,
  semesterId: string,
  timeZone: string,
  slots: readonly PeriodSlot[] = [],
): Record<string, unknown> {
  const custom = fields.startTime !== null && fields.endTime !== null;
  const clock = clockOf(fields, slots);
  const startAt = dateWallClockToEpoch(fields.date, clock?.startTime ?? fields.time, timeZone);
  const endAt = clock === null ? null : dateWallClockToEpoch(fields.date, clock.endTime, timeZone);
  const isLab = fields.kind === 'lab';
  const isExam = fields.kind === 'exam';
  const linked = fields.courseId !== null;
  const repeat = repeats(fields);
  const byDate = repeatsByDate(fields);
  return {
    type: eventTypeFor(fields.kind, linked),
    title: fields.title,
    semester_id: semesterId,
    on_date: fields.date,
    start_at: startAt,
    end_at: endAt,
    due_at: !isLab && !isExam && (fields.kind === 'homework' || linked) ? (custom ? (endAt ?? startAt) : startAt) : null,
    subject: linked ? fields.courseId : null,
    location: isExam || isLab ? fields.location : null,
    seat_no: isExam ? fields.seatNo : null,
    note: fields.note,
    countdown: fields.countdown ? 1 : 0,
    manual_done: fields.manualDone ? 1 : 0,
    start_time: custom ? fields.startTime : null,
    end_time: custom ? fields.endTime : null,
    period_start: isLab ? fields.periodStart : null,
    period_end: isLab ? fields.periodEnd : null,
    weeks_mask: repeat ? weeksToMask(fields.weeks as number[]) : null,
    as_day_of_week: repeat ? fields.dayOfWeek : null,
    nature: isLab ? 'lab' : null,
    priority: fields.priority,
    repeat_freq: byDate ? fields.repeatFreq : null,
    repeat_until: byDate ? fields.repeatUntil : null,
    show_in_timetable: isLab || fields.showInTimetable ? 1 : 0,
  };
}

/** 列 → createEvent 的输入（camelCase）。 */
function createInputOf(columns: Record<string, unknown>, userId: string): CreateEventInput {
  return {
    userId,
    type: columns['type'] as EventRow['type'],
    title: columns['title'] as string,
    semesterId: columns['semester_id'] as string,
    onDate: columns['on_date'] as string,
    startAt: columns['start_at'] as number,
    endAt: columns['end_at'] as number | null,
    dueAt: columns['due_at'] as number | null,
    subject: columns['subject'] as string | null,
    location: columns['location'] as string | null,
    seatNo: columns['seat_no'] as string | null,
    note: columns['note'] as string | null,
    countdown: columns['countdown'] === 1,
    manualDone: columns['manual_done'] === 1,
    startTime: columns['start_time'] as string | null,
    endTime: columns['end_time'] as string | null,
    periodStart: columns['period_start'] as number | null,
    periodEnd: columns['period_end'] as number | null,
    weeksMask: columns['weeks_mask'] as number | null,
    asDayOfWeek: columns['as_day_of_week'] as number | null,
    nature: columns['nature'] as 'lab' | null,
    priority: columns['priority'] as number | null,
    repeatFreq: columns['repeat_freq'] as RepeatFreq | null,
    repeatUntil: columns['repeat_until'] as string | null,
    showInTimetable: columns['show_in_timetable'] === 1,
  };
}

const REPEATS = ['none', 'day', 'week', 'month'] as const;
const REPEAT_NAME: Record<RepeatFreq, string> = { day: '每天', week: '每周', month: '每月' };
const PRIORITY_NAME: Record<EventPriority, string> = { 1: '高', 2: '中', 3: '低' };

const FIELD_SCHEMA = {
  title: schema.string('标题'),
  date: schema.date('日期'),
  time: schema.time('时刻（作业为截止时刻），默认 09:00'),
  startTime: schema.time('开始时刻；与 endTime 一起给出时按起止时间显示，传空串取消'),
  endTime: schema.time('结束时刻'),
  courseId: schema.string('关联的课程 id；传空串取消关联'),
  location: schema.string('地点（考试与实验）；传空串清空'),
  seatNo: schema.string('考试座位号；传空串清空'),
  note: schema.string('备注；传空串清空'),
  countdown: schema.boolean('是否在倒计时卡片显示，作业与考试默认开'),
  manualDone: schema.boolean('是否需要手动标记完成，作业默认开'),
  showInTimetable: schema.boolean('是否显示在课表上，实验总是显示'),
  advanceMinutes: schema.integer('只提醒一次时提前多少分钟，-1 不提醒；新建默认 30', -1, MAX_ADVANCE),
  advances: schema.integers(`提醒多次时各次提前的分钟数，最多 ${REMINDER_LIMIT} 个；给出时不看 advanceMinutes`),
  periodStart: schema.integer('实验起始节', 1, MAX_PERIOD),
  periodEnd: schema.integer('实验结束节', 1, MAX_PERIOD),
  weeks: schema.integers('实验或作业按周重复的周次；不给只这一次，传空数组取消重复'),
  dayOfWeek: schema.integer('按周重复时的星期（1-7），默认取日期的星期', 1, 7),
  repeat: schema.enumOf('待办按日期重复：none 不重复 / day 每天 / week 每周 / month 每月；date 是首次日期', REPEATS),
  repeatUntil: schema.date('待办重复到哪一天（含），默认学期最后一天，最长两年'),
  priority: schema.integer('优先级：0 不标，1 高，2 中，3 低', 0, 3),
};

interface EventWrite {
  semester: SemesterRow;
  fields: EventDraftFields;
  /** undefined 不动提醒；空数组删除提醒 */
  advances: number[] | undefined;
  courseName: string | null;
  slots: readonly PeriodSlot[];
}

/** 修改前的样子：预览逐项对比，保存时沿用没改的列。 */
interface EventUpdate extends EventWrite {
  before: { row: EventRow; fields: EventDraftFields; advances: number[]; courseName: string | null };
}

async function courseNameOf(context: AiCoreContext, semester: SemesterRow, courseId: string | null): Promise<string | null> {
  if (courseId === null) return null;
  const course = (await listManagedCourses(context.storage, semester.id)).find((item) => item.id === courseId);
  if (course === undefined) throw new AiArgError(`学期「${semester.name}」里没有课程 ${courseId}`);
  return course.name;
}

/** 把模型给的字段叠到 base 上；只认传了的字段。 */
function overlay(base: EventDraftFields, args: AiArgs, semester: SemesterRow): EventDraftFields {
  const fields = { ...base };
  const kind = optEnum(args, 'kind', KINDS);
  if (kind !== undefined && kind !== base.kind) Object.assign(fields, kindDefaults(kind));
  const title = optString(args, 'title');
  if (title !== undefined) {
    if (title === '') throw new AiArgError('标题不能为空');
    fields.title = title;
  }
  fields.date = optDate(args, 'date') ?? fields.date;
  fields.time = optTime(args, 'time') ?? fields.time;
  const start = clearableString(args, 'startTime');
  const end = clearableString(args, 'endTime');
  if (start === null || end === null) {
    fields.startTime = null;
    fields.endTime = null;
  } else if (start !== undefined || end !== undefined) {
    fields.startTime = optTime(args, 'startTime') ?? fields.startTime;
    fields.endTime = optTime(args, 'endTime') ?? fields.endTime;
    if (fields.startTime === null || fields.endTime === null) throw new AiArgError('startTime 与 endTime 要一起给出');
  }
  if (fields.startTime !== null && fields.endTime !== null && fields.endTime <= fields.startTime) {
    throw new AiArgError('endTime 应晚于 startTime');
  }
  for (const key of ['courseId', 'location', 'seatNo', 'note'] as const) {
    const value = clearableString(args, key);
    if (value !== undefined) fields[key] = value;
  }
  fields.countdown = optBool(args, 'countdown') ?? fields.countdown;
  fields.manualDone = optBool(args, 'manualDone') ?? fields.manualDone;
  fields.showInTimetable = optBool(args, 'showInTimetable') ?? fields.showInTimetable;
  fields.periodStart = optInt(args, 'periodStart', 1, MAX_PERIOD) ?? fields.periodStart;
  fields.periodEnd = optInt(args, 'periodEnd', 1, MAX_PERIOD) ?? fields.periodEnd;
  const weeks = optInts(args, 'weeks', 1, semester.total_weeks);
  if (weeks !== undefined) fields.weeks = weeks.length === 0 ? null : weeks;
  const dayOfWeek = optInt(args, 'dayOfWeek', 1, 7);
  if (dayOfWeek !== undefined) fields.dayOfWeek = dayOfWeek;
  // 重复的作业没有单独的日期，只给日期等于改星期
  else if (fields.kind === 'homework' && optDate(args, 'date') !== undefined) fields.dayOfWeek = isoWeekday(fields.date);
  const priority = optInt(args, 'priority', 0, 3);
  if (priority !== undefined) fields.priority = priority === 0 ? null : (priority as EventPriority);
  const repeat = optEnum(args, 'repeat', REPEATS);
  if (repeat !== undefined) fields.repeatFreq = repeat === 'none' ? null : repeat;
  if (repeat !== undefined && repeat !== 'none' && fields.kind !== 'todo') {
    throw new AiArgError('repeat 只用于待办，作业与实验用 weeks');
  }
  if (fields.repeatFreq === null) fields.repeatUntil = null;
  else fields.repeatUntil = optDate(args, 'repeatUntil') ?? fields.repeatUntil ?? defaultRepeatUntil(fields.date, semester);
  if (repeatsByDate(fields) && fields.repeatUntil !== null) {
    if (fields.repeatUntil < fields.date) throw new AiArgError('repeatUntil 不能早于 date');
    if (fields.repeatUntil > addDays(fields.date, REPEAT_MAX_DAYS)) throw new AiArgError('repeatUntil 最多到首次日期后两年');
  }
  if (fields.kind === 'lab') {
    if (fields.periodStart === null) throw new AiArgError('实验要给出 periodStart');
    fields.periodEnd = Math.max(fields.periodStart, fields.periodEnd ?? fields.periodStart);
  }
  if (repeats(fields)) {
    if (fields.dayOfWeek === null) fields.dayOfWeek = isoWeekday(fields.date);
    // 重复的作业从第一个所选周次算起，与表单一致
    if (fields.kind === 'homework') {
      fields.date = firstRepeatDate(weeksToMask(fields.weeks ?? []), fields.dayOfWeek, semester) ?? fields.date;
    }
  }
  return fields;
}

function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

const WEEKDAY = (day: number | null): string => WEEKDAY_LABELS[(day ?? 1) - 1] ?? '';

/** 提醒参数：没给返回 undefined，-1 与空数组都是不提醒。 */
function advancesOf(args: AiArgs): number[] | undefined {
  const several = optInts(args, 'advances', 0, MAX_ADVANCE);
  if (several !== undefined) {
    if (several.length > REMINDER_LIMIT) throw new AiArgError(`参数 advances 最多 ${REMINDER_LIMIT} 个`);
    return several;
  }
  const single = optInt(args, 'advanceMinutes', -1, MAX_ADVANCE);
  if (single === undefined) return undefined;
  return single < 0 ? [] : [single];
}

function advanceText(advances: readonly number[]): string {
  if (advances.length === 0) return '不提醒';
  return advances.map((minutes) => (minutes === 0 ? '准时提醒' : `提前 ${minutes} 分钟提醒`)).join('、');
}

function whenText(fields: EventDraftFields, slots: readonly PeriodSlot[]): string {
  const clock = clockOf(fields, slots);
  if (clock !== null) return `${clock.startTime}-${clock.endTime}`;
  return fields.time;
}

function repeatText(fields: EventDraftFields): string {
  if (!repeatsByDate(fields) || fields.repeatFreq === null) return '不重复';
  return `${REPEAT_NAME[fields.repeatFreq]}重复到 ${fields.repeatUntil}`;
}

/** 新建预览：把要写入的内容都列出来，开关只列与类型默认不同的。 */
function describe(write: EventWrite): string {
  const { fields } = write;
  const defaults = kindDefaults(fields.kind);
  const isLab = fields.kind === 'lab';
  const isExam = fields.kind === 'exam';
  const parts = [`${KIND_NAME[fields.kind]}「${fields.title}」${fields.date} ${whenText(fields, write.slots)}`];
  if (isLab) {
    parts.push(`第 ${fields.periodStart}-${fields.periodEnd} 节`);
  }
  if (repeats(fields)) parts.push(`${describeWeeks(weeksToMask(fields.weeks ?? []))} ${WEEKDAY(fields.dayOfWeek)}重复`);
  if (repeatsByDate(fields)) parts.push(repeatText(fields));
  if (fields.priority !== null) parts.push(`优先级${PRIORITY_NAME[fields.priority]}`);
  if (fields.location !== null && (isExam || isLab)) parts.push(fields.location);
  if (fields.seatNo !== null && isExam) parts.push(`座位号 ${fields.seatNo}`);
  if (write.courseName !== null) parts.push(`关联「${write.courseName}」`);
  if (fields.note !== null) parts.push(`备注「${fields.note}」`);
  if (fields.countdown !== defaults.countdown) parts.push(fields.countdown ? '显示倒计时' : '不显示倒计时');
  if (fields.manualDone !== defaults.manualDone) parts.push(fields.manualDone ? '手动标记完成' : '到时间自动完成');
  if (fields.showInTimetable && !isLab) parts.push('显示在课表上');
  if (write.advances !== undefined) parts.push(advanceText(write.advances));
  return parts.join('，');
}

/** 修改预览的一行行：字段名 → 写入后实际生效的值；不适用于该类型的字段为「无」。 */
function effectiveValues(
  fields: EventDraftFields,
  courseName: string | null,
  advances: readonly number[],
  slots: readonly PeriodSlot[],
): ReadonlyArray<readonly [string, string]> {
  const isLab = fields.kind === 'lab';
  const isExam = fields.kind === 'exam';
  const text = (value: string | null): string => (value === null || value === '' ? '无' : value);
  const flag = (value: boolean): string => (value ? '开' : '关');
  return [
    ['类型', KIND_NAME[fields.kind]],
    ['标题', fields.title],
    ['日期', fields.date],
    ['时间', whenText(fields, slots)],
    ['节次', isLab ? `第 ${fields.periodStart}-${fields.periodEnd} 节` : '无'],
    ['重复', repeats(fields) ? `${describeWeeks(weeksToMask(fields.weeks ?? []))} ${WEEKDAY(fields.dayOfWeek)}` : repeatText(fields)],
    ['优先级', fields.priority === null ? '无' : PRIORITY_NAME[fields.priority]],
    ['关联课程', text(courseName)],
    ['地点', text(isExam || isLab ? fields.location : null)],
    ['座位号', text(isExam ? fields.seatNo : null)],
    ['备注', text(fields.note)],
    ['倒计时', flag(fields.countdown)],
    ['手动标记完成', flag(fields.manualDone)],
    ['显示在课表上', flag(isLab || fields.showInTimetable)],
    ['提醒', advanceText(advances)],
  ];
}

/** 修改预览：逐项列出「原值 → 新值」，没变的不列。 */
function describeUpdate(write: EventUpdate): string {
  const { before } = write;
  const old = effectiveValues(before.fields, before.courseName, before.advances, write.slots);
  const next = effectiveValues(write.fields, write.courseName, write.advances ?? before.advances, write.slots);
  const changes = next.flatMap(([name, value], index) => {
    const previous = old[index]?.[1] ?? '';
    return previous === value ? [] : [`${name} ${previous} → ${value}`];
  });
  const head = `修改${KIND_NAME[before.fields.kind]}「${before.fields.title}」`;
  return changes.length === 0 ? `${head}：没有改动` : `${head}：${changes.join('；')}`;
}

export const createEventAction = defineAction<AiCoreContext, EventWrite>({
  name: 'create_event',
  description: '新建待办、作业、考试或实验；默认放在当前学期',
  parameters: objectSchema(
    {
      kind: schema.enumOf('类型：todo 待办 / homework 作业 / exam 考试 / lab 实验', KINDS),
      semesterId: schema.string('学期 id，默认当前学期'),
      ...FIELD_SCHEMA,
    },
    ['kind', 'title', 'date'],
  ),
  risk: 'write',
  async parse(args, context) {
    const semester = await semesterOf(context, args);
    const kind = reqEnum(args, 'kind', KINDS);
    const base: EventDraftFields = {
      ...kindDefaults(kind),
      title: reqString(args, 'title'),
      date: reqDate(args, 'date'),
      time: '09:00',
      startTime: null,
      endTime: null,
      courseId: null,
      location: null,
      seatNo: null,
      note: null,
      showInTimetable: kind === 'lab',
      periodStart: null,
      periodEnd: null,
      weeks: null,
      dayOfWeek: null,
      priority: null,
      repeatFreq: null,
      repeatUntil: null,
    };
    const fields = overlay(base, args, semester);
    const courseName = await courseNameOf(context, semester, fields.courseId);
    const advances = advancesOf(args) ?? [...DEFAULT_ADVANCES];
    return { semester, fields, advances, courseName, slots: await listTimeSlots(context.storage, semester.id) };
  },
  preview: (write) => `新建${describe(write)}`,
  async run(write, context) {
    const columns = eventColumnsOf(write.fields, write.semester.id, context.timeZone, write.slots);
    await createEventWithReminder(context.storage, createInputOf(columns, context.userId), write.advances ?? DEFAULT_ADVANCES);
    return `已新建${KIND_NAME[write.fields.kind]}「${write.fields.title}」`;
  },
});

async function entryRow(context: AiCoreContext, id: string): Promise<EventRow> {
  const row = await context.storage.collection<EventRow>('events').get(id);
  if (row === undefined || row.deleted_at !== null || row.user_id !== context.userId) throw new AiArgError(`找不到日程 ${id}`);
  if (!(AI_ENTRY_TYPES as readonly string[]).includes(row.type)) throw new AiArgError(`${id} 不是日程条目`);
  return row;
}

export const updateEventAction = defineAction<AiCoreContext, EventUpdate>({
  name: 'update_event',
  description: '修改一条待办、作业、考试或实验；只改传了的字段',
  parameters: objectSchema(
    {
      id: schema.string('日程 id'),
      kind: schema.enumOf('改成的类型', KINDS),
      ...FIELD_SCHEMA,
    },
    ['id'],
  ),
  risk: 'write',
  async parse(args, context) {
    const row = await entryRow(context, reqString(args, 'id'));
    const semester = await semesterOf(context, row.semester_id === null ? {} : { semesterId: row.semester_id });
    const form = todoFormFromEvent(row, { timeZone: context.timeZone, totalWeeks: semester.total_weeks, now: context.now() });
    const base: EventDraftFields = {
      kind: kindOfEvent(row),
      title: form.title,
      date: form.dueDate,
      time: form.dueTime,
      startTime: form.customTime ? form.startTime : null,
      endTime: form.customTime ? form.endTime : null,
      courseId: row.subject,
      location: row.location,
      seatNo: row.seat_no,
      note: row.note,
      countdown: form.countdown,
      manualDone: form.manualDone,
      showInTimetable: form.showInTimetable,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      weeks: row.weeks_mask === null ? null : form.labWeeks,
      dayOfWeek: row.as_day_of_week,
      priority: form.priority,
      repeatFreq: form.repeatFreq,
      repeatUntil: row.repeat_until ?? null,
    };
    const fields = overlay(base, args, semester);
    const courseName = await courseNameOf(context, semester, fields.courseId);
    // 原来关联的课程可能已删，只用来显示，查不到不报错
    const beforeCourse = (await listManagedCourses(context.storage, semester.id)).find((item) => item.id === base.courseId);
    return {
      semester,
      fields,
      advances: advancesOf(args),
      courseName,
      slots: await listTimeSlots(context.storage, semester.id),
      before: {
        row,
        fields: base,
        advances: await loadEventAdvances(context.storage, row.id),
        courseName: beforeCourse?.name ?? null,
      },
    };
  },
  preview: describeUpdate,
  async run(write, context) {
    const { row } = write.before;
    const columns = eventColumnsOf(write.fields, write.semester.id, context.timeZone, write.slots);
    // 非实验沿用原来的性质标签，与表单一致
    if (write.fields.kind !== 'lab') columns['nature'] = row.nature;
    await updateEvent(context.storage, row.id, columns);
    if (write.advances !== undefined) await syncEventReminders(context.storage, context.userId, row.id, write.advances);
    return `已修改「${write.fields.title}」`;
  },
});

export const AI_EVENT_ACTIONS: readonly AiAction<AiCoreContext>[] = [createEventAction, updateEventAction];
