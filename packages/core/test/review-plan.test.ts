import test from 'node:test';
import assert from 'node:assert/strict';
import { overlapsBusy, planReview, type BusyRange, type ReviewPlanInput, type ReviewSession } from '../src/review-plan.ts';

const TODAY = '2026-10-13';

function plan(overrides: Partial<ReviewPlanInput> = {}): string[] {
  return textOf(
    planReview({
      today: TODAY,
      nowTime: '10:00',
      examDate: '2026-10-14',
      busy: new Map(),
      count: 1,
      minutes: 90,
      maxPerDay: 1,
      prefer: 'evening',
      ...overrides,
    }),
  );
}

function textOf(sessions: readonly ReviewSession[]): string[] {
  return sessions.map((item) => `${item.date} ${item.startTime}-${item.endTime}`);
}

function busyOn(date: string, ...ranges: Array<[string, string]>): Map<string, BusyRange[]> {
  return new Map([[date, ranges.map(([startTime, endTime]) => ({ startTime, endTime }))]]);
}

test('考试在今天或已经过去时不排', () => {
  assert.deepEqual(plan({ examDate: TODAY }), []);
  assert.deepEqual(plan({ examDate: '2026-10-12' }), []);
});

test('考试在明天时只排今天，考试当天不排', () => {
  assert.deepEqual(plan({ count: 3, maxPerDay: 1 }), ['2026-10-13 19:00-20:30']);
});

test('次数或分钟数不是正数时不排', () => {
  assert.deepEqual(plan({ count: 0 }), []);
  assert.deepEqual(plan({ minutes: 0 }), []);
});

test('今天只用还没过去的时间，太晚时今天不排', () => {
  assert.deepEqual(plan({ nowTime: '20:20' }), ['2026-10-13 20:30-22:00']);
  assert.deepEqual(plan({ nowTime: '20:21' }), []);
  assert.deepEqual(plan({ nowTime: '23:50' }), []);
  assert.deepEqual(plan({ nowTime: '23:50', examDate: '2026-10-15', count: 2 }), ['2026-10-14 19:00-20:30']);
  // 早于 8 点也从 8 点起
  assert.deepEqual(plan({ nowTime: '00:05', prefer: 'morning' }), ['2026-10-13 08:00-09:30']);
});

test('偏好时段决定开始时间，单次时长可以占满整个可用范围', () => {
  assert.deepEqual(plan({ examDate: '2026-10-15', prefer: 'morning' }), ['2026-10-14 08:00-09:30']);
  assert.deepEqual(plan({ examDate: '2026-10-15', prefer: 'afternoon' }), ['2026-10-14 14:00-15:30']);
  assert.deepEqual(plan({ examDate: '2026-10-15', minutes: 240 }), ['2026-10-14 18:00-22:00']);
});

test('避开已有安排并留 10 分钟间隔', () => {
  const on = (range: [string, string]): string[] => plan({ busy: busyOn(TODAY, range) });
  assert.deepEqual(on(['17:00', '18:50']), ['2026-10-13 19:00-20:30']);
  assert.deepEqual(on(['17:00', '19:00']), ['2026-10-13 19:30-21:00']);
  assert.deepEqual(on(['20:40', '21:30']), ['2026-10-13 19:00-20:30']);
  assert.deepEqual(on(['20:30', '21:30']), ['2026-10-13 18:30-20:00']);
});

test('全天被占时换到最近的有空的一天；都被占时一次也不排', () => {
  const full = busyOn('2026-10-15', ['08:00', '22:00']);
  assert.deepEqual(plan({ examDate: '2026-10-16', busy: full }), ['2026-10-14 19:00-20:30']);
  assert.deepEqual(plan({ busy: busyOn(TODAY, ['00:00', '23:59']) }), []);
});

test('每天不超过上限，空档不够时少排', () => {
  const sessions = plan({ examDate: '2026-10-15', count: 5, maxPerDay: 2 });
  assert.equal(sessions.length, 4);
  assert.equal(sessions.filter((item) => item.startsWith('2026-10-13')).length, 2);
  assert.equal(sessions.filter((item) => item.startsWith('2026-10-14')).length, 2);
  // 上限放开后受空档限制：8:00–22:00 每次 4 小时最多三次
  assert.equal(plan({ examDate: '2026-10-14', nowTime: '07:00', count: 5, maxPerDay: 5, minutes: 240, prefer: 'morning' }).length, 3);
});

test('次数少于天数时均匀分开，离考试近的优先，按日期升序返回', () => {
  assert.deepEqual(
    plan({ examDate: '2026-10-23', count: 5 }).map((item) => item.slice(0, 10)),
    ['2026-10-14', '2026-10-16', '2026-10-18', '2026-10-20', '2026-10-22'],
  );
  assert.deepEqual(plan({ examDate: '2026-10-23' }).map((item) => item.slice(0, 10)), ['2026-10-22']);
});

test('跨年时日期连续', () => {
  assert.deepEqual(
    plan({ today: '2026-12-30', examDate: '2027-01-02', count: 3 }).map((item) => item.slice(0, 10)),
    ['2026-12-30', '2026-12-31', '2027-01-01'],
  );
});

test('排满时各次之间、与已有安排之间都不重叠，且在 8:00–22:00 之间', () => {
  const busy = new Map([...busyOn('2026-10-13', ['14:00', '15:40']), ...busyOn('2026-10-14', ['08:00', '09:40'], ['19:00', '20:40'])]);
  const sessions = planReview({
    today: TODAY, nowTime: '10:00', examDate: '2026-10-16', busy, count: 30, minutes: 60, maxPerDay: 5, prefer: 'evening',
  });
  assert.equal(sessions.length, 15);
  for (const [index, session] of sessions.entries()) {
    assert.ok(session.startTime >= '08:00' && session.endTime <= '22:00', `${session.startTime}-${session.endTime}`);
    const others = sessions.filter((item, at) => at !== index && item.date === session.date);
    assert.equal(overlapsBusy(session, [...others, ...(busy.get(session.date) ?? [])]), false, session.startTime);
  }
});

test('首尾相接不算重叠，错开一分钟就算', () => {
  const session = { date: TODAY, startTime: '19:00', endTime: '20:30' };
  const hits = (startTime: string, endTime: string): boolean => overlapsBusy(session, [{ startTime, endTime }]);
  assert.equal(hits('17:00', '19:00'), false);
  assert.equal(hits('20:30', '21:00'), false);
  assert.equal(hits('17:00', '19:01'), true);
  assert.equal(hits('20:29', '21:00'), true);
  assert.equal(hits('19:30', '19:40'), true);
  assert.equal(overlapsBusy(session, []), false);
});
