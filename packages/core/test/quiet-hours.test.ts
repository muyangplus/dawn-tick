import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyQuietHours,
  checkQuietHours,
  computeReminders,
  DEFAULT_QUIET_HOURS,
  encodeQuietHours,
  parseQuietHours,
  quietWindowEnd,
  type Occurrence,
  type QuietHours,
  type ReminderRow,
} from '../src/index.ts';

const SH = 'Asia/Shanghai';
const at = (iso: string): number => Date.parse(iso);

function quiet(overrides: Partial<QuietHours> = {}): QuietHours {
  return { enabled: true, mode: 'defer', rules: [{ days: [1, 2, 3, 4, 5], start: '22:00', end: '07:00' }], ...overrides };
}

test('勿扰：跨午夜时段按开始那天的星期判定', () => {
  // 2026-11-16 周一 23:00 在内，结束于周二 07:00
  assert.equal(quietWindowEnd(at('2026-11-16T23:00:00+08:00'), quiet(), SH), at('2026-11-17T07:00:00+08:00'));
  // 周二 06:59 属于周一开始的那段
  assert.equal(quietWindowEnd(at('2026-11-17T06:59:00+08:00'), quiet(), SH), at('2026-11-17T07:00:00+08:00'));
  // 结束时刻本身不在内（左闭右开）
  assert.equal(quietWindowEnd(at('2026-11-17T07:00:00+08:00'), quiet(), SH), null);
  // 周六 06:00：周五开始的那段仍覆盖
  assert.equal(quietWindowEnd(at('2026-11-21T06:00:00+08:00'), quiet(), SH), at('2026-11-21T07:00:00+08:00'));
  // 周日 06:00：周六没有规则
  assert.equal(quietWindowEnd(at('2026-11-22T06:00:00+08:00'), quiet(), SH), null);
  // 周一 06:00：周日没有规则，周一的段 22:00 才开始
  assert.equal(quietWindowEnd(at('2026-11-23T06:00:00+08:00'), quiet(), SH), null);
});

test('勿扰：同日时段与 24 小时时段', () => {
  const noon = quiet({ rules: [{ days: [3], start: '12:00', end: '14:00' }] });
  assert.equal(quietWindowEnd(at('2026-11-18T13:00:00+08:00'), noon, SH), at('2026-11-18T14:00:00+08:00'));
  assert.equal(quietWindowEnd(at('2026-11-18T14:30:00+08:00'), noon, SH), null);
  const allDay = quiet({ rules: [{ days: [7], start: '00:00', end: '00:00' }] });
  assert.equal(quietWindowEnd(at('2026-11-22T18:00:00+08:00'), allDay, SH), at('2026-11-23T00:00:00+08:00'));
  assert.equal(quietWindowEnd(at('2026-11-21T18:00:00+08:00'), allDay, SH), null);
});

test('勿扰：关闭时不判定', () => {
  assert.equal(quietWindowEnd(at('2026-11-16T23:00:00+08:00'), quiet({ enabled: false }), SH), null);
});

test('勿扰：顺延、连续顺延、顺延后已开课则不提醒、跳过', () => {
  const trigger = at('2026-11-17T06:40:00+08:00');
  assert.equal(applyQuietHours(trigger, at('2026-11-17T08:00:00+08:00'), quiet(), SH), at('2026-11-17T07:00:00+08:00'));
  assert.equal(applyQuietHours(trigger, at('2026-11-17T07:00:00+08:00'), quiet(), SH), null);
  assert.equal(applyQuietHours(trigger, at('2026-11-17T08:00:00+08:00'), quiet({ mode: 'skip' }), SH), null);
  const chained = quiet({ rules: [
    { days: [1], start: '22:00', end: '07:00' },
    { days: [2], start: '07:00', end: '07:30' },
  ] });
  assert.equal(applyQuietHours(at('2026-11-16T23:00:00+08:00'), at('2026-11-17T08:00:00+08:00'), chained, SH), at('2026-11-17T07:30:00+08:00'));
  const outside = at('2026-11-17T12:00:00+08:00');
  assert.equal(applyQuietHours(outside, outside + 3600_000, quiet(), SH), outside);
});

test('勿扰：墙钟按所给时区解释，夏令时切换日正确', () => {
  const ny = 'America/New_York';
  const rule = quiet({ rules: [{ days: [7], start: '01:00', end: '04:00' }] });
  // 2026-11-01 周日美东回拨：04:00 EST = 09:00Z
  assert.equal(quietWindowEnd(at('2026-11-01T06:30:00Z'), rule, ny), at('2026-11-01T09:00:00Z'));
  assert.equal(quietWindowEnd(at('2026-11-01T09:00:00Z'), rule, ny), null);
  // 同一时刻在上海是周日 14:30，不在内
  assert.equal(quietWindowEnd(at('2026-11-01T06:30:00Z'), rule, SH), null);
});

