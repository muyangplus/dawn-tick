import {
  addDays,
  calendarNameOf,
  dateWallClockToEpoch,
  feedEntries,
  formatDate,
  parseIcs,
  uuidv7,
  type FeedEntry,
  type Storage,
} from '@dawn-tick/core';
import { calendarFeedsCopy as copy } from '../copy/calendar-feeds.ts';
import { logInfo, logWarn } from '../log.ts';
import { errorMessage } from './errors.ts';
import { textForLog, urlForLog } from './log-redact.ts';
import { readMetaJson, writeMetaJson } from './meta.ts';
import { CALENDAR_FEEDS_META_KEY } from './meta-keys.ts';
import { updateFetch } from './update-fetch.ts';

/**
 * 订阅的日历：地址与展开后的条目一起存在 app_meta，只存本机，不进备份与同步。
 * 地址里常带访问口令，日志只记主机名。
 */
export interface CalendarFeed {
  id: string;
  name: string;
  url: string;
  /** 上次更新成功的时刻；0 表示还没成功过 */
  updatedAt: number;
  /** 上次尝试更新的时刻，成败都算 */
  checkedAt: number;
  /** 上次更新失败的原因；失败时保留原有条目 */
  error: string | null;
  truncated: boolean;
  /** 重复方式不支持、只显示首次的条目数 */
  unsupported: number;
  entries: FeedEntry[];
}

export const FEED_LIMIT = 10;
export const FEED_REFRESH_MS = 6 * 3_600_000;
export const FEED_RETRY_MS = 3_600_000;
const FEED_TIMEOUT_MS = 20_000;
const FEED_MAX_LENGTH = 5 * 1024 * 1024;
const PAST_DAYS = 30;
const FUTURE_DAYS = 180;

function isEntry(value: unknown): value is FeedEntry {
  const entry = value as Partial<FeedEntry> | null;
  return typeof entry === 'object' && entry !== null && typeof entry.title === 'string' && typeof entry.start === 'number' && typeof entry.end === 'number';
}

function parseFeeds(value: unknown): CalendarFeed[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((item: unknown): CalendarFeed[] => {
    const raw = item as Partial<CalendarFeed> | null;
    if (typeof raw !== 'object' || raw === null) return [];
    if (typeof raw.id !== 'string' || typeof raw.name !== 'string' || typeof raw.url !== 'string') return [];
    return [
      {
        id: raw.id,
        name: raw.name,
        url: raw.url,
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
        checkedAt: typeof raw.checkedAt === 'number' ? raw.checkedAt : 0,
        error: typeof raw.error === 'string' ? raw.error : null,
        truncated: raw.truncated === true,
        unsupported: typeof raw.unsupported === 'number' ? raw.unsupported : 0,
        entries: (Array.isArray(raw.entries) ? raw.entries.filter(isEntry) : []).map((entry) => ({
          ...entry,
          location: entry.location ?? null,
          note: entry.note ?? null,
          days: entry.days ?? null,
        })),
      },
    ];
  });
}

/** 上次读出的原文与结果：每次载入课表都要读，内容没变时不重复解析 */
let lastRead: { text: string; feeds: CalendarFeed[] } | null = null;

/** 返回值可能被多处共用，只读。 */
export async function readCalendarFeeds(storage: Pick<Storage, 'readMeta'>): Promise<CalendarFeed[]> {
  const reading = storage.readMeta(CALENDAR_FEEDS_META_KEY);
  // 读失败由 readMetaJson 记日志并兜底
  const text = await reading.catch(() => undefined);
  if (text !== undefined && text === lastRead?.text) return lastRead.feeds;
  const feeds = await readMetaJson({ readMeta: () => reading }, CALENDAR_FEEDS_META_KEY, { parse: parseFeeds, fallback: [], scope: 'timetable' });
  lastRead = text === undefined ? null : { text, feeds };
  return feeds;
}

/** 改动排队执行：更新期间增删订阅，不会被旧列表盖掉。 */
let queue: Promise<unknown> = Promise.resolve();
function changeFeeds(storage: Storage, change: (feeds: CalendarFeed[]) => CalendarFeed[]): Promise<void> {
  const next = queue.then(async () => {
    await writeMetaJson(storage, CALENDAR_FEEDS_META_KEY, change(await readCalendarFeeds(storage)), { scope: 'timetable' });
  });
  queue = next.catch(() => undefined);
  return next;
}

