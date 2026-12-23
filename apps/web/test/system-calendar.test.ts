import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCourse,
  createEvent,
  createReschedule,
  createSchedule,
  createSemester,
  dateWallClockToEpoch,
  deleteCourse,
  exportBackup,
  formatDateTime,
  loadSemesterSnapshot,
  MemoryStorage,
  updateCourse,
  updateSemester,
  validatedStorage,
  type CreateEventInput,
  type CreateScheduleInput,
  type CreateSemesterInput,
  type Storage,
} from '@dawn-tick/core';
import { systemCalendarCopy as copy } from '../src/copy/system-calendar.ts';
import { readOnlyStorage } from '../src/db/fallback.ts';
import { buildLanEnvelope } from '../src/lan-sync-payload.ts';
import { LAN_SCOPES } from '../src/lan-sync-protocol.ts';
import { SYSTEM_CALENDAR_META_KEY } from '../src/lib/meta-keys.ts';
import type { SystemCalendarEvent, SystemCalendarPlugin } from '../src/lib/plugins.ts';
import {
  disableSystemCalendar,
  enableSystemCalendar,
  readSystemCalendarState,
  refreshSystemCalendar,
  systemCalendarAvailable,
  SystemCalendarAccessError,
  systemCalendarEvents,
} from '../src/lib/system-calendar.ts';
import { installCapacitorPlatform } from './kit/platform.ts';

const USER = 'u1';
const SHANGHAI = 'Asia/Shanghai';
const DAY = 86_400_000;
const OFF = { enabled: false, lastAt: 0, count: 0, error: null };

/* ---------- 造数据 ---------- */

interface Fixture {
  storage: Storage;
  semesterId: string;
  courseId: string;
  addSchedule: (input?: Partial<CreateScheduleInput>) => Promise<string>;
  addEvent: (input: Partial<CreateEventInput> & Pick<CreateEventInput, 'type'>) => Promise<string>;
  events: () => Promise<SystemCalendarEvent[]>;
}

/** 2026-09-07（周一）开学、4 周、一门课；默认作息第 1 节 08:00–08:45、第 2 节 08:55–09:40。 */
async function fixture(overrides: Partial<CreateSemesterInput> = {}, storage: Storage = validatedStorage(new MemoryStorage())): Promise<Fixture> {
  const semester = await createSemester(storage, {
    userId: USER,
    name: '第一学期',
    startDate: '2026-09-07',
    totalWeeks: 4,
    timeZone: SHANGHAI,
    ...overrides,
  });
  const semesterId = String(semester['id']);
  const course = await createCourse(storage, { semesterId, name: '高等数学', shortName: '高数', teacher: '张老师', location: '教三-201' });
  const courseId = String(course['id']);
  return {
    storage,
    semesterId,
    courseId,
    addSchedule: async (input = {}) =>
      String((await createSchedule(storage, { courseId, dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: [1, 2, 3, 4], ...input }))['id']),
    addEvent: async (input) =>
      String((await createEvent(storage, { userId: USER, semesterId, title: '条目', ...input }))['id']),
    events: async () => {
      const snapshot = await loadSemesterSnapshot(storage, semesterId);
      assert.ok(snapshot !== undefined);
      return systemCalendarEvents(snapshot);
    },
  };
}

const startsOf = (events: readonly SystemCalendarEvent[], timeZone = SHANGHAI): string[] =>
  events.map((event) => formatDateTime(event.start, timeZone)).toSorted();
const keysOf = (events: readonly SystemCalendarEvent[]): string[] => events.map((event) => event.key).toSorted();

/* ---------- 桩插件：像原生侧一样按 key 去重保存 ---------- */

interface FakeCalendar {
  plugin: SystemCalendarPlugin;
  load: () => Promise<SystemCalendarPlugin>;
  calls: string[];
  writes: SystemCalendarEvent[][];
  /** 手机里「晓刻」日历的内容；null 表示没有这个日历 */
  content: SystemCalendarEvent[] | null;
  state: string;
  grantOnRequest: string;
  failWith: string | null;
  /** 给出后 replaceAll 停在这里，直到放行 */
  gate: Promise<void> | null;
}

