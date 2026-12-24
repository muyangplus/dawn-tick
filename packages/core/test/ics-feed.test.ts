import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarNameOf, FEED_ENTRY_LIMIT, feedEntries, type FeedEntry } from '../src/import/ics-feed.ts';
import { parseIcs } from '../src/import/ics-parse.ts';
import { dateWallClockToEpoch, formatDate, formatTime } from '../src/time.ts';

const SHANGHAI = 'Asia/Shanghai';
const NEW_YORK = 'America/New_York';

type Result = ReturnType<typeof feedEntries>;
interface Range {
  from: string;
  to: string;
  timeZone?: string;
}

/** 每个参数是一个 VEVENT 的各行；没写 SUMMARY 的补上。 */
function feed(range: Range, ...events: string[][]): Result {
  const timeZone = range.timeZone ?? SHANGHAI;
  const body = events.flatMap((lines, index) => [
    'BEGIN:VEVENT',
    ...(lines.some((line) => line.startsWith('SUMMARY')) ? [] : [`SUMMARY:事件${index + 1}`]),
    ...lines,
    'END:VEVENT',
  ]);
  const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', ...body, 'END:VCALENDAR', ''].join('\r\n');
  return feedEntries(parseIcs(text, { defaultTimeZone: timeZone }), { from: range.from, to: range.to, timeZone });
}

const datesOf = (result: Result, timeZone = SHANGHAI): string[] => result.entries.map((entry) => formatDate(entry.start, timeZone));
const local = (epoch: number, timeZone = SHANGHAI): string => `${formatDate(epoch, timeZone)} ${formatTime(epoch, timeZone)}`;
const startsOf = (result: Result, timeZone = SHANGHAI): string[] => result.entries.map((entry) => local(entry.start, timeZone));
const daysOf = (result: Result): Array<FeedEntry['days']> => result.entries.map((entry) => entry.days);
/** 「1997-09: 2 4」写成日期数组 */
const dates = (...months: string[]): string[] =>
  months.flatMap((item) => {
    const [month = '', days = ''] = item.split(':');
    return days.trim().split(/\s+/).map((day) => `${month}-${day.padStart(2, '0')}`);
  });

