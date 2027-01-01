import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNightlyPreview, type NightlyPreviewInput } from '../src/nightly-preview.ts';
import { loadReminderData } from '../src/repository.ts';
import { addDays } from '../src/time.ts';
import type { CourseRow, CourseScheduleRow, EventRow } from '../src/types.ts';
import { weeksToMask } from '../src/weeks.ts';
import { NOW, SEMESTER_ID, courseRow, createStorage, eventRow, scheduleRow, seedStorage } from './kit/index.ts';

/** 第 3 周周一：只有高等数学 08:00。 */
const MONDAY = '2026-09-21';
/** 第 3 周周二：没有课。 */
const TUESDAY = '2026-09-22';
const at = (date: string, clock: string): number => Date.parse(`${date}T${clock}:00+08:00`);

interface Extra {
  events?: readonly EventRow[];
  courses?: readonly CourseRow[];
  schedules?: readonly CourseScheduleRow[];
}

async function inputOf(date: string, extra: Extra = {}): Promise<NightlyPreviewInput> {
  const storage = createStorage();
  await seedStorage(storage);
  for (const row of extra.courses ?? []) await storage.collection<CourseRow>('courses').put(row);
  for (const row of extra.schedules ?? []) await storage.collection<CourseScheduleRow>('course_schedules').put(row);
  for (const row of extra.events ?? []) await storage.collection<EventRow>('events').put(row);
  const data = await loadReminderData(storage, SEMESTER_ID, '2026-09-20', '2026-10-10');
  assert.ok(data !== undefined);
  return { ...data, date };
}

const previewOf = async (date: string, extra: Extra = {}) => buildNightlyPreview(await inputOf(date, extra));

test('有课：标题写星期，正文写节数与第一节的时间、课名和教室', async () => {
  assert.deepEqual(await previewOf(MONDAY), {
    title: '明天（周一）的安排',
    body: '1 节课，第一节 08:00 高等数学 · 教三-201',
    firstLessonAt: at(MONDAY, '08:00'),
  });
});

test('当天几门课：第一节取开始最早的，没有教室时不留分隔点', async () => {
  const preview = await previewOf(MONDAY, {
    courses: [courseRow('c-0', '晨读'), courseRow('c-9', '体育')],
    schedules: [
      scheduleRow('s-9', 'c-9', [3], { period_start: 5, period_end: 6 }),
      scheduleRow('s-0', 'c-0', [3], { start_time: '07:20', end_time: '07:50' }),
    ],
  });
  assert.equal(preview?.body, '3 节课，第一节 07:20 晨读');
  assert.equal(preview?.firstLessonAt, at(MONDAY, '07:20'));
});

test('当天什么都没有时返回 null', async () => {
  assert.equal(await previewOf(TUESDAY), null);
});

test('停课的不算：第一节顺到下一门，全停时返回 null', async () => {
  const cancel = eventRow('e-c', 'reschedule', { on_date: MONDAY, ref_schedule_id: 's-1', action: 'cancel' });
  const input = await inputOf(MONDAY);
  const cancelled = { ...input, occurrences: input.occurrences.map((item) => ({ ...item, cancelled: true })) };
  assert.equal(buildNightlyPreview(cancelled), null, '标为停课的课次');
  assert.equal(await previewOf(MONDAY, { events: [cancel] }), null);
  const next = await previewOf(MONDAY, {
    events: [cancel],
    schedules: [scheduleRow('s-9', 'c-2', [3], { period_start: 3, period_end: 4 })],
  });
  assert.equal(next?.body, '1 节课，第一节 10:00 大学物理 · 理科楼-105');
  assert.equal(next?.firstLessonAt, at(MONDAY, '10:00'));
});

test('放假当天不列课，考试照列', async () => {
  const holiday = eventRow('e-h', 'holiday', { on_date: MONDAY, source: 'manual' });
  assert.equal(await previewOf(MONDAY, { events: [holiday] }), null);
  const exam = eventRow('e-exam', 'exam', { title: '期中', start_at: at(MONDAY, '09:00') });
  assert.equal((await previewOf(MONDAY, { events: [holiday, exam] }))?.body, '考试 1 场：09:00 期中');
});

