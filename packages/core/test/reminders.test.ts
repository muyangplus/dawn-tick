import test from 'node:test';
import assert from 'node:assert/strict';
import { computeReminders, nextReminder, snoozeUntil, type ReminderInput } from '../src/reminders.ts';
import { expand } from '../src/expand.ts';
import { loadExpandInput } from '../src/repository.ts';
import type { EventRow, ReminderRow } from '../src/types.ts';
import type { Storage } from '../src/storage.ts';
import { formatDate, formatDateTime } from '../src/time.ts';
import { weeksToMask } from '../src/weeks.ts';
import { NOW, createStorage, eventRow, seedStorage, semesterRow } from './kit/index.ts';

function reminder(overrides: Partial<ReminderRow> & Pick<ReminderRow, 'id' | 'target_id'>): ReminderRow {
  return {
    user_id: 'u1',
    target_type: 'course',
    advance_minutes: 10,
    enabled: 1,
    skip_holidays: 1,
    sound: 1,
    vibrate: 1,
    dnd: 0,
    snooze_minutes: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    rev: 0,
    dirty: 0,
    ...overrides,
  };
}

/** 2026-09-21 周一第 1 节 08:00（Asia/Shanghai）= 2026-09-21T00:00Z。 */
const MONDAY_0800 = Date.UTC(2026, 8, 21, 0, 0, 0);

async function buildInput(
  storage: Storage,
  reminders: ReminderRow[],
  events: EventRow[] = [],
  from = '2026-09-21',
  to = '2026-09-27',
): Promise<ReminderInput> {
  const expanded = await loadExpandInput(storage, 'sem-1', from, to);
  assert.ok(expanded !== undefined);
  return {
    occurrences: expand(expanded),
    reminders,
    events,
    dayKinds: expanded.dayKinds ?? [],
    now: MONDAY_0800 - 60 * 60 * 1000,
  };
}

test('课程级提醒按提前分钟计算触发时刻', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const items = computeReminders(await buildInput(storage, [reminder({ id: 'r-1', target_id: 'c-1', advance_minutes: 10 })]));

  const monday = items.filter((item) => item.startsAt === MONDAY_0800);
  assert.equal(monday.length, 1);
  assert.equal(monday[0]?.triggerAt, MONDAY_0800 - 10 * 60_000);
  assert.equal(monday[0]?.title, '高等数学');
  assert.equal(monday[0]?.source, 'course');
  assert.ok(monday[0]?.detail.includes('教三-201'));
});

test('排课级提醒优先于课程级', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const items = computeReminders(
    await buildInput(storage, [
      reminder({ id: 'r-course', target_id: 'c-1', advance_minutes: 10 }),
      reminder({ id: 'r-schedule', target_type: 'schedule', target_id: 's-1', advance_minutes: 30 }),
    ]),
  );
  const monday = items.filter((item) => item.startsAt === MONDAY_0800);
  assert.equal(monday.length, 1);
  assert.equal(monday[0]?.reminderId, 'r-schedule');
  assert.equal(monday[0]?.source, 'schedule');
  assert.equal(monday[0]?.triggerAt, MONDAY_0800 - 30 * 60_000);
});

test('未启用或无提醒时不产生条目', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  assert.deepEqual(computeReminders(await buildInput(storage, [])), []);
  assert.deepEqual(
    computeReminders(await buildInput(storage, [reminder({ id: 'r-off', target_id: 'c-1', enabled: 0 })])),
    [],
  );
});

test('超出前瞻窗口或已过时刻被忽略', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const base = await buildInput(storage, [reminder({ id: 'r-1', target_id: 'c-1', advance_minutes: 10 })]);

  const tooLate = computeReminders({ ...base, now: MONDAY_0800 + 60 * 60 * 1000 });
  assert.equal(tooLate.filter((item) => item.startsAt === MONDAY_0800).length, 0);

  const shortHorizon = computeReminders({ ...base, horizonMs: 60 * 1000 });
  assert.equal(shortHorizon.length, 0);
});

