import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_META_KEYS,
  exportBackup,
  SHARE_FORMAT,
  type CourseRow,
  type CourseScheduleRow,
  type EventRow,
  type SemesterRow,
  type SemesterSnapshot,
  type Storage,
  type TimeSlotRow,
} from '@dawn-tick/core';
import { courseRow, createStorage, eventRow, scheduleRow, seedStorage, semesterRow, SEMESTER_ID, timeSlotRow, weekRange } from '@dawn-tick/core/testing';
import { peerFromShare, writeFreeTimePeers, type FreeTimePeer } from '../src/lib/free-time.ts';
import { APP_META_KEYS, isKnownMetaKey, TIMETABLE_OVERLAY_META_KEY } from '../src/lib/meta-keys.ts';
import {
  loadOverlay,
  overlayLessons,
  overlayOptions,
  readOverlayRef,
  writeOverlayRef,
  type OverlayRef,
  type OverlaySource,
} from '../src/lib/timetable-overlay.ts';

const SHANGHAI = 'Asia/Shanghai';
const OTHER_ID = 'sem-other';
/** 第 7 周，没有内置节假日 */
const MONDAY = '2026-10-19';
const WEEK = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25'];
const ALL_WEEKS = weekRange(1, 20);
const SLOTS = [timeSlotRow(1, '08:30', '09:20'), timeSlotRow(2, '09:30', '10:20'), timeSlotRow(3, '13:00', '13:50')];

interface SourceInput {
  semester?: Partial<SemesterRow>;
  slots?: TimeSlotRow[];
  courses?: CourseRow[];
  schedules?: CourseScheduleRow[];
  events?: EventRow[];
}

function sourceOf({ semester, slots, courses, schedules, events }: SourceInput = {}): OverlaySource {
  const snapshot: SemesterSnapshot = {
    semester: semesterRow(semester),
    slots: slots ?? SLOTS,
    courses: courses ?? [courseRow('c-1', '数据结构', { short_name: null, location: '东区-1', color: '#2ED573' })],
    schedules: schedules ?? [scheduleRow('o-1', 'c-1', ALL_WEEKS)],
    events: events ?? [],
    steps: new Map(),
  };
  return { name: '另一张', snapshot };
}

function texts(source: OverlaySource, dates: readonly string[] = WEEK, timeZone = SHANGHAI): string[] {
  return overlayLessons(source, dates, timeZone).map((item) => `${item.date} ${item.startTime}-${item.endTime}`);
}

/** 当前学期之外再放一个学期，它的节次表与当前学期不同。 */
async function storageWithOther(): Promise<Storage> {
  const storage = createStorage();
  await seedStorage(storage);
  await storage.collection('semesters').put(semesterRow({ id: OTHER_ID, name: '辅修学期', is_active: 0 }));
  for (const slot of SLOTS) await storage.collection('time_slots').put({ ...slot, id: `other-${slot.period_no}`, semester_id: OTHER_ID });
  await storage.collection('courses').put(courseRow('o-c', '数据结构', { semester_id: OTHER_ID }));
  await storage.collection('course_schedules').put(scheduleRow('o-s', 'o-c', ALL_WEEKS));
  return storage;
}

function peerOf(name = '小李', overrides: Record<string, unknown> = {}): FreeTimePeer {
  const share = {
    format: SHARE_FORMAT,
    version: 1,
    exportedAt: 1,
    semester: { id: 'peer', name: '秋', start_date: '2026-09-07', total_weeks: 20, time_zone: SHANGHAI },
    timeSlots: SLOTS,
    courses: [{ id: 'c-1', name: '物理', short_name: '理', color: '#FF6B4A', location: '北区-2', note: null }],
    schedules: [scheduleRow('p-1', 'c-1', ALL_WEEKS)],
    ...overrides,
  };
  return peerFromShare(JSON.stringify(share), name);
}

test('叠加课表：选择的存取往返一致，可改回不叠加', async () => {
  const storage = createStorage();
  assert.equal(await readOverlayRef(storage), null);
  for (const ref of [{ kind: 'semester', id: 'a' }, { kind: 'peer', id: 'b' }, null] as Array<OverlayRef | null>) {
    await writeOverlayRef(storage, ref);
    assert.deepEqual(await readOverlayRef(storage), ref);
  }
});

