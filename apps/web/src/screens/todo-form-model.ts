import {
  addDays,
  createEvent,
  dayOfWeek,
  deleteEvent,
  formatDate,
  formatTime,
  maskToWeeks,
  MAX_WEEKS,
  REMINDER_LIMIT,
  REPEAT_MAX_DAYS,
  setReminders,
  saveEventSteps,
  uuidv7,
  weekStart,
  weekOfDate,
  plusMinutesText,
  type EventRow,
  type QuickAddResult,
  type EventPriority,
  type RepeatFreq,
  type ReminderRow,
  type SemesterRow,
  type StepInput,
  type Storage,
} from '@dawn-tick/core';
import { todoFormCopy } from '../copy/todo-form.ts';

export type EventFormKind = 'todo' | 'homework' | 'exam' | 'lab';

/** 表单里可直接点选的提前量，按开始前的远近排列。 */
export const ADVANCE_OPTIONS: ReadonlyArray<{ label: string; minutes: number }> = [
  { label: todoFormCopy.advance.same, minutes: 0 },
  { label: todoFormCopy.advance.half, minutes: 30 },
  { label: todoFormCopy.advance.day, minutes: 24 * 60 },
  { label: todoFormCopy.advance.three, minutes: 3 * 24 * 60 },
  { label: todoFormCopy.advance.week, minutes: 7 * 24 * 60 },
];

/** 新建条目默认提前 30 分钟提醒一次 */
export const DEFAULT_ADVANCES: readonly number[] = [30];

/** 表单类型 + 是否关联课程 → 写入的条目类型；新建与编辑共用，避免两处各算一遍。 */
export function eventTypeFor(kind: EventFormKind, linked: boolean): EventRow['type'] {
  if (kind === 'lab') return 'lab';
  if (kind === 'exam') return 'exam';
  if (kind === 'homework') return 'homework';
  return linked ? 'todo' : 'temp';
}

/** 可点选的提前量：已选的不在固定选项里时（助手或导入写入的）按远近插进来。 */
export function advanceChoices(selected: readonly number[]): ReadonlyArray<{ label: string; minutes: number }> {
  const extra = selected
    .filter((minutes) => !ADVANCE_OPTIONS.some((option) => option.minutes === minutes))
    .map((minutes) => ({ label: todoFormCopy.advanceCustom(minutes), minutes }));
  return [...ADVANCE_OPTIONS, ...extra].sort((left, right) => left.minutes - right.minutes);
}

/** 点一下选中，再点取消；已选满时不再增加。 */
export function toggleAdvance(selected: readonly number[], minutes: number): number[] {
  if (selected.includes(minutes)) return selected.filter((item) => item !== minutes);
  if (selected.length >= REMINDER_LIMIT) return [...selected];
  return [...selected, minutes].sort((left, right) => left - right);
}

async function eventReminders(storage: Storage, eventId: string): Promise<ReminderRow[]> {
  return (await storage.collection<ReminderRow>('reminders').getAll()).filter(
    (row) => row.deleted_at === null && row.target_type === 'event' && row.target_id === eventId,
  );
}

/** 条目当前生效的各次提醒的提前分钟，由近到远；没有提醒为空数组。 */
export async function loadEventAdvances(storage: Storage, eventId: string): Promise<number[]> {
  const rows = (await eventReminders(storage, eventId)).filter((row) => row.enabled === 1);
  return [...new Set(rows.map((row) => row.advance_minutes))].sort((left, right) => left - right);
}

/** 把条目的提醒改成所选的几次，空数组删除：编辑与新建共用。 */
export async function syncEventReminders(
  storage: Storage,
  userId: string,
  eventId: string,
  advances: readonly number[],
): Promise<void> {
  const current = (await eventReminders(storage, eventId))[0];
  await setReminders(storage, {
    userId,
    targetType: 'event',
    targetId: eventId,
    advances,
    // 这里只改提前量：跳过假日、响铃等沿用原提醒
    ...(current === undefined
      ? { skipHolidays: true }
      : {
          skipHolidays: current.skip_holidays === 1,
          sound: current.sound === 1,
          vibrate: current.vibrate === 1,
          dnd: current.dnd as 0 | 1 | 2,
          snoozeMinutes: current.snooze_minutes,
        }),
  });
}