/** RFC 5545 3.8.5.3 的例子：都是纽约 09:00 开始。`to` 决定看到哪天为止。 */
const RFC_EXAMPLES: Array<{ name: string; start: string; rule: string; to: string; expected: string[]; exdate?: string }> = [
  { name: '每天，COUNT', start: '19970902', rule: 'FREQ=DAILY;COUNT=10', to: '1998-12-31', expected: dates('1997-09:2 3 4 5 6 7 8 9 10 11') },
  { name: '每 10 天', start: '19970902', rule: 'FREQ=DAILY;INTERVAL=10;COUNT=5', to: '1998-12-31', expected: dates('1997-09:2 12 22', '1997-10:2 12') },
  { name: '每 2 天，没有结束', start: '19970902', rule: 'FREQ=DAILY;INTERVAL=2', to: '1997-09-10', expected: dates('1997-09:2 4 6 8 10') },
  { name: '每周，COUNT', start: '19970902', rule: 'FREQ=WEEKLY;COUNT=5', to: '1998-12-31', expected: dates('1997-09:2 9 16 23 30') },
  {
    name: '每周二、四，UNTIL 时刻',
    start: '19970902',
    rule: 'FREQ=WEEKLY;UNTIL=19971007T000000Z;WKST=SU;BYDAY=TU,TH',
    to: '1998-12-31',
    expected: dates('1997-09:2 4 9 11 16 18 23 25 30', '1997-10:2'),
  },
  {
    name: '隔周一、三、五',
    start: '19970901',
    rule: 'FREQ=WEEKLY;INTERVAL=2;UNTIL=19971224T000000Z;WKST=SU;BYDAY=MO,WE,FR',
    to: '1998-12-31',
    expected: dates('1997-09:1 3 5 15 17 19 29', '1997-10:1 3 13 15 17 27 29 31', '1997-11:10 12 14 24 26 28', '1997-12:8 10 12 22'),
  },
  {
    name: '每月第一个周五',
    start: '19970905',
    rule: 'FREQ=MONTHLY;COUNT=10;BYDAY=1FR',
    to: '1998-12-31',
    expected: dates('1997-09:5', '1997-10:3', '1997-11:7', '1997-12:5', '1998-01:2', '1998-02:6', '1998-03:6', '1998-04:3', '1998-05:1', '1998-06:5'),
  },
  {
    name: '隔月第一个和最后一个周日',
    start: '19970907',
    rule: 'FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU',
    to: '1998-12-31',
    expected: dates('1997-09:7 28', '1997-11:2 30', '1998-01:4 25', '1998-03:1 29', '1998-05:3 31'),
  },
  {
    name: '每月倒数第二个周一',
    start: '19970922',
    rule: 'FREQ=MONTHLY;COUNT=6;BYDAY=-2MO',
    to: '1998-12-31',
    expected: dates('1997-09:22', '1997-10:20', '1997-11:17', '1997-12:22', '1998-01:19', '1998-02:16'),
  },
  {
    name: '每月倒数第三天',
    start: '19970928',
    rule: 'FREQ=MONTHLY;BYMONTHDAY=-3',
    to: '1998-02-28',
    expected: dates('1997-09:28', '1997-10:29', '1997-11:28', '1997-12:29', '1998-01:29', '1998-02:26'),
  },
  {
    name: '每月第一天和最后一天',
    start: '19970930',
    rule: 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1',
    to: '1998-12-31',
    expected: dates('1997-09:30', '1997-10:1 31', '1997-11:1 30', '1997-12:1 31', '1998-01:1 31', '1998-02:1'),
  },
  {
    name: '每 18 个月的 10 到 15 日',
    start: '19970910',
    rule: 'FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12,13,14,15',
    to: '2000-12-31',
    expected: dates('1997-09:10 11 12 13 14 15', '1999-03:10 11 12 13'),
  },
  {
    name: '每年六月、七月',
    start: '19970610',
    rule: 'FREQ=YEARLY;COUNT=5;BYMONTH=6,7',
    to: '2001-12-31',
    expected: ['1997-06-10', '1997-07-10', '1998-06-10', '1998-07-10', '1999-06-10'],
  },
  { name: '每年第 20 个周一', start: '19970519', rule: 'FREQ=YEARLY;BYDAY=20MO', to: '1999-12-31', expected: ['1997-05-19', '1998-05-18', '1999-05-17'] },
  {
    name: '每年三月的周四',
    start: '19970313',
    rule: 'FREQ=YEARLY;BYMONTH=3;BYDAY=TH',
    to: '1998-12-31',
    expected: dates('1997-03:13 20 27', '1998-03:5 12 19 26'),
  },
  {
    name: '13 日又是周五，首次用 EXDATE 去掉',
    start: '19970902',
    rule: 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13',
    exdate: '19970902T090000',
    to: '2000-12-31',
    expected: ['1998-02-13', '1998-03-13', '1998-11-13', '1999-08-13', '2000-10-13'],
  },
  {
    name: '每 4 年十一月第一个周一后的周二',
    start: '19961105',
    rule: 'FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8',
    to: '2004-12-31',
    expected: ['1996-11-05', '2000-11-07', '2004-11-02'],
  },
  {
    name: 'BYSETPOS 取第 3 个',
    start: '19970904',
    rule: 'FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3',
    to: '1998-12-31',
    expected: ['1997-09-04', '1997-10-07', '1997-11-06'],
  },
  {
    name: 'BYSETPOS 取倒数第 2 个工作日',
    start: '19970929',
    rule: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2',
    to: '1998-03-31',
    expected: ['1997-09-29', '1997-10-30', '1997-11-27', '1997-12-30', '1998-01-29', '1998-02-26', '1998-03-30'],
  },
  {
    name: '二月没有 30 日，跳过且不计入 COUNT',
    start: '20070115',
    rule: 'FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5',
    to: '2008-12-31',
    expected: ['2007-01-15', '2007-01-30', '2007-02-15', '2007-03-15', '2007-03-30'],
  },
  {
    name: '隔周二、日，一周从周一开始',
    start: '19970805',
    rule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO',
    to: '1998-12-31',
    expected: dates('1997-08:5 10 19 24'),
  },
  {
    name: '隔周二、日，一周从周日开始',
    start: '19970805',
    rule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU',
    to: '1998-12-31',
    expected: dates('1997-08:5 17 19 31'),
  },
];