test('A1 since 下界：补上两次扫描之间刚到点的提醒', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const base = await buildInput(storage, [reminder({ id: 'r-1', target_id: 'c-1', advance_minutes: 10 })]);
  const trigger = MONDAY_0800 - 10 * 60 * 1000;
  const of = (input: Parameters<typeof computeReminders>[0]) =>
    computeReminders(input).filter((item) => item.triggerAt === trigger).length;

  // 刚过到点 20 秒：不带 since 就丢了，带上一轮扫描时刻作为下界即可补上
  assert.equal(of({ ...base, now: trigger + 20_000 }), 0);
  assert.equal(of({ ...base, now: trigger + 20_000, since: trigger - 10_000 }), 1);
  // 下界不含：上一轮恰在到点时刻扫描过，本轮不再重复
  assert.equal(of({ ...base, now: trigger + 20_000, since: trigger }), 0);
});

test('A3 作业、待办、实验的提醒也会触发；只有截止时刻时以截止时刻为准', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const due = MONDAY_0800 + 2 * 60 * 60 * 1000;
  const events = [
    eventRow('e-hw', 'homework', { due_at: due }),
    eventRow('e-todo', 'todo', { start_at: due }),
    eventRow('e-lab', 'lab', { start_at: due, on_date: '2026-09-21' }),
  ];
  const base = await buildInput(storage, [
    reminder({ id: 'r-hw', target_type: 'event', target_id: 'e-hw', advance_minutes: 30 }),
    reminder({ id: 'r-todo', target_type: 'event', target_id: 'e-todo', advance_minutes: 30 }),
    reminder({ id: 'r-lab', target_type: 'event', target_id: 'e-lab', advance_minutes: 30 }),
  ]);
  const items = computeReminders({ ...base, events }).filter((item) => item.source === 'event');
  assert.deepEqual(
    items.map((item) => [item.targetId, item.triggerAt, item.detail]).sort(),
    [
      ['e-hw', due - 30 * 60 * 1000, '作业'],
      ['e-lab', due - 30 * 60 * 1000, '实验'],
      ['e-todo', due - 30 * 60 * 1000, '待办'],
    ],
  );
});

test('调课取消的课次不提醒，改期后按新时间提醒', async () => {
  const cancelStorage = createStorage();
  await seedStorage(cancelStorage);
  await cancelStorage
    .collection('events')
    .put(eventRow('e-c', 'reschedule', { on_date: '2026-09-21', ref_schedule_id: 's-1', action: 'cancel' }));
  const cancelled = computeReminders(
    await buildInput(cancelStorage, [reminder({ id: 'r-1', target_id: 'c-1' })]),
  );
  assert.equal(cancelled.filter((item) => item.startsAt === MONDAY_0800).length, 0);

  const moveStorage = createStorage();
  await seedStorage(moveStorage);
  await moveStorage.collection('events').put(
    eventRow('e-mv', 'reschedule', {
      on_date: '2026-09-21',
      ref_schedule_id: 's-1',
      action: 'move',
      new_date: '2026-09-22',
      new_period_start: 3,
      new_period_end: 4,
    }),
  );
  const moved = computeReminders(
    await buildInput(moveStorage, [reminder({ id: 'r-1', target_id: 'c-1', advance_minutes: 5 })], [], '2026-09-21', '2026-09-22'),
  );
  assert.equal(moved.length, 1);
  assert.equal(moved[0]?.startsAt, Date.UTC(2026, 8, 22, 2, 0, 0));
  assert.equal(moved[0]?.triggerAt, Date.UTC(2026, 8, 22, 2, 0, 0) - 5 * 60_000);
});

test('放假当天不提醒（调课与放假都经展开生效）', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  await storage
    .collection('events')
    .put(eventRow('e-h', 'holiday', { on_date: '2026-09-21', source: 'builtin' }));
  const items = computeReminders(await buildInput(storage, [reminder({ id: 'r-1', target_id: 'c-1' })]));
  assert.equal(items.filter((item) => item.startsAt === MONDAY_0800).length, 0);
});

