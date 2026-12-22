import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_META_KEYS,
  exportBackup,
  exportSemesterShare,
  SHARE_FORMAT,
  weeksToMask,
  type EventRow,
  type SemesterRow,
  type SemesterSnapshot,
  type TimeSlotRow,
} from '@dawn-tick/core';
import { courseRow, createStorage, eventRow, scheduleRow, seedStorage, semesterRow, timeSlotRow, weekRange } from '@dawn-tick/core/testing';
import {
  FREE_TIME_PEER_LIMIT,
  freeWeek,
  peerFromShare,
  readFreeTimePeers,
  writeFreeTimePeers,
  type FreeTimePeer,
} from '../src/lib/free-time.ts';
import { APP_META_KEYS, FREE_TIME_PEERS_META_KEY } from '../src/lib/meta-keys.ts';

/** 第 7 周，没有内置节假日 */
const MONDAY = '2026-10-19';
const ALL_WEEKS = weekRange(1, 20);
const FREE_ALL_DAY = ['08:00-22:00'];
const SLOTS: TimeSlotRow[] = [
  timeSlotRow(1, '08:00', '08:45'),
  timeSlotRow(2, '08:55', '09:40'),
  timeSlotRow(3, '10:00', '10:45'),
  timeSlotRow(4, '10:55', '11:40'),
];

type Schedules = SemesterSnapshot['schedules'];

function mine(schedules: Schedules = [], events: EventRow[] = [], semester: Partial<SemesterRow> = {}): SemesterSnapshot {
  return { semester: semesterRow(semester), slots: SLOTS, courses: [courseRow('c-1', '高等数学')], schedules, events, steps: new Map() };
}

interface PeerInput {
  semester?: Record<string, unknown>;
  slots?: unknown[];
  schedules?: unknown[];
  extra?: Record<string, unknown>;
}

function shareText({ semester, slots, schedules, extra }: PeerInput = {}): string {
  return JSON.stringify({
    format: SHARE_FORMAT,
    version: 1,
    exportedAt: 1,
    semester: { id: 'peer', name: '秋', start_date: '2026-09-07', total_weeks: 20, time_zone: 'Asia/Shanghai', ...semester },
    timeSlots: slots ?? SLOTS,
    courses: [{ id: 'c-1', name: '物理', note: null }],
    schedules: schedules ?? [scheduleRow('p-1', 'c-1', ALL_WEEKS)],
    ...extra,
  });
}

const peer = (input: PeerInput = {}, name = '小李'): FreeTimePeer => peerFromShare(shareText(input), name);

function ranges(snapshot: SemesterSnapshot, peers: FreeTimePeer[], monday = MONDAY): string[][] {
  return freeWeek(snapshot, peers, monday).days.map((day) => day.ranges.map((range) => `${range.start}-${range.end}`));
}

test('空闲对比：从周一起逐日列出，双方的课都扣除，周末课也算', () => {
  const me = mine([scheduleRow('m-1', 'c-1', ALL_WEEKS), scheduleRow('m-2', 'c-1', ALL_WEEKS, { day_of_week: 7, period_start: 3, period_end: 4 })]);
  const other = peer({ schedules: [scheduleRow('p-1', 'c-1', ALL_WEEKS, { period_start: 3, period_end: 4 }), scheduleRow('p-2', 'c-1', ALL_WEEKS, { day_of_week: 6 })] });
  const result = freeWeek(me, [other], MONDAY);
  assert.deepEqual(result.days.map((day) => day.date), [
    '2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25',
  ]);
  assert.deepEqual(result.uncovered, []);
  assert.deepEqual(ranges(me, [other]), [
    ['11:40-22:00'], // 09:40–10:00 不到 30 分钟
    FREE_ALL_DAY, FREE_ALL_DAY, FREE_ALL_DAY, FREE_ALL_DAY,
    ['09:40-22:00'],
    ['08:00-10:00', '11:40-22:00'],
  ]);
});

test('空闲对比：单双周按各自的周次计算', () => {
  const odd = peer({ schedules: [scheduleRow('p-1', 'c-1', weekRange(1, 19, 2))] });
  assert.deepEqual(ranges(mine(), [odd])[0], ['09:40-22:00']);
  assert.deepEqual(ranges(mine(), [odd], '2026-10-26')[0], FREE_ALL_DAY);
  const gap = peer({ schedules: [scheduleRow('p-1', 'c-1', [3, 8])] });
  assert.deepEqual(ranges(mine(), [gap])[0], FREE_ALL_DAY);
  assert.deepEqual(ranges(mine(), [gap], '2026-10-26')[0], ['09:40-22:00']);
});