/** 新建条目连同提醒：提醒写失败时撤掉刚建的条目，重试不会多出一条。返回条目 id。 */
export async function createEventWithReminder(
  storage: Storage,
  input: Parameters<typeof createEvent>[1],
  advances: readonly number[],
): Promise<string> {
  const id = String((await createEvent(storage, input))['id']);
  if (advances.length === 0) return id;
  try {
    await syncEventReminders(storage, input.userId, id, advances);
  } catch (cause: unknown) {
    // 撤销失败也只抛原来的错误：用户要看的是保存为什么没成
    await deleteEvent(storage, id).catch(() => undefined);
    throw cause;
  }
  return id;
}

/** 新步骤；id 在表单里就定下，保存失败后重试不会重复写入。 */
export function newStep(title = ''): StepInput {
  return { id: uuidv7(), title, done: false };
}

/** 给刚建的条目写步骤：写失败时撤掉条目，重试不会多出一条。 */
export async function addStepsOrUndo(
  storage: Storage,
  created: { id: string; userId: string; semesterId: string | null },
  steps: readonly StepInput[],
): Promise<void> {
  if (steps.length === 0) return;
  try {
    await saveEventSteps(storage, created, steps);
  } catch (cause: unknown) {
    await deleteEvent(storage, created.id).catch(() => undefined);
    throw cause;
  }
}

/** 不重复的作业可以拆步骤；改成别的类型或改成重复后，已有的步骤仍能查看和删除。 */
export function showsSteps(form: Pick<TodoFormState, 'kind' | 'steps' | 'labRepeat'>): boolean {
  return (form.kind === 'homework' && !form.labRepeat) || form.steps.length > 0;
}

/** 当前表单是否按周重复；只有实验与作业可以重复。 */
export function repeatsWeekly(form: Pick<TodoFormState, 'kind' | 'labRepeat'>): boolean {
  return form.labRepeat && (form.kind === 'lab' || form.kind === 'homework');
}

/** 开关每周重复：作业打开时按已填的日期定星期，周次从那一周到学期末。 */
export function repeatPatch(
  form: Pick<TodoFormState, 'kind' | 'dueDate'>,
  repeat: boolean,
  semester: Pick<SemesterRow, 'start_date' | 'total_weeks'> | null,
): Partial<TodoFormState> {
  if (!repeat || form.kind !== 'homework' || form.dueDate === '') return { labRepeat: repeat };
  const labWeekday = dayOfWeek(form.dueDate);
  if (semester === null) return { labRepeat: true, labWeekday };
  const first = Math.min(semester.total_weeks, Math.max(1, weekOfDate(form.dueDate, semester.start_date)));
  return { labRepeat: true, labWeekday, labWeeks: allWeeks(semester.total_weeks).filter((week) => week >= first) };
}

/** 按日期重复的默认截止：学期最后一天；学期已结束时从首次起算 90 天。 */
export function defaultRepeatUntil(
  date: string,
  semester: Pick<SemesterRow, 'start_date' | 'total_weeks'> | null,
): string {
  const last = semester === null ? '' : addDays(weekStart(semester.start_date), semester.total_weeks * 7 - 1);
  return last >= date ? last : addDays(date, 90);
}

/** 日程按日期重复的设置，写库用；其他类型与不重复时两列都为空。 */
export function repeatRuleOf(
  form: Pick<TodoFormState, 'kind' | 'repeatFreq' | 'repeatUntil'>,
): { repeatFreq: RepeatFreq | null; repeatUntil: string | null } {
  const on = form.kind === 'todo' && form.repeatFreq !== null;
  return { repeatFreq: on ? form.repeatFreq : null, repeatUntil: on ? form.repeatUntil : null };
}

/** 重复的截止日期有没有问题：没填、早于首次，或超过两年。 */
export function repeatUntilProblem(
  form: Pick<TodoFormState, 'kind' | 'repeatFreq' | 'repeatUntil' | 'dueDate'>,
): keyof typeof todoFormCopy.repeatUntilProblem | null {
  if (repeatRuleOf(form).repeatFreq === null) return null;
  if (form.dueDate === '' || form.repeatUntil === '') return 'missing';
  if (form.repeatUntil < form.dueDate) return 'early';
  return form.repeatUntil > addDays(form.dueDate, REPEAT_MAX_DAYS) ? 'late' : null;
}

function priorityOf(value: number | null | undefined): EventPriority | null {
  return value === 1 || value === 2 || value === 3 ? value : null;
}

