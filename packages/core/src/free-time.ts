import { dateWallClockToEpoch, formatTime } from './time.ts';

/** 一段占用，UTC 毫秒。 */
export interface BusyInterval {
  startAt: number;
  endAt: number;
}

export interface FreeRange {
  /** HH:MM */
  start: string;
  end: string;
}

export interface FreeDay {
  date: string;
  ranges: FreeRange[];
}

export interface FreeTimeOptions {
  dates: readonly string[];
  timeZone: string;
  /** 每天只看这段钟点，HH:MM */
  dayStart: string;
  dayEnd: string;
  /** 短于这个分钟数的空档不列 */
  minMinutes: number;
}

/**
 * 逐日求共同空闲：所有人的占用合在一起，从当天时段里扣掉。
 * 按真实时刻比较，各人的节次表与时区不同也能对上。
 */
export function commonFreeTime(busy: readonly BusyInterval[], options: FreeTimeOptions): FreeDay[] {
  const { timeZone } = options;
  const sorted = busy.filter((item) => item.endAt > item.startAt).sort((left, right) => left.startAt - right.startAt);
  return options.dates.map((date) => {
    const from = dateWallClockToEpoch(date, options.dayStart, timeZone);
    const to = dateWallClockToEpoch(date, options.dayEnd, timeZone);
    const ranges: FreeRange[] = [];
    const add = (start: number, end: number): void => {
      if (end - start < options.minMinutes * 60_000) return;
      ranges.push({ start: formatTime(start, timeZone), end: formatTime(end, timeZone) });
    };
    let cursor = from;
    for (const item of sorted) {
      if (item.endAt <= cursor) continue;
      if (item.startAt >= to) break;
      if (item.startAt > cursor) add(cursor, item.startAt);
      cursor = item.endAt;
    }
    if (cursor < to) add(cursor, to);
    return { date, ranges };
  });
}