test('空闲对比：开学日期不同，周次按各自学期换算', () => {
  // 对方晚两周开学（周三开学也按那一周的周一算）：自己的第 7 周是对方的第 5 周
  const fifth = peer({ semester: { start_date: '2026-09-23' }, schedules: [scheduleRow('p-1', 'c-1', [5])] });
  assert.deepEqual(ranges(mine(), [fifth])[0], ['09:40-22:00']);
  assert.deepEqual(ranges(mine(), [fifth], '2026-10-05')[0], FREE_ALL_DAY);
});

test('空闲对比：节次表与自定义时间不同，按真实钟点扣除', () => {
  const other = peer({
    slots: [timeSlotRow(1, '09:00', '09:50'), timeSlotRow(2, '10:00', '10:50')],
    schedules: [
      scheduleRow('p-1', 'c-1', ALL_WEEKS),
      scheduleRow('p-2', 'c-1', ALL_WEEKS, { day_of_week: 2, start_time: '18:30', end_time: '20:05' }),
    ],
  });
  const days = ranges(mine([scheduleRow('m-1', 'c-1', ALL_WEEKS)]), [other]);
  assert.deepEqual(days[0], ['10:50-22:00']);
  assert.deepEqual(days[1], ['08:00-18:30', '20:05-22:00']);
});

test('空闲对比：时区不同按真实时刻对齐，钟点用自己学期的时区', () => {
  const tokyo = peer({ semester: { time_zone: 'Asia/Tokyo' }, slots: [timeSlotRow(1, '10:00', '10:50'), timeSlotRow(2, '11:00', '12:00')] });
  assert.deepEqual(ranges(mine(), [tokyo])[0], ['08:00-09:00', '11:00-22:00']);
  assert.deepEqual(ranges(mine([], [], { time_zone: 'Asia/Tokyo' }), [peer()])[0], ['08:00-09:00', '10:40-22:00']);
});

test(
  '空闲对比：时区差把对方下周一的课移到自己的周日时也要扣除',
  () => {
    // 上海周一 08:00–09:40 是纽约周日 20:00–21:40
    const abroad = mine([], [], { time_zone: 'America/New_York' });
    assert.deepEqual(ranges(abroad, [peer()])[6], ['08:00-20:00']);
  },
);

test('空闲对比：学期不含这一周时按没课计算并列出名字', () => {
  const early = peer({ semester: { start_date: '2026-02-23' } }, '早结束');
  const late = peer({ semester: { start_date: '2026-10-26' } }, '晚开学');
  const last = peer({ semester: { total_weeks: 7 } }, '最后一周');
  const first = peer({ semester: { start_date: MONDAY } }, '第一周');
  const result = freeWeek(mine(), [early, late, last, first], MONDAY);
  assert.deepEqual(result.uncovered, ['早结束', '晚开学']);
  assert.deepEqual(ranges(mine(), [early, late])[0], FREE_ALL_DAY);
  assert.deepEqual(ranges(mine(), [last])[0], ['09:40-22:00']);
  assert.deepEqual(ranges(mine(), [first])[0], ['09:40-22:00']);
});

test('空闲对比：未计入的同学不参与计算，也不提示', () => {
  const outside = { ...peer({ semester: { start_date: '2026-02-23' } }), included: false };
  const result = freeWeek(mine(), [{ ...peer(), included: false }, outside], MONDAY);
  assert.deepEqual(result.uncovered, []);
  assert.deepEqual(result.days[0]?.ranges, [{ start: '08:00', end: '22:00' }]);
});

test('空闲对比：重复添加同一份文件结果不变，各有各的 id', () => {
  const [one, two] = [peer(), peer()];
  assert.notEqual(one.id, two.id);
  assert.deepEqual(ranges(mine(), [one, two]), ranges(mine(), [one]));
});

test('空闲对比：自己的停课空出来，调课算到新时间', () => {
  const schedules = [scheduleRow('m-1', 'c-1', ALL_WEEKS), scheduleRow('m-2', 'c-1', ALL_WEEKS, { day_of_week: 2 })];
  const events = [
    eventRow('cancel', 'reschedule', { ref_schedule_id: 'm-1', on_date: MONDAY, action: 'cancel' }),
    eventRow('move', 'reschedule', {
      ref_schedule_id: 'm-2', on_date: '2026-10-20', action: 'move', new_date: '2026-10-24', new_period_start: 3, new_period_end: 4,
    }),
    // 从下一周调进来
    eventRow('in', 'reschedule', { ref_schedule_id: 'm-1', on_date: '2026-10-26', action: 'move', new_date: '2026-10-23' }),
  ];
  const days = ranges(mine(schedules, events), [peer({ schedules: [] })]);
  assert.deepEqual(days[0], FREE_ALL_DAY);
  assert.deepEqual(days[1], FREE_ALL_DAY);
  assert.deepEqual(days[4], ['09:40-22:00']);
  assert.deepEqual(days[5], ['08:00-10:00', '11:40-22:00']);
});