test('考试日程提醒与节假日跳过', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const exam = eventRow('e-exam', 'exam', {
    title: '高等数学期末',
    start_at: Date.UTC(2026, 8, 23, 1, 0, 0),
    location: '教三-201',
    subject: '高等数学',
  });
  const items = computeReminders(
    await buildInput(storage, [reminder({ id: 'r-exam', target_type: 'event', target_id: 'e-exam', advance_minutes: 30 })], [exam]),
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]?.source, 'event');
  assert.equal(items[0]?.triggerAt, Date.UTC(2026, 8, 23, 1, 0, 0) - 30 * 60_000);

  const holidayStorage = createStorage();
  await seedStorage(holidayStorage);
  await holidayStorage
    .collection('events')
    .put(eventRow('e-h', 'holiday', { on_date: '2026-09-23', source: 'manual' }));
  const skipped = computeReminders(
    await buildInput(
      holidayStorage,
      [reminder({ id: 'r-exam', target_type: 'event', target_id: 'e-exam', advance_minutes: 30 })],
      [exam],
    ),
  );
  assert.equal(skipped.length, 0);
});

test('结果按触发时刻排序并可取最近一条', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const input = await buildInput(
    storage,
    [
      reminder({ id: 'r-1', target_id: 'c-1', advance_minutes: 10 }),
      reminder({ id: 'r-2', target_id: 'c-2', advance_minutes: 10 }),
      reminder({ id: 'r-3', target_id: 'c-3', advance_minutes: 10 }),
    ],
    [],
    '2026-09-21',
    '2026-09-30',
  );
  const items = computeReminders({ ...input, horizonMs: 14 * 24 * 60 * 60 * 1000 });
  assert.ok(items.length >= 3);
  for (let index = 1; index < items.length; index += 1) {
    assert.ok((items[index]?.triggerAt ?? 0) >= (items[index - 1]?.triggerAt ?? 0));
  }
  assert.equal(nextReminder(items, input.now)?.triggerAt, items[0]?.triggerAt);
});

test('贪睡时刻计算', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const items = computeReminders(
    await buildInput(storage, [reminder({ id: 'r-1', target_id: 'c-1', snooze_minutes: 5 })]),
  );
  const first = items[0];
  assert.ok(first !== undefined);
  assert.equal(snoozeUntil(first, 1000), 1000 + 5 * 60_000);
  assert.equal(snoozeUntil({ ...first, snoozeMinutes: null }, 1000), null);
});

/** 周四第 5 节（14:00）的实验，存下的 start_at 是旧版写入的 09:00。 */
function weeklyLab(overrides: Partial<EventRow> = {}): EventRow {
  return eventRow('lab-1', 'lab', {
    on_date: '2026-09-24',
    start_at: Date.UTC(2026, 8, 24, 1, 0, 0),
    period_start: 5,
    period_end: 6,
    weeks_mask: weeksToMask([3, 4, 5]),
    ...overrides,
  });
}

async function labReminders(event: EventRow, rule: Partial<ReminderRow> = {}) {
  const storage = createStorage();
  await seedStorage(storage);
  const input = await buildInput(storage, [reminder({ id: 'r-lab', target_type: 'event', target_id: event.id, advance_minutes: 30, skip_holidays: 0, ...rule })], [event]);
  return computeReminders({
    ...input,
    occurrences: [],
    horizonMs: 60 * 24 * 60 * 60 * 1000,
    semester: semesterRow(),
    timeSlots: [{ period_no: 5, start_time: '14:00' }],
  });
}

test('重复实验逐周提醒，时间取起始节次', async () => {
  const items = await labReminders(weeklyLab());
  assert.deepEqual(
    items.map((item) => formatDateTime(item.triggerAt, 'Asia/Shanghai')),
    ['2026-09-24 13:30', '2026-10-01 13:30', '2026-10-08 13:30'],
  );
  assert.equal(new Set(items.map((item) => `${item.reminderId}|${item.startsAt}`)).size, 3);
});