function fakeCalendar(): FakeCalendar {
  const fake: FakeCalendar = {
    calls: [],
    writes: [],
    content: null,
    state: 'prompt',
    grantOnRequest: 'granted',
    failWith: null,
    gate: null,
    load: async () => fake.plugin,
    plugin: {
      access: async () => {
        fake.calls.push('access');
        return { state: fake.state };
      },
      requestAccess: async () => {
        fake.calls.push('requestAccess');
        fake.state = fake.grantOnRequest;
        return { state: fake.state };
      },
      replaceAll: async ({ events }) => {
        fake.calls.push('replaceAll');
        fake.writes.push([...events]);
        if (fake.gate !== null) await fake.gate;
        if (fake.state !== 'granted') throw new Error('没有日历权限');
        if (fake.failWith !== null) throw new Error(fake.failWith);
        fake.content = [...new Map(events.map((event) => [event.key, event])).values()];
        return { added: events.length, removed: 0 };
      },
      clear: async () => {
        fake.calls.push('clear');
        if (fake.failWith !== null) throw new Error(fake.failWith);
        const removed = fake.content !== null;
        fake.content = null;
        return { removed };
      },
    },
  };
  return fake;
}

function hold(fake: FakeCalendar): () => void {
  let open = (): void => {};
  fake.gate = new Promise((resolve) => {
    open = () => {
      fake.gate = null;
      resolve();
    };
  });
  return () => open();
}

async function until(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 200; round += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail('等待超时');
}

/** 已开启并写过一次的日历；调用记录清空。 */
async function enabledFixture(): Promise<{ fix: Fixture; fake: FakeCalendar; scheduleId: string }> {
  const fix = await fixture();
  const scheduleId = await fix.addSchedule();
  const fake = fakeCalendar();
  await enableSystemCalendar(fix.storage, fix.semesterId, fake.load);
  fake.calls.length = 0;
  fake.writes.length = 0;
  return { fix, fake, scheduleId };
}

/* ---------- 课程 ---------- */

test('课程按周次展开，带教室与教师；单双周只写对应周', async () => {
  const fix = await fixture();
  await fix.addSchedule({ weeks: [1, 3] });
  await fix.addSchedule({ dayOfWeek: 2, periodStart: 3, periodEnd: 4, weeks: [2, 4], room: '实验楼-101' });
  const events = await fix.events();
  assert.deepEqual(startsOf(events), ['2026-09-07 08:00', '2026-09-15 10:00', '2026-09-21 08:00', '2026-09-29 10:00']);
  const [first] = events;
  assert.deepEqual(
    { ...first, key: '' },
    {
      key: '',
      title: '高等数学',
      start: Date.parse('2026-09-07T08:00:00+08:00'),
      end: Date.parse('2026-09-07T09:40:00+08:00'),
      allDay: false,
      timeZone: SHANGHAI,
      location: '教三-201',
      description: '张老师',
    },
  );
  assert.equal(events.find((event) => formatDateTime(event.start, SHANGHAI) === '2026-09-15 10:00')?.location, '实验楼-101');
});

test('没有教师与地点时写空串，不写 null 或 undefined', async () => {
  const fix = await fixture();
  const course = await createCourse(fix.storage, { semesterId: fix.semesterId, name: '体育' });
  await fix.addSchedule({ courseId: String(course['id']), weeks: [1] });
  const [event] = await fix.events();
  assert.deepEqual([event?.location, event?.description], ['', '']);
});

