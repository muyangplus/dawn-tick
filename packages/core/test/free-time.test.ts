import test from 'node:test';
import assert from 'node:assert/strict';
import { expand } from '../src/expand.ts';
import { commonFreeTime, type BusyInterval, type FreeTimeOptions } from '../src/free-time.ts';
import { expandInputOf } from '../src/repository.ts';
import { exportSemesterShare, parseShare, shareSnapshot, SHARE_FORMAT, type SharePayload } from '../src/share.ts';
import { dateWallClockToEpoch, formatTime } from '../src/time.ts';
import { SEMESTER_ID, START_DATE, TIME_ZONE, courseRow, createStorage, scheduleRow, seedStorage, weekRange } from './kit/index.ts';

const DATE = '2026-10-19';

const busy = (start: string, end: string, date = DATE, zone = TIME_ZONE): BusyInterval => ({
  startAt: dateWallClockToEpoch(date, start, zone),
  endAt: dateWallClockToEpoch(date, end, zone),
});

function freeOn(intervals: BusyInterval[], options: Partial<FreeTimeOptions> = {}): string[] {
  const [day] = commonFreeTime(intervals, {
    dates: [DATE], timeZone: TIME_ZONE, dayStart: '08:00', dayEnd: '22:00', minMinutes: 30, ...options,
  });
  return day!.ranges.map((range) => `${range.start}-${range.end}`);
}

test('共同空闲：没有占用时整天空闲，占满时没有空档', () => {
  assert.deepEqual(freeOn([]), ['08:00-22:00']);
  assert.deepEqual(freeOn([busy('08:00', '22:00')]), []);
  assert.deepEqual(freeOn([busy('07:00', '23:00')]), []);
});

test('共同空闲：重叠、包含、相接与乱序的占用合并计算', () => {
  assert.deepEqual(
    freeOn([busy('14:00', '16:00'), busy('10:00', '12:00'), busy('09:00', '11:00'), busy('09:30', '10:30'), busy('12:00', '13:00')]),
    ['08:00-09:00', '13:00-14:00', '16:00-22:00'],
  );
  assert.deepEqual(freeOn([busy('09:00', '18:00'), busy('10:00', '11:00')]), ['08:00-09:00', '18:00-22:00'], '长占用里的短占用不截断它');
});

test('共同空闲：只看当天时段，时段外与别的日期不影响', () => {
  assert.deepEqual(freeOn([busy('06:00', '07:30'), busy('22:00', '23:00'), busy('10:00', '12:00', '2026-10-20')]), ['08:00-22:00']);
  assert.deepEqual(freeOn([busy('07:00', '09:00'), busy('21:00', '23:00')]), ['09:00-21:00']);
  const days = commonFreeTime([busy('08:00', '20:00', '2026-10-20')], {
    dates: [DATE, '2026-10-20'], timeZone: TIME_ZONE, dayStart: '08:00', dayEnd: '22:00', minMinutes: 30,
  });
  assert.deepEqual(days, [
    { date: DATE, ranges: [{ start: '08:00', end: '22:00' }] },
    { date: '2026-10-20', ranges: [{ start: '20:00', end: '22:00' }] },
  ]);
  assert.deepEqual(commonFreeTime([], { dates: [], timeZone: TIME_ZONE, dayStart: '08:00', dayEnd: '22:00', minMinutes: 30 }), []);
});

test('共同空闲：短于下限的空档不列，恰好等于下限的列出', () => {
  const gap = (minutes: string): string[] => freeOn([busy('08:00', '10:00'), busy(minutes, '22:00')]);
  assert.deepEqual(gap('10:29'), []);
  assert.deepEqual(gap('10:30'), ['10:00-10:30']);
  assert.deepEqual(freeOn([busy('08:20', '21:45')]), []);
});

test('共同空闲：不同时区的占用按真实时刻对齐', () => {
  assert.deepEqual(freeOn([busy('10:00', '12:00', DATE, 'Asia/Tokyo')]), ['08:00-09:00', '11:00-22:00']);
  // 纽约周日晚上是上海周一上午
  assert.deepEqual(freeOn([busy('20:00', '21:00', '2026-10-18', 'America/New_York')]), ['09:00-22:00']);
});

test('共同空闲：夏令时切换当天的钟点仍按当地显示', () => {
  const zone = 'America/New_York';
  const date = '2026-11-01';
  assert.deepEqual(freeOn([busy('09:00', '10:00', date, zone)], { dates: [date], timeZone: zone }), ['08:00-09:00', '10:00-22:00']);
});

async function seededShare(): Promise<SharePayload> {
  const storage = createStorage();
  await seedStorage(storage);
  return parseShare(JSON.stringify(await exportSemesterShare(storage, SEMESTER_ID, 1)));
}