test('考试、实验、作业各占一行，课在最前', async () => {
  const preview = await previewOf(MONDAY, {
    events: [
      eventRow('e-hw', 'homework', { title: '习题 3', due_at: at(MONDAY, '23:00') }),
      eventRow('e-lab', 'lab', { title: '物理实验', on_date: MONDAY, period_start: 5, period_end: 6, location: '实验楼-501' }),
      eventRow('e-exam', 'exam', { title: '高数期中', start_at: at(MONDAY, '10:00'), location: '教三-201' }),
    ],
  });
  assert.deepEqual(preview?.body.split('\n'), [
    '1 节课，第一节 08:00 高等数学 · 教三-201',
    '考试 1 场：10:00 高数期中 · 教三-201',
    '实验 1 个：14:00 物理实验 · 实验楼-501',
    '作业 1 项：23:00 习题 3',
  ]);
});

test('同类多项按时刻排，最多列 3 项，其余只计数', async () => {
  const homework = (hour: number) =>
    eventRow(`e-${hour}`, 'homework', { title: `作业${hour}`, due_at: at(TUESDAY, `${hour}:00`) });
  const three = await previewOf(TUESDAY, { events: [20, 12, 16].map(homework) });
  assert.equal(three?.body, '作业 3 项：12:00 作业12、16:00 作业16、20:00 作业20');
  const four = await previewOf(TUESDAY, { events: [20, 12, 22, 16].map(homework) });
  assert.equal(four?.body, '作业 4 项：12:00 作业12、16:00 作业16、20:00 作业20 等');
});

test('已完成、已删除、别的日期与普通待办不列', async () => {
  const start_at = at(TUESDAY, '09:00');
  const preview = await previewOf(TUESDAY, {
    events: [
      eventRow('e-done', 'exam', { start_at, done: 1 }),
      eventRow('e-deleted', 'exam', { start_at, deleted_at: NOW }),
      eventRow('e-other', 'exam', { start_at: at('2026-09-23', '00:00') }),
      eventRow('e-before', 'exam', { start_at: at(MONDAY, '23:59') }),
      eventRow('e-todo', 'todo', { start_at }),
      eventRow('e-temp', 'temp', { start_at }),
    ],
  });
  assert.equal(preview, null);
  const deleted = eventRow('e-deleted', 'exam', { start_at, deleted_at: NOW });
  assert.equal(buildNightlyPreview({ ...(await inputOf(TUESDAY)), events: [deleted] }), null, '传入已删除的行也不列');
});

test('作业按截止时刻归到哪天，不看开始时刻', async () => {
  const events = [eventRow('e-hw', 'homework', { title: '报告', start_at: at(TUESDAY, '09:00'), due_at: at('2026-09-24', '18:00') })];
  assert.equal(await previewOf(TUESDAY, { events }), null);
  assert.equal((await previewOf('2026-09-24', { events }))?.body, '作业 1 项：18:00 报告');
});

test('每周重复的实验只在上课的那几周出现', async () => {
  const lab = eventRow('e-lab', 'lab', {
    title: '电路实验',
    on_date: TUESDAY,
    period_start: 5,
    period_end: 6,
    weeks_mask: weeksToMask([3, 5, 6]),
  });
  assert.equal((await previewOf(TUESDAY, { events: [lab] }))?.body, '实验 1 个：14:00 电路实验');
  assert.equal(await previewOf('2026-09-29', { events: [lab] }), null);
  assert.equal(await previewOf('2026-10-06', { events: [lab] }), null, '国庆放假');
  assert.equal((await previewOf('2026-10-13', { events: [lab] }))?.body, '实验 1 个：14:00 电路实验');
});