test('实验的自定义时间优先于节次时间', async () => {
  const items = await labReminders(weeklyLab({ start_time: '15:10', end_time: '16:50', weeks_mask: weeksToMask([3]) }));
  assert.deepEqual(items.map((item) => formatDateTime(item.startsAt, 'Asia/Shanghai')), ['2026-09-24 15:10']);
});

test('重复实验只跳过放假的那几周', async () => {
  const event = weeklyLab();
  const storage = createStorage();
  await seedStorage(storage);
  const input = await buildInput(storage, [reminder({ id: 'r-lab', target_type: 'event', target_id: event.id })], [event]);
  const items = computeReminders({
    ...input,
    occurrences: [],
    dayKinds: [{ on_date: '2026-10-01', type: 'holiday', as_day_of_week: null, source: 'builtin' }],
    horizonMs: 60 * 24 * 60 * 60 * 1000,
    semester: semesterRow(),
    timeSlots: [{ period_no: 5, start_time: '14:00' }],
  });
  assert.deepEqual(items.map((item) => formatDate(item.startsAt, 'Asia/Shanghai')), ['2026-09-24', '2026-10-08']);
});

test('提前 7 天的提醒按时触发', async () => {
  const [item] = await labReminders(weeklyLab({ weeks_mask: weeksToMask([5]) }), { advance_minutes: 10080 });
  assert.equal(item === undefined ? null : formatDateTime(item.triggerAt, 'Asia/Shanghai'), '2026-10-01 14:00');
});

test('课程设了多次提醒，每次都触发', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const items = computeReminders(
    await buildInput(storage, [
      reminder({ id: 'r-10', target_id: 'c-1', advance_minutes: 10 }),
      reminder({ id: 'r-30', target_id: 'c-1', advance_minutes: 30 }),
      reminder({ id: 'r-off', target_id: 'c-1', advance_minutes: 20, enabled: 0 }),
      reminder({ id: 'r-deleted', target_id: 'c-1', advance_minutes: 25, deleted_at: NOW }),
    ]),
  ).filter((item) => item.startsAt === MONDAY_0800);
  assert.deepEqual(
    items.map((item) => [item.reminderId, item.triggerAt]),
    [
      ['r-30', MONDAY_0800 - 30 * 60_000],
      ['r-10', MONDAY_0800 - 10 * 60_000],
    ],
  );
});

test('排课级有启用的提醒时不看课程级，全部关闭时回到课程级', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const course = [
    reminder({ id: 'r-c10', target_id: 'c-1', advance_minutes: 10 }),
    reminder({ id: 'r-c20', target_id: 'c-1', advance_minutes: 20 }),
  ];
  const own = (enabled: number) => [
    reminder({ id: 'r-s15', target_type: 'schedule', target_id: 's-1', advance_minutes: 15, enabled }),
    reminder({ id: 'r-s40', target_type: 'schedule', target_id: 's-1', advance_minutes: 40, enabled: 0 }),
  ];
  const monday = async (rules: ReminderRow[]) =>
    computeReminders(await buildInput(storage, rules))
      .filter((item) => item.startsAt === MONDAY_0800)
      .map((item) => [item.reminderId, item.source]);
  assert.deepEqual(await monday([...course, ...own(1)]), [['r-s15', 'schedule']]);
  assert.deepEqual(await monday([...course, ...own(0)]), [['r-c20', 'course'], ['r-c10', 'course']]);
});

test('提前量相同的多条提醒只响一次', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const items = computeReminders(
    await buildInput(storage, [
      reminder({ id: 'r-a', target_id: 'c-1', advance_minutes: 10 }),
      reminder({ id: 'r-b', target_id: 'c-1', advance_minutes: 10 }),
    ]),
  );
  assert.equal(items.filter((item) => item.startsAt === MONDAY_0800).length, 1);
});