/** 待办表单的全部输入。 */
export interface TodoFormState {
  kind: EventFormKind;
  title: string;
  courseId: string;
  dueDate: string;
  dueTime: string;
  /** 各次提醒的提前分钟，空为不提醒 */
  advances: number[];
  /** 编辑时正在读原提醒：读完前不能点选，免得盖掉原来的几次 */
  advanceLoading: boolean;
  /** 用户改过提前量：编辑时没改就不动原提醒 */
  advanceTouched: boolean;
  location: string;
  seatNo: string;
  note: string;
  steps: StepInput[];
  priority: EventPriority | null;
  countdown: boolean;
  manualDone: boolean;
  /** 日程按日期重复的方式，null 不重复；换成其他类型时不生效 */
  repeatFreq: RepeatFreq | null;
  repeatUntil: string;
  // 实验与作业：只这一次 / 每周重复
  labRepeat: boolean;
  labWeekday: number;
  labPeriodStart: string;
  labPeriodEnd: string;
  labWeeks: number[];
  // 自定义时间：不按节次，直接给开始与结束时间
  customTime: boolean;
  startTime: string;
  endTime: string;
  /** 显示在课表上：实验默认开，日程/作业/考试默认关 */
  showInTimetable: boolean;
}

const allWeeks = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1);

/** 新实验默认勾选的周数 */
const DEFAULT_LAB_WEEKS = 16;

/** 默认周次：前 16 周，学期更短时到学期末。 */
function defaultLabWeeks(totalWeeks: number | null): number[] {
  return allWeeks(Math.min(DEFAULT_LAB_WEEKS, totalWeeks ?? DEFAULT_LAB_WEEKS));
}

/** 周次限制在学期内；不知道总周数时不裁。 */
export function clampWeeks(weeks: readonly number[], totalWeeks: number | null): number[] {
  return weeks.filter((week) => week >= 1 && (totalWeeks === null || week <= totalWeeks));
}

/** 某类型的开关默认值：作业与考试默认开倒计时，作业默认手动确认完成。 */
export function kindDefaults(kind: EventFormKind): Pick<TodoFormState, 'kind' | 'countdown' | 'manualDone'> {
  return { kind, countdown: kind === 'homework' || kind === 'exam', manualDone: kind === 'homework' };
}

export function blankTodoForm(kind: EventFormKind, today: string, totalWeeks: number | null = null): TodoFormState {
  return {
    ...kindDefaults(kind),
    title: '',
    courseId: '',
    dueDate: today,
    dueTime: '09:00',
    advances: [...DEFAULT_ADVANCES],
    advanceLoading: false,
    advanceTouched: false,
    location: '',
    seatNo: '',
    note: '',
    steps: [],
    priority: null,
    repeatFreq: null,
    repeatUntil: '',
    labRepeat: false,
    labWeekday: 1,
    labPeriodStart: '1',
    labPeriodEnd: '2',
    labWeeks: defaultLabWeeks(totalWeeks),
    customTime: false,
    startTime: '19:00',
    endTime: '21:00',
    showInTimetable: kind === 'lab',
  };
}

/** 新建打开时重置的字段：类型、开关、时刻与提前量回到默认，已填的标题等保留。 */
export function todoFormForCreate(kind: EventFormKind): Partial<TodoFormState> {
  return {
    ...kindDefaults(kind),
    priority: null,
    repeatFreq: null,
    repeatUntil: '',
    dueTime: '09:00',
    advances: [...DEFAULT_ADVANCES],
    advanceLoading: false,
    advanceTouched: false,
    customTime: false,
    showInTimetable: kind === 'lab',
  };
}

/**
 * 打开新建时的表单：刚编辑过别的条目时从空白开始；取消掉的新建草稿保留标题、日期等，
 * 日期还停在当时的默认值（跨天后的旧「今天」）时换成今天，周次裁到学期内。
 */
export function todoFormOnCreate(
  previous: TodoFormState,
  context: {
    kind: EventFormKind;
    today: string;
    defaultDate: string;
    afterEdit: boolean;
    totalWeeks: number | null;
    /** 从课程详情新建时预选的课程 */
    courseId?: string | null;
  },
): TodoFormState {
  const { kind, today, totalWeeks } = context;
  const linked = context.courseId === undefined || context.courseId === null ? {} : { courseId: context.courseId };
  if (context.afterEdit) return { ...blankTodoForm(kind, today, totalWeeks), ...linked };
  return {
    ...previous,
    ...todoFormForCreate(kind),
    dueDate: previous.dueDate === context.defaultDate ? today : previous.dueDate,
    ...(previous.kind === 'homework'
      ? { labWeekday: 1, labWeeks: defaultLabWeeks(totalWeeks) }
      : { labWeeks: clampWeeks(previous.labWeeks, totalWeeks) }),
    steps: kind === 'homework' ? previous.steps : [],
    // 重复设置只在连续新建实验时沿用
    labRepeat: kind === 'lab' && previous.kind === 'lab' && previous.labRepeat,
    ...linked,
  };
}

