import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  BACKUP_META_KEYS,
  dateWallClockToEpoch,
  exportBackup,
  exportSemesterShare,
  formatDate,
  formatTime,
  importBackup,
  IMPORT_MODES,
  MemoryStorage,
  resolveTimeZone,
  type FeedEntry,
  type Storage,
} from '@dawn-tick/core';
import { SEMESTER_ID, seedStorage } from '@dawn-tick/core/testing';
import { calendarFeedsCopy as copy } from '../src/copy/calendar-feeds.ts';
import { timelineCopy } from '../src/copy/home-timeline.ts';
import {
  addCalendarFeed,
  editCalendarFeed,
  FEED_LIMIT,
  FEED_REFRESH_MS,
  FEED_RETRY_MS,
  feedDue,
  feedHost,
  feedItemsOn,
  normalizeFeedUrl,
  readCalendarFeeds,
  refreshCalendarFeeds,
  removeCalendarFeed,
  type CalendarFeed,
} from '../src/lib/calendar-feeds.ts';
import { CALENDAR_FEEDS_META_KEY } from '../src/lib/meta-keys.ts';
import { applyLogSettings, logEntries, logLevel } from '../src/log.ts';
import { buildTimeline, splitTimeline, type TimelineItem } from '../src/screens/cards/timeline.ts';
import { selectableEvents } from '../src/screens/cards/timeline-selection.ts';
import { appDataOf, eventRowOf } from './kit/app-data.ts';

const TIME_ZONE = 'Asia/Shanghai';
const TODAY = '2026-10-13';
const at = (date: string, time: string, zone = TIME_ZONE): number => dateWallClockToEpoch(date, time, zone);
const NOW = at(TODAY, '10:30');
const HOST = 'https://cal.example.com';

/** 一份日历；每条写成 [标题, 日期 YYYYMMDD]，20:00 到 21:00。 */
function calendar(events: ReadonlyArray<readonly [title: string, date: string]>, name: string | null = null): string {
  return [
    'BEGIN:VCALENDAR',
    ...(name === null ? [] : [`X-WR-CALNAME:${name}`]),
    ...events.flatMap(([title, date]) => ['BEGIN:VEVENT', `SUMMARY:${title}`, `DTSTART:${date}T200000`, `DTEND:${date}T210000`, 'END:VEVENT']),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

const LECTURE = calendar([['讲座', '20261014']], '校历');

type Reply = string | Response | Error | (() => Promise<Response>);

/** 按地址应答；没登记的地址直接报错。 */
function server(replies: Record<string, Reply>): { fetcher: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    const reply = replies[url];
    if (reply === undefined) throw new Error(`没有登记 ${url}`);
    if (reply instanceof Error) throw reply;
    if (typeof reply === 'function') return reply();
    return typeof reply === 'string' ? new Response(reply) : reply;
  }) as typeof fetch;
  return { fetcher, urls };
}

const context = (fetcher: typeof fetch, now = NOW) => ({ timeZone: TIME_ZONE, now, fetcher });

function feedOf(id: string, overrides: Partial<CalendarFeed> = {}): CalendarFeed {
  return {
    id,
    name: id,
    url: `${HOST}/${id}.ics`,
    updatedAt: NOW - FEED_REFRESH_MS,
    checkedAt: NOW - FEED_REFRESH_MS,
    error: null,
    truncated: false,
    unsupported: 0,
    entries: [entryOf({ title: `${id} 的旧条目` })],
    ...overrides,
  };
}

function entryOf(overrides: Partial<FeedEntry> = {}): FeedEntry {
  return { title: '讲座', location: null, note: null, start: at(TODAY, '14:00'), end: at(TODAY, '15:30'), days: null, ...overrides };
}

async function storageWith(...feeds: CalendarFeed[]): Promise<Storage> {
  const storage = new MemoryStorage();
  await storage.writeMeta(CALENDAR_FEEDS_META_KEY, JSON.stringify(feeds));
  return storage;
}

const titles = (feed: CalendarFeed | undefined): string[] => feed?.entries.map((entry) => entry.title) ?? [];

// ---------- 地址 ----------

test('地址规范化：webcal 换成 https，没写协议的补上，去掉首尾空白', () => {
  const cases: Array<[raw: string, expected: string]> = [
    ['webcal://cal.example.com/a.ics', `${HOST}/a.ics`],
    ['WEBCAL://cal.example.com/a.ics', `${HOST}/a.ics`],
    ['webcals://cal.example.com/a.ics', `${HOST}/a.ics`],
    ['  https://cal.example.com/a.ics\n', `${HOST}/a.ics`],
    ['http://cal.example.com/a.ics', 'http://cal.example.com/a.ics'],
    ['cal.example.com/a.ics', `${HOST}/a.ics`],
    ['cal.example.com:8443/a.ics', `${HOST}:8443/a.ics`],
    ['https://CAL.example.com/Path/A.ics?Token=Ab', `${HOST}/Path/A.ics?Token=Ab`],
  ];
  for (const [raw, expected] of cases) assert.equal(normalizeFeedUrl(raw), expected, raw);
});

