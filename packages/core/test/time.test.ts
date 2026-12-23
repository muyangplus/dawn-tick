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
  plusMinutesText,
  previousWorkday,
  resolveTimeZone,
  weekOfDate,
  weekStart,
  zoneOffsetMs,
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