/** 分享文字当标题时的长度上限；超出的部分在备注里 */
const SHARED_TITLE_MAX = 60;

/** 从其他应用分享来的文字：第一行作标题，全文留在备注里（只有一行且放得下时不重复）。 */
export function sharedTextFields(text: string): Pick<TodoFormState, 'title' | 'note'> {
  const trimmed = text.trim();
  const first = (trimmed.split(/\r?\n/, 1)[0] ?? '').trim();
  const title = [...first].slice(0, SHARED_TITLE_MAX).join('');
  return { title, note: title === trimmed ? '' : trimmed };
}

/** 实验只写了开始时刻时，按一次两节课的长度补结束 */
const LAB_MINUTES = 90;

/** 一句话识别的结果 → 表单改动；没提到的字段保持原样，类型没写明时沿用当前类型。 */
export function quickAddPatch(form: TodoFormState, result: QuickAddResult): Partial<TodoFormState> {
  const kind = result.kind ?? form.kind;
  const { startTime, endTime, periodStart, periodEnd, location } = result;
  const patch: Partial<TodoFormState> = {
    title: result.title,
    ...(kind === form.kind ? {} : { ...kindDefaults(kind), showInTimetable: kind === 'lab', labRepeat: false }),
    ...(result.date === null ? {} : { dueDate: result.date }),
    ...(result.courseId === null ? {} : { courseId: result.courseId }),
    ...(result.advance === null ? {} : { advances: [result.advance], advanceTouched: true }),
  };
  if (location !== null) {
    if (kind === 'exam' || kind === 'lab') patch.location = location;
    else {
      const line = todoFormCopy.locationNote(location);
      if (!form.note.split('\n').includes(line)) patch.note = form.note === '' ? line : `${line}\n${form.note}`;
    }
  }
  if (startTime === null) return patch;
  if (kind === 'lab' && periodStart !== null) {
    return { ...patch, customTime: false, labPeriodStart: String(periodStart), labPeriodEnd: String(periodEnd ?? periodStart) };
  }
  // 临近零点的实验到当天结束为止
  const labEnd = plusMinutesText(startTime, LAB_MINUTES);
  const end = endTime ?? (kind === 'lab' ? (labEnd > startTime ? labEnd : '23:59') : null);
  return end === null || end <= startTime
    ? { ...patch, customTime: false, dueTime: startTime }
    : { ...patch, customTime: true, dueTime: startTime, startTime, endTime: end };
}

export function kindOfEvent(row: EventRow): EventFormKind {
  return row.type === 'exam' ? 'exam' : row.type === 'lab' ? 'lab' : row.type === 'homework' ? 'homework' : 'todo';
}

/**
 * 编辑时按该条回填全部字段。提醒先给空，真实值由调用方异步读提醒后补上。
 * 时刻回填原值：否则只改标题保存也会把时间写成默认的 09:00。
 */
export function todoFormFromEvent(
  row: EventRow,
  context: { timeZone: string; totalWeeks: number | null; now: number; steps?: readonly EventRow[] },
): TodoFormState {
  const anchor = row.start_at ?? row.due_at;
  return {
    kind: kindOfEvent(row),
    countdown: row.countdown === 1,
    manualDone: row.manual_done === 1,
    title: row.title,
    courseId: row.subject ?? '',
    dueDate: row.on_date ?? formatDate(anchor ?? context.now, context.timeZone),
    dueTime: anchor === null ? '09:00' : formatTime(anchor, context.timeZone),
    advances: [],
    advanceLoading: true,
    advanceTouched: false,
    location: row.location ?? '',
    seatNo: row.seat_no ?? '',
    note: row.note ?? '',
    steps: (context.steps ?? []).map((step) => ({ id: step.id, title: step.title, done: step.done === 1 })),
    customTime: row.start_time !== null && row.end_time !== null,
    startTime: row.start_time ?? '19:00',
    endTime: row.end_time ?? '21:00',
    priority: priorityOf(row.priority),
    repeatFreq: row.repeat_freq ?? null,
    repeatUntil: row.repeat_until ?? '',
    labWeekday: row.as_day_of_week ?? 1,
    labRepeat: row.weeks_mask !== null,
    labWeeks:
      row.weeks_mask === null ? defaultLabWeeks(context.totalWeeks) : maskToWeeks(row.weeks_mask, context.totalWeeks ?? MAX_WEEKS),
    labPeriodStart: String(row.period_start ?? 1),
    labPeriodEnd: String(row.period_end ?? row.period_start ?? 2),
    showInTimetable: row.show_in_timetable === 1,
  };
}
