import type { ExpandDayKind, ExpandTimeSlot, Occurrence } from './expand.ts';
import { applyQuietHours, type QuietHours } from './quiet-hours.ts';
import { expandEventDates } from './event-dates.ts';
import { expandRepeats, isDateRepeat, isDoneOn, isRepeating, repeatDateAt } from './event-repeats.ts';
import { DEFAULT_TIME_ZONE, dateWallClockToEpoch, formatDate, formatTime } from './time.ts';
import type { EventRow, ReminderRow, ReminderTargetType, SemesterRow } from './types.ts';

export interface ReminderOccurrence {
  reminderId: string;
  targetType: ReminderTargetType;
  targetId: string;
  source: 'schedule' | 'course' | 'event';
  title: string;
  detail: string;
  startsAt: number;
  triggerAt: number;
  advanceMinutes: number;
  sound: number;
  vibrate: number;
  dnd: number;
  snoozeMinutes: number | null;
}

export interface ReminderInput {
  occurrences: readonly Occurrence[];
  reminders: readonly ReminderRow[];
  events: readonly EventRow[];
  dayKinds?: readonly ExpandDayKind[];
  /** 学期起始与周数：给出后带周次位图的实验与作业逐周提醒，缺省只提醒 `on_date` 这一次 */
  semester?: Pick<SemesterRow, 'start_date' | 'total_weeks'>;
  /** 节次表：实验按起始节次的上课时间提醒 */
  timeSlots?: readonly Pick<ExpandTimeSlot, 'period_no' | 'start_time'>[];
  now: number;
  /**
   * 下界（不含）：只保留 `triggerAt > since` 的提醒，用于补上两次扫描之间到点的提醒。
   * 缺省时只保留 `triggerAt >= now`。
   */
  since?: number;
  horizonMs?: number;
  timeZone?: string;
  /** 勿扰时段：落在时段里的提醒顺延或跳过，`triggerAt` 是判定后的时刻 */
  quietHours?: QuietHours;
}

const DEFAULT_HORIZON_MS = 7 * 24 * 60 * 60 * 1000;

/** 可设置提醒的条目类型：表单为这些类型提供「提前提醒」。 */
const REMINDABLE_EVENT_TYPES: ReadonlySet<EventRow['type']> = new Set(['exam', 'temp', 'todo', 'homework', 'lab']);
const EVENT_DETAIL: Partial<Record<EventRow['type'], string>> = {
  exam: '考试',
  temp: '日程',
  todo: '待办',
  homework: '作业',
  lab: '实验',
};

function active(reminder: ReminderRow): boolean {
  return reminder.enabled === 1 && reminder.deleted_at === null;
}

type RuleLookup = (targetType: ReminderTargetType, targetId: string) => readonly ReminderRow[];

/** 按目标分组的生效提醒：课次多时不必每次扫一遍全部提醒。 */
function ruleLookup(reminders: readonly ReminderRow[]): RuleLookup {
  const byTarget = new Map<string, ReminderRow[]>();
  for (const row of reminders) {
    if (!active(row)) continue;
    const key = `${row.target_type}|${row.target_id}`;
    const rules = byTarget.get(key);
    if (rules === undefined) byTarget.set(key, [row]);
    else rules.push(row);
  }
  return (targetType, targetId) => byTarget.get(`${targetType}|${targetId}`) ?? [];
}

function holidayDates(dayKinds: readonly ExpandDayKind[]): Set<string> {
  const out = new Set<string>();
  for (const kind of dayKinds) {
    if (kind.type === 'holiday') out.add(kind.on_date);
  }
  return out;
}

function toOccurrence(
  reminder: ReminderRow,
  source: ReminderOccurrence['source'],
  targetId: string,
  title: string,
  detail: string,
  startsAt: number,
): ReminderOccurrence {
  return {
    reminderId: reminder.id,
    targetType: reminder.target_type,
    targetId,
    source,
    title,
    detail,
    startsAt,
    triggerAt: startsAt - reminder.advance_minutes * 60_000,
    advanceMinutes: reminder.advance_minutes,
    sound: reminder.sound,
    vibrate: reminder.vibrate,
    dnd: reminder.dnd,
    snoozeMinutes: reminder.snooze_minutes,
  };
}

/**
 * 条目的各次开始时刻。实验按「自定义时间 → 起始节次 → 存下的开始时刻」取钟点，再按周次逐次展开；
 * 重复的作业逐周展开，重复的日程逐日期展开；其余类型只有一次，作业/待办没有开始时刻时以截止时刻为准。
 */