/** 展开一天，列出课程与起止钟点。 */
function lessonsOn(share: SharePayload, date: string, zone = TIME_ZONE): string[] {
  return expand(expandInputOf(shareSnapshot(share), date, date)).map(
    (item) => `${item.courseName} ${formatTime(item.startAt, zone)}-${formatTime(item.endAt, zone)}`,
  );
}

const share = (overrides: Record<string, unknown> = {}): SharePayload =>
  parseShare(
    JSON.stringify({
      format: SHARE_FORMAT,
      version: 1,
      exportedAt: 1,
      semester: { id: 'peer', name: '秋', start_date: START_DATE, total_weeks: 20, time_zone: TIME_ZONE },
      timeSlots: [
        { id: 't1', semester_id: 'peer', period_no: 1, start_time: '08:00', end_time: '08:45' },
        { id: 't2', semester_id: 'peer', period_no: 2, start_time: '08:55', end_time: '09:40' },
      ],
      courses: [courseRow('c-1', '物理')],
      schedules: [scheduleRow('s-1', 'c-1', weekRange(1, 20))],
      ...overrides,
    }),
  );

test('分享快照：与原学期展开出同样的课次', async () => {
  const payload = await seededShare();
  assert.ok(lessonsOn(payload, DATE).includes('高等数学 08:00-09:40'));
  const snapshot = shareSnapshot(payload);
  assert.deepEqual(snapshot.events, []);
  assert.equal(snapshot.semester.is_active, 0);
  assert.equal(snapshot.semester.user_id, '');
});

test('分享快照：单双周与非连续周次照常展开', () => {
  const odd = share({ schedules: [scheduleRow('s-1', 'c-1', weekRange(1, 19, 2))] });
  assert.equal(lessonsOn(odd, '2026-10-19').length, 1, '第 7 周');
  assert.equal(lessonsOn(odd, '2026-10-26').length, 0, '第 8 周');
  const gap = share({ schedules: [scheduleRow('s-1', 'c-1', [1, 7, 10])] });
  assert.deepEqual(['2026-10-19', '2026-10-26', '2026-11-09'].map((date) => lessonsOn(gap, date).length), [1, 0, 1]);
});

test('分享快照：学期信息缺失或不合法时报错', () => {
  const semester = share().semester;
  for (const bad of [
    { start_date: undefined }, { start_date: '2026/09/07' }, { start_date: 20260907 },
    { total_weeks: 0 }, { total_weeks: 1.5 }, { total_weeks: '20' }, { total_weeks: undefined },
    { time_zone: 'Mars/Base' }, { time_zone: '' }, { time_zone: null },
  ]) {
    assert.throws(() => shareSnapshot(share({ semester: { ...semester, ...bad } })), /学期信息不完整/, JSON.stringify(bad));
  }
});

test('分享快照：坏的节次、课程与排课逐行跳过，其余照常', () => {
  const base = share();
  const row = base.schedules[0]!;
  const payload = share({
    timeSlots: [null, 1, { period_no: 0, start_time: '08:00', end_time: '09:00' }, { period_no: 3, start_time: '25:00', end_time: '26:00' }, ...base.timeSlots],
    courses: [null, 'x', { id: 1, name: '甲' }, { id: 'c-9' }, ...base.courses],
    schedules: [
      null,
      { ...row, id: 'orphan', course_id: 'c-404' },
      { ...row, id: 'day', day_of_week: '1' },
      { ...row, id: 'period', period_start: 0 },
      { ...row, id: 'mask', weeks_mask: null },
      { ...row, id: 'clock', start_time: '8:00', end_time: '09:00' },
      row,
    ],
  });
  const snapshot = shareSnapshot(payload);
  assert.deepEqual(snapshot.slots.map((slot) => slot.period_no), [1, 2]);
  assert.deepEqual(snapshot.courses.map((course) => course.id), ['c-1']);
  assert.deepEqual(snapshot.schedules.map((schedule) => schedule.id), ['s-1']);
  assert.deepEqual(lessonsOn(payload, DATE), ['物理 08:00-09:40']);
});

test('分享快照：三张表都不是数组时按空课表处理', () => {
  const payload = share({ timeSlots: {}, courses: 'x', schedules: null });
  assert.deepEqual(lessonsOn(payload, DATE), []);
});

test('分享快照：不改动传入的分享文件', () => {
  const payload = share();
  const before = structuredClone(payload);
  shareSnapshot(payload);
  assert.deepEqual(payload, before);
});

test(
  '分享快照：结束早于开始的排课不产生反向占用',
  () => {
    const row = share().schedules[0]!;
    const payload = share({ schedules: [{ ...row, start_time: '14:00', end_time: '13:00' }] });
    for (const item of expand(expandInputOf(shareSnapshot(payload), DATE, DATE))) assert.ok(item.endAt > item.startAt);
  },
);

test('分享快照：不存在的开学日期报错', () => {
  const semester = share().semester;
  assert.throws(() => shareSnapshot(share({ semester: { ...semester, start_date: '2026-13-45' } })), /学期信息不完整/);
});
