import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TIME_ZONE,
  addDays,
  dateRange,
  dateWallClockToEpoch,
  dayOfWeek,
  diffDays,
  epochFromParts,
  formatDate,
  formatDateTime,
  formatTime,
  isWeekend,
  nextWorkday,
  partsInZone,
  plusMinutesText,
  previousWorkday,
  resolveTimeZone,
  weekOfDate,
  weekStart,
  zoneOffsetMs,
  type ZonedParts,
} from '../src/time.ts';

test('上海时区墙钟转 UTC epoch 毫秒', () => {
  assert.equal(dateWallClockToEpoch('2026-09-21', '08:00', 'Asia/Shanghai'), Date.UTC(2026, 8, 21, 0, 0, 0));
  assert.equal(dateWallClockToEpoch('2026-09-21', '14:00', 'Asia/Shanghai'), Date.UTC(2026, 8, 21, 6, 0, 0));
});

test('其他时区含夏令时', () => {
  assert.equal(
    dateWallClockToEpoch('2026-09-21', '08:00', 'America/New_York'),
    Date.UTC(2026, 8, 21, 12, 0, 0),
  );
  assert.equal(
    dateWallClockToEpoch('2026-01-15', '08:00', 'America/New_York'),
    Date.UTC(2026, 0, 15, 13, 0, 0),
  );
});

test('UTC 与显示双向一致', () => {
  const epoch = dateWallClockToEpoch('2026-09-21', '08:00', 'Asia/Shanghai');
  assert.equal(formatDateTime(epoch, 'Asia/Shanghai'), '2026-09-21 08:00');
  assert.equal(formatDate(epoch, 'Asia/Shanghai'), '2026-09-21');
  assert.equal(formatTime(epoch, 'Asia/Shanghai'), '08:00');
});

test('开学日期所在周为第 1 周', () => {
  assert.equal(dayOfWeek('2026-09-07'), 1);
  assert.equal(weekOfDate('2026-09-07', '2026-09-07'), 1);
  assert.equal(weekOfDate('2026-09-21', '2026-09-07'), 3);
  assert.equal(weekOfDate('2026-10-09', '2026-09-07'), 5);
  assert.equal(weekOfDate('2026-09-06', '2026-09-07'), 0);
});

test('纯日期运算不受时区影响', () => {
  assert.equal(addDays('2026-09-07', 7), '2026-09-14');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(diffDays('2026-09-21', '2026-09-07'), 14);
  assert.equal(weekStart('2026-09-10'), '2026-09-07');
  assert.equal(weekStart('2026-09-13'), '2026-09-07');
  assert.deepEqual(dateRange('2026-09-07', '2026-09-09'), [
    '2026-09-07',
    '2026-09-08',
    '2026-09-09',
  ]);
});

test('周末与工作日翻页', () => {
  assert.equal(isWeekend('2026-10-17'), true);
  assert.equal(isWeekend('2026-10-19'), false);
  assert.equal(nextWorkday('2026-10-16'), '2026-10-16');
  assert.equal(nextWorkday('2026-10-17'), '2026-10-19');
  assert.equal(previousWorkday('2026-10-19'), '2026-10-19');
  assert.equal(previousWorkday('2026-10-18'), '2026-10-16');
});

test('工作日翻页：补课的周末不跳过', () => {
  // 2026-10-10 周六、10-11 周日
  const saturday = new Set(['2026-10-10']);
  assert.equal(nextWorkday('2026-10-10', saturday), '2026-10-10');
  assert.equal(nextWorkday('2026-10-11', saturday), '2026-10-12');
  assert.equal(previousWorkday('2026-10-11', saturday), '2026-10-10');
  // Map 也能直接传入；周六不补课时落到补课的周日
  const sunday = new Map([['2026-10-11', 3]]);
  assert.equal(nextWorkday('2026-10-10', sunday), '2026-10-11');
  assert.equal(previousWorkday('2026-10-11', sunday), '2026-10-11');
  assert.equal(previousWorkday('2026-10-10', sunday), '2026-10-09');
  // 工作日原样返回，空集合与不传一样
  assert.equal(nextWorkday('2026-10-09', saturday), '2026-10-09');
  assert.equal(nextWorkday('2026-10-10', new Set()), '2026-10-12');
});

test('非法输入被拒绝', () => {
  assert.throws(() => dateWallClockToEpoch('2026/09/21', '08:00', 'Asia/Shanghai'));
  assert.throws(() => dateWallClockToEpoch('2026-09-21', '8:00', 'Asia/Shanghai'));
});

