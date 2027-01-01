import { expandEventDates } from './event-dates.ts';
import { expandRepeats, isDoneOn, isRepeating } from './event-repeats.ts';
import type { Occurrence } from './expand.ts';
import { eventAnchors, type ReminderInput } from './reminders.ts';
import { DEFAULT_TIME_ZONE, WEEKDAY_LABELS, dateWallClockToEpoch, dayOfWeek, formatDate, formatTime } from './time.ts';
import type { EventRow } from './types.ts';

export interface NightlyPreviewInput extends Pick<ReminderInput, 'semester' | 'timeSlots' | 'timeZone' | 'dayKinds'> {
  /** 预告的是哪一天（YYYY-MM-DD） */
  date: string;
  /** 预告发出的时刻；给了才列出此刻已逾期的作业 */
  sentAt?: number;
  occurrences: readonly Occurrence[];
  events: readonly EventRow[];
}

export interface NightlyPreview {
  title: string;
  body: string;
  /** 当天第一节课的开始时刻；没有课为 null */
  firstLessonAt: number | null;
}

/** 每类最多列出几项，其余只计数 */
const LISTED = 3;

interface DayEvent {
  /** 只有日期、没有时刻的条目为 null，排在最前 */
  at: number | null;
  event: EventRow;
}

/** 已展开的作业：一次扫描要算十几晚的预告，同一行只展开一次；行改动后是新对象，自然失效。 */
const expandedHomework = new WeakMap<EventRow, { key: string; rows: readonly EventRow[] }>();

/** 作业的各次，每周重复的逐周一行；没有学期时原样返回。 */
function homeworkRows(event: EventRow, input: NightlyPreviewInput, timeZone: string): readonly EventRow[] {
  const { semester } = input;
  if (semester === undefined || !isRepeating(event)) return [event];
  const key = `${semester.start_date}|${semester.total_weeks}|${timeZone}`;
  const cached = expandedHomework.get(event);
  if (cached?.key === key) return cached.rows;
  const rows = expandRepeats([event], semester, timeZone);
  expandedHomework.set(event, { key, rows });
  return rows;
}

/** 作业的各次截止时刻。 */
function dueTimes(event: EventRow, input: NightlyPreviewInput, timeZone: string): number[] {
  return homeworkRows(event, input, timeZone).flatMap((row) => row.due_at ?? []);
}

/** 该类型当天的未完成条目，按时刻排序。作业看截止时刻，其余看开始时刻；放假当天没有实验。 */
function dayEvents(input: NightlyPreviewInput, type: EventRow['type'], timeZone: string): DayEvent[] {
  const out: DayEvent[] = [];
  if (type === 'lab' && input.dayKinds?.some((day) => day.type === 'holiday' && day.on_date === input.date) === true) return out;
  for (const event of input.events) {
    if (event.deleted_at !== null || event.type !== type || isDoneOn(event, input.date, input.semester)) continue;
    const due = type === 'homework' ? dueTimes(event, input, timeZone) : [];
    const anchors = due.length > 0 ? due : eventAnchors(event, input, timeZone);
    if (anchors.length === 0 && expandEventDates(event, input.semester).includes(input.date)) out.push({ at: null, event });
    for (const at of anchors) if (formatDate(at, timeZone) === input.date) out.push({ at, event });
  }
  return out.sort((left, right) => (left.at ?? 0) - (right.at ?? 0));
}

/** 「12月20日」 */
function monthDay(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}月${day}日`;
}

/** 到 `sentAt` 为止没完成的逾期作业，最近截止的在前；重复作业每周算一项，只有日期的过完当天才算。不需要手动确认的到点即视为完成，不算逾期。 */
function overdueLine(input: NightlyPreviewInput, sentAt: number, timeZone: string): string | null {
  const today = formatDate(sentAt, timeZone);
  const homework = input.events.filter((event) => event.deleted_at === null && event.type === 'homework');
  const items = homework
    .flatMap((event) => homeworkRows(event, input, timeZone))
    .flatMap((row) => {
      const at = row.due_at ?? row.end_at ?? row.start_at;
      const date = at === null ? row.on_date : formatDate(at, timeZone);
      const autoDone = at !== null && row.manual_done !== 1;
      if (row.done === 1 || autoDone || date === null || (at === null ? date >= today : at > sentAt)) return [];
      return [{ title: row.title, date, order: at ?? dateWallClockToEpoch(date, '23:59', timeZone) }];
    })
    .sort((left, right) => right.order - left.order);
  if (items.length === 0) return null;
  const listed = items.slice(0, LISTED).map((item) => `${monthDay(item.date)} ${item.title}`);
  return `逾期作业 ${items.length} 项：${listed.join('、')}${items.length > LISTED ? ' 等' : ''}`;
}

/** 「考试 2 场：09:00 高数期中 · 教三-201、…」 */
function line(label: string, unit: string, items: readonly DayEvent[], timeZone: string): string | null {
  if (items.length === 0) return null;
  const listed = items.slice(0, LISTED).map(({ at, event }) => {
    const place = event.location === null || event.location === '' ? '' : ` · ${event.location}`;
    return `${at === null ? '' : `${formatTime(at, timeZone)} `}${event.title}${place}`;
  });
  return `${label} ${items.length} ${unit}：${listed.join('、')}${items.length > LISTED ? ' 等' : ''}`;
}

/** 某天安排的预告：第一节课、考试、实验、要交的作业与逾期作业；都没有返回 null。 */
export function buildNightlyPreview(input: NightlyPreviewInput): NightlyPreview | null {
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const lessons = input.occurrences
    .filter((item) => item.date === input.date && !item.cancelled)
    .sort((left, right) => left.startAt - right.startAt);
  const first = lessons[0];
  const lines = [
    first === undefined
      ? null
      : `${lessons.length} 节课，第一节 ${formatTime(first.startAt, timeZone)} ${first.courseName}${
          first.room === null || first.room === '' ? '' : ` · ${first.room}`
        }`,
    line('考试', '场', dayEvents(input, 'exam', timeZone), timeZone),
    line('实验', '个', dayEvents(input, 'lab', timeZone), timeZone),
    line('作业', '项', dayEvents(input, 'homework', timeZone), timeZone),
  ].filter((item) => item !== null);
  const overdue = input.sentAt === undefined ? null : overdueLine(input, input.sentAt, timeZone);
  if (lines.length === 0 && overdue === null) return null;
  return {
    title: lines.length === 0 ? '有逾期作业' : `明天（${WEEKDAY_LABELS[dayOfWeek(input.date) - 1]}）的安排`,
    body: [...lines, ...(overdue === null ? [] : [overdue])].join('\n'),
    firstLessonAt: first?.startAt ?? null,
  };
}
