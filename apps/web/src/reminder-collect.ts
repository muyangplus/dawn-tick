import {
  REMINDER_ADVANCE_MAX,
  addDays,
  buildNightlyPreview,
  computeReminders,
  dateWallClockToEpoch,
  formatDate,
  isDoneOn,
  repeatDateAt,
  loadReminderData,
  type QuietHours,
  type ReminderData,
  type ReminderOccurrence,
  type ReminderRow,
  type Storage,
} from '@dawn-tick/core';
import { reminderKindOf, type ReminderKind } from './lib/reminder-actions.ts';

/** 全局课前提醒默认值。 */
export interface ClassReminderDefaults {
  enabled: boolean;
  minutes: number;
  /** 勿扰时段：课程与日程提醒都按它顺延或跳过 */
  quietHours?: QuietHours;
  /** 每晚预告明天安排的时间（HH:MM）；不给就不发 */
  nightlyPreviewTime?: string;
  /** 预告通知上「设闹钟」比第一节课提前几分钟；不给就没有这个按钮 */
  nightlyAlarmMinutes?: number;
}

/** 一次可投递的提醒：通知 id 稳定，动作触发后靠 key 找回条目。 */
export interface DeliveryItem {
  key: string;
  notificationId: number;
  kind: ReminderKind;
  targetId: string;
  title: string;
  detail: string;
  triggerAt: number;
  startsAt: number;
  /** 每晚预告没有对应的条目，为 null */
  occurrence: ReminderOccurrence | null;
  /** 每晚预告可设的系统闹钟时刻 */
  alarmAt?: number;
}

/** 贪睡队列（非 Android 平台由页面循环再次投递）。 */
export interface SnoozedDelivery {
  key: string;
  notificationId: number;
  kind: ReminderKind;
  targetId: string;
  title: string;
  detail: string;
  triggerAt: number;
}

const DAY_MS = 24 * 60 * 60_000;
/** 触发时刻的前瞻窗口：安卓一次排完，超过一周没打开应用也不漏 */
const LOOKAHEAD_DAYS = 14;
/** 课次要多展开最长提前量，否则提前几天的提醒在课次进入窗口时已经过点 */
const OCCURRENCE_DAYS = LOOKAHEAD_DAYS + Math.ceil(REMINDER_ADVANCE_MAX / (24 * 60));

/** 库没写过时扫描复用已读出的数据；网页版另一个标签页的改动最迟这么久后生效 */
const REUSE_MAX_AGE_MS = 5 * 60_000;

export function hashKey(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) % 2_000_000_000;
  }
  return hash;
}

/** 未单独设置提醒的课程按全局默认提醒；有任意一条提醒记录（即使已关闭）就不再套用默认。 */
function withGlobalDefaults(
  rows: readonly ReminderRow[],
  defaults: ClassReminderDefaults,
  courseIds: Set<string>,
): ReminderRow[] {
  if (!defaults.enabled) return [...rows];
  const decided = new Set(rows.map((row) => row.target_id));
  const now = Date.now();
  const synthetic: ReminderRow[] = [];
  for (const courseId of courseIds) {
    if (decided.has(courseId)) continue;
    synthetic.push({
      id: `global-${courseId}`,
      user_id: 'u1',
      target_type: 'course',
      target_id: courseId,
      advance_minutes: defaults.minutes,
      enabled: 1,
      skip_holidays: 1,
      sound: 1,
      vibrate: 1,
      dnd: 0,
      snooze_minutes: null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      rev: 0,
      dirty: 0,
    });
  }
  return [...rows, ...synthetic];
}

function deliveryOf(occurrence: ReminderOccurrence, eventTypes: Map<string, string>): DeliveryItem {
  const key = `${occurrence.reminderId}-${occurrence.startsAt}`;
  return {
    key,
    notificationId: hashKey(key),
    kind: reminderKindOf(occurrence.source, eventTypes.get(occurrence.targetId) ?? null),
    targetId: occurrence.targetId,
    title: occurrence.title,
    detail: occurrence.detail,
    triggerAt: occurrence.triggerAt,
    startsAt: occurrence.startsAt,
    occurrence,
  };
}