for (const { name, start, rule, to, expected, exdate } of RFC_EXAMPLES) {
  test(`RFC 5545 例子：${name}`, () => {
    const lines = [`DTSTART;TZID=${NEW_YORK}:${start}T090000`, `RRULE:${rule}`];
    if (exdate !== undefined) lines.push(`EXDATE;TZID=${NEW_YORK}:${exdate}`);
    const result = feed({ from: '1996-01-01', to, timeZone: NEW_YORK }, lines);
    assert.deepEqual(datesOf(result, NEW_YORK), expected);
    assert.ok(result.entries.every((entry) => formatTime(entry.start, NEW_YORK) === '09:00'), '钟点都是 09:00');
    assert.equal(result.unsupported, 0);
  });
}

test('RFC 5545 例子：每天到圣诞前，跨夏令时共 113 次', () => {
  const result = feed({ from: '1997-01-01', to: '1998-12-31', timeZone: NEW_YORK }, [
    `DTSTART;TZID=${NEW_YORK}:19970902T090000`,
    'RRULE:FREQ=DAILY;UNTIL=19971224T000000Z',
  ]);
  assert.equal(result.entries.length, 113);
  assert.equal(local(result.entries.at(-1)!.start, NEW_YORK), '1997-12-23 09:00');
});

test('UNTIL：日期含当天，时刻含正好那一次，早一秒就不含', () => {
  const until = (value: string): string[] =>
    datesOf(feed({ from: '2026-09-01', to: '2026-12-31' }, ['DTSTART:20260907T200000', `RRULE:FREQ=DAILY;UNTIL=${value}`]));
  const three = ['2026-09-07', '2026-09-08', '2026-09-09'];
  assert.deepEqual(until('20260909'), three);
  assert.deepEqual(until('20260909T120000Z'), three);
  assert.deepEqual(until('20260909T115959Z'), three.slice(0, 2));
  assert.deepEqual(until('20260909T200000'), three);
});

test('COUNT：被 EXDATE 排除的也算次数，日期与时刻两种写法都认', () => {
  const lines = ['DTSTART:20260907T080000', 'RRULE:FREQ=WEEKLY;COUNT=4'];
  const range = { from: '2026-09-01', to: '2026-12-31' };
  assert.deepEqual(datesOf(feed(range, [...lines, 'EXDATE:20260914T080000'])), ['2026-09-07', '2026-09-21', '2026-09-28']);
  assert.deepEqual(datesOf(feed(range, [...lines, 'EXDATE;VALUE=DATE:20260907,20260928'])), ['2026-09-14', '2026-09-21']);
  // UTC 写法的同一时刻
  assert.deepEqual(datesOf(feed(range, [...lines, 'EXDATE:20260921T000000Z'])), ['2026-09-07', '2026-09-14', '2026-09-28']);
});