/** 列表里用来辨认的网站名；完整地址可能带访问口令，不显示。 */
export function feedHost(feed: Pick<CalendarFeed, 'url'>): string {
  try {
    return new URL(feed.url).host;
  } catch {
    return '';
  }
}

/** webcal 换成 https，没写协议的补上；不是网址返回 null。 */
export function normalizeFeedUrl(raw: string): string | null {
  const text = raw.trim().replace(/^webcals?:\/\//i, 'https://');
  // 「mailto:」这类没有 // 的协议不是网址；「主机:端口」可以
  if (text === '' || /\s/.test(text) || /^[a-z][a-z0-9+-]*:(?!\/\/|\d)/i.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}

function statusProblem(status: number): string {
  if (status === 401 || status === 403) return copy.denied;
  return status === 404 || status === 410 ? copy.notFound : copy.serverStatus(status);
}

async function download(url: string, fetcher: typeof fetch): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  let response: Response;
  let text: string;
  try {
    response = await fetcher(url, { signal: controller.signal, headers: { accept: 'text/calendar, */*' } });
    text = response.ok ? await response.text() : '';
  } catch (cause: unknown) {
    logWarn('timetable', '订阅日历下载失败', { host: urlForLog(url), message: textForLog(errorMessage(cause)) });
    throw new Error(controller.signal.aborted ? copy.timeout : copy.unreachable);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error(statusProblem(response.status));
  if (text.length > FEED_MAX_LENGTH) throw new Error(copy.tooLarge);
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new Error(copy.notCalendar);
  return text;
}

export interface FeedContext {
  timeZone: string;
  now?: number;
  /** 测试时替换 */
  fetcher?: typeof fetch;
}

type FeedContent = Pick<CalendarFeed, 'updatedAt' | 'checkedAt' | 'error' | 'truncated' | 'unsupported' | 'entries'>;

async function readFeed(url: string, context: FeedContext): Promise<{ content: FeedContent; calendarName: string | null }> {
  const { timeZone, now = Date.now(), fetcher = updateFetch() } = context;
  const text = await download(url, fetcher);
  const today = formatDate(now, timeZone);
  const range = { from: addDays(today, -PAST_DAYS), to: addDays(today, FUTURE_DAYS), timeZone };
  const content = feedEntries(parseIcs(text, { defaultTimeZone: timeZone }), range);
  return { content: { ...content, updatedAt: now, checkedAt: now, error: null }, calendarName: calendarNameOf(text) };
}

/** 添加订阅：先读一次，读不到就不添加，抛出可读原因。 */
export async function addCalendarFeed(
  storage: Storage,
  input: { url: string; name: string },
  context: FeedContext,
): Promise<CalendarFeed> {
  const url = normalizeFeedUrl(input.url);
  if (url === null) throw new Error(copy.badUrl);
  const check = (feeds: readonly CalendarFeed[]): void => {
    if (feeds.some((feed) => feed.url === url)) throw new Error(copy.duplicate);
    if (feeds.length >= FEED_LIMIT) throw new Error(copy.limit(FEED_LIMIT));
  };
  check(await readCalendarFeeds(storage));
  const { content, calendarName } = await readFeed(url, context);
  const name = input.name.trim() || calendarName || new URL(url).hostname;
  const feed: CalendarFeed = { id: uuidv7(), name, url, ...content };
  await changeFeeds(storage, (feeds) => {
    check(feeds);
    return [...feeds, feed];
  });
  logInfo('timetable', '已订阅日历', { host: urlForLog(url), entries: feed.entries.length });
  return feed;
}

/** 改名称或地址。换了地址或清空名称才重新读取，读不到就保持原样并抛出可读原因。 */
export async function editCalendarFeed(
  storage: Storage,
  id: string,
  input: { url: string; name: string },
  context: FeedContext,
): Promise<CalendarFeed> {
  const url = normalizeFeedUrl(input.url);
  if (url === null) throw new Error(copy.badUrl);
  const check = (feeds: readonly CalendarFeed[]): CalendarFeed => {
    const target = feeds.find((feed) => feed.id === id);
    if (target === undefined) throw new Error(copy.gone);
    if (feeds.some((feed) => feed.id !== id && feed.url === url)) throw new Error(copy.duplicate);
    return target;
  };
  const before = check(await readCalendarFeeds(storage));
  const typed = input.name.trim();
  const fresh = url !== before.url || typed === '' ? await readFeed(url, context) : null;
  const name = typed || fresh?.calendarName || new URL(url).hostname;
  let saved = before;
  await changeFeeds(storage, (feeds) => {
    saved = { ...check(feeds), name, url, ...fresh?.content };
    return feeds.map((feed) => (feed.id === id ? saved : feed));
  });
  logInfo('timetable', '订阅日历已修改', { host: urlForLog(url), reread: fresh !== null });
  return saved;
}

export async function removeCalendarFeed(storage: Storage, id: string): Promise<void> {
  await changeFeeds(storage, (feeds) => feeds.filter((feed) => feed.id !== id));
}

/** 该更新了：成功后隔 6 小时，失败后隔 1 小时；系统时间往回调过也算。 */
export function feedDue(feed: Pick<CalendarFeed, 'checkedAt' | 'error'>, now: number): boolean {
  const waited = now - feed.checkedAt;
  return waited < 0 || waited >= (feed.error === null ? FEED_REFRESH_MS : FEED_RETRY_MS);
}

/** 更新订阅；`all` 时不看间隔。失败的保留原有条目并记下原因。 */
export async function refreshCalendarFeeds(
  storage: Storage,
  context: FeedContext & { all?: boolean },
): Promise<{ updated: number; failed: number }> {
  const now = context.now ?? Date.now();
  const due = (await readCalendarFeeds(storage)).filter((feed) => context.all === true || feedDue(feed, now));
  if (due.length === 0) return { updated: 0, failed: 0 };
  const results = new Map<string, Partial<FeedContent>>();
  await Promise.all(
    due.map(async (feed) => {
      try {
        results.set(feed.id, (await readFeed(feed.url, { ...context, now })).content);
      } catch (cause: unknown) {
        results.set(feed.id, { checkedAt: now, error: errorMessage(cause) });
      }
    }),
  );
  await changeFeeds(storage, (feeds) =>
    // 更新期间换了地址的，旧地址的内容作废
    feeds.map((feed) => (due.some((item) => item.id === feed.id && item.url === feed.url) ? { ...feed, ...results.get(feed.id) } : feed)),
  );
  const failed = [...results.values()].filter((result) => typeof result.error === 'string').length;
  logInfo('timetable', '订阅日历已更新', { updated: due.length - failed, failed });
  return { updated: due.length - failed, failed };
}

/** 时间线上某一天的一条订阅条目；跨天的只在首日写开始、末日写结束。 */
export interface FeedDayItem {
  key: string;
  feedName: string;
  entry: FeedEntry;
  startAt: number | null;
  endAt: number | null;
  /** 这一天的部分从什么时候开始；全天的为 null */
  runsFrom: number | null;
  /** 这一天的部分在什么时候结束；没写结束时间的算到当天结束 */
  doneAt: number;
}

export function feedItemsOn(feeds: readonly CalendarFeed[], date: string, timeZone: string): FeedDayItem[] {
  const dayStart = dateWallClockToEpoch(date, '00:00', timeZone);
  const dayEnd = dateWallClockToEpoch(addDays(date, 1), '00:00', timeZone);
  return feeds.flatMap((feed) =>
    feed.entries.flatMap((entry, index): FeedDayItem[] => {
      const base = { key: `feed-${feed.id}-${index}`, feedName: feed.name, entry };
      if (entry.days !== null) {
        const covers = entry.days.first <= date && date <= entry.days.last;
        return covers ? [{ ...base, startAt: null, endAt: null, runsFrom: null, doneAt: dayEnd }] : [];
      }
      const { start, end } = entry;
      if (start >= dayEnd || (start < dayStart && end <= dayStart)) return [];
      return [
        {
          ...base,
          startAt: start >= dayStart ? start : null,
          endAt: end > start && end <= dayEnd ? end : null,
          runsFrom: end > start ? Math.max(start, dayStart) : null,
          doneAt: end > start ? Math.min(end, dayEnd) : dayEnd,
        },
      ];
    }),
  );
}