test('空闲对比：内置节假日双方都不计课；自己另设的放假只影响自己', () => {
  const daily = [1, 2, 3, 4, 5].map((day) => scheduleRow(`d-${day}`, 'c-1', ALL_WEEKS, { day_of_week: day }));
  const golden = ranges(mine(daily), [peer({ schedules: daily })], '2026-09-28');
  assert.deepEqual(golden.map((day) => day[0]), ['09:40-22:00', '09:40-22:00', '09:40-22:00', '08:00-22:00', '08:00-22:00', '08:00-22:00', '08:00-22:00']);

  const holiday = [eventRow('h', 'holiday', { on_date: MONDAY })];
  assert.deepEqual(ranges(mine(daily, holiday), [peer({ schedules: [] })])[0], FREE_ALL_DAY);
  assert.deepEqual(ranges(mine(daily, holiday), [peer({ schedules: daily })])[0], ['09:40-22:00']);
});

test('空闲对比：自己的实验计入，待办与考试不计入', () => {
  const events = [
    eventRow('lab', 'lab', { on_date: MONDAY, period_start: 3, period_end: 4 }),
    eventRow('weekly', 'lab', { on_date: '2026-09-08', weeks_mask: weeksToMask([1, 7]), period_start: 1, period_end: 2 }),
    eventRow('todo', 'todo', { on_date: '2026-10-21', start_time: '10:00', end_time: '12:00' }),
    eventRow('exam', 'exam', { on_date: '2026-10-22', start_time: '10:00', end_time: '12:00' }),
  ];
  const days = ranges(mine([], events), [peer({ schedules: [] })]);
  assert.deepEqual(days[0], ['08:00-10:00', '11:40-22:00']);
  assert.deepEqual(days[1], ['09:40-22:00']);
  assert.deepEqual(days[2], FREE_ALL_DAY);
  assert.deepEqual(days[3], FREE_ALL_DAY);
});

/** 实验表单存下的行：除了节次与周次，还有首次的 start_at / end_at。 */
const formLab = (overrides: Partial<EventRow> = {}): EventRow =>
  eventRow('lab', 'lab', {
    on_date: '2026-09-07',
    as_day_of_week: 1,
    weeks_mask: weeksToMask(ALL_WEEKS),
    period_start: 3,
    period_end: 4,
    start_at: Date.parse('2026-09-07T10:00:00+08:00'),
    end_at: Date.parse('2026-09-07T11:40:00+08:00'),
    ...overrides,
  });

test(
  '空闲对比：表单里建的重复实验每周都计入',
  () => {
    assert.deepEqual(ranges(mine([], [formLab()]), [peer({ schedules: [] })])[0], ['08:00-10:00', '11:40-22:00']);
  },
);

test('空闲对比：放假日的实验不计入', () => {
  const events = [
    eventRow('h', 'holiday', { on_date: MONDAY }),
    eventRow('lab', 'lab', { on_date: MONDAY, period_start: 3, period_end: 4 }),
  ];
  assert.deepEqual(ranges(mine([], events), [peer({ schedules: [] })])[0], FREE_ALL_DAY);
});

test('添加同学：坏文件给出可读原因', () => {
  const add = (text: string) => () => peerFromShare(text, '小李');
  assert.throws(add(''), /不是合法 JSON/);
  assert.throws(add('{"format":'), /不是合法 JSON/);
  assert.throws(add('null'), /不是晓刻 DawnTick 课表分享文件/);
  assert.throws(add('{"format":"dawn-tick-backup","version":1}'), /不是晓刻 DawnTick 课表分享文件/);
  assert.throws(add(shareText({ extra: { version: 99 } })), /高于当前支持/);
  assert.throws(add(shareText({ extra: { semester: null } })), /缺少学期/);
  assert.throws(add(shareText({ semester: { time_zone: 'Mars/Base' } })), /学期信息不完整/);
  assert.throws(add(shareText({ semester: { total_weeks: 0 } })), /学期信息不完整/);
});

test('添加同学：首尾空白不影响读取，默认计入', () => {
  const added = peerFromShare(`\n ${shareText()} \n`, '小李');
  assert.equal(added.name, '小李');
  assert.equal(added.included, true);
});