test('不是网址的返回 null', () => {
  for (const raw of ['', '   ', '校历', 'https://', 'ftp://cal.example.com/a.ics', 'file:///home/a.ics', 'https://cal.example.com/a b.ics', 'localhost/a.ics', 'javascript:alert(1)']) {
    assert.equal(normalizeFeedUrl(raw), null, raw);
  }
});

test('列表里的网站名：只有主机与端口，不含账号、路径与口令', () => {
  assert.equal(feedHost({ url: `${HOST}/feed/secret.ics?token=abc` }), 'cal.example.com');
  assert.equal(feedHost({ url: 'https://me:pass@cal.example.com:8443/a.ics' }), 'cal.example.com:8443');
  assert.equal(feedHost({ url: '校历' }), '');
});

// ---------- 添加 ----------

test('添加：存下条目与更新时刻，名称依次取填的、日历自带的、主机名', async () => {
  const storage = new MemoryStorage();
  const { fetcher, urls } = server({
    [`${HOST}/a.ics`]: LECTURE,
    [`${HOST}/b.ics`]: LECTURE,
    [`${HOST}/c.ics`]: calendar([]),
  });
  const added = await addCalendarFeed(storage, { url: 'webcal://cal.example.com/a.ics', name: ' 我的校历 ' }, context(fetcher));
  await addCalendarFeed(storage, { url: `${HOST}/b.ics`, name: ' ' }, context(fetcher));
  await addCalendarFeed(storage, { url: `${HOST}/c.ics`, name: '' }, context(fetcher));

  const feeds = await readCalendarFeeds(storage);
  assert.deepEqual(feeds.map((feed) => feed.name), ['我的校历', '校历', 'cal.example.com']);
  assert.deepEqual(feeds[0], added);
  assert.deepEqual([added.url, added.updatedAt, added.checkedAt, added.error], [`${HOST}/a.ics`, NOW, NOW, null]);
  assert.deepEqual(added.entries, [entryOf({ start: at('2026-10-14', '20:00'), end: at('2026-10-14', '21:00') })]);
  assert.deepEqual(feeds[2]?.entries, []);
  assert.equal(new Set(feeds.map((feed) => feed.id)).size, 3);
  assert.deepEqual(urls, [`${HOST}/a.ics`, `${HOST}/b.ics`, `${HOST}/c.ics`]);
});

test('只保留前 30 天到后 180 天，按显示时区算今天', async () => {
  const compact = (days: number, from = TODAY): string => addDays(from, days).replaceAll('-', '');
  const text = calendar([
    ['前 31 天', compact(-31)],
    ['前 30 天', compact(-30)],
    ['后 180 天', compact(180)],
    ['后 181 天', compact(181)],
  ]);
  const { fetcher } = server({ [`${HOST}/a.ics`]: text });
  const feed = await addCalendarFeed(new MemoryStorage(), { url: `${HOST}/a.ics`, name: '' }, context(fetcher));
  assert.deepEqual(titles(feed), ['前 30 天', '后 180 天']);
  // 上海 10 月 13 日 10:30 在纽约还是 12 日
  const abroad = await addCalendarFeed(new MemoryStorage(), { url: `${HOST}/a.ics`, name: '' }, { ...context(fetcher), timeZone: 'America/New_York' });
  assert.deepEqual(titles(abroad), ['前 31 天', '前 30 天']);
});

test('没写时区的钟点按生效时区算：跟随设备时不用设置里存的时区', async () => {
  const stored = 'America/New_York';
  const url = `${HOST}/a.ics`;
  for (const [auto, zone] of [[true, 'Asia/Kolkata'], [false, stored]] as const) {
    const timeZone = resolveTimeZone(stored, auto, 'Asia/Kolkata');
    assert.equal(timeZone, zone);
    const storage = new MemoryStorage();
    const { fetcher } = server({ [url]: LECTURE });
    const added = await addCalendarFeed(storage, { url, name: '' }, { timeZone, now: NOW, fetcher });
    const expected = at('2026-10-14', '20:00', zone);
    assert.equal(added.entries[0]?.start, expected);
    await refreshCalendarFeeds(storage, { timeZone, now: NOW, fetcher, all: true });
    assert.equal((await readCalendarFeeds(storage))[0]?.entries[0]?.start, expected);
  }
});