/** 按第一节课推出的闹钟时刻。系统闹钟只认几点几分，发预告后 24 小时以外的设不了。 */
function alarmTime(firstLessonAt: number | null, minutes: number | undefined, sentAt: number): number | null {
  if (firstLessonAt === null || minutes === undefined) return null;
  const at = firstLessonAt - minutes * 60_000;
  return at > sentAt && at < sentAt + DAY_MS ? at : null;
}

/**
 * 前瞻窗口里各晚的预告。时间由用户指定，不受勿扰时段影响；第二天没有安排、也没有逾期作业的不发。
 * key 带上内容：课表变了就是另一条，安卓对账时撤掉旧的、排上新的。
 */
function nightlyPreviews(
  data: ReminderData,
  time: string,
  alarmMinutes: number | undefined,
  timeZone: string,
  window: { today: string; from: number; to: number },
): DeliveryItem[] {
  const items: DeliveryItem[] = [];
  // 从昨天算起：预告设在临近零点时，过了零点也能补投
  for (let offset = -1; offset <= LOOKAHEAD_DAYS; offset += 1) {
    const evening = addDays(window.today, offset);
    const triggerAt = dateWallClockToEpoch(evening, time, timeZone);
    if (triggerAt < window.from || triggerAt > window.to) continue;
    const date = addDays(evening, 1);
    const preview = buildNightlyPreview({ ...data, date, timeZone, sentAt: triggerAt });
    if (preview === null) continue;
    const alarmAt = alarmTime(preview.firstLessonAt, alarmMinutes, triggerAt);
    const key = `nightly-${date}-${hashKey(`${preview.title}\n${preview.body}\n${alarmAt ?? ''}`)}`;
    items.push({
      key,
      notificationId: hashKey(key),
      kind: 'preview',
      targetId: '',
      title: preview.title,
      detail: preview.body,
      triggerAt,
      startsAt: triggerAt,
      occurrence: null,
      ...(alarmAt === null ? {} : { alarmAt }),
    });
  }
  return items;
}

/** 扫描未来 14 天要投递的提醒；已完成的条目直接过滤掉，重复条目按周判断。 */
export async function collect(
  storage: Storage,
  semesterId: string,
  timeZone: string,
  defaults: ClassReminderDefaults,
  window: { now?: number; since?: number } = {},
): Promise<DeliveryItem[]> {
  const now = window.now ?? Date.now();
  const today = formatDate(now, timeZone);
  const data = await loadReminderData(storage, semesterId, today, addDays(today, OCCURRENCE_DAYS), {
    maxAgeMs: REUSE_MAX_AGE_MS,
  });
  if (data === undefined) return [];
  const courseIds = new Set(data.occurrences.map((item) => item.courseId));
  const events = new Map(data.events.map((event) => [event.id, event]));
  const eventTypes = new Map(data.events.map((event) => [event.id, event.type]));
  const horizonMs = LOOKAHEAD_DAYS * 24 * 60 * 60 * 1000;
  const reminders = computeReminders({
    occurrences: data.occurrences,
    reminders: withGlobalDefaults(data.reminders, defaults, courseIds),
    events: data.events,
    dayKinds: data.dayKinds,
    semester: data.semester,
    timeSlots: data.timeSlots,
    timeZone: data.timeZone,
    now,
    ...(defaults.quietHours === undefined ? {} : { quietHours: defaults.quietHours }),
    ...(window.since === undefined ? {} : { since: window.since }),
    horizonMs,
  })
    .filter((item) => {
      // 完成状态在库里，重启后仍不再提醒
      if (item.source !== 'event') return true;
      const event = events.get(item.targetId);
      return event === undefined || !isDoneOn(event, repeatDateAt(event, item.startsAt, data.semester, data.timeZone), data.semester);
    })
    .map((item) => deliveryOf(item, eventTypes));
  if (defaults.nightlyPreviewTime === undefined) return reminders;
  const previews = nightlyPreviews(data, defaults.nightlyPreviewTime, defaults.nightlyAlarmMinutes, data.timeZone, {
    today,
    // 下界与提醒一致：补投时不含上一轮扫描的时刻
    from: window.since === undefined ? now : window.since + 1,
    to: now + horizonMs,
  });
  return [...reminders, ...previews].sort((left, right) => left.triggerAt - right.triggerAt);
}