test('日期与时刻按所给时区算', async () => {
  // 上海 9 月 22 日 09:00 = 纽约 9 月 21 日 21:00
  const events = [eventRow('e-exam', 'exam', { title: '期中', start_at: at(TUESDAY, '09:00') })];
  const input = { ...(await inputOf(TUESDAY)), events, occurrences: [] };
  assert.equal(buildNightlyPreview(input)?.body, '考试 1 场：09:00 期中');
  assert.equal(buildNightlyPreview({ ...input, timeZone: 'America/New_York' }), null);
  assert.deepEqual(buildNightlyPreview({ ...input, date: MONDAY, timeZone: 'America/New_York' }), {
    title: '明天（周一）的安排',
    body: '考试 1 场：21:00 期中',
    firstLessonAt: null,
  });
});

test('只有日期没有时刻的考试也列出', async () => {
  const exam = eventRow('e-exam', 'exam', { title: '体测', on_date: TUESDAY, location: '操场' });
  assert.equal((await previewOf(TUESDAY, { events: [exam] }))?.body, '考试 1 场：体测 · 操场');
});

const repeatedHomework = (patch: Partial<EventRow> = {}): EventRow =>
  eventRow('e-hw', 'homework', {
    title: '习题',
    manual_done: 1,
    on_date: TUESDAY,
    due_at: at(TUESDAY, '23:00'),
    weeks_mask: weeksToMask([3, 4, 7]),
    ...patch,
  });
/** 第 3、4、5、7 周的周二。 */
const TUESDAYS = [TUESDAY, '2026-09-29', '2026-10-06', '2026-10-20'];
const bodiesOf = async (row: EventRow): Promise<(string | undefined)[]> => {
  const input = await inputOf(TUESDAY, { events: [row] });
  return TUESDAYS.map((date) => buildNightlyPreview({ ...input, occurrences: [], date })?.body);
};

test('每周重复的作业在各重复周的截止日列出', async () => {
  const body = '作业 1 项：23:00 习题';
  assert.deepEqual(await bodiesOf(repeatedHomework()), [body, body, undefined, body]);
  const dateOnly = '作业 1 项：习题';
  assert.deepEqual(await bodiesOf(repeatedHomework({ due_at: null })), [dateOnly, dateOnly, undefined, dateOnly], '只有日期');
});

test('重复的作业与实验按周完成：完成的那周不列，done = 1 全不列', async () => {
  const homework = '作业 1 项：23:00 习题';
  const done_mask = weeksToMask([4]);
  assert.deepEqual(await bodiesOf(repeatedHomework({ done_mask })), [homework, undefined, undefined, homework]);
  assert.deepEqual(await bodiesOf(repeatedHomework({ done: 1 })), TUESDAYS.map(() => undefined));
  const lab = eventRow('e-lab', 'lab', {
    title: '电路实验',
    on_date: TUESDAY,
    period_start: 5,
    period_end: 6,
    weeks_mask: weeksToMask([3, 4, 7]),
  });
  const body = '实验 1 个：14:00 电路实验';
  assert.deepEqual(await bodiesOf({ ...lab, done_mask }), [body, undefined, undefined, body]);
  assert.deepEqual(await bodiesOf({ ...lab, done: 1 }), TUESDAYS.map(() => undefined));
});

/** 周一 21:00 发出，预告没有课的周二。 */
const SENT = at(MONDAY, '21:00');
const overdueOf = async (events: readonly EventRow[], patch: Partial<NightlyPreviewInput> = {}) =>
  buildNightlyPreview({ ...(await inputOf(TUESDAY)), occurrences: [], sentAt: SENT, ...patch, events });

test('明天没有安排但有逾期作业：标题改为「有逾期作业」，不给发出时刻就不列', async () => {
  const events = [eventRow('e-hw', 'homework', { manual_done: 1, title: '报告', due_at: at('2026-09-20', '18:00') })];
  assert.deepEqual(await overdueOf(events), { title: '有逾期作业', body: '逾期作业 1 项：9月20日 报告', firstLessonAt: null });
  assert.equal(buildNightlyPreview(await inputOf(TUESDAY, { events })), null);
});