test('显示时区解析', () => {
  assert.equal(resolveTimeZone('Asia/Shanghai', false), 'Asia/Shanghai');
  assert.equal(resolveTimeZone('Asia/Shanghai', true, 'America/New_York'), 'America/New_York');
  assert.equal(resolveTimeZone('Bad/Zone', false), DEFAULT_TIME_ZONE);
  assert.equal(resolveTimeZone(undefined, true, 'Bad/Zone'), DEFAULT_TIME_ZONE);
});

test('HH:MM 加分钟跨天回绕', () => {
  assert.equal(plusMinutesText('08:00', 45), '08:45');
  assert.equal(plusMinutesText('08:55', 10), '09:05');
  assert.equal(plusMinutesText('23:30', 45), '00:15');
  assert.equal(plusMinutesText('23:30', 60), '00:30');
  assert.equal(plusMinutesText('01:00', -90), '23:30', '负偏移不前移成非法时刻');
});

test('夏令时跳过的不存在时刻向后顺延，重复时刻取较早一次', () => {
  const zone = 'America/New_York';
  const gap = epochFromParts({ year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0 }, zone);
  assert.equal(formatDateTime(gap, zone), '2026-03-08 03:30');
  const repeated = epochFromParts({ year: 2026, month: 11, day: 1, hour: 1, minute: 30, second: 0 }, zone);
  assert.equal(new Date(repeated).toISOString(), '2026-11-01T05:30:00.000Z');
});