test('调课写到新的日期、节次与教室，停课不写', async () => {
  const fix = await fixture();
  const refScheduleId = await fix.addSchedule();
  const base = { userId: USER, semesterId: fix.semesterId, refScheduleId };
  await createReschedule(fix.storage, { ...base, onDate: '2026-09-07', action: 'move', newDate: '2026-09-09', newPeriodStart: 5, newPeriodEnd: 6, newRoom: '教一-1' });
  await createReschedule(fix.storage, { ...base, onDate: '2026-09-14', action: 'cancel' });
  const events = await fix.events();
  assert.deepEqual(startsOf(events), ['2026-09-09 14:00', '2026-09-21 08:00', '2026-09-28 08:00']);
  const moved = events.find((event) => event.location === '教一-1');
  assert.equal(moved?.end, Date.parse('2026-09-09T15:40:00+08:00'));
});

test('放假日的课不写，补课日按指定星期写，放假的课调走后照写', async () => {
  const fix = await fixture();
  const refScheduleId = await fix.addSchedule();
  await fix.addEvent({ type: 'holiday', onDate: '2026-09-07' });
  await fix.addEvent({ type: 'holiday', onDate: '2026-09-14' });
  await fix.addEvent({ type: 'makeup', onDate: '2026-09-19', asDayOfWeek: 1 });
  await createReschedule(fix.storage, { userId: USER, semesterId: fix.semesterId, refScheduleId, onDate: '2026-09-14', action: 'move', newDate: '2026-09-16' });
  assert.deepEqual(startsOf(await fix.events()), ['2026-09-16 08:00', '2026-09-19 08:00', '2026-09-21 08:00', '2026-09-28 08:00']);
});

test('内置法定节假日不上课；用户设为非假日后照写', async () => {
  const fix = await fixture();
  await fix.addSchedule({ dayOfWeek: 4 });
  assert.ok(!startsOf(await fix.events()).includes('2026-10-01 08:00'));
  await fix.addEvent({ type: 'workday', onDate: '2026-10-01' });
  assert.ok(startsOf(await fix.events()).includes('2026-10-01 08:00'));
});

test('自定义时间优先于节次；没有节次钟点的课跳过，不影响其他课', async () => {
  const fix = await fixture({ withDefaultTimeSlots: false });
  await fix.addSchedule({ weeks: [1] });
  await fix.addSchedule({ dayOfWeek: 2, weeks: [1], startTime: '18:30', endTime: '20:05' });
  const events = await fix.events();
  assert.deepEqual(startsOf(events), ['2026-09-08 18:30']);
  assert.equal(events[0]?.end, Date.parse('2026-09-08T20:05:00+08:00'));
});

test('没有课也没有日程时清单为空；已删除的课不写', async () => {
  const fix = await fixture();
  assert.deepEqual(await fix.events(), []);
  await fix.addSchedule();
  await deleteCourse(fix.storage, fix.courseId);
  assert.deepEqual(await fix.events(), []);
});

test('钟点按学期时区换算，跨夏令时切换仍是同一钟点', async () => {
  const timeZone = 'America/New_York';
  const fix = await fixture({ startDate: '2026-10-26', timeZone, totalWeeks: 2 });
  await fix.addSchedule({ weeks: [1, 2] });
  const events = await fix.events();
  assert.deepEqual(events.map((event) => new Date(event.start).toISOString()).toSorted(), ['2026-10-26T12:00:00.000Z', '2026-11-02T13:00:00.000Z']);
  assert.ok(events.every((event) => event.timeZone === timeZone));
});

test(
  '开学日不是周一：第一周周一的课与课表、日历导出一致',
  async () => {
    const fix = await fixture({ startDate: '2026-09-09' });
    await fix.addSchedule({ weeks: [1] });
    assert.deepEqual(startsOf(await fix.events()), ['2026-09-07 08:00']);
  },
);

/* ---------- 实验与考试 ---------- */