test('明天有安排时标题不变，逾期作业排在最后一行', async () => {
  const input = await inputOf(MONDAY, {
    events: [
      eventRow('e-late', 'homework', { manual_done: 1, title: '报告', due_at: at('2026-09-18', '18:00') }),
      eventRow('e-hw', 'homework', { manual_done: 1, title: '习题 3', due_at: at(MONDAY, '23:00') }),
    ],
  });
  assert.deepEqual(buildNightlyPreview({ ...input, sentAt: at('2026-09-20', '21:00') }), {
    title: '明天（周一）的安排',
    body: '1 节课，第一节 08:00 高等数学 · 教三-201\n作业 1 项：23:00 习题 3\n逾期作业 1 项：9月18日 报告',
    firstLessonAt: at(MONDAY, '08:00'),
  });
});

test('逾期以预告发出的时刻为界：正好截止算逾期，晚 1 毫秒不算', async () => {
  const body = '逾期作业 1 项：9月21日 报告';
  const due = (due_at: number) => [eventRow('e-hw', 'homework', { manual_done: 1, title: '报告', due_at })];
  assert.equal((await overdueOf(due(SENT - 1)))?.body, body);
  assert.equal((await overdueOf(due(SENT)))?.body, body);
  assert.equal(await overdueOf(due(SENT + 1)), null);
});

test('只有日期的作业过完当天才算逾期；没有截止时刻的看开始时刻，都没有的不算', async () => {
  const dateOnly = [eventRow('e-hw', 'homework', { manual_done: 1, title: '报告', on_date: MONDAY })];
  assert.equal(await overdueOf(dateOnly, { sentAt: at(MONDAY, '23:59') }), null);
  assert.equal((await overdueOf(dateOnly, { sentAt: at(TUESDAY, '00:00'), date: '2026-09-23' }))?.body, '逾期作业 1 项：9月21日 报告');
  const started = [eventRow('e-hw', 'homework', { manual_done: 1, title: '报告', start_at: SENT })];
  assert.equal((await overdueOf(started))?.body, '逾期作业 1 项：9月21日 报告');
  assert.equal(await overdueOf(started, { sentAt: SENT - 1 }), null);
  assert.equal(await overdueOf([eventRow('e-hw', 'homework')]), null);
});

test('逾期只算未完成、未删除的作业', async () => {
  const past = { due_at: at('2026-09-20', '18:00') };
  assert.equal(
    await overdueOf([
      eventRow('e-done', 'homework', { manual_done: 1, ...past, done: 1 }),
      eventRow('e-deleted', 'homework', { manual_done: 1, ...past, deleted_at: NOW }),
      eventRow('e-todo', 'todo', past),
      eventRow('e-exam', 'exam', { start_at: past.due_at }),
      eventRow('e-lab', 'lab', { start_at: past.due_at }),
    ]),
    null,
  );
});

test('逾期作业最近截止的在前，只有日期的按当天末尾排', async () => {
  const preview = await overdueOf([
    eventRow('e-1', 'homework', { manual_done: 1, title: '甲', due_at: at('2026-09-18', '18:00') }),
    eventRow('e-2', 'homework', { manual_done: 1, title: '乙', due_at: at('2026-09-20', '18:00') }),
    eventRow('e-3', 'homework', { manual_done: 1, title: '丙', on_date: '2026-09-20' }),
  ]);
  assert.equal(preview?.body, '逾期作业 3 项：9月20日 丙、9月20日 乙、9月18日 甲');
});

test('逾期作业超过 3 项时只列最近的 3 项，其余只计数', async () => {
  const events = [15, 19, 17, 18, 16].map((day) =>
    eventRow(`e-${day}`, 'homework', { manual_done: 1, title: `作业${day}`, due_at: at(`2026-09-${day}`, '18:00') }),
  );
  assert.equal((await overdueOf(events))?.body, '逾期作业 5 项：9月19日 作业19、9月18日 作业18、9月17日 作业17 等');
});