/** 对照值：直接取 Intl 给出的偏移文本，不经过 time.ts。 */
function intlOffsetMs(epochMs: number, timeZone: string): number {
  const text = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(epochMs)
    .find((part) => part.type === 'timeZoneName')?.value;
  const matched = /^GMT(?:([+-])(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(text ?? '');
  assert.ok(matched !== null, `无法识别的偏移：${text}`);
  const [, sign, hours = '0', minutes = '0', seconds = '0'] = matched;
  const total = (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000;
  return sign === '-' ? -total : total;
}

/** 时区偏移发生变化的时刻，都核对过确实在这一毫秒变化。 */
const OFFSET_CHANGES: Array<[string, number]> = [
  ['America/New_York', Date.UTC(2026, 2, 8, 7, 0)],
  ['America/New_York', Date.UTC(2026, 10, 1, 6, 0)],
  ['America/St_Johns', Date.UTC(2006, 3, 2, 3, 31)],
  ['America/St_Johns', Date.UTC(2006, 9, 29, 2, 31)],
  ['Asia/Gaza', Date.UTC(2011, 2, 31, 22, 1)],
  ['Antarctica/Casey', Date.UTC(2020, 9, 3, 16, 1)],
  // 1973 年以前：利比里亚在 UTC 00:44:30 变化，不在整分钟
  ['Africa/Monrovia', Date.UTC(1972, 0, 7, 0, 44, 30)],
];

test('时区偏移在变化前后都与 Intl 一致', () => {
  for (const [timeZone, change] of OFFSET_CHANGES) {
    assert.notEqual(intlOffsetMs(change - 1, timeZone), intlOffsetMs(change, timeZone), `${timeZone} 样本应是变化时刻`);
    const samples = [change - 1, change, change - 1000, change + 1000];
    for (let minute = -90; minute <= 90; minute += 1) samples.push(change + minute * 60_000);
    // 第二轮命中缓存
    for (const epoch of [...samples, ...samples.reverse()]) {
      assert.equal(zoneOffsetMs(epoch, timeZone), intlOffsetMs(epoch, timeZone), `${timeZone} ${epoch}`);
    }
  }
});

test('1970 年以前与非整秒时刻的偏移与 Intl 一致', () => {
  const samples = [-1, -1500, 0, Date.UTC(1940, 6, 1), Date.UTC(1900, 0, 1), Date.UTC(1973, 0, 1) - 1, Date.UTC(1973, 0, 1), 1_790_000_000_123];
  for (const timeZone of ['Asia/Shanghai', 'America/New_York', 'Africa/Monrovia', 'UTC']) {
    for (const epoch of samples) {
      assert.equal(zoneOffsetMs(epoch, timeZone), intlOffsetMs(epoch, timeZone), `${timeZone} ${epoch}`);
    }
  }
});

/** 对照值：直接用 Intl 取年月日时分秒，不经过 time.ts。 */
const intlFormatters = new Map<string, Intl.DateTimeFormat>();
function intlParts(epochMs: number, timeZone: string): ZonedParts {
  let formatter = intlFormatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    intlFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(epochMs);
  const read = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((part) => part.type === type)?.value);
  return { year: read('year'), month: read('month'), day: read('day'), hour: read('hour'), minute: read('minute'), second: read('second') };
}

function assertSameAsIntl(epochMs: number, timeZone: string): void {
  const expected = intlParts(epochMs, timeZone);
  const label = `${timeZone} ${epochMs}`;
  const pad = (value: number): string => String(value).padStart(2, '0');
  assert.deepEqual(partsInZone(epochMs, timeZone), expected, label);
  assert.equal(formatDate(epochMs, timeZone), `${expected.year}-${pad(expected.month)}-${pad(expected.day)}`, label);
  assert.equal(formatTime(epochMs, timeZone), `${pad(expected.hour)}:${pad(expected.minute)}`, label);
}

test('年月日时分秒在偏移变化前后都与 Intl 一致', () => {
  const changes: Array<[string, number]> = [
    ...OFFSET_CHANGES,
    // 豪勋爵岛的夏令时只差半小时
    ['Australia/Lord_Howe', Date.UTC(2026, 3, 4, 15, 0)],
    ['Australia/Lord_Howe', Date.UTC(2026, 9, 3, 15, 30)],
    // 阿皮亚跳过 2011-12-30 一整天
    ['Pacific/Apia', Date.UTC(2011, 11, 30, 10, 0)],
  ];
  for (const [timeZone, change] of changes) {
    assert.notEqual(intlOffsetMs(change - 1, timeZone), intlOffsetMs(change, timeZone), `${timeZone} 样本应是变化时刻`);
    const samples = [change - 1, change, change + 1, change - 1000, change + 1000, change - 59_001, change + 59_999];
    // 前后各两天：变化当天与相邻的 UTC 日都要覆盖
    for (let quarter = -192; quarter <= 192; quarter += 1) samples.push(change + quarter * 900_000);
    const dayStart = Math.floor(change / 86_400_000) * 86_400_000;
    for (const day of [-1, 0, 1, 2]) samples.push(dayStart + day * 86_400_000 - 1, dayStart + day * 86_400_000);
    // 第二轮命中缓存
    for (const epoch of [...samples, ...samples.reverse()]) assertSameAsIntl(epoch, timeZone);
  }
});

test('夏令时跳变前后的钟点与阿皮亚跳过的一天', () => {
  const around = (change: number, timeZone: string): string[] => [formatDateTime(change - 1, timeZone), formatDateTime(change, timeZone)];
  assert.deepEqual(around(Date.UTC(2026, 2, 8, 7, 0), 'America/New_York'), ['2026-03-08 01:59', '2026-03-08 03:00']);
  assert.deepEqual(around(Date.UTC(2026, 10, 1, 6, 0), 'America/New_York'), ['2026-11-01 01:59', '2026-11-01 01:00']);
  assert.deepEqual(around(Date.UTC(2026, 3, 4, 15, 0), 'Australia/Lord_Howe'), ['2026-04-05 01:59', '2026-04-05 01:30']);
  assert.deepEqual(around(Date.UTC(2026, 9, 3, 15, 30), 'Australia/Lord_Howe'), ['2026-10-04 01:59', '2026-10-04 02:30']);
  assert.deepEqual(around(Date.UTC(2011, 11, 30, 10, 0), 'Pacific/Apia'), ['2011-12-29 23:59', '2011-12-31 00:00']);
});

test('1970 年以前与非整秒时刻的年月日时分秒与 Intl 一致', () => {
  const from = Date.UTC(1973, 0, 1);
  const samples = [
    -1, -999, -1000, -1500, 0, 1, Date.UTC(1900, 0, 1), Date.UTC(1940, 6, 1, 12, 34, 56) + 789,
    from - 1, from, from + 1, 1_790_000_000_123, 1_790_000_000_999,
  ];
  for (const timeZone of ['Asia/Shanghai', 'America/New_York', 'Africa/Monrovia', 'Asia/Kolkata', 'UTC']) {
    for (const epoch of samples) assertSameAsIntl(epoch, timeZone);
  }
});

test('NaN、无穷大与非法时区仍抛错', () => {
  const now = Date.UTC(2026, 8, 21);
  // 重复两轮：失败不能留在缓存里变成正常结果
  for (let round = 0; round < 2; round += 1) {
    for (const read of [partsInZone, formatDate, formatTime, zoneOffsetMs]) {
      for (const epoch of [Number.NaN, Infinity, -Infinity]) assert.throws(() => read(epoch, 'Asia/Shanghai'), RangeError, `${read.name} ${epoch}`);
      for (const epoch of [now, -1]) assert.throws(() => read(epoch, 'Bad/Zone'), RangeError, `${read.name} 非法时区 ${epoch}`);
    }
  }
  assertSameAsIntl(now, 'Asia/Shanghai');
});