test('每周重复的实验逐周写入，各周 key 不同；放假日那次不写', async () => {
  const fix = await fixture();
  await fix.addEvent({ type: 'lab', title: '物理实验', onDate: '2026-09-09', periodStart: 7, periodEnd: 8, weeksMask: 0b1011 });
  const all = await fix.events();
  assert.deepEqual(startsOf(all), ['2026-09-09 16:00', '2026-09-16 16:00', '2026-09-30 16:00']);
  assert.equal(new Set(keysOf(all)).size, 3);
  await fix.addEvent({ type: 'holiday', onDate: '2026-09-16' });
  assert.deepEqual(startsOf(await fix.events()), ['2026-09-09 16:00', '2026-09-30 16:00']);
});

test('放假日的考试照写', async () => {
  const fix = await fixture();
  await fix.addEvent({ type: 'holiday', onDate: '2026-09-16' });
  await fix.addEvent({ type: 'exam', title: '期中', onDate: '2026-09-16', startTime: '09:00', endTime: '11:00' });
  assert.deepEqual(startsOf(await fix.events()), ['2026-09-16 09:00']);
});

for (const kind of ['workday', 'makeup'] as const) {
  test(
    `内置假日被用户改成${kind === 'workday' ? '非假日' : '补课日'}：当天的实验照写`,
    async () => {
      const fix = await fixture();
      await fix.addEvent({ type: kind, onDate: '2026-10-01', ...(kind === 'makeup' ? { asDayOfWeek: 4 } : {}) });
      await fix.addEvent({ type: 'lab', title: '物理实验', onDate: '2026-10-01', periodStart: 7, periodEnd: 8 });
      assert.deepEqual(startsOf(await fix.events()), ['2026-10-01 16:00']);
    },
  );
}

test('没有时间的考试按全天写：UTC 零点起、次日零点止，与学期时区无关', async () => {
  for (const timeZone of [SHANGHAI, 'America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kolkata']) {
    const fix = await fixture({ timeZone });
    await fix.addEvent({ type: 'exam', title: '期末', onDate: '2026-09-16', location: '体育馆' });
    const events = await fix.events();
    assert.equal(events.length, 1, timeZone);
    const [exam] = events;
    const start = Date.UTC(2026, 8, 16);
    assert.deepEqual([exam?.start, exam?.end, exam?.allDay, exam?.timeZone, exam?.location], [start, start + DAY, true, 'UTC', '体育馆'], timeZone);
  }
});

test('夏令时切换当天没有零点的时区，全天考试仍落在当天', async () => {
  const timeZone = 'America/Santiago';
  const fix = await fixture({ timeZone, startDate: '2026-08-31' });
  await fix.addEvent({ type: 'exam', title: '期末', onDate: '2026-09-06' });
  assert.equal((await fix.events())[0]?.start, Date.UTC(2026, 8, 6));
});

test('待办、作业、放假与调课记录本身不写进日历', async () => {
  const fix = await fixture();
  await fix.addEvent({ type: 'todo', onDate: '2026-09-08' });
  await fix.addEvent({ type: 'homework', dueAt: dateWallClockToEpoch('2026-09-08', '20:00', SHANGHAI) });
  await fix.addEvent({ type: 'holiday', onDate: '2026-09-09' });
  await fix.addEvent({ type: 'exam', title: '没有日期的考试' });
  assert.deepEqual(await fix.events(), []);
});

/* ---------- key ---------- */

test('key 不变时稳定、互不重复；改名只换这门课的 key', async () => {
  const fix = await fixture();
  await fix.addSchedule();
  await fix.addSchedule({ dayOfWeek: 2 });
  await fix.addEvent({ type: 'exam', title: '期末', onDate: '2026-09-16' });
  await fix.addEvent({ type: 'exam', title: '期末', onDate: '2026-09-16' });
  const before = keysOf(await fix.events());
  assert.equal(new Set(before).size, 10);
  assert.deepEqual(keysOf(await fix.events()), before);
  await updateCourse(fix.storage, fix.courseId, { color: '#112233' });
  assert.deepEqual(keysOf(await fix.events()), before, '颜色不写进日历，key 不该变');
  await updateCourse(fix.storage, fix.courseId, { name: '线性代数' });
  const kept = keysOf(await fix.events()).filter((key) => before.includes(key));
  assert.equal(kept.length, 2);
});