test('重复作业的逾期按周算：过了截止的每周一项，完成的那周不算', async () => {
  // 第 3、4、7 周的周二 23:00 截止
  const bodyAt = async (row: EventRow, date: string, clock: string) =>
    (await overdueOf([row], { sentAt: at(date, clock), date: '2026-10-07' }))?.body;
  const first = '逾期作业 1 项：9月22日 习题';
  const both = '逾期作业 2 项：9月29日 习题、9月22日 习题';
  assert.equal(await bodyAt(repeatedHomework(), TUESDAY, '22:59'), undefined);
  assert.equal(await bodyAt(repeatedHomework(), TUESDAY, '23:00'), first);
  assert.equal(await bodyAt(repeatedHomework(), '2026-09-29', '22:59'), first);
  assert.equal(await bodyAt(repeatedHomework(), '2026-10-06', '21:00'), both);
  assert.equal(await bodyAt(repeatedHomework({ done_mask: weeksToMask([4]) }), '2026-10-06', '21:00'), first);
  assert.equal(await bodyAt(repeatedHomework({ done_mask: weeksToMask([3, 4]) }), '2026-10-06', '21:00'), undefined);
  assert.equal(await bodyAt(repeatedHomework({ done: 1 }), '2026-10-06', '21:00'), undefined);
  const dateOnly = repeatedHomework({ due_at: null });
  assert.equal(await bodyAt(dateOnly, '2026-09-29', '23:59'), first, '只有日期：当周的过完当天才算');
  assert.equal(await bodyAt(dateOnly, '2026-09-30', '00:00'), both);
});

test('逾期的日期与「过完当天」按所给时区算', async () => {
  // 上海 9 月 21 日 09:00 = 纽约 9 月 20 日 21:00
  const timed = [eventRow('e-hw', 'homework', { manual_done: 1, title: '报告', due_at: at(MONDAY, '09:00') })];
  assert.equal((await overdueOf(timed))?.body, '逾期作业 1 项：9月21日 报告');
  assert.equal((await overdueOf(timed, { timeZone: 'America/New_York' }))?.body, '逾期作业 1 项：9月20日 报告');
  // 上海已是 9 月 22 日，纽约还在 9 月 21 日
  const dateOnly = [eventRow('e-hw', 'homework', { manual_done: 1, title: '报告', on_date: MONDAY })];
  const patch = { sentAt: at(TUESDAY, '09:00'), date: '2026-09-23' };
  assert.equal((await overdueOf(dateOnly, patch))?.body, '逾期作业 1 项：9月21日 报告');
  assert.equal(await overdueOf(dateOnly, { ...patch, timeZone: 'America/New_York' }), null);
});

test('不需要手动确认的作业到点即视为完成，不算逾期；只有日期的不会自动完成', async () => {
  const auto = { title: '报告', manual_done: 0 };
  assert.equal(await overdueOf([eventRow('e-hw', 'homework', { ...auto, due_at: at('2026-09-20', '18:00') })]), null);
  const dateOnly = await overdueOf([eventRow('e-hw', 'homework', { ...auto, on_date: '2026-09-20' })]);
  assert.equal(dateOnly?.body, '逾期作业 1 项：9月20日 报告');
});

/** 9 月 21 日起连着 45 晚：每晚 21:00 发出，预告第二天。 */
const NIGHTS = Array.from({ length: 45 }, (_, index) => addDays(MONDAY, index));
const nightsOf = (input: NightlyPreviewInput, rowsOf: () => readonly EventRow[]) =>
  NIGHTS.map((night) =>
    buildNightlyPreview({ ...input, occurrences: [], events: rowsOf(), date: addDays(night, 1), sentAt: at(night, '21:00') }),
  );