export function eventAnchors(event: EventRow, input: Pick<ReminderInput, 'semester' | 'timeSlots'>, timeZone: string): number[] {
  const single = event.start_at ?? event.due_at;
  if (event.type === 'lab' && event.on_date !== null) {
    const clock =
      event.start_time ??
      input.timeSlots?.find((slot) => slot.period_no === event.period_start)?.start_time ??
      (event.start_at === null ? null : formatTime(event.start_at, timeZone));
    if (clock !== null) {
      return expandEventDates(event, input.semester).map((date) => dateWallClockToEpoch(date, clock, timeZone));
    }
  }
  if (isDateRepeat(event) || (isRepeating(event) && input.semester !== undefined)) {
    return expandRepeats([event], input.semester, timeZone).flatMap((row) => row.start_at ?? row.due_at ?? []);
  }
  return single === null ? [] : [single];
}

/** 计算窗口内需要触发的提醒。课表课次优先用排课级提醒，其次课程级；日程用事件级。 */
export function computeReminders(input: ReminderInput): ReminderOccurrence[] {
  const horizon = input.now + (input.horizonMs ?? DEFAULT_HORIZON_MS);
  const inWindow = (triggerAt: number): boolean =>
    (input.since === undefined ? triggerAt >= input.now : triggerAt > input.since) && triggerAt <= horizon;
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const out: ReminderOccurrence[] = [];
  /** 先过勿扰再看窗口：顺延后才到点的提醒也要排上 */
  const shift = (item: ReminderOccurrence): number | null =>
    input.quietHours === undefined
      ? item.triggerAt
      : applyQuietHours(item.triggerAt, item.startsAt, input.quietHours, timeZone);
  /** 开始前一天或更早就响的提醒带上日期时间，几次提醒看得出差别 */
  const withDate = (item: ReminderOccurrence): ReminderOccurrence => {
    const date = formatDate(item.startsAt, timeZone);
    if (formatDate(item.triggerAt, timeZone) === date) return item;
    const [, month, day] = date.split('-').map(Number);
    return { ...item, detail: `${month}月${day}日 ${formatTime(item.startsAt, timeZone)} · ${item.detail}` };
  };
  /** 同一次开始的多条提醒：提前量相同，或顺延到同一时刻的，只响提前量最小的一条 */
  const place = (rules: readonly ReminderRow[], make: (rule: ReminderRow) => ReminderOccurrence): void => {
    const byTrigger = new Map<number, ReminderOccurrence>();
    for (const rule of rules) {
      const item = make(rule);
      const triggerAt = shift(item);
      if (triggerAt === null || !inWindow(triggerAt)) continue;
      const placed = byTrigger.get(triggerAt);
      if (placed === undefined || item.advanceMinutes < placed.advanceMinutes) byTrigger.set(triggerAt, { ...item, triggerAt });
    }
    for (const item of byTrigger.values()) out.push(withDate(item));
  };

  const findRules = ruleLookup(input.reminders);
  for (const occurrence of input.occurrences) {
    if (occurrence.cancelled) continue;
    const own = findRules('schedule', occurrence.scheduleId);
    const source: ReminderOccurrence['source'] = own.length > 0 ? 'schedule' : 'course';
    const rules = own.length > 0 ? own : findRules('course', occurrence.courseId);
    const detail = [occurrence.room, `第 ${occurrence.periodStart} 节`]
      .filter((part) => part !== null && part.length > 0)
      .join(' · ');
    place(rules, (rule) =>
      toOccurrence(rule, source, occurrence.courseId, occurrence.courseName, detail, occurrence.startAt),
    );
  }

  const holidays = holidayDates(input.dayKinds ?? []);
  for (const event of input.events) {
    if (event.deleted_at !== null) continue;
    if (!REMINDABLE_EVENT_TYPES.has(event.type)) continue;
    const rules = findRules('event', event.id);
    if (rules.length === 0) continue;
    const detail = event.location ?? EVENT_DETAIL[event.type] ?? '日程';
    const anchors = eventAnchors(event, input, timeZone);
    for (const anchor of anchors) {
      const date =
        !isRepeating(event) && event.on_date !== null ? event.on_date : repeatDateAt(event, anchor, input.semester, timeZone);
      if (isRepeating(event) && isDoneOn(event, date, input.semester)) continue;
      place(
        rules.filter((rule) => rule.skip_holidays !== 1 || !holidays.has(date)),
        (rule) => toOccurrence(rule, 'event', event.id, event.title, detail, anchor),
      );
    }
  }

  return out.sort((left, right) =>
    left.triggerAt === right.triggerAt ? left.title.localeCompare(right.title) : left.triggerAt - right.triggerAt,
  );
}

export function nextReminder(
  items: readonly ReminderOccurrence[],
  now: number,
): ReminderOccurrence | undefined {
  return items.find((item) => item.triggerAt >= now);
}

/** 贪睡后的再次触发时刻；未设置贪睡返回 null。 */
export function snoozeUntil(item: ReminderOccurrence, now: number): number | null {
  if (item.snoozeMinutes === null) return null;
  return now + item.snoozeMinutes * 60_000;
}