test('写进日历的每一项变化都会换 key', async () => {
  const changes: Array<[string, (fix: Fixture) => Promise<unknown>]> = [
    ['标题', (fix) => updateCourse(fix.storage, fix.courseId, { name: '线性代数' })],
    ['地点', (fix) => updateCourse(fix.storage, fix.courseId, { location: '教一-1' })],
    ['教师', (fix) => updateCourse(fix.storage, fix.courseId, { teacher: '李老师' })],
    ['时区', (fix) => updateSemester(fix.storage, fix.semesterId, { time_zone: 'Asia/Tokyo' })],
  ];
  for (const [name, change] of changes) {
    const fix = await fixture();
    await fix.addSchedule({ weeks: [1] });
    const before = keysOf(await fix.events());
    await change(fix);
    const after = keysOf(await fix.events());
    assert.equal(after.length, 1, name);
    assert.notDeepEqual(after, before, name);
  }
});

test(
  '同一门课调到自己原有课次的同一时间：两条的 key 不同',
  async () => {
    const fix = await fixture();
    const refScheduleId = await fix.addSchedule({ weeks: [1, 2] });
    await createReschedule(fix.storage, { userId: USER, semesterId: fix.semesterId, refScheduleId, onDate: '2026-09-07', action: 'move', newDate: '2026-09-14' });
    const events = await fix.events();
    assert.equal(events.length, 2);
    assert.equal(new Set(keysOf(events)).size, 2);
  },
);

/* ---------- 开启、刷新、关闭 ---------- */

test('没开启时刷新不加载插件，也不写状态', async () => {
  const fix = await fixture();
  let loaded = 0;
  await refreshSystemCalendar(fix.storage, fix.semesterId, async () => {
    loaded += 1;
    return null;
  });
  assert.equal(loaded, 0);
  assert.equal(await fix.storage.readMeta(SYSTEM_CALENDAR_META_KEY), undefined);
  assert.deepEqual(await readSystemCalendarState(fix.storage), OFF);
});

test('只在安卓可用', () => {
  assert.equal(systemCalendarAvailable(), false);
  const restore = installCapacitorPlatform();
  try {
    assert.equal(systemCalendarAvailable(), true);
  } finally {
    restore();
  }
});

test('开启：先申请权限再写入，返回并保存条数', async () => {
  const fix = await fixture();
  await fix.addSchedule();
  const fake = fakeCalendar();
  const before = Date.now();
  const state = await enableSystemCalendar(fix.storage, fix.semesterId, fake.load);
  assert.deepEqual(fake.calls, ['requestAccess', 'replaceAll']);
  assert.equal(fake.content?.length, 4);
  assert.deepEqual([state.enabled, state.count, state.error], [true, 4, null]);
  assert.ok(state.lastAt >= before && state.lastAt <= Date.now());
  assert.deepEqual(await readSystemCalendarState(fix.storage), state);
});

test('拒绝权限：抛出权限错误，不写日历，开关保持关闭', async () => {
  for (const answer of ['denied', 'prompt', 'prompt-with-rationale', '']) {
    const fix = await fixture();
    const fake = fakeCalendar();
    fake.grantOnRequest = answer;
    await assert.rejects(enableSystemCalendar(fix.storage, fix.semesterId, fake.load), (error) => error instanceof SystemCalendarAccessError && error.message === copy.noAccess);
    assert.deepEqual(fake.calls, ['requestAccess']);
    assert.deepEqual(await readSystemCalendarState(fix.storage), OFF);
  }
});

