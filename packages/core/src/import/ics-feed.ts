/** 订阅的日历：把 ICS 里的事件展开成一段日期内的条目，只读显示。 */

import { addDays, dateWallClockToEpoch, diffDays, epochFromParts, formatDate, partsInZone } from '../time.ts';
import { parseIcsValue, type ParsedCalendar, type ParsedIcsEvent } from './ics-parse.ts';
import { DAY_CODES, unescapeIcsText } from './ics-shared.ts';

export interface FeedEntry {
  title: string;
  location: string | null;
  note: string | null;
  start: number;
  end: number;
  /** 全天条目的首日与末日（含）；有钟点的为 null */
  days: { first: string; last: string } | null;
}

/** 一份日历最多保留的条目数 */
export const FEED_ENTRY_LIMIT = 1000;
const NOTE_MAX = 300;
const DAY_MS = 86_400_000;

interface DayParts {
  year: number;
  month: number;
  day: number;
  /** 1 为周一 */
  weekday: number;
  daysInMonth: number;
}

function partsOfDay(index: number): DayParts {
  const date = new Date(index * DAY_MS);
  const [year, month] = [date.getUTCFullYear(), date.getUTCMonth() + 1];
  return {
    year,
    month,
    day: date.getUTCDate(),
    weekday: ((date.getUTCDay() + 6) % 7) + 1,
    daysInMonth: new Date(Date.UTC(year, month, 0)).getUTCDate(),
  };
}

const dayIndex = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
/** 第几周；`firstDay` 是一周的第一天，1 为周一（1970-01-01 是周四） */
const weekIndex = (index: number, firstDay: number): number => Math.floor((index + 4 - firstDay) / 7);
const monthIndex = (parts: DayParts): number => parts.year * 12 + parts.month;

/** 「+2MO」「-1FR」是月内（或年内）第几个，「MO」是每个周一 */
interface ByDay {
  nth: number | null;
  weekday: number;
}

interface Rule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count: number | null;
  until: number | null;
  byDay: ByDay[];
  byMonthDay: number[];
  byMonth: number[];
  bySetPos: number[];
  /** WKST：一周从星期几开始，隔周重复时有影响 */
  weekStart: number;
}

/** 不认识的写法返回 null，调用方只保留首次。 */
function parseRule(rrule: string, timeZone: string): Rule | null {
  const parts = new Map<string, string>();
  for (const chunk of rrule.split(';')) {
    const [key = '', value = ''] = chunk.split('=');
    if (value.trim() !== '') parts.set(key.trim().toUpperCase(), value.trim().toUpperCase());
  }
  const freq = parts.get('FREQ');
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  if (['BYWEEKNO', 'BYYEARDAY'].some((key) => parts.has(key))) return null;
  if (['BYHOUR', 'BYMINUTE', 'BYSECOND'].some((key) => parts.get(key)?.includes(',') === true)) return null;
  const list = (key: string): string[] => parts.get(key)?.split(',').map((item) => item.trim()) ?? [];
  const numbers = (key: string): number[] => list(key).map(Number).filter((value) => Number.isInteger(value) && value !== 0);
  const byDay = list('BYDAY').flatMap((item): ByDay[] => {
    const match = /^([+-]?\d{1,2})?([A-Z]{2})$/.exec(item);
    const weekday = match === null ? 0 : (DAY_CODES as readonly string[]).indexOf(match[2] as string) + 1;
    return weekday === 0 ? [] : [{ nth: match?.[1] === undefined ? null : Number(match[1]), weekday }];
  });
  const bySetPos = numbers('BYSETPOS');
  // 每周、每年里取第几个的写法很少见
  if (bySetPos.length > 0 && freq !== 'MONTHLY') return null;
  const untilText = parts.get('UNTIL');
  const until = untilText === undefined ? null : parseIcsValue(untilText, '', () => timeZone);
  return {
    freq,
    interval: Math.max(1, Number(parts.get('INTERVAL') ?? '1') || 1),
    count: parts.has('COUNT') ? Math.max(0, Number(parts.get('COUNT')) || 0) : null,
    until: until === null ? null : until.date === null ? until.epoch : dateWallClockToEpoch(addDays(until.date, 1), '00:00', timeZone) - 1,
    byDay,
    byMonthDay: numbers('BYMONTHDAY'),
    byMonth: numbers('BYMONTH'),
    bySetPos,
    weekStart: DAY_CODES.indexOf(parts.get('WKST') ?? 'MO') + 1 || 1,
  };
}

/** `nth` 是不是 `position`；负数从末尾数，末尾在 `total` 处。 */
const isNth = (nth: number, position: number, total: number): boolean =>
  nth > 0 ? nth === Math.ceil(position / 7) : -nth === Math.ceil((total - position + 1) / 7);