test('条目过多与不支持的重复方式都记下来', async () => {
  const text = [
    'BEGIN:VCALENDAR',
    ...Array.from({ length: 1001 }, () => ['BEGIN:VEVENT', 'SUMMARY:多', 'DTSTART:20261014T200000', 'END:VEVENT']).flat(),
    'BEGIN:VEVENT',
    'SUMMARY:每小时',
    'DTSTART:20261014T200000',
    'RRULE:FREQ=HOURLY',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\n');
  const { fetcher } = server({ [`${HOST}/a.ics`]: text });
  const feed = await addCalendarFeed(new MemoryStorage(), { url: `${HOST}/a.ics`, name: '' }, context(fetcher));
  assert.deepEqual([feed.entries.length, feed.truncated, feed.unsupported], [1000, true, 1]);
});

test('地址不对、重复与超过上限时不联网，也不改动列表', async () => {
  const { fetcher, urls } = server({});
  const storage = await storageWith(feedOf('a'));
  await assert.rejects(addCalendarFeed(storage, { url: '校历', name: '' }, context(fetcher)), { message: copy.badUrl });
  await assert.rejects(addCalendarFeed(storage, { url: 'webcal://CAL.example.com/a.ics', name: '' }, context(fetcher)), { message: copy.duplicate });
  assert.equal((await readCalendarFeeds(storage)).length, 1);

  const full = await storageWith(...Array.from({ length: FEED_LIMIT }, (_, index) => feedOf(`f${index}`)));
  await assert.rejects(addCalendarFeed(full, { url: `${HOST}/new.ics`, name: '' }, context(fetcher)), { message: copy.limit(10) });
  assert.equal((await readCalendarFeeds(full)).length, 10);
  assert.deepEqual(urls, []);
});

test('同时添加：同一地址只留一个，不超过上限', async () => {
  const replies = Object.fromEntries(['a', 'b'].map((id) => [`${HOST}/${id}.ics`, async () => new Response(LECTURE)]));
  const { fetcher } = server(replies);
  const add = (storage: Storage, id: string) => addCalendarFeed(storage, { url: `${HOST}/${id}.ics`, name: id }, context(fetcher));

  const same = new MemoryStorage();
  const twice = await Promise.allSettled([add(same, 'a'), add(same, 'a')]);
  assert.deepEqual(twice.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await readCalendarFeeds(same)).length, 1);

  const nearly = await storageWith(...Array.from({ length: FEED_LIMIT - 1 }, (_, index) => feedOf(`f${index}`)));
  const both = await Promise.allSettled([add(nearly, 'a'), add(nearly, 'b')]);
  assert.deepEqual(both.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await readCalendarFeeds(nearly)).length, FEED_LIMIT);
});

// ---------- 失败原因 ----------

const FAILURES: Array<[name: string, reply: () => Reply, reason: string]> = [
  ['401', () => new Response('', { status: 401 }), copy.denied],
  ['403', () => new Response('', { status: 403 }), copy.denied],
  ['404', () => new Response('', { status: 404 }), copy.notFound],
  ['410', () => new Response('', { status: 410 }), copy.notFound],
  ['500', () => new Response(LECTURE, { status: 500 }), copy.serverStatus(500)],
  ['无法连接', () => new TypeError('fetch failed'), copy.unreachable],
  ['网页', () => '<!doctype html><title>登录</title>', copy.notCalendar],
  ['空内容', () => '', copy.notCalendar],
  ['过大', () => `${LECTURE}${' '.repeat(5 * 1024 * 1024)}`, copy.tooLarge],
];

for (const [name, reply, reason] of FAILURES) {
  test(`失败原因（${name}）：添加时不写入，更新时保留原有条目`, async () => {
    const empty = new MemoryStorage();
    await assert.rejects(addCalendarFeed(empty, { url: `${HOST}/a.ics`, name: '' }, context(server({ [`${HOST}/a.ics`]: reply() }).fetcher)), {
      message: reason,
    });
    assert.equal(await empty.readMeta(CALENDAR_FEEDS_META_KEY), undefined);

    const before = feedOf('a', { truncated: true, unsupported: 2 });
    const storage = await storageWith(before);
    const result = await refreshCalendarFeeds(storage, context(server({ [`${HOST}/a.ics`]: reply() }).fetcher));
    assert.deepEqual(result, { updated: 0, failed: 1 });
    assert.deepEqual(await readCalendarFeeds(storage), [{ ...before, checkedAt: NOW, error: reason }]);
  });
}

test('服务器 20 秒没有响应时中止', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let asked = (): void => {};
  const requested = new Promise<void>((resolve) => {
    asked = resolve;
  });
  const fetcher = ((_url: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      asked();
    })) as typeof fetch;
  const adding = addCalendarFeed(new MemoryStorage(), { url: `${HOST}/a.ics`, name: '' }, context(fetcher));
  let settled = false;
  adding.catch(() => undefined).finally(() => {
    settled = true;
  });
  await requested;
  t.mock.timers.tick(19_999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  t.mock.timers.tick(1);
  await assert.rejects(adding, { message: copy.timeout });
});

test('日历开头可以有 BOM 与空行', async () => {
  // 用字节写 BOM，免得被 Response 之外的环节去掉
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(`\r\n${LECTURE}`)]);
  const { fetcher } = server({ [`${HOST}/a.ics`]: new Response(bytes) });
  assert.deepEqual(titles(await addCalendarFeed(new MemoryStorage(), { url: `${HOST}/a.ics`, name: '' }, context(fetcher))), ['讲座']);
});

// ---------- 更新 ----------