test('勿扰设置：编码往返、损坏回退、校验', () => {
  const value = quiet({ rules: [{ days: [5, 1, 1], start: '22:00', end: '07:00' }] });
  const parsed = parseQuietHours(encodeQuietHours(value));
  assert.deepEqual(parsed.rules[0]?.days, [1, 5]);
  assert.equal(parsed.enabled, true);
  assert.deepEqual(parseQuietHours('not json'), DEFAULT_QUIET_HOURS);
  assert.deepEqual(parseQuietHours(undefined), DEFAULT_QUIET_HOURS);
  const dropped = parseQuietHours(JSON.stringify({ enabled: true, mode: 'skip', rules: [{ days: [], start: '1:00', end: '2:00' }, { days: [2], start: '08:00', end: '09:00' }] }));
  assert.equal(dropped.mode, 'skip');
  assert.equal(dropped.rules.length, 1);
  assert.equal(checkQuietHours(quiet()), null);
  assert.notEqual(checkQuietHours(quiet({ rules: [{ days: [], start: '22:00', end: '07:00' }] })), null);
  assert.notEqual(checkQuietHours(quiet({ rules: [{ days: [1], start: '25:00', end: '07:00' }] })), null);
  assert.notEqual(checkQuietHours({ ...quiet(), mode: 'later' as never }), null);
});

function lessonAt(startIso: string): Occurrence {
  const startAt = at(startIso);
  return {
    date: startIso.slice(0, 10), semesterId: 's1', scheduleId: 'sch-1', courseId: 'c1', courseName: '早课',
    shortName: null, color: '#4F8DFD', periodStart: 1, periodEnd: 2, startAt, endAt: startAt + 90 * 60_000,
    room: null, cancelled: false,
  } as Occurrence;
}

const RULE = {
  id: 'r1', user_id: 'u1', target_type: 'course', target_id: 'c1', advance_minutes: 30, enabled: 1,
  skip_holidays: 1, sound: 1, vibrate: 1, dnd: 0, snooze_minutes: null, created_at: 0, updated_at: 0,
  deleted_at: null, rev: 0, dirty: 0,
} as unknown as ReminderRow;

test('computeReminders 套用勿扰：顺延改 triggerAt，跳过则不出现', () => {
  const occurrences = [lessonAt('2026-11-17T07:20:00+08:00'), lessonAt('2026-11-17T10:00:00+08:00')];
  const base = { occurrences, reminders: [RULE], events: [], now: at('2026-11-16T20:00:00+08:00'), timeZone: SH };
  const deferred = computeReminders({ ...base, quietHours: quiet() });
  assert.deepEqual(deferred.map((item) => item.triggerAt), [at('2026-11-17T07:00:00+08:00'), at('2026-11-17T09:30:00+08:00')]);
  const skipped = computeReminders({ ...base, quietHours: quiet({ mode: 'skip' }) });
  assert.deepEqual(skipped.map((item) => item.triggerAt), [at('2026-11-17T09:30:00+08:00')]);
  // 原到点时刻已过、顺延后在未来的仍要排上
  const late = computeReminders({ ...base, now: at('2026-11-17T06:55:00+08:00'), quietHours: quiet() });
  assert.equal(late[0]?.triggerAt, at('2026-11-17T07:00:00+08:00'));
});

test('computeReminders：几次提醒顺延到同一时刻只留提前量最小的一条', () => {
  const rules = [60, 30, 45].map((minutes) => ({ ...RULE, id: `r-${minutes}`, advance_minutes: minutes }));
  const base = { events: [], now: at('2026-11-16T20:00:00+08:00'), timeZone: SH, quietHours: quiet() };
  const early = [lessonAt('2026-11-17T07:20:00+08:00')];
  for (const reminders of [rules, [...rules].reverse()]) {
    const items = computeReminders({ ...base, occurrences: early, reminders });
    assert.deepEqual(items.map((item) => [item.reminderId, item.triggerAt]), [['r-30', at('2026-11-17T07:00:00+08:00')]]);
  }
  // 07:50 的课：提前 60 分钟的顺延到 07:00，其余不在勿扰里，照常各响一次
  const later = computeReminders({ ...base, occurrences: [lessonAt('2026-11-17T07:50:00+08:00')], reminders: rules });
  assert.deepEqual(
    later.map((item) => [item.reminderId, item.triggerAt]),
    [
      ['r-60', at('2026-11-17T07:00:00+08:00')],
      ['r-45', at('2026-11-17T07:05:00+08:00')],
      ['r-30', at('2026-11-17T07:20:00+08:00')],
    ],
  );
});

test('computeReminders：日期前缀看顺延后的触发日', () => {
  const base = { events: [], now: at('2026-11-16T20:00:00+08:00'), timeZone: SH, quietHours: quiet() };
  const detailOf = (startIso: string, minutes: number, quietHours = quiet()) =>
    computeReminders({
      ...base,
      quietHours,
      occurrences: [lessonAt(startIso)],
      reminders: [{ ...RULE, advance_minutes: minutes }],
    }).map((item) => [item.triggerAt, item.detail.includes('11月17日 08:00')]);
  // 周一 23:00 顺延到周二 07:00，与上课同一天
  assert.deepEqual(detailOf('2026-11-17T08:00:00+08:00', 540), [[at('2026-11-17T07:00:00+08:00'), false]]);
  // 周一 21:00 不在勿扰里，仍是前一天响
  assert.deepEqual(detailOf('2026-11-17T08:00:00+08:00', 660), [[at('2026-11-16T21:00:00+08:00'), true]]);
  // 周一 20:30 顺延到当晚 22:00，还是前一天
  const evening = quiet({ rules: [{ days: [1], start: '20:00', end: '22:00' }] });
  assert.deepEqual(detailOf('2026-11-17T08:00:00+08:00', 690, evening), [[at('2026-11-16T22:00:00+08:00'), true]]);
});