test('没有插件或首次写入失败：开启报错，开关保持关闭', async () => {
  const fix = await fixture();
  await assert.rejects(enableSystemCalendar(fix.storage, fix.semesterId, async () => null), { message: copy.unavailable });
  const fake = fakeCalendar();
  fake.failWith = '系统日历写入失败';
  await assert.rejects(enableSystemCalendar(fix.storage, fix.semesterId, fake.load), { message: '系统日历写入失败' });
  assert.deepEqual(await readSystemCalendarState(fix.storage), OFF);
  fake.failWith = null;
  assert.equal((await enableSystemCalendar(fix.storage, fix.semesterId, fake.load)).enabled, true);
});

test('刷新写入最新数据；不再申请权限', async () => {
  const { fix, fake } = await enabledFixture();
  await fix.addSchedule({ dayOfWeek: 3, weeks: [1] });
  await refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
  assert.deepEqual(fake.calls, ['replaceAll']);
  assert.equal(fake.content?.length, 5);
  assert.equal((await readSystemCalendarState(fix.storage)).count, 5);
});

test('事后收回权限：保持开启并记下原因，上次写入的时间与条数不变；重新授权后恢复', async () => {
  const { fix, fake } = await enabledFixture();
  const before = await readSystemCalendarState(fix.storage);
  fake.state = 'denied';
  await refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
  assert.deepEqual(await readSystemCalendarState(fix.storage), { ...before, error: '没有日历权限' });
  assert.ok(!fake.calls.includes('requestAccess'), '后台刷新不弹授权框');
  fake.state = 'granted';
  await refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
  const after = await readSystemCalendarState(fix.storage);
  assert.deepEqual([after.enabled, after.count, after.error], [true, 4, null]);
});

test('写入失败、插件加载失败都只记原因，下次成功后清空', async () => {
  const { fix, fake } = await enabledFixture();
  fake.failWith = '系统日历写入失败';
  await refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
  assert.equal((await readSystemCalendarState(fix.storage)).error, '系统日历写入失败');
  await refreshSystemCalendar(fix.storage, fix.semesterId, async () => {
    throw new Error('插件没加载出来');
  });
  const failed = await readSystemCalendarState(fix.storage);
  assert.deepEqual([failed.enabled, failed.count, failed.error], [true, 4, '插件没加载出来']);
  fake.failWith = null;
  await refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
  assert.equal((await readSystemCalendarState(fix.storage)).error, null);
});

test('写入期间连续刷新只补一次，且写的是最后的数据', async () => {
  const { fix, fake } = await enabledFixture();
  const open = hold(fake);
  const first = refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
  await until(() => fake.writes.length === 1);
  const rest = [];
  for (const dayOfWeek of [2, 3, 4]) {
    await fix.addSchedule({ dayOfWeek, weeks: [1] });
    rest.push(refreshSystemCalendar(fix.storage, fix.semesterId, fake.load));
  }
  open();
  await Promise.all([first, ...rest]);
  assert.deepEqual(fake.writes.map((events) => events.length), [4, 7]);
  assert.equal(fake.content?.length, 7);
  assert.equal((await readSystemCalendarState(fix.storage)).count, 7);
});

test(
  '排队期间切换学期：最后写入的是新学期',
  async () => {
    const { fix, fake } = await enabledFixture();
    const next = await fixture({ name: '第二学期', startDate: '2027-03-01' }, fix.storage);
    await next.addSchedule({ weeks: [1] });
    const open = hold(fake);
    const first = refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
    await until(() => fake.writes.length === 1);
    const queued = refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
    const switched = refreshSystemCalendar(fix.storage, next.semesterId, fake.load);
    open();
    await Promise.all([first, queued, switched]);
    assert.deepEqual(startsOf(fake.content ?? []), ['2027-03-01 08:00']);
  },
);

test('关闭删除日历并还原状态；再次刷新不会写回来', async () => {
  const { fix, fake } = await enabledFixture();
  await disableSystemCalendar(fix.storage, fake.load);
  assert.deepEqual(fake.calls, ['access', 'clear']);
  await refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
  assert.equal(fake.content, null);
  assert.deepEqual(await readSystemCalendarState(fix.storage), OFF);
});