test('更新间隔：成功后 6 小时，失败后 1 小时，时间回调也算到期', () => {
  assert.deepEqual([FEED_REFRESH_MS, FEED_RETRY_MS], [6 * 3_600_000, 3_600_000]);
  const due = (waited: number, error: string | null): boolean => feedDue({ checkedAt: NOW - waited, error }, NOW);
  assert.deepEqual([due(FEED_REFRESH_MS - 1, null), due(FEED_REFRESH_MS, null)], [false, true]);
  assert.deepEqual([due(FEED_RETRY_MS - 1, '失败'), due(FEED_RETRY_MS, '失败')], [false, true]);
  assert.deepEqual([due(0, null), due(-1, null)], [false, true]);
});

test('只更新到时间的；all 时全部更新；更新成功清掉失败原因', async () => {
  const fresh = feedOf('fresh', { checkedAt: NOW - 1 });
  const failed = feedOf('failed', { checkedAt: NOW - FEED_RETRY_MS, error: copy.unreachable, truncated: true, unsupported: 3 });
  const storage = await storageWith(fresh, failed);
  const { fetcher, urls } = server({
    [fresh.url]: async () => new Response(calendar([['新的', '20261014']], '改了名')),
    [failed.url]: async () => new Response(LECTURE),
  });
  assert.deepEqual(await refreshCalendarFeeds(storage, context(fetcher)), { updated: 1, failed: 0 });
  assert.deepEqual(urls, [failed.url]);
  const [kept, updated] = await readCalendarFeeds(storage);
  assert.deepEqual(kept, fresh);
  assert.deepEqual(
    [updated?.error, updated?.updatedAt, updated?.checkedAt, updated?.truncated, updated?.unsupported, titles(updated)],
    [null, NOW, NOW, false, 0, ['讲座']],
  );

  assert.deepEqual(await refreshCalendarFeeds(storage, context(fetcher, NOW + 1)), { updated: 0, failed: 0 });
  assert.equal(urls.length, 1);
  assert.deepEqual(await refreshCalendarFeeds(storage, { ...context(fetcher, NOW + 1), all: true }), { updated: 2, failed: 0 });
  const [renamed] = await readCalendarFeeds(storage);
  // 名称是订阅时定的，不随日历改
  assert.deepEqual([renamed?.name, titles(renamed)], ['fresh', ['新的']]);
});

test('一个失败不影响另一个更新', async () => {
  const [good, bad] = [feedOf('good'), feedOf('bad')];
  const storage = await storageWith(bad, good);
  const { fetcher } = server({ [good.url]: LECTURE, [bad.url]: new Error('断网') });
  assert.deepEqual(await refreshCalendarFeeds(storage, context(fetcher)), { updated: 1, failed: 1 });
  const feeds = await readCalendarFeeds(storage);
  assert.deepEqual(feeds.map((feed) => [feed.id, feed.error, titles(feed)]), [
    ['bad', copy.unreachable, ['bad 的旧条目']],
    ['good', null, ['讲座']],
  ]);
});

test('没有订阅或都没到时间时不写库', async () => {
  const { fetcher } = server({});
  const empty = new MemoryStorage();
  assert.deepEqual(await refreshCalendarFeeds(empty, { ...context(fetcher), all: true }), { updated: 0, failed: 0 });
  assert.equal(await empty.readMeta(CALENDAR_FEEDS_META_KEY), undefined);
});

test('更新期间增删订阅：新加的不丢，删掉的不回来', async () => {
  const [stay, gone] = [feedOf('stay'), feedOf('gone')];
  const storage = await storageWith(stay, gone);
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const slow = async (): Promise<Response> => {
    await gate;
    return new Response(LECTURE);
  };
  const { fetcher } = server({ [stay.url]: slow, [gone.url]: slow, [`${HOST}/added.ics`]: calendar([['新加的', '20261015']]) });
  const refreshing = refreshCalendarFeeds(storage, context(fetcher));
  await removeCalendarFeed(storage, 'gone');
  await addCalendarFeed(storage, { url: `${HOST}/added.ics`, name: 'added' }, context(fetcher));
  release();
  await refreshing;
  assert.deepEqual((await readCalendarFeeds(storage)).map((feed) => [feed.name, titles(feed)]), [
    ['stay', ['讲座']],
    ['added', ['新加的']],
  ]);
});

test('取消订阅只去掉那一个；写入失败后还能继续改', async () => {
  const storage = await storageWith(feedOf('a'), feedOf('b'));
  const write = storage.writeMeta.bind(storage);
  storage.writeMeta = async () => {
    throw new Error('磁盘已满');
  };
  await assert.rejects(removeCalendarFeed(storage, 'a'), /磁盘已满/);
  storage.writeMeta = write;
  await removeCalendarFeed(storage, 'a');
  await removeCalendarFeed(storage, '没有这个');
  assert.deepEqual((await readCalendarFeeds(storage)).map((feed) => feed.id), ['b']);
});

// ---------- 修改 ----------

/** 放行前一直等着的应答；`asked` 在收到请求时完成。 */
function held(text: string): { reply: () => Promise<Response>; asked: Promise<void>; release: () => void } {
  let release = (): void => {};
  let ask = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const asked = new Promise<void>((resolve) => {
    ask = resolve;
  });
  const reply = async (): Promise<Response> => {
    ask();
    await gate;
    return new Response(text);
  };
  return { reply, asked, release };
}