/** 2026-09-23 周三 09:00（Asia/Shanghai）的考试。 */
const EXAM = eventRow('e-exam', 'exam', { title: '期末', start_at: Date.UTC(2026, 8, 23, 1, 0, 0), location: '教三-201' });
const examRule = (advance: number, overrides: Partial<ReminderRow> = {}) =>
  reminder({ id: `r-${advance}`, target_type: 'event', target_id: EXAM.id, advance_minutes: advance, ...overrides });

test('触发日早于开始日的提醒写明日期和时间', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const rules = [examRule(30), examRule(9 * 60), examRule(9 * 60 + 1), examRule(1440)];
  const items = computeReminders(await buildInput(storage, rules, [EXAM]));
  assert.deepEqual(
    items.map((item) => [formatDateTime(item.triggerAt, 'Asia/Shanghai'), item.detail]),
    [
      ['2026-09-22 09:00', '9月23日 09:00 · 教三-201'],
      ['2026-09-22 23:59', '9月23日 09:00 · 教三-201'],
      ['2026-09-23 00:00', '教三-201'],
      ['2026-09-23 08:30', '教三-201'],
    ],
  );
});

test('触发日与开始日按所给时区比较', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  // 纽约为 9 月 22 日 21:00，提前 10 小时仍是同一天；上海已跨日
  const input = await buildInput(storage, [examRule(600)], [EXAM]);
  const detail = (timeZone: string) =>
    computeReminders({ ...input, occurrences: [], timeZone }).map((item) => item.detail);
  assert.deepEqual(detail('America/New_York'), ['教三-201']);
  assert.deepEqual(detail('Asia/Shanghai'), ['9月23日 09:00 · 教三-201']);
});

test('课程提前一天的提醒也写明日期和时间', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const input = await buildInput(storage, [
    reminder({ id: 'r-10', target_id: 'c-1', advance_minutes: 10 }),
    reminder({ id: 'r-day', target_id: 'c-1', advance_minutes: 1440 }),
  ]);
  const items = computeReminders({ ...input, now: MONDAY_0800 - 2 * 24 * 60 * 60_000 }).filter(
    (item) => item.startsAt === MONDAY_0800,
  );
  assert.deepEqual(items.map((item) => item.detail), ['9月21日 08:00 · 教三-201 · 第 1 节', '教三-201 · 第 1 节']);
});

test('放假跳过按每条提醒各自的设置判断', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const input = await buildInput(storage, [examRule(30, { skip_holidays: 1 }), examRule(60, { skip_holidays: 0 })], [EXAM]);
  const ids = (dayKinds: ReminderInput['dayKinds'] & {}) =>
    computeReminders({ ...input, occurrences: [], dayKinds }).map((item) => item.reminderId);
  assert.deepEqual(ids([{ on_date: '2026-09-23', type: 'holiday', as_day_of_week: null, source: 'manual' }]), ['r-60']);
  assert.deepEqual(ids([]), ['r-60', 'r-30']);
});

/** 每周四 20:00 截止的作业，第 3、4、5 周。 */
function weeklyHomework(overrides: Partial<EventRow> = {}): EventRow {
  const due = Date.UTC(2026, 8, 24, 12, 0, 0);
  return eventRow('hw-1', 'homework', {
    on_date: '2026-09-24',
    start_at: due,
    due_at: due,
    weeks_mask: weeksToMask([3, 4, 5]),
    as_day_of_week: 4,
    ...overrides,
  });
}

test('重复作业逐周提醒，完成的那一周不提醒', async () => {
  const times = async (overrides: Partial<EventRow> = {}): Promise<string[]> =>
    (await labReminders(weeklyHomework(overrides))).map((item) => formatDateTime(item.triggerAt, 'Asia/Shanghai'));
  assert.deepEqual(await times(), ['2026-09-24 19:30', '2026-10-01 19:30', '2026-10-08 19:30']);
  assert.deepEqual(await times({ start_at: null }), ['2026-09-24 19:30', '2026-10-01 19:30', '2026-10-08 19:30'], '只有截止时刻');
  assert.deepEqual(await times({ done_mask: weeksToMask([4]) }), ['2026-09-24 19:30', '2026-10-08 19:30']);
  assert.deepEqual(await times({ done: 1 }), [], '全部完成');
});

