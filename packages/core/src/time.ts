export const DEFAULT_TIME_ZONE = 'Asia/Shanghai';
export const META_TIME_ZONE = 'time_zone';
export const META_AUTO_TIME_ZONE = 'auto_time_zone';

/**
 * 星期短名：下标 = dayOfWeek - 1，即 1=周一 … 7=周日。
 * 全仓唯一的星期文案来源；UI 侧具名导入，Kotlin 侧按同一规格维护并标注同源。
 */
export const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached !== undefined) return cached;
  const created = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  formatterCache.set(timeZone, created);
  return created;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone).format(0);
    return true;
  } catch {
    return false;
  }
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function readPartsInZone(epochMs: number, timeZone: string): ZonedParts {
  const bag: Record<string, string> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(epochMs))) {
    if (part.type !== 'literal') bag[part.type] = part.value;
  }
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour: Number(bag.hour),
    minute: Number(bag.minute),
    second: Number(bag.second),
  };
}

const DAY_MS = 86_400_000;
const OFFSET_BUCKET_MS = 60_000;
/** 1973 年起各时区的偏移只在 UTC 整分钟处变化，且相邻两次变化至少隔几天；更早的不缓存。 */
const OFFSET_CACHE_FROM_MS = Date.UTC(1973, 0, 1);
/** 单个时区的缓存上限：每天一条，两年的重复日程约 730 条，超出时整体清空 */
const OFFSET_CACHE_LIMIT = 20_000;

interface OffsetCache {
  /** UTC 日序号 → 当天零点的偏移 */
  days: Map<number, number>;
  /** 偏移有变化的那天改按分钟缓存 */
  minutes: Map<number, number>;
}
const offsetCache = new Map<string, OffsetCache>();

function cachedOffset(cache: Map<number, number>, bucket: number, bucketMs: number, timeZone: string): number {
  const cached = cache.get(bucket);
  if (cached !== undefined) return cached;
  const offset = computeOffsetMs(bucket * bucketMs, timeZone);
  if (cache.size >= OFFSET_CACHE_LIMIT) cache.clear();
  cache.set(bucket, offset);
  return offset;
}

/** 该时刻在 timeZone 的墙钟时间与 UTC 墙钟时间之差，毫秒。 */
export function zoneOffsetMs(epochMs: number, timeZone: string): number {
  if (!(epochMs >= OFFSET_CACHE_FROM_MS)) return computeOffsetMs(epochMs, timeZone);
  let cache = offsetCache.get(timeZone);
  if (cache === undefined) {
    cache = { days: new Map(), minutes: new Map() };
    offsetCache.set(timeZone, cache);
  }
  const day = Math.floor(epochMs / DAY_MS);
  const offset = cachedOffset(cache.days, day, DAY_MS, timeZone);
  if (cachedOffset(cache.days, day + 1, DAY_MS, timeZone) === offset) return offset;
  return cachedOffset(cache.minutes, Math.floor(epochMs / OFFSET_BUCKET_MS), OFFSET_BUCKET_MS, timeZone);
}

function computeOffsetMs(epochMs: number, timeZone: string): number {
  const p = readPartsInZone(epochMs, timeZone);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallAsUtc - Math.floor(epochMs / 1000) * 1000;
}

export function partsInZone(epochMs: number, timeZone: string): ZonedParts {
  if (!(epochMs >= OFFSET_CACHE_FROM_MS)) return readPartsInZone(epochMs, timeZone);
  const wall = new Date(epochMs + zoneOffsetMs(epochMs, timeZone));
  return {
    year: wall.getUTCFullYear(),
    month: wall.getUTCMonth() + 1,
    day: wall.getUTCDate(),
    hour: wall.getUTCHours(),
    minute: wall.getUTCMinutes(),
    second: wall.getUTCSeconds(),
  };
}