test('只改名称：不联网，条目与更新时刻不动，其他订阅不受影响', async () => {
  const [a, b] = [feedOf('a', { error: copy.unreachable, truncated: true, unsupported: 2 }), feedOf('b')];
  const storage = await storageWith(a, b);
  const { fetcher, urls } = server({});
  // 地址换种写法仍是同一个
  const saved = await editCalendarFeed(storage, 'a', { url: 'webcal://CAL.example.com/a.ics', name: ' 我的校历 ' }, context(fetcher));
  assert.deepEqual(saved, { ...a, name: '我的校历' });
  assert.deepEqual(await readCalendarFeeds(storage), [saved, b]);
  assert.deepEqual(urls, []);
});

test('换地址：重新读取，换掉条目并清掉失败原因，id 与位置不变', async () => {
  const [a, b] = [feedOf('a', { error: copy.notFound, truncated: true, unsupported: 2 }), feedOf('b')];
  const storage = await storageWith(a, b);
  const { fetcher, urls } = server({ [`${HOST}/new.ics`]: LECTURE });
  const saved = await editCalendarFeed(storage, 'a', { url: 'webcal://cal.example.com/new.ics', name: 'a' }, context(fetcher));
  assert.deepEqual(saved, {
    id: 'a',
    name: 'a',
    url: `${HOST}/new.ics`,
    updatedAt: NOW,
    checkedAt: NOW,
    error: null,
    truncated: false,
    unsupported: 0,
    entries: [entryOf({ start: at('2026-10-14', '20:00'), end: at('2026-10-14', '21:00') })],
  });
  assert.deepEqual(await readCalendarFeeds(storage), [saved, b]);
  assert.deepEqual(urls, [`${HOST}/new.ics`]);
});

test('清空名称：重新读取，用日历自带的名称，没有时用主机名', async () => {
  for (const [text, expected] of [[LECTURE, '校历'], [calendar([]), 'cal.example.com']] as const) {
    const storage = await storageWith(feedOf('a'));
    const { fetcher, urls } = server({ [`${HOST}/a.ics`]: text });
    const saved = await editCalendarFeed(storage, 'a', { url: `${HOST}/a.ics`, name: '  ' }, context(fetcher));
    assert.deepEqual([saved.name, saved.updatedAt], [expected, NOW]);
    assert.deepEqual(await readCalendarFeeds(storage), [saved]);
    assert.deepEqual(urls, [`${HOST}/a.ics`]);
  }
});

for (const [name, reply, reason] of FAILURES) {
  test(`修改时读取失败（${name}）：保持原样`, async () => {
    const storage = await storageWith(feedOf('a'), feedOf('b'));
    const before = await storage.readMeta(CALENDAR_FEEDS_META_KEY);
    for (const input of [{ url: `${HOST}/new.ics`, name: '新名称' }, { url: `${HOST}/a.ics`, name: '' }]) {
      const { fetcher } = server({ [input.url]: reply() });
      await assert.rejects(editCalendarFeed(storage, 'a', input, context(fetcher)), { message: reason });
      assert.equal(await storage.readMeta(CALENDAR_FEEDS_META_KEY), before);
    }
  });
}

test('修改：地址无效、与其他订阅重复、订阅已不存在时不联网，也不改动', async () => {
  const storage = await storageWith(feedOf('a'), feedOf('b'));
  const before = await storage.readMeta(CALENDAR_FEEDS_META_KEY);
  const { fetcher, urls } = server({});
  const edit = (id: string, url: string) => editCalendarFeed(storage, id, { url, name: '新名称' }, context(fetcher));
  await assert.rejects(edit('a', '校历'), { message: copy.badUrl });
  await assert.rejects(edit('a', ''), { message: copy.badUrl });
  await assert.rejects(edit('a', 'webcal://CAL.example.com/b.ics'), { message: copy.duplicate });
  await assert.rejects(edit('没有这个', `${HOST}/new.ics`), { message: copy.gone });
  assert.equal(await storage.readMeta(CALENDAR_FEEDS_META_KEY), before);
  assert.deepEqual(urls, []);
});

test('修改期间被取消或地址被别的订阅占用：报错，不写回', async () => {
  const input = { url: `${HOST}/new.ics`, name: 'a' };
  const cancelled = await storageWith(feedOf('a'), feedOf('b'));
  const first = held(LECTURE);
  const editing = editCalendarFeed(cancelled, 'a', input, context(server({ [input.url]: first.reply }).fetcher));
  await first.asked;
  await removeCalendarFeed(cancelled, 'a');
  first.release();
  await assert.rejects(editing, { message: copy.gone });
  assert.deepEqual(await readCalendarFeeds(cancelled), [feedOf('b')]);

  const taken = await storageWith(feedOf('a'));
  const second = held(LECTURE);
  const moving = editCalendarFeed(taken, 'a', input, context(server({ [input.url]: second.reply }).fetcher));
  await second.asked;
  await addCalendarFeed(taken, { url: input.url, name: '先到' }, context(server({ [input.url]: LECTURE }).fetcher));
  second.release();
  await assert.rejects(moving, { message: copy.duplicate });
  assert.deepEqual((await readCalendarFeeds(taken)).map((feed) => [feed.name, feed.url]), [['a', `${HOST}/a.ics`], ['先到', input.url]]);
});