test('同学列表：存取往返一致，坏条目只丢那一个，整体不对时为空', async () => {
  const storage = createStorage();
  assert.deepEqual(await readFreeTimePeers(storage), []);
  const peers = [peer({}, '甲'), { ...peer({}, '乙'), included: false }];
  await writeFreeTimePeers(storage, peers);
  assert.deepEqual(await readFreeTimePeers(storage), JSON.parse(JSON.stringify(peers)));

  const broken = [null, 1, { ...peers[0], id: 1 }, { ...peers[0], included: 'yes' }, { ...peers[0], share: { format: 'x' } }, peers[1]];
  await storage.writeMeta(FREE_TIME_PEERS_META_KEY, JSON.stringify(broken));
  assert.deepEqual((await readFreeTimePeers(storage)).map((item) => item.name), ['乙']);
  for (const text of ['{', '{}', '"x"']) {
    await storage.writeMeta(FREE_TIME_PEERS_META_KEY, text);
    assert.deepEqual(await readFreeTimePeers(storage), [], text);
  }
});

test('同学列表：存下的分享文件损坏时不影响其余同学', async () => {
  const storage = createStorage();
  await storage.writeMeta(FREE_TIME_PEERS_META_KEY, JSON.stringify([{ ...peer(), share: { format: SHARE_FORMAT } }, peer()]));
  assert.deepEqual(ranges(mine(), await readFreeTimePeers(storage))[0], ['09:40-22:00']);
});

test('隐私：同学课表只在本机 meta 里，不建学期，不进备份', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  const before = await exportBackup(storage, { now: 1 });
  await writeFreeTimePeers(storage, [peer({ semester: { name: '同学的学期' } }, '小李')]);
  const after = await exportBackup(storage, { now: 1 });
  assert.deepEqual(after, before);
  assert.equal(JSON.stringify(after).includes('同学的学期'), false);
  assert.ok(APP_META_KEYS.includes(FREE_TIME_PEERS_META_KEY));
  assert.equal(BACKUP_META_KEYS.includes(FREE_TIME_PEERS_META_KEY), false);
});

test('隐私：正常导出的分享文件添加后不含备注、日程与用户', async () => {
  const source = createStorage();
  await seedStorage(source);
  await source.collection('courses').put(courseRow('c-1', '高等数学', { note: '私人备注' }));
  await source.collection('events').put(eventRow('e-1', 'todo', { title: '私人待办', on_date: MONDAY }));
  const text = JSON.stringify(await exportSemesterShare(source, 'sem-1', 1));
  const storage = createStorage();
  await writeFreeTimePeers(storage, [peerFromShare(text, '小李')]);
  const saved = (await storage.readMeta(FREE_TIME_PEERS_META_KEY)) ?? '';
  assert.ok(saved.includes('高等数学'));
  for (const word of ['私人备注', '私人待办', 'user_id']) assert.equal(saved.includes(word), false, word);
});

test('隐私：分享文件顶层多出的内容不落库', async () => {
  const storage = createStorage();
  await writeFreeTimePeers(storage, [peer({ extra: { events: ['私人日程'], meta: { ai_api_key: '私人密钥' } } })]);
  assert.doesNotMatch((await storage.readMeta(FREE_TIME_PEERS_META_KEY)) ?? '', /私人/);
});

test('隐私：分享文件各行里多出的字段不落库', async () => {
  const storage = createStorage();
  const text = shareText({
    semester: { user_id: '私人用户' },
    extra: { courses: [{ id: 'c-1', name: '物理', note: '私人备注', phone: '私人电话' }] },
  });
  await writeFreeTimePeers(storage, [peerFromShare(text, '小李')]);
  assert.doesNotMatch((await storage.readMeta(FREE_TIME_PEERS_META_KEY)) ?? '', /私人/);
});

/** 把会联网的入口都换成记录调用的桩。 */
function watchNetwork(context: TestContext): string[] {
  const calls: string[] = [];
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value: function (): never {
        calls.push(name);
        throw new Error(`不该联网：${name}`);
      },
    });
    context.after(() => {
      if (previous === undefined) Reflect.deleteProperty(globalThis, name);
      else Object.defineProperty(globalThis, name, previous);
    });
  }
  return calls;
}

test('只在本机计算：添加、保存、读取与对比都不联网', async (context) => {
  const calls = watchNetwork(context);
  const storage = createStorage();
  await writeFreeTimePeers(storage, [peer()]);
  freeWeek(mine([scheduleRow('m-1', 'c-1', ALL_WEEKS)]), await readFreeTimePeers(storage), MONDAY);
  assert.deepEqual(calls, []);
});

test('数量上限为 10，满员时照常计算', () => {
  assert.equal(FREE_TIME_PEER_LIMIT, 10);
  const peers = Array.from({ length: FREE_TIME_PEER_LIMIT }, (_, index) =>
    peer({
      schedules: [
        scheduleRow('p', 'c-1', ALL_WEEKS, {
          start_time: `${String(8 + index).padStart(2, '0')}:00`,
          end_time: `${String(9 + index).padStart(2, '0')}:00`,
        }),
      ],
    }),
  );
  assert.deepEqual(ranges(mine(), peers)[0], ['18:00-22:00']);
});