test('叠加课表：存下的选择损坏时按不叠加', async () => {
  const storage = await storageWithOther();
  const broken = [
    '', '{', 'null', '1', '"x"', '[]', '{}', '{"ref":1}', '{"ref":"sem-other"}', '{"ref":{}}',
    '{"ref":{"kind":"course","id":"sem-other"}}', '{"ref":{"kind":"semester"}}', '{"ref":{"kind":"semester","id":1}}',
  ];
  for (const text of broken) {
    await storage.writeMeta(TIMETABLE_OVERLAY_META_KEY, text);
    assert.equal(await readOverlayRef(storage), null, text);
    assert.equal(await loadOverlay(storage, SEMESTER_ID), null, text);
  }
});

test('叠加课表：可选项是当前学期以外的学期，再接同学', () => {
  const semesters = [semesterRow({ id: 'a', name: '甲' }), semesterRow({ id: 'b', name: '乙' })];
  const peers = [{ id: 'a', name: '小李' }];
  const labels = (activeId: string | null) => overlayOptions(semesters, activeId, peers).map(({ ref, name }) => `${ref.kind}:${ref.id} ${name}`);
  assert.deepEqual(labels('a'), ['semester:b 乙', 'peer:a 小李'], '同学与学期的 id 相同也不会被去掉');
  assert.deepEqual(labels(null), ['semester:a 甲', 'semester:b 乙', 'peer:a 小李']);
  assert.deepEqual(overlayOptions([semesters[0]!], 'a', []), []);
});

test('叠加课表：读出另一个学期，用它自己的节次表', async () => {
  const storage = await storageWithOther();
  assert.equal(await loadOverlay(storage, SEMESTER_ID), null, '没选过');
  await writeOverlayRef(storage, { kind: 'semester', id: OTHER_ID });
  const source = await loadOverlay(storage, SEMESTER_ID);
  assert.equal(source?.name, '辅修学期');
  assert.deepEqual(texts(source!), [`${MONDAY} 08:30-10:20`]);
});

test('叠加课表：选的学期成了当前学期时不叠加，切走后恢复', async () => {
  const storage = await storageWithOther();
  await writeOverlayRef(storage, { kind: 'semester', id: OTHER_ID });
  assert.equal(await loadOverlay(storage, OTHER_ID), null);
  assert.equal((await loadOverlay(storage, SEMESTER_ID))?.name, '辅修学期');
});

test('叠加课表：来源学期已删除或不存在时不叠加', async () => {
  const storage = await storageWithOther();
  await writeOverlayRef(storage, { kind: 'semester', id: OTHER_ID });
  await storage.collection('semesters').put(semesterRow({ id: OTHER_ID, is_active: 0, deleted_at: 1 }));
  assert.equal(await loadOverlay(storage, SEMESTER_ID), null);
  await writeOverlayRef(storage, { kind: 'semester', id: 'missing' });
  assert.equal(await loadOverlay(storage, SEMESTER_ID), null);
});

test('叠加课表：读出同学的课表，没计入空闲对比的也能叠加', async () => {
  const storage = await storageWithOther();
  const peer = { ...peerOf(), included: false };
  await writeFreeTimePeers(storage, [peerOf('小王'), peer]);
  await writeOverlayRef(storage, { kind: 'peer', id: peer.id });
  const source = await loadOverlay(storage, SEMESTER_ID);
  assert.equal(source?.name, '小李');
  assert.deepEqual(overlayLessons(source!, WEEK, SHANGHAI).map((item) => `${item.name} ${item.date} ${item.startTime}-${item.endTime}`), [
    `物理 ${MONDAY} 08:30-10:20`,
  ]);
});

test('叠加课表：同学已删除或分享数据损坏时不叠加', async () => {
  const storage = await storageWithOther();
  const peer = peerOf();
  await writeOverlayRef(storage, { kind: 'peer', id: peer.id });
  assert.equal(await loadOverlay(storage, SEMESTER_ID), null);
  await writeFreeTimePeers(storage, [{ ...peer, share: { format: SHARE_FORMAT } as FreeTimePeer['share'] }, peerOf('小王')]);
  assert.equal(await loadOverlay(storage, SEMESTER_ID), null);
});