test('更新期间换了地址：旧地址的内容与失败原因都作废，其他订阅照常更新', async () => {
  for (const outcome of ['成功', '失败']) {
    const storage = await storageWith(feedOf('a'), feedOf('b'));
    const old = held(outcome === '成功' ? calendar([['旧地址的', '20261015']]) : '不是日历');
    const refreshing = refreshCalendarFeeds(storage, context(server({ [`${HOST}/a.ics`]: old.reply, [`${HOST}/b.ics`]: LECTURE }).fetcher));
    await old.asked;
    const later = NOW + 1000;
    const saved = await editCalendarFeed(
      storage,
      'a',
      { url: `${HOST}/new.ics`, name: 'a' },
      context(server({ [`${HOST}/new.ics`]: calendar([['新地址的', '20261015']]) }).fetcher, later),
    );
    old.release();
    await refreshing;
    const [a, b] = await readCalendarFeeds(storage);
    assert.deepEqual(a, saved, outcome);
    assert.deepEqual([a?.url, a?.updatedAt, a?.error, titles(a)], [`${HOST}/new.ics`, later, null, ['新地址的']], outcome);
    assert.deepEqual(titles(b), ['讲座'], outcome);
  }
});

test('更新期间只改了名称：新名称与新内容都留下', async () => {
  const storage = await storageWith(feedOf('a'));
  const slow = held(LECTURE);
  const { fetcher } = server({ [`${HOST}/a.ics`]: slow.reply });
  const refreshing = refreshCalendarFeeds(storage, context(fetcher));
  await slow.asked;
  await editCalendarFeed(storage, 'a', { url: `${HOST}/a.ics`, name: '新名称' }, context(fetcher));
  slow.release();
  await refreshing;
  assert.deepEqual((await readCalendarFeeds(storage)).map((feed) => [feed.name, titles(feed)]), [['新名称', ['讲座']]]);
});

// ---------- 坏数据 ----------

test('存的内容坏了：整体不对时当作没有，个别不对时丢掉那几个', async () => {
  const read = async (raw: string): Promise<CalendarFeed[]> => {
    const storage = new MemoryStorage();
    await storage.writeMeta(CALENDAR_FEEDS_META_KEY, raw);
    return readCalendarFeeds(storage);
  };
  for (const raw of ['', '{', 'null', '{}', '"文字"', '3']) assert.deepEqual(await read(raw), [], raw);

  const good = feedOf('good');
  const { url: _url, ...noUrl } = feedOf('no-url');
  assert.deepEqual(await read(JSON.stringify([null, 1, [], noUrl, { ...good, id: 3 }, good])), [good]);

  const [bare] = await read(JSON.stringify([{ id: 'x', name: '名', url: HOST, updatedAt: '昨天', error: 5, truncated: 1, entries: {} }]));
  assert.deepEqual(bare, { id: 'x', name: '名', url: HOST, updatedAt: 0, checkedAt: 0, error: null, truncated: false, unsupported: 0, entries: [] });

  const entries = [null, '文字', { title: '缺时间' }, { ...entryOf(), start: null }, entryOf()];
  assert.deepEqual((await read(JSON.stringify([{ ...good, entries }])))[0]?.entries, [entryOf()]);
});

// ---------- 重复读取 ----------

test('原文没变时返回同一个对象，改动后返回新内容', async () => {
  const storage = await storageWith(feedOf('a'));
  const first = await readCalendarFeeds(storage);
  assert.deepEqual(first, [feedOf('a')]);
  assert.equal(await readCalendarFeeds(storage), first);

  await storage.writeMeta(CALENDAR_FEEDS_META_KEY, JSON.stringify([feedOf('a'), feedOf('b')]));
  const changed = await readCalendarFeeds(storage);
  assert.deepEqual(changed.map((feed) => feed.id), ['a', 'b']);
  assert.equal(await readCalendarFeeds(storage), changed);

  await removeCalendarFeed(storage, 'a');
  assert.deepEqual((await readCalendarFeeds(storage)).map((feed) => feed.id), ['b']);
  assert.deepEqual(changed.map((feed) => feed.id), ['a', 'b'], '之前读到的不被改动');
  assert.deepEqual(await readCalendarFeeds(new MemoryStorage()), [], '换到没有订阅的库不沿用');
});

test('读失败与坏 JSON 时返回空数组，恢复后能读到', async () => {
  const good = JSON.stringify([feedOf('a')]);
  let reply: () => Promise<string | undefined> = async () => good;
  const storage = { readMeta: () => reply() };
  const ids = async (): Promise<string[]> => (await readCalendarFeeds(storage)).map((feed) => feed.id);
  const broken: Array<[label: string, reply: () => Promise<string | undefined>]> = [
    ['读失败', async () => Promise.reject(new Error('磁盘忙'))],
    ['坏 JSON', async () => good.slice(0, -1)],
    ['结构不对', async () => '{}'],
    ['没有内容', async () => undefined],
  ];
  assert.deepEqual(await ids(), ['a']);
  for (const [label, fail] of broken) {
    reply = fail;
    // 连读两次：第二次也不能退回之前的内容
    assert.deepEqual([await ids(), await ids()], [[], []], label);
    reply = async () => good;
    assert.deepEqual(await ids(), ['a'], `${label}后恢复`);
  }
});