test('刷新与关闭并发：先后各种顺序，最终都没有日历', async () => {
  for (const order of ['写入中关闭', '关闭与刷新同时', '写入中排了刷新再关闭'] as const) {
    const { fix, fake } = await enabledFixture();
    const refresh = (): Promise<void> => refreshSystemCalendar(fix.storage, fix.semesterId, fake.load);
    const pending: Array<Promise<void>> = [];
    if (order === '关闭与刷新同时') {
      pending.push(disableSystemCalendar(fix.storage, fake.load), refresh());
    } else {
      const open = hold(fake);
      pending.push(refresh());
      await until(() => fake.writes.length === 1);
      if (order === '写入中排了刷新再关闭') pending.push(refresh());
      pending.push(disableSystemCalendar(fix.storage, fake.load), refresh());
      open();
    }
    await Promise.all(pending);
    assert.equal(fake.content, null, order);
    assert.deepEqual(await readSystemCalendarState(fix.storage), OFF, order);
  }
});

test('关闭时权限已收回：不删日历，只关开关；删除失败则保持开启', async () => {
  const revoked = await enabledFixture();
  revoked.fake.state = 'denied';
  await disableSystemCalendar(revoked.fix.storage, revoked.fake.load);
  assert.deepEqual(revoked.fake.calls, ['access']);
  assert.deepEqual(await readSystemCalendarState(revoked.fix.storage), OFF);

  const failing = await enabledFixture();
  failing.fake.failWith = '系统日历删除失败';
  await assert.rejects(disableSystemCalendar(failing.fix.storage, failing.fake.load), { message: '系统日历删除失败' });
  assert.equal((await readSystemCalendarState(failing.fix.storage)).enabled, true);
  // 失败不堵住后面的写入
  failing.fake.failWith = null;
  await refreshSystemCalendar(failing.fix.storage, failing.fix.semesterId, failing.fake.load);
  assert.deepEqual(failing.fake.calls.at(-1), 'replaceAll');
});

test('学期已删除：刷新把日历清空，仍保持开启', async () => {
  const { fix, fake } = await enabledFixture();
  await refreshSystemCalendar(fix.storage, 'gone', fake.load);
  assert.deepEqual(fake.content, []);
  const state = await readSystemCalendarState(fix.storage);
  assert.deepEqual([state.enabled, state.count], [true, 0]);
});

/* ---------- 状态的保存 ---------- */

test('状态损坏或缺字段时按关闭处理，不抛错', async () => {
  const fix = await fixture();
  for (const [raw, expected] of [
    ['不是 JSON', OFF],
    ['null', OFF],
    ['[]', OFF],
    ['{"enabled":"yes","lastAt":"1","count":null,"error":3}', OFF],
    ['{"enabled":true}', { ...OFF, enabled: true }],
  ] as const) {
    await fix.storage.writeMeta(SYSTEM_CALENDAR_META_KEY, raw);
    assert.deepEqual(await readSystemCalendarState(fix.storage), expected, raw);
  }
});

test('开关不进备份，也不进局域网同步包', async () => {
  const { fix } = await enabledFixture();
  const packed = JSON.stringify([await exportBackup(fix.storage), await buildLanEnvelope(fix.storage, LAN_SCOPES)]);
  assert.ok(packed.includes('高等数学'));
  assert.ok(!packed.includes(SYSTEM_CALENDAR_META_KEY));
});

test(
  '数据库只读时刷新不抛出',
  async () => {
    const { fix, fake } = await enabledFixture();
    await assert.doesNotReject(refreshSystemCalendar(readOnlyStorage(fix.storage), fix.semesterId, fake.load));
  },
);

test(
  '数据库只读时开启失败，不留下日历',
  async () => {
    const fix = await fixture();
    await fix.addSchedule();
    const fake = fakeCalendar();
    await assert.rejects(enableSystemCalendar(readOnlyStorage(fix.storage), fix.semesterId, fake.load));
    assert.equal(fake.content, null);
  },
);