// 添加同学时只留算时间要用的列，颜色与地点不落库；叠加层要自己兜底
test('叠加课表：同学的课也有可用的颜色，没有地点时为 null', async () => {
  const storage = await storageWithOther();
  const peer = peerOf();
  await writeFreeTimePeers(storage, [peer]);
  await writeOverlayRef(storage, { kind: 'peer', id: peer.id });
  const source = await loadOverlay(storage, SEMESTER_ID);
  const [lesson] = overlayLessons(source!, WEEK, SHANGHAI);
  assert.match(String(lesson?.color), /^(#[0-9a-f]{6}|var\(--[\w-]+\))$/i);
  assert.equal(lesson?.room, null);
});

test('叠加课表：课名优先用简称，带地点与颜色', () => {
  const courses = [
    courseRow('c-1', '数据结构', { short_name: '数构', location: '东区-1', color: '#2ED573' }),
    courseRow('c-2', '编译原理', { short_name: null, location: null, color: '#4D96FF' }),
  ];
  const schedules = [scheduleRow('o-1', 'c-1', ALL_WEEKS), scheduleRow('o-2', 'c-2', ALL_WEEKS, { day_of_week: 2 })];
  const lessons = overlayLessons(sourceOf({ courses, schedules }), WEEK, SHANGHAI);
  assert.deepEqual(lessons.map(({ name, room, color }) => [name, room, color]), [
    ['数构', '东区-1', '#2ED573'],
    ['编译原理', null, '#4D96FF'],
  ]);
});

test('叠加课表：停课不列，调课按新日期、新节次与新地点', () => {
  const events = [
    eventRow('cancel', 'reschedule', { ref_schedule_id: 'o-1', on_date: MONDAY, action: 'cancel' }),
    eventRow('move', 'reschedule', {
      ref_schedule_id: 'o-2', on_date: '2026-10-20', action: 'move', new_date: '2026-10-24', new_period_start: 3, new_period_end: 3, new_room: '西区-9',
    }),
    // 从下一周调进来
    eventRow('in', 'reschedule', { ref_schedule_id: 'o-1', on_date: '2026-10-26', action: 'move', new_date: '2026-10-22' }),
  ];
  const schedules = [scheduleRow('o-1', 'c-1', ALL_WEEKS), scheduleRow('o-2', 'c-1', ALL_WEEKS, { day_of_week: 2 })];
  const source = sourceOf({ schedules, events });
  assert.deepEqual(texts(source), ['2026-10-22 08:30-10:20', '2026-10-24 13:00-13:50']);
  assert.equal(overlayLessons(source, ['2026-10-24'], SHANGHAI)[0]?.room, '西区-9');
});

test('叠加课表：另一个学期自设的放假与内置法定节假日都不列课', () => {
  const daily = weekRange(1, 7).map((day) => scheduleRow(`d-${day}`, 'c-1', ALL_WEEKS, { day_of_week: day }));
  const events = [eventRow('h', 'holiday', { on_date: '2026-10-21' })];
  const dates = overlayLessons(sourceOf({ schedules: daily, events }), WEEK, SHANGHAI).map((item) => item.date);
  assert.deepEqual(dates, WEEK.filter((date) => date !== '2026-10-21'));
  // 2026-10-01 至 10-07 国庆
  assert.deepEqual(texts(sourceOf({ schedules: daily }), ['2026-09-30', '2026-10-01', '2026-10-07', '2026-10-08']), [
    '2026-09-30 08:30-10:20',
    '2026-10-08 08:30-10:20',
  ]);
});

test('叠加课表：只有课，考试、实验与待办不列', () => {
  const events = (['exam', 'lab', 'todo'] as const).map((type) =>
    eventRow(type, type, { on_date: '2026-10-20', period_start: 1, period_end: 2, show_in_timetable: 1 }),
  );
  assert.deepEqual(texts(sourceOf({ events })), [`${MONDAY} 08:30-10:20`]);
});

test('叠加课表：开学日期不同按各自周次，第一周与最后一周都在内', () => {
  const at = (semester: Partial<SemesterRow>) => texts(sourceOf({ semester }));
  const shown = [`${MONDAY} 08:30-10:20`];
  assert.deepEqual(at({ start_date: MONDAY }), shown);
  assert.deepEqual(at({ total_weeks: 7 }), shown);
  assert.deepEqual(at({ start_date: '2026-10-26' }), [], '还没开学');
  assert.deepEqual(at({ total_weeks: 6 }), [], '已经结束');
  assert.deepEqual(texts(sourceOf({ schedules: [scheduleRow('o-1', 'c-1', weekRange(2, 20, 2))] })), [], '双周课');
});

test('叠加课表：时区不同时按同一时刻换算，落到相邻日期也不漏', () => {
  // 上海周一 08:30–10:20 是纽约周日 20:30–22:20（夏令时）
  assert.deepEqual(texts(sourceOf(), ['2026-10-18'], 'America/New_York'), ['2026-10-18 20:30-22:20']);
  assert.deepEqual(texts(sourceOf(), [MONDAY], 'America/New_York'), []);
  // 纽约周日 20:00–21:00 是上海周一 08:00–09:00
  const abroad = sourceOf({
    semester: { time_zone: 'America/New_York' },
    schedules: [scheduleRow('o-1', 'c-1', ALL_WEEKS, { day_of_week: 7, start_time: '20:00', end_time: '21:00' })],
  });
  assert.deepEqual(texts(abroad, [MONDAY]), [`${MONDAY} 08:00-09:00`]);
});

test('叠加课表：换算后跨过零点的只到当天末尾', () => {
  // 上海 12:30–14:00 是纽约 00:30–02:00；11:30–13:00 是前一天 23:30 到 01:00
  const at = (start: string, end: string) =>
    texts(sourceOf({ schedules: [scheduleRow('o-1', 'c-1', ALL_WEEKS, { day_of_week: 2, start_time: start, end_time: end })] }), WEEK, 'America/New_York');
  assert.deepEqual(at('12:30', '14:00'), ['2026-10-20 00:30-02:00']);
  assert.deepEqual(at('11:30', '13:00'), ['2026-10-19 23:30-23:59']);
  assert.deepEqual(at('11:30', '12:00'), ['2026-10-19 23:30-23:59'], '正好到零点');
});

test('叠加课表：按日期与开始时间排序，每节的 key 不重复', () => {
  const schedules = [
    scheduleRow('late', 'c-1', ALL_WEEKS, { period_start: 3, period_end: 3 }),
    scheduleRow('early', 'c-1', ALL_WEEKS, { period_start: 1, period_end: 1 }),
    scheduleRow('wed', 'c-1', ALL_WEEKS, { day_of_week: 3, period_start: 1, period_end: 1 }),
  ];
  const lessons = overlayLessons(sourceOf({ schedules }), [...WEEK, '2026-10-26'], SHANGHAI);
  assert.deepEqual(lessons.map((item) => `${item.date} ${item.startTime}`), [
    '2026-10-19 08:30', '2026-10-19 13:00', '2026-10-21 08:30', '2026-10-26 08:30', '2026-10-26 13:00',
  ]);
  assert.equal(new Set(lessons.map((item) => item.key)).size, lessons.length);
});

test('叠加课表：没有日期、没有课、缺节次或缺课程时为空', () => {
  assert.deepEqual(texts(sourceOf(), []), []);
  assert.deepEqual(texts(sourceOf({ schedules: [] })), []);
  assert.deepEqual(texts(sourceOf({ slots: [] })), []);
  assert.deepEqual(texts(sourceOf({ courses: [] })), []);
});

test('叠加课表：中间隐藏的日期（不显示周末）不列', () => {
  const daily = weekRange(1, 7).map((day) => scheduleRow(`d-${day}`, 'c-1', ALL_WEEKS, { day_of_week: day }));
  const dates = ['2026-10-23', '2026-10-26'];
  assert.deepEqual(overlayLessons(sourceOf({ schedules: daily }), dates, SHANGHAI).map((item) => item.date), dates);
});

test('叠加课表：选择的键已登记，只存本机，不进备份', async () => {
  assert.ok(APP_META_KEYS.includes(TIMETABLE_OVERLAY_META_KEY));
  assert.ok(isKnownMetaKey(TIMETABLE_OVERLAY_META_KEY));
  assert.equal(BACKUP_META_KEYS.includes(TIMETABLE_OVERLAY_META_KEY), false);
  const storage = await storageWithOther();
  const before = await exportBackup(storage, { now: 1 });
  await writeOverlayRef(storage, { kind: 'semester', id: OTHER_ID });
  assert.deepEqual(await exportBackup(storage, { now: 1 }), before);
});