// ---------- 日志 ----------

test('日志只记主机名，不含路径、查询串与账号', async () => {
  const previous = logLevel();
  applyLogSettings({ level: 'debug', fileEnabled: false });
  try {
    const url = 'https://name:pass-secret@cal.example.com/private/path-secret.ics?token=query-secret';
    const storage = new MemoryStorage();
    const ok = server({ [url]: LECTURE });
    const broken = server({ [url]: new Error(`error sending request for url (${url})`) });
    const marker = logEntries().length;
    await addCalendarFeed(storage, { url, name: '' }, context(ok.fetcher));
    await refreshCalendarFeeds(storage, { ...context(broken.fetcher), all: true });
    await assert.rejects(addCalendarFeed(new MemoryStorage(), { url, name: '' }, context(broken.fetcher)));
    const written = JSON.stringify(logEntries().slice(marker));
    assert.ok(written.includes('https://cal.example.com'), written);
    assert.doesNotMatch(written, /secret|private|token|name:/);
  } finally {
    applyLogSettings({ level: previous, fileEnabled: false });
  }
});

// ---------- 某一天的条目 ----------

const clock = (epoch: number | null): string | null => (epoch === null ? null : `${formatDate(epoch, TIME_ZONE)} ${formatTime(epoch, TIME_ZONE)}`);
const itemsOn = (entry: FeedEntry, date: string, zone = TIME_ZONE) =>
  feedItemsOn([feedOf('f', { entries: [entry] })], date, zone).map((item) => [clock(item.startAt), clock(item.endAt), clock(item.doneAt)]);

test('跨天：首日只有开始，中间没有起止，末日只有结束', () => {
  const entry = entryOf({ start: at('2026-10-12', '22:00'), end: at('2026-10-14', '09:00') });
  assert.deepEqual(itemsOn(entry, '2026-10-11'), []);
  assert.deepEqual(itemsOn(entry, '2026-10-12'), [['2026-10-12 22:00', null, '2026-10-13 00:00']]);
  assert.deepEqual(itemsOn(entry, '2026-10-13'), [[null, null, '2026-10-14 00:00']]);
  assert.deepEqual(itemsOn(entry, '2026-10-14'), [[null, '2026-10-14 09:00', '2026-10-14 09:00']]);
  assert.deepEqual(itemsOn(entry, '2026-10-15'), []);
});

test('零点边界：零点结束的只算前一天，零点开始的只算当天，没有时长的没有结束', () => {
  const ends = entryOf({ start: at(TODAY, '22:00'), end: at('2026-10-14', '00:00') });
  assert.deepEqual(itemsOn(ends, TODAY), [['2026-10-13 22:00', '2026-10-14 00:00', '2026-10-14 00:00']]);
  assert.deepEqual(itemsOn(ends, '2026-10-14'), []);
  const starts = entryOf({ start: at(TODAY, '00:00'), end: at(TODAY, '01:00') });
  assert.deepEqual(itemsOn(starts, '2026-10-12'), []);
  assert.deepEqual(itemsOn(starts, TODAY), [['2026-10-13 00:00', '2026-10-13 01:00', '2026-10-13 01:00']]);
  const moment = entryOf({ start: at(TODAY, '00:00'), end: at(TODAY, '00:00') });
  assert.deepEqual(itemsOn(moment, '2026-10-12'), []);
  assert.deepEqual(itemsOn(moment, TODAY), [['2026-10-13 00:00', null, '2026-10-14 00:00']]);
});

test('全天条目按日期显示，换显示时区不挪日子；有钟点的按显示时区算哪一天', () => {
  const allDay = entryOf({ start: at(TODAY, '00:00'), end: at('2026-10-15', '00:00'), days: { first: TODAY, last: '2026-10-14' } });
  for (const zone of [TIME_ZONE, 'America/New_York']) {
    assert.deepEqual(
      ['2026-10-12', TODAY, '2026-10-14', '2026-10-15'].map((date) => itemsOn(allDay, date, zone).length),
      [0, 1, 1, 0],
      zone,
    );
  }
  assert.deepEqual(itemsOn(allDay, TODAY), [[null, null, '2026-10-14 00:00']]);
  const morning = entryOf({ start: at(TODAY, '08:00'), end: at(TODAY, '09:00') });
  assert.equal(itemsOn(morning, '2026-10-12', 'America/New_York').length, 1);
  assert.equal(itemsOn(morning, TODAY, 'America/New_York').length, 0);
});