/** 这一天符不符合规则，不看 BYSETPOS。 */
function matches(rule: Rule, first: { index: number; parts: DayParts }, index: number, parts: DayParts): boolean {
  const { freq, interval, byDay, byMonthDay, byMonth } = rule;
  const periods =
    freq === 'DAILY'
      ? index - first.index
      : freq === 'WEEKLY'
        ? weekIndex(index, rule.weekStart) - weekIndex(first.index, rule.weekStart)
        : freq === 'MONTHLY'
          ? monthIndex(parts) - monthIndex(first.parts)
          : parts.year - first.parts.year;
  if (periods % interval !== 0) return false;
  if (byMonth.length > 0 && !byMonth.includes(parts.month)) return false;
  if (byMonthDay.length > 0 && !byMonthDay.some((day) => day === parts.day || parts.daysInMonth + day + 1 === parts.day)) return false;
  if (byDay.length > 0) {
    const inYear = freq === 'YEARLY' && byMonth.length === 0;
    const start = Date.UTC(parts.year, 0, 1) / DAY_MS;
    const [position, total] = inYear
      ? [index - start + 1, Date.UTC(parts.year + 1, 0, 1) / DAY_MS - start]
      : [parts.day, parts.daysInMonth];
    return byDay.some(({ nth, weekday }) => weekday === parts.weekday && (nth === null || isNth(nth, position, total)));
  }
  if (byMonthDay.length > 0 || freq === 'DAILY') return true;
  if (freq === 'WEEKLY') return parts.weekday === first.parts.weekday;
  return parts.day === first.parts.day && (freq === 'MONTHLY' || byMonth.length > 0 || parts.month === first.parts.month);
}

/** BYSETPOS：当月符合规则的日子里取第几个 */
function inSetPos(rule: Rule, first: { index: number; parts: DayParts }, index: number, parts: DayParts): boolean {
  if (rule.bySetPos.length === 0) return true;
  const start = index - parts.day + 1;
  const days = Array.from({ length: parts.daysInMonth }, (_, offset) => start + offset).filter((day) =>
    matches(rule, first, day, partsOfDay(day)),
  );
  const position = days.indexOf(index);
  return rule.bySetPos.some((pos) => (pos > 0 ? pos - 1 : days.length + pos) === position);
}

/** 各次开始的时刻，到 `to` 当天为止，早于 `from` 的可能略去；重复按事件自己时区的钟点推进。 */
function startsOf(event: ParsedIcsEvent, from: string, to: string): { starts: number[]; supported: boolean } {
  const { timeZone } = event;
  const excluded = new Set(event.exdates);
  const excludedDays = new Set(event.exdateDays);
  const kept = (epoch: number): boolean => !excluded.has(epoch) && !excludedDays.has(formatDate(epoch, timeZone));
  const rule = event.rrule === null ? null : parseRule(event.rrule, timeZone);
  const starts = new Set(event.rdates);
  if (rule === null) starts.add(event.start);
  else {
    const wall = partsInZone(event.start, timeZone);
    const index = dayIndex(formatDate(event.start, timeZone));
    const first = { index, parts: partsOfDay(index) };
    // 事件时区与显示时区可能差一天
    const last = dayIndex(to) + 1;
    let produced = 0;
    // 不计次数时直接从范围前开始；留出条目自己的长度
    const early = dayIndex(from) - Math.ceil(Math.max(0, event.end - event.start) / DAY_MS) - 1;
    for (let day = rule.count === null ? Math.max(index, early) : index; day <= last; day += 1) {
      const parts = partsOfDay(day);
      if (!matches(rule, first, day, parts) || !inSetPos(rule, first, day, parts)) continue;
      const epoch = epochFromParts({ ...wall, year: parts.year, month: parts.month, day: parts.day }, timeZone);
      if (rule.until !== null && epoch > rule.until) break;
      if (rule.count !== null && produced >= rule.count) break;
      produced += 1;
      starts.add(epoch);
    }
  }
  return { starts: [...starts].filter(kept), supported: event.rrule === null || rule !== null };
}

const textOf = (value: string | null): string | null => {
  const text = value?.trim() ?? '';
  return text === '' ? null : text;
};

/** `from` 到 `to`（含）之间的条目，按开始时刻排序；超出上限时留下较早的。 */
export function feedEntries(
  calendar: ParsedCalendar,
  range: { from: string; to: string; timeZone: string },
): { entries: FeedEntry[]; truncated: boolean; unsupported: number } {
  const { from, to, timeZone } = range;
  const entries: FeedEntry[] = [];
  let unsupported = 0;
  for (const event of calendar.events) {
    const { starts, supported } = startsOf(event, from, to);
    if (!supported) unsupported += 1;
    const length = Math.max(0, event.end - event.start);
    // DTEND 是最后一天的次日
    const span = Math.max(1, Math.round(length / DAY_MS));
    const note = textOf(event.description);
    for (const start of starts) {
      const first = formatDate(start, event.allDay ? event.timeZone : timeZone);
      const last = event.allDay ? addDays(first, span - 1) : formatDate(Math.max(start, start + length - 1), timeZone);
      if (diffDays(last, from) < 0 || diffDays(first, to) > 0) continue;
      entries.push({
        title: event.summary.trim(),
        location: textOf(event.location),
        note: note === null ? null : [...note].slice(0, NOTE_MAX).join(''),
        start,
        end: start + length,
        days: event.allDay ? { first, last } : null,
      });
    }
  }
  entries.sort((left, right) => left.start - right.start || left.end - right.end);
  return { entries: entries.slice(0, FEED_ENTRY_LIMIT), truncated: entries.length > FEED_ENTRY_LIMIT, unsupported };
}

/** 日历自带的名称（X-WR-CALNAME）；没写返回 null。 */
export function calendarNameOf(text: string): string | null {
  const match = /^X-WR-CALNAME(?:;[^:\r\n]*)?:(.*(?:\r?\n[ \t].*)*)/im.exec(text);
  return match === null ? null : textOf(unescapeIcsText((match[1] as string).replace(/\r?\n[ \t]/g, '')));
}