test('重复实验完成的那一周不提醒', async () => {
  const items = await labReminders(weeklyLab({ done_mask: weeksToMask([3, 5]) }));
  assert.deepEqual(items.map((item) => formatDate(item.startsAt, 'Asia/Shanghai')), ['2026-10-01']);
});

test('重复作业只跳过放假的那一周；不给学期时只提醒第一次', async () => {
  const event = weeklyHomework();
  const storage = createStorage();
  await seedStorage(storage);
  const base = { ...(await buildInput(storage, [reminder({ id: 'r-hw', target_type: 'event', target_id: event.id })], [event])), occurrences: [], horizonMs: 60 * 24 * 60 * 60 * 1000 };
  const dates = (input: ReminderInput): string[] => computeReminders(input).map((item) => formatDate(item.startsAt, 'Asia/Shanghai'));
  const dayKinds: ReminderInput['dayKinds'] = [{ on_date: '2026-10-01', type: 'holiday', as_day_of_week: null, source: 'builtin' }];
  assert.deepEqual(dates({ ...base, dayKinds, semester: semesterRow() }), ['2026-09-24', '2026-10-08']);
  assert.deepEqual(dates({ ...base, dayKinds: [] }), ['2026-09-24']);
});

test('只剩一周的重复实验：首次日期不在这一周时，完成后也不再提醒', async () => {
  // 表单里实验的「首次日期」与周次分开填，on_date 可以落在没选的周
  const items = await labReminders(weeklyLab({ on_date: '2026-09-10', as_day_of_week: 4, weeks_mask: weeksToMask([3]), done: 1 }));
  assert.deepEqual(items, []);
});

/** 每天 07:30 的日程，2026-09-24 到 09-27，不属于任何学期。 */
function dailyRun(overrides: Partial<EventRow> = {}): EventRow {
  return eventRow('run', 'temp', {
    semester_id: null, on_date: '2026-09-24', start_at: Date.UTC(2026, 8, 23, 23, 30), repeat_freq: 'day', repeat_until: '2026-09-27', ...overrides,
  });
}

test('重复日程逐次提醒，完成与跳过的那次不提醒，没有学期也一样', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const times = async (overrides: Partial<EventRow> = {}, extra: Partial<ReminderInput> = {}): Promise<string[]> => {
    const event = dailyRun(overrides);
    const input = await buildInput(storage, [reminder({ id: 'r-run', target_type: 'event', target_id: 'run' })], [event]);
    return computeReminders({ ...input, occurrences: [], dayKinds: [], horizonMs: 60 * 24 * 60 * 60 * 1000, ...extra })
      .map((item) => formatDateTime(item.triggerAt, 'Asia/Shanghai'));
  };
  assert.deepEqual(await times(), ['2026-09-24 07:20', '2026-09-25 07:20', '2026-09-26 07:20', '2026-09-27 07:20']);
  assert.deepEqual(await times({ done_dates: '2026-09-25', skip_dates: '2026-09-26' }), ['2026-09-24 07:20', '2026-09-27 07:20']);
  assert.deepEqual(await times({ done: 1 }), []);
  assert.deepEqual(
    await times({ done_dates: '2026-09-25' }, { timeZone: 'America/New_York' }),
    ['2026-09-24 07:20', '2026-09-26 07:20', '2026-09-27 07:20'],
    '显示时区差一天时仍按原日期认完成',
  );
  const dayKinds: ReminderInput['dayKinds'] = [{ on_date: '2026-09-25', type: 'holiday', as_day_of_week: null, source: 'manual' }];
  assert.deepEqual(await times({}, { dayKinds }), ['2026-09-24 07:20', '2026-09-26 07:20', '2026-09-27 07:20'], '放假那天跳过');
});