/** 每晚都用全新的行对象，不会用到之前展开的结果。 */
const freshNightsOf = (input: NightlyPreviewInput, rows: readonly EventRow[]) => nightsOf(input, () => rows.map((row) => ({ ...row })));
const bodyOn = (previews: ReturnType<typeof nightsOf>, night: string): string | undefined => previews[NIGHTS.indexOf(night)]?.body;

test('同一批重复作业连算多晚，与每晚用新行算出的一致', async () => {
  const rows = [
    repeatedHomework(),
    repeatedHomework({ id: 'e-date', title: '周记', due_at: null, weeks_mask: weeksToMask([3, 5, 6]), done_mask: weeksToMask([5]) }),
    repeatedHomework({ id: 'e-auto', title: '打卡', manual_done: 0, repeat_freq: 'day', repeat_until: '2026-10-05', weeks_mask: null }),
    eventRow('e-once', 'homework', { title: '报告', manual_done: 1, due_at: at('2026-10-01', '18:00') }),
  ];
  const input = await inputOf(TUESDAY);
  const previews = nightsOf(input, () => rows);
  assert.deepEqual(previews, freshNightsOf(input, rows));
  assert.deepEqual(nightsOf(input, () => rows), previews, '再扫一遍结果不变');
  assert.equal(bodyOn(previews, MONDAY), '作业 3 项：周记、23:00 习题、23:00 打卡');
  assert.equal(bodyOn(previews, '2026-10-19'), '作业 1 项：23:00 习题\n逾期作业 5 项：10月13日 周记、10月1日 报告、9月29日 习题 等');
});

test('勾掉重复作业的某一周后，预告与逾期按新行更新', async () => {
  const input = await inputOf(TUESDAY);
  const row = repeatedHomework();
  const before = nightsOf(input, () => [row]);
  const checked = { ...row, done_mask: weeksToMask([4]) };
  const after = nightsOf(input, () => [checked]);
  assert.equal(bodyOn(before, '2026-09-28'), '作业 1 项：23:00 习题\n逾期作业 1 项：9月22日 习题');
  assert.equal(bodyOn(after, '2026-09-28'), '逾期作业 1 项：9月22日 习题');
  assert.equal(bodyOn(before, '2026-10-05'), '逾期作业 2 项：9月29日 习题、9月22日 习题');
  assert.equal(bodyOn(after, '2026-10-05'), '逾期作业 1 项：9月22日 习题');
  assert.deepEqual(after, freshNightsOf(input, [checked]));
  assert.deepEqual(nightsOf(input, () => [row]), before, '取消勾选后恢复');
});

test('换时区、学期起始日或周数后，同一行重复作业重新展开', async () => {
  const input = await inputOf(TUESDAY);
  const { semester } = input;
  assert.ok(semester !== undefined);
  const rows = [repeatedHomework({ weeks_mask: weeksToMask([3, 4, 7, 9]) })];
  const base = nightsOf(input, () => rows);
  const variants: Array<[name: string, input: NightlyPreviewInput, night: string, body: string | undefined]> = [
    // 纽约 11 月 1 日退出夏令时，当地钟点仍是 11:00
    ['时区', { ...input, timeZone: 'America/New_York' }, '2026-11-02', '作业 1 项：11:00 习题\n逾期作业 3 项：10月20日 习题、9月29日 习题、9月22日 习题'],
    ['起始日', { ...input, semester: { ...semester, start_date: '2026-09-14' } }, '2026-10-05', '作业 1 项：23:00 习题\n逾期作业 1 项：9月29日 习题'],
    ['周数', { ...input, semester: { ...semester, total_weeks: 6 } }, '2026-10-19', '逾期作业 2 项：9月29日 习题、9月22日 习题'],
  ];
  for (const [name, changed, night, body] of variants) {
    const previews = nightsOf(changed, () => rows);
    assert.deepEqual(previews, freshNightsOf(changed, rows), name);
    assert.notDeepEqual(previews, base, name);
    assert.equal(bodyOn(previews, night), body, name);
    assert.deepEqual(nightsOf(input, () => rows), base, `${name}换回去`);
  }
});