test('每月 31 日跳过短月，每年 2 月 29 日只在闰年', () => {
  const monthly = feed({ from: '2026-01-01', to: '2026-12-31' }, ['DTSTART:20260131T100000', 'RRULE:FREQ=MONTHLY']);
  assert.deepEqual(datesOf(monthly), ['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31', '2026-08-31', '2026-10-31', '2026-12-31']);
  const counted = feed({ from: '2026-01-01', to: '2027-12-31' }, ['DTSTART:20260131T100000', 'RRULE:FREQ=MONTHLY;COUNT=3']);
  assert.deepEqual(datesOf(counted), ['2026-01-31', '2026-03-31', '2026-05-31']);
  const leap = feed({ from: '2024-01-01', to: '2033-12-31' }, ['DTSTART;VALUE=DATE:20240229', 'RRULE:FREQ=YEARLY']);
  assert.deepEqual(datesOf(leap), ['2024-02-29', '2028-02-29', '2032-02-29']);
  const lastDay = feed({ from: '2027-01-01', to: '2028-03-31' }, ['DTSTART:20270228T100000', 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1']);
  assert.deepEqual(datesOf(lastDay), ['2027-02-28', '2028-02-29']);
});

test('BYDAY 带序号：第二个周一，没有第五个的月份跳过', () => {
  const second = feed({ from: '2026-09-01', to: '2026-12-31' }, ['DTSTART:20260914T190000', 'RRULE:FREQ=MONTHLY;BYDAY=+2MO']);
  assert.deepEqual(datesOf(second), ['2026-09-14', '2026-10-12', '2026-11-09', '2026-12-14']);
  const last = feed({ from: '2026-09-01', to: '2026-12-31' }, ['DTSTART:20260925T190000', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR']);
  assert.deepEqual(datesOf(last), ['2026-09-25', '2026-10-30', '2026-11-27', '2026-12-25']);
  const fifth = feed({ from: '2026-08-01', to: '2026-12-31' }, ['DTSTART:20260831T190000', 'RRULE:FREQ=MONTHLY;BYDAY=5MO']);
  assert.deepEqual(datesOf(fifth), ['2026-08-31', '2026-11-30']);
  const november = feed({ from: '2026-01-01', to: '2028-12-31' }, ['DTSTART:20261126T120000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=4TH']);
  assert.deepEqual(datesOf(november), ['2026-11-26', '2027-11-25', '2028-11-23']);
});

test('RDATE：没有规则时加在首次之外，与规则重合的只算一次，被 EXDATE 去掉的不显示', () => {
  const range = { from: '2026-09-01', to: '2026-12-31' };
  const alone = feed(range, ['DTSTART:20260907T080000', 'RDATE:20260910T080000,20260915T140000']);
  assert.deepEqual(startsOf(alone), ['2026-09-07 08:00', '2026-09-10 08:00', '2026-09-15 14:00']);
  const both = feed(range, [
    'DTSTART:20260907T080000',
    'RRULE:FREQ=WEEKLY;COUNT=2',
    'RDATE:20260914T080000,20260916T080000,20260918T080000',
    'EXDATE:20260918T080000',
  ]);
  assert.deepEqual(datesOf(both), ['2026-09-07', '2026-09-14', '2026-09-16']);
  const allDay = feed(range, ['DTSTART;VALUE=DATE:20260907', 'RDATE;VALUE=DATE:20260920']);
  assert.deepEqual(daysOf(allDay), [
    { first: '2026-09-07', last: '2026-09-07' },
    { first: '2026-09-20', last: '2026-09-20' },
  ]);
});

test('RDATE 写成时段（VALUE=PERIOD）：那一次也显示', () => {
  const result = feed({ from: '2026-09-01', to: '2026-12-31' }, [
    'DTSTART:20260907T000000Z',
    'DTEND:20260907T010000Z',
    'RDATE;VALUE=PERIOD:20260910T000000Z/PT2H',
  ]);
  assert.deepEqual(startsOf(result), ['2026-09-07 08:00', '2026-09-10 08:00']);
});

test('单次改期与取消：原来那次不显示，改期的按新时间，写在主事件前面也一样', () => {
  const master = ['UID:a', 'SUMMARY:例会', 'DTSTART:20260907T190000', 'DTEND:20260907T200000', 'RRULE:FREQ=WEEKLY;COUNT=4'];
  const moved = ['UID:a', 'SUMMARY:例会（改期）', 'RECURRENCE-ID:20260914T190000', 'DTSTART:20260915T203000', 'DTEND:20260915T220000'];
  const cancelled = ['UID:a', 'SUMMARY:例会', 'RECURRENCE-ID:20260921T110000Z', 'STATUS:CANCELLED', 'DTSTART:20260921T190000'];
  const other = ['UID:b', 'SUMMARY:别的', 'DTSTART:20260914T190000'];
  const expected = [
    ['例会', '2026-09-07 19:00'],
    ['别的', '2026-09-14 19:00'],
    ['例会（改期）', '2026-09-15 20:30'],
    ['例会', '2026-09-28 19:00'],
  ];
  const range = { from: '2026-09-01', to: '2026-12-31' };
  for (const events of [[master, moved, cancelled, other], [other, cancelled, moved, master]]) {
    const { entries } = feed(range, ...events);
    assert.deepEqual(entries.map((entry) => [entry.title, local(entry.start)]), expected);
    assert.equal(local(entries[2]!.end), '2026-09-15 22:00');
  }
});

test('改期到范围外的那次不显示，范围外改进来的显示', () => {
  const master = ['UID:a', 'DTSTART:20260907T190000', 'RRULE:FREQ=WEEKLY;COUNT=3'];
  const away = ['UID:a', 'RECURRENCE-ID:20260914T190000', 'DTSTART:20261101T190000'];
  const into = ['UID:a', 'RECURRENCE-ID:20260921T190000', 'DTSTART:20260912T190000'];
  assert.deepEqual(datesOf(feed({ from: '2026-09-10', to: '2026-09-16' }, master, away, into)), ['2026-09-12']);
});

test('整条取消的事件不显示', () => {
  const result = feed({ from: '2026-09-01', to: '2026-12-31' }, ['DTSTART:20260907T190000', 'RRULE:FREQ=DAILY', 'STATUS:CANCELLED']);
  assert.deepEqual(result, { entries: [], truncated: false, unsupported: 0 });
});

test('跨夏令时：按事件时区钟点不变，换到上海差一小时，时长不变', () => {
  // 纽约 2026-11-01 回拨，2027-03-14 拨快
  const lines = [`DTSTART;TZID=${NEW_YORK}:20261028T090000`, `DTEND;TZID=${NEW_YORK}:20261028T103000`, 'RRULE:FREQ=WEEKLY'];
  const autumn = feed({ from: '2026-10-25', to: '2026-11-10' }, lines);
  assert.deepEqual(startsOf(autumn, NEW_YORK), ['2026-10-28 09:00', '2026-11-04 09:00']);
  assert.deepEqual(startsOf(autumn), ['2026-10-28 21:00', '2026-11-04 22:00']);
  const spring = feed({ from: '2027-03-08', to: '2027-03-18' }, lines);
  assert.deepEqual(startsOf(spring), ['2027-03-10 22:00', '2027-03-17 21:00']);
  assert.ok([...autumn.entries, ...spring.entries].every((entry) => entry.end - entry.start === 90 * 60_000));
});

test('跨夏令时：UTC 写法按 UTC 钟点重复；拨快时不存在的钟点顺延', () => {
  const utc = feed({ from: '2026-10-25', to: '2026-11-10', timeZone: NEW_YORK }, ['DTSTART:20261028T130000Z', 'RRULE:FREQ=WEEKLY']);
  assert.deepEqual(startsOf(utc, NEW_YORK), ['2026-10-28 09:00', '2026-11-04 08:00']);
  const gap = feed({ from: '2027-03-13', to: '2027-03-15', timeZone: NEW_YORK }, [
    `DTSTART;TZID=${NEW_YORK}:20270313T023000`,
    'RRULE:FREQ=DAILY',
  ]);
  assert.deepEqual(startsOf(gap, NEW_YORK), ['2027-03-13 02:30', '2027-03-14 03:30', '2027-03-15 02:30']);
});

test('全天：DTEND 是末日的次日，没写或等于首日时只有一天，DURATION 也认', () => {
  const range = { from: '2026-09-01', to: '2026-12-31' };
  const days = (...lines: string[]): Array<FeedEntry['days']> => daysOf(feed(range, ['DTSTART;VALUE=DATE:20261001', ...lines]));
  assert.deepEqual(days(), [{ first: '2026-10-01', last: '2026-10-01' }]);
  assert.deepEqual(days('DTEND;VALUE=DATE:20261001'), [{ first: '2026-10-01', last: '2026-10-01' }]);
  assert.deepEqual(days('DTEND;VALUE=DATE:20261002'), [{ first: '2026-10-01', last: '2026-10-01' }]);
  assert.deepEqual(days('DTEND;VALUE=DATE:20261008'), [{ first: '2026-10-01', last: '2026-10-07' }]);
  assert.deepEqual(days('DURATION:P1W'), [{ first: '2026-10-01', last: '2026-10-07' }]);
});

test('全天：重复的每次天数一样，跨夏令时也不多不少', () => {
  const result = feed({ from: '2026-10-20', to: '2026-11-20', timeZone: NEW_YORK }, [
    'DTSTART;VALUE=DATE:20261024',
    'DTEND;VALUE=DATE:20261026',
    'RRULE:FREQ=WEEKLY;UNTIL=20261107',
  ]);
  assert.deepEqual(daysOf(result), [
    { first: '2026-10-24', last: '2026-10-25' },
    { first: '2026-10-31', last: '2026-11-01' },
    { first: '2026-11-07', last: '2026-11-08' },
  ]);
});

test('有钟点的条目 days 为空，起止时刻照原样', () => {
  const { entries } = feed({ from: '2026-09-01', to: '2026-09-30' }, ['DTSTART:20260907T220000', 'DTEND:20260909T060000']);
  assert.deepEqual(entries.map((entry) => [entry.days, local(entry.start), local(entry.end)]), [
    [null, '2026-09-07 22:00', '2026-09-09 06:00'],
  ]);
});

test('事件时区与显示时区不同天：星期按事件时区算，范围按显示时区算', () => {
  // 纽约周一 20:00 是上海周二 08:00
  const lines = [`DTSTART;TZID=${NEW_YORK}:20260907T200000`, `DTEND;TZID=${NEW_YORK}:20260907T210000`, 'RRULE:FREQ=WEEKLY;BYDAY=MO'];
  assert.deepEqual(startsOf(feed({ from: '2026-09-08', to: '2026-09-22' }, lines)), ['2026-09-08 08:00', '2026-09-15 08:00', '2026-09-22 08:00']);
  assert.deepEqual(feed({ from: '2026-09-09', to: '2026-09-14' }, lines).entries, []);
  // 上海 9 月 11 日 08:00 是纽约 9 月 10 日 20:00
  const ahead = [`DTSTART;TZID=${SHANGHAI}:20260901T080000`, 'RRULE:FREQ=DAILY'];
  const seen = feed({ from: '2026-09-09', to: '2026-09-10', timeZone: NEW_YORK }, ahead);
  assert.deepEqual(startsOf(seen, NEW_YORK), ['2026-09-09 20:00', '2026-09-10 20:00']);
});

test('多年前开始的重复：范围内照常显示，间隔从首次算起', () => {
  const range = { from: '2026-10-01', to: '2026-10-31' };
  assert.equal(feed(range, ['DTSTART:20050103T080000', 'RRULE:FREQ=DAILY']).entries.length, 31);
  // 2005-01-03 与 2026-10-12 都是周一，相隔 1136 周
  assert.deepEqual(datesOf(feed(range, ['DTSTART:20050103T080000', 'RRULE:FREQ=WEEKLY;INTERVAL=2'])), ['2026-10-12', '2026-10-26']);
  assert.deepEqual(daysOf(feed(range, ['DTSTART;VALUE=DATE:19491001', 'RRULE:FREQ=YEARLY'])), [{ first: '2026-10-01', last: '2026-10-01' }]);
  assert.deepEqual(feed(range, ['DTSTART:20050103T080000', 'RRULE:FREQ=DAILY;COUNT=100']).entries, []);
});

test('范围边界：首尾两天都含，刚好在零点结束的不算下一天', () => {
  const range = { from: '2026-09-10', to: '2026-09-12' };
  const titles = (...events: string[][]): string[] => feed(range, ...events).entries.map((entry) => entry.title);
  assert.deepEqual(
    titles(
      ['SUMMARY:前一天零点结束', 'DTSTART:20260909T220000', 'DTEND:20260910T000000'],
      ['SUMMARY:跨进首日', 'DTSTART:20260909T230000', 'DTEND:20260910T000100'],
      ['SUMMARY:首日零点', 'DTSTART:20260910T000000'],
      ['SUMMARY:末日最后一分钟', 'DTSTART:20260912T235900', 'DTEND:20260913T010000'],
      ['SUMMARY:次日零点', 'DTSTART:20260913T000000'],
    ),
    ['跨进首日', '首日零点', '末日最后一分钟'],
  );
  assert.deepEqual(
    titles(
      ['SUMMARY:全天到前一天', 'DTSTART;VALUE=DATE:20260908', 'DTEND;VALUE=DATE:20260910'],
      ['SUMMARY:全天到首日', 'DTSTART;VALUE=DATE:20260908', 'DTEND;VALUE=DATE:20260911'],
      ['SUMMARY:全天从末日', 'DTSTART;VALUE=DATE:20260912', 'DTEND;VALUE=DATE:20260920'],
      ['SUMMARY:全天从次日', 'DTSTART;VALUE=DATE:20260913'],
    ),
    ['全天到首日', '全天从末日'],
  );
});

test('条目按开始时刻排序，同时开始的先结束的在前', () => {
  const { entries } = feed(
    { from: '2026-09-01', to: '2026-09-30' },
    ['SUMMARY:丙', 'DTSTART:20260908T080000'],
    ['SUMMARY:乙', 'DTSTART:20260907T080000', 'DTEND:20260907T100000'],
    ['SUMMARY:甲', 'DTSTART:20260907T080000', 'DTEND:20260907T090000'],
  );
  assert.deepEqual(entries.map((entry) => entry.title), ['甲', '乙', '丙']);
});

test('上限：正好 1000 条不算截断，多出的去掉较晚的', () => {
  const range = { from: '2020-01-01', to: '2030-12-31' };
  const daily = (count: number): string[] => ['SUMMARY:每天', 'DTSTART:20260101T080000', `RRULE:FREQ=DAILY;COUNT=${count}`];
  const full = feed(range, daily(FEED_ENTRY_LIMIT));
  assert.deepEqual([full.entries.length, full.truncated], [1000, false]);
  // 早于每天那条的事件写在后面，也要留下
  const over = feed(range, daily(FEED_ENTRY_LIMIT), ['SUMMARY:更早', 'DTSTART:20251231T080000']);
  assert.deepEqual([over.entries.length, over.truncated], [1000, true]);
  assert.equal(over.entries[0]?.title, '更早');
  assert.equal(local(over.entries.at(-1)!.start), local(full.entries.at(-2)!.start));
});

test('不支持的写法只留首次并计数，其他事件不受影响', () => {
  const rules = [
    'FREQ=HOURLY;COUNT=5',
    'FREQ=YEARLY;BYWEEKNO=20',
    'FREQ=YEARLY;BYYEARDAY=100',
    'FREQ=DAILY;BYHOUR=9,15',
    'FREQ=WEEKLY;BYDAY=MO,WE,FR;BYSETPOS=1',
    'COUNT=3',
  ];
  const range = { from: '2026-09-01', to: '2026-12-31' };
  for (const rule of rules) {
    const result = feed(range, ['DTSTART:20260907T080000', `RRULE:${rule}`], ['DTSTART:20260908T080000', 'RRULE:FREQ=DAILY;COUNT=2']);
    assert.deepEqual(datesOf(result), ['2026-09-07', '2026-09-08', '2026-09-09'], rule);
    assert.equal(result.unsupported, 1, rule);
  }
});

test('文字：去掉首尾空白，空的地点与备注为 null，备注最多 300 字且不拆开表情', () => {
  const range = { from: '2026-09-01', to: '2026-09-30' };
  const [plain] = feed(range, ['SUMMARY: 讲座\\, 第一场 ', 'LOCATION:  ', 'DESCRIPTION:', 'DTSTART:20260907T080000']).entries;
  assert.deepEqual([plain?.title, plain?.location, plain?.note], ['讲座, 第一场', null, null]);
  const [long] = feed(range, ['LOCATION:礼堂', `DESCRIPTION:${'😀'.repeat(400)}`, 'DTSTART:20260907T080000']).entries;
  assert.deepEqual([long?.location, long?.note], ['礼堂', '😀'.repeat(300)]);
});

test('结束早于开始的按没有时长处理', () => {
  const { entries } = feed({ from: '2026-09-01', to: '2026-09-30' }, ['DTSTART:20260907T080000', 'DTEND:20260907T070000']);
  const start = dateWallClockToEpoch('2026-09-07', '08:00', SHANGHAI);
  assert.deepEqual(entries.map((entry) => [entry.start, entry.end]), [[start, start]]);
});

test('日历名称：转义、折行、参数与大小写', () => {
  const nameOf = (...lines: string[]): string | null => calendarNameOf(['BEGIN:VCALENDAR', ...lines, 'END:VCALENDAR'].join('\r\n'));
  assert.equal(nameOf('X-WR-CALNAME:校历'), '校历');
  assert.equal(nameOf('X-WR-CALNAME;VALUE=TEXT: 社团\\, 活动 '), '社团, 活动');
  assert.equal(nameOf('x-wr-calname:校历'), '校历');
  assert.equal(nameOf('X-WR-CALNAME:2026 学年', '  校历', 'X-WR-TIMEZONE:Asia/Shanghai'), '2026 学年 校历');
  assert.equal(calendarNameOf('BEGIN:VCALENDAR\nX-WR-CALNAME:换行\n 符\nEND:VCALENDAR'), '换行符');
});

test('日历名称：没写、为空或只出现在别的字段里时为 null', () => {
  assert.equal(calendarNameOf('BEGIN:VCALENDAR\r\nEND:VCALENDAR'), null);
  assert.equal(calendarNameOf('BEGIN:VCALENDAR\r\nX-WR-CALNAME:\r\nVERSION:2.0\r\nEND:VCALENDAR'), null);
  assert.equal(calendarNameOf('BEGIN:VEVENT\r\nDESCRIPTION:X-WR-CALNAME:假的\r\nEND:VEVENT'), null);
});