test('夏令时回拨那天有 25 小时，末尾一小时仍算当天', () => {
  const zone = 'America/New_York';
  const late = entryOf({ start: at('2026-11-01', '23:30', zone), end: at('2026-11-02', '00:30', zone) });
  assert.equal(itemsOn(late, '2026-11-01', zone).length, 1);
  assert.equal(itemsOn(late, '2026-11-02', zone).length, 1);
  assert.equal(itemsOn(late, '2026-10-31', zone).length, 0);
});

// ---------- 时间线 ----------

function timeline(entries: FeedEntry[], date = TODAY, now = NOW): TimelineItem[] {
  return buildTimeline(appDataOf({ timeZone: TIME_ZONE, today: TODAY, feeds: [feedOf('f', { name: '校历', entries })] }), date, now);
}

test('时间线：订阅条目标为「订阅」，只读，不带事件行', () => {
  const [item] = timeline([entryOf({ location: '礼堂', note: '带校园卡' })]);
  assert.ok(item);
  assert.deepEqual(
    [item.kind, item.nature, item.title, item.location, item.detail, item.startText, item.endText, item.statusText],
    ['feed', '订阅', '讲座', '礼堂', '校历 · 带校园卡', '14:00', '15:30', null],
  );
  assert.deepEqual([item.checkable, item.done, item.event, item.lessonTarget], [false, false, undefined, undefined]);
  assert.equal(timeline([entryOf()])[0]?.detail, '校历');
});

test('时间线：订阅条目不能多选，自己的条目照常', () => {
  const todo = eventRowOf({ id: 'mine', title: '交作业', on_date: TODAY });
  const items = buildTimeline(appDataOf({ timeZone: TIME_ZONE, today: TODAY, todos: [todo], feeds: [feedOf('f', { entries: [entryOf()] })] }), TODAY, NOW);
  assert.deepEqual(items.map((item) => item.kind), ['todo', 'feed']);
  assert.deepEqual(selectableEvents(items).map((event) => event.id), ['mine']);
});

test('时间线：过去的归入已完成，进行中的标出来', () => {
  const items = timeline([
    entryOf({ title: '早上', start: at(TODAY, '08:00'), end: at(TODAY, '10:30') }),
    entryOf({ title: '正在', start: at(TODAY, '10:00'), end: at(TODAY, '11:00') }),
    entryOf({ title: '下午' }),
  ]);
  const { main, completed } = splitTimeline(items);
  assert.deepEqual(completed.map((item) => [item.title, item.autoDone, item.done, item.running]), [['早上', true, false, false]]);
  assert.deepEqual(main.map((item) => [item.title, item.running]), [['正在', true], ['下午', false]]);
});

test('时间线：全天条目写「全天」，当天不算完成，过了当天才算', () => {
  const entries = [entryOf({ start: at(TODAY, '00:00'), end: at('2026-10-15', '00:00'), days: { first: TODAY, last: '2026-10-14' } })];
  const [today] = timeline(entries, TODAY, at(TODAY, '23:59'));
  assert.deepEqual([today?.statusText, today?.startText, today?.endText, today?.completed, today?.running], [timelineCopy.allDay, null, null, false, false]);
  assert.equal(timeline(entries, TODAY, at('2026-10-14', '00:00'))[0]?.completed, true);
  assert.equal(timeline(entries, '2026-10-14', at('2026-10-14', '00:00'))[0]?.completed, false);
});

test('时间线：跨天条目首日写开始，中间写「全天」，末日写结束', () => {
  const entries = [entryOf({ start: at('2026-10-12', '22:00'), end: at('2026-10-14', '09:00') })];
  const shown = ['2026-10-12', '2026-10-13', '2026-10-14'].map((date) => {
    const [item] = timeline(entries, date);
    return [item?.startText, item?.statusText, item?.endText, item?.completed];
  });
  assert.deepEqual(shown, [
    ['22:00', null, null, true],
    [null, timelineCopy.allDay, null, false],
    [null, null, '09:00', false],
  ]);
});

test('时间线：没有订阅时不受影响', () => {
  assert.deepEqual(buildTimeline(appDataOf({ timeZone: TIME_ZONE, today: TODAY }), TODAY, NOW), []);
});

// ---------- 备份与分享 ----------

test('备份与分享都不带订阅；导入带有订阅的备份也不会写进来', async () => {
  const storage = await storageWith(feedOf('a', { url: `${HOST}/feed-secret.ics` }));
  await seedStorage(storage);
  assert.equal(BACKUP_META_KEYS.includes(CALENDAR_FEEDS_META_KEY), false);
  const backup = await exportBackup(storage, { now: NOW });
  const share = await exportSemesterShare(storage, SEMESTER_ID, NOW);
  for (const payload of [backup, share]) assert.doesNotMatch(JSON.stringify(payload), /calendar_feeds|feed-secret|旧条目/);

  const before = await storage.readMeta(CALENDAR_FEEDS_META_KEY);
  const foreign = { ...backup, meta: { ...backup.meta, [CALENDAR_FEEDS_META_KEY]: '[]' } };
  for (const mode of IMPORT_MODES) {
    await importBackup(storage, foreign, { mode, now: NOW });
    assert.equal(await storage.readMeta(CALENDAR_FEEDS_META_KEY), before, mode);
  }
});