export function parseDate(date: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (m === null) throw new RangeError(`非法日期: ${date}`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

/** 是否为真实存在的 YYYY-MM-DD。 */
export function isDateText(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const { year, month, day } = parseDate(value);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function parseTime(time: string): { hour: number; minute: number } {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (m === null) throw new RangeError(`非法时刻: ${time}`);
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

/**
 * 某时区的墙钟时间转 UTC epoch 毫秒。
 * 夏令时回拨的重复时刻取较早的一次；跳过的不存在时刻按跳变前的偏移换算，即向后顺延（02:30 → 03:30）。
 */
export function epochFromParts(p: ZonedParts, timeZone: string): number {
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const first = wallAsUtc - zoneOffsetMs(wallAsUtc, timeZone);
  const candidate = wallAsUtc - zoneOffsetMs(first, timeZone);
  if (zoneOffsetMs(candidate, timeZone) === wallAsUtc - candidate) return candidate;
  // 落在跳变的空档里：用一天前（跳变前）的偏移
  return wallAsUtc - zoneOffsetMs(wallAsUtc - 86400000, timeZone);
}

/** 日期 + 墙钟时刻 + 时区 转 UTC epoch 毫秒。 */
export function dateWallClockToEpoch(date: string, time: string, timeZone: string): number {
  const d = parseDate(date);
  const t = parseTime(time);
  return epochFromParts({ ...d, hour: t.hour, minute: t.minute, second: 0 }, timeZone);
}

function dateFromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function dateToUtcMs(date: string): number {
  const p = parseDate(date);
  return Date.UTC(p.year, p.month - 1, p.day);
}

export function formatDate(epochMs: number, timeZone: string): string {
  const p = partsInZone(epochMs, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function formatTime(epochMs: number, timeZone: string): string {
  const p = partsInZone(epochMs, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

export function formatDateTime(epochMs: number, timeZone: string): string {
  return `${formatDate(epochMs, timeZone)} ${formatTime(epochMs, timeZone)}`;
}

/** HH:MM 加分钟数，跨天回绕到 00:00（用于缺结束时间时按一节时长估计）。 */
export function plusMinutesText(clock: string, minutes: number): string {
  const [hour, minute] = clock.split(':').map(Number);
  const total = (hour ?? 0) * 60 + (minute ?? 0) + minutes;
  const wrapped = ((total % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`;
}

/** 纯日期加减，不受时区影响。 */
export function addDays(date: string, days: number): string {
  return dateFromUtcMs(dateToUtcMs(date) + days * 86400000);
}

/** 1=周一 … 7=周日。 */
export function dayOfWeek(date: string): number {
  const dow = new Date(dateToUtcMs(date)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

export function diffDays(later: string, earlier: string): number {
  return Math.round((dateToUtcMs(later) - dateToUtcMs(earlier)) / 86400000);
}

export function weekStart(date: string): string {
  return addDays(date, -(dayOfWeek(date) - 1));
}

/** 周六或周日。 */
export function isWeekend(date: string): boolean {
  return dayOfWeek(date) >= 6;
}

/** 按日期判断是否在集合里；Set 与 Map 都可直接传入。 */
export interface DateLookup {
  has(date: string): boolean;
}

/** 下一个工作日：周末顺延到周一，工作日原样返回；`keep` 里的周末（补课日）不跳过。 */
export function nextWorkday(date: string, keep?: DateLookup): string {
  let cursor = date;
  for (let step = 0; step < 7 && isWeekend(cursor) && keep?.has(cursor) !== true; step += 1) {
    cursor = addDays(cursor, 1);
  }
  return cursor;
}

/** 上一个工作日：周末回退到周五，工作日原样返回；`keep` 同上。 */
export function previousWorkday(date: string, keep?: DateLookup): string {
  let cursor = date;
  for (let step = 0; step < 7 && isWeekend(cursor) && keep?.has(cursor) !== true; step += 1) {
    cursor = addDays(cursor, -1);
  }
  return cursor;
}

/** 含首含尾的日期序列。 */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let cursor = from; diffDays(cursor, to) <= 0; cursor = addDays(cursor, 1)) {
    out.push(cursor);
  }
  return out;
}

/**
 * 学期第 1 周周一为第 1 周；返回该日期所属周次。
 * 开学前一周为 0，再往前为负数（不截断：比较两天是否同一周时仍然成立），调用方按需夹到 1..total_weeks。
 */
export function weekOfDate(date: string, semesterStartDate: string): number {
  return Math.floor(diffDays(weekStart(date), weekStart(semesterStartDate)) / 7) + 1;
}

/** 显示时区：自动同步开启时用设备时区，否则用设置时区。 */
export function resolveTimeZone(storedTimeZone: string | undefined, autoSync: boolean, deviceTimeZone?: string): string {
  if (autoSync) {
    const candidate = deviceTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (candidate && isValidTimeZone(candidate)) return candidate;
  }
  if (storedTimeZone && isValidTimeZone(storedTimeZone)) return storedTimeZone;
  return DEFAULT_TIME_ZONE;
}
