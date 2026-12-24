import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCourse,
  createEvent,
  createSchedule,
  createSemester,
  dateWallClockToEpoch,
  dayOfWeek,
  setReminder,
  updateEvent,
  validatedStorage,
  weekStart,
  weeksToMask,
  type EventRow,
  type Storage,
} from '@dawn-tick/core';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import type { ReminderActionsPlugin } from '../src/lib/plugins.ts';
import { ReminderBridge } from '../src/reminder-bridge.ts';
import { collect, type ClassReminderDefaults, type DeliveryItem } from '../src/reminder-collect.ts';
import { installCapacitorPlatform } from './kit/platform.ts';
import { createReminderMemory, type ReminderMemory } from '../src/reminder-memory.ts';
import { ReminderScheduler, type ReminderBridgeLike, type SchedulerClock } from '../src/reminder-scheduler.ts';

const TIME_ZONE = 'Asia/Shanghai';
/** 2026-10-13 周二；第 1 节 08:00 开始，全局课前 15 分钟 ⇒ 07:45 到点。 */
const DAY = '2026-10-13';
const at = (hh: number, mm: number, ss = 0): number => Date.UTC(2026, 9, 13, hh - 8, mm, ss);
const TRIGGER = at(7, 45);

/** 手动推进的时钟：advanceTo 时按到点顺序执行定时回调。 */
class ManualClock implements SchedulerClock {
  current: number;
  private timers = new Map<number, { due: number; callback: () => void }>();
  private seq = 0;

  constructor(start: number) {
    this.current = start;
  }

  now(): number {
    return this.current;
  }

  setTimeout(callback: () => void, ms: number): unknown {
    this.seq += 1;
    this.timers.set(this.seq, { due: this.current + ms, callback });
    return this.seq;
  }

  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }

  // 扫描间隔由用例手动调用 scanNow 驱动
  setInterval(): unknown {
    return 0;
  }

  clearInterval(): void {}

  async advanceTo(target: number): Promise<void> {
    for (;;) {
      const next = [...this.timers.entries()]
        .filter(([, timer]) => timer.due <= target)
        .sort((left, right) => left[1].due - right[1].due)[0];
      if (next === undefined) break;
      this.timers.delete(next[0]);
      this.current = next[1].due;
      next[1].callback();
      await new Promise((resolve) => setImmediate(resolve));
    }
    this.current = target;
  }

  pendingCount(): number {
    return this.timers.size;
  }
}

interface NativeLog {
  scheduled: DeliveryItem[];
  cancelled: number[];
}

function stubBridge(
  delivered: DeliveryItem[],
  native: Map<number, number> | null = null,
  log: NativeLog = { scheduled: [], cancelled: [] },
): ReminderBridgeLike {
  return {
    connect: async () => null,
    stop: () => {},
    refreshPermission: async () => null,
    schedule: async (item) => {
      log.scheduled.push(item);
      native?.set(item.notificationId, item.triggerAt);
      return native !== null;
    },
    deliver: async (item) => {
      delivered.push(item as DeliveryItem);
    },
    cancel: async (id) => {
      log.cancelled.push(id);
      native?.delete(id);
    },
    pending: async () =>
      native === null ? null : new Map([...native].map(([id, at]) => [id, { at, snoozed: false }])),
    pollActions: async () => [],
    syncTray: async () => {},
    clearTray: async () => {},
  };
}

let dbSeq = 0;
async function seed(): Promise<{ storage: Storage; semesterId: string }> {
  dbSeq += 1;
  const storage = validatedStorage(await openIndexedDbStorage(`scheduler-${dbSeq}`));
  const semester = await createSemester(storage, {
    userId: 'u1',
    name: '测试学期',
    startDate: weekStart(DAY),
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });
  const course = await createCourse(storage, { semesterId: String(semester['id']), name: '高等数学' });
  await createSchedule(storage, {
    courseId: String(course['id']),
    dayOfWeek: dayOfWeek(DAY),
    periodStart: 1,
    periodEnd: 2,
    weeks: Array.from({ length: 20 }, (_, index) => index + 1),
  });
  return { storage, semesterId: String(semester['id']) };
}

async function scheduler(
  start: number,
  native: Map<number, number> | null = null,
  extra: { nightlyPreviewTime?: string; syncTray?: ReminderBridgeLike['syncTray'] } = {},
) {
  const { storage, semesterId } = await seed();
  const clock = new ManualClock(start);
  const delivered: DeliveryItem[] = [];
  const log: NativeLog = { scheduled: [], cancelled: [] };
  const upcoming: number[] = [];
  const instance = new ReminderScheduler({
    storage,
    semesterId,
    timeZone: TIME_ZONE,
    defaults: {
      enabled: true,
      minutes: 15,
      ...(extra.nightlyPreviewTime === undefined ? {} : { nightlyPreviewTime: extra.nightlyPreviewTime }),
    },
    onUpcoming: (items) => upcoming.splice(0, upcoming.length, ...items.map((item) => item.triggerAt)),
    onPermission: () => {},
    clock,
    bridge: { ...stubBridge(delivered, native, log), ...(extra.syncTray === undefined ? {} : { syncTray: extra.syncTray }) },
  });
  return { instance, clock, delivered, upcoming, log, storage, semesterId };
}

test('A1 到点前一个扫描间隔内设精确定时，到点即投递一次', async () => {
  const { instance, clock, delivered } = await scheduler(at(7, 40));
  await instance.scanNow();
  assert.equal(delivered.length, 0);
  assert.equal(clock.pendingCount(), 0, '离到点还远，不提前定时');

  await clock.advanceTo(at(7, 44, 50));
  await instance.scanNow();
  assert.equal(clock.pendingCount(), 1, '下个扫描间隔内到点：设定时');

  await clock.advanceTo(TRIGGER);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0]?.triggerAt, TRIGGER);

  await clock.advanceTo(at(7, 45, 20));
  await instance.scanNow();
  assert.equal(delivered.length, 1, '同一条不重复投递');
  instance.stop();
});

test('A1 两次扫描之间到点（定时器未触发）由下一轮补投', async () => {
  const { instance, clock, delivered } = await scheduler(at(7, 44, 0));
  await instance.scanNow();
  // 模拟定时器被系统挂起：直接跳过它
  clock.clearTimeout(1);
  clock.current = at(7, 45, 25);
  await instance.scanNow();
  assert.equal(delivered.length, 1);
  instance.stop();
});

test('A1 睡眠唤醒超过补投上限的旧提醒不再弹出', async () => {
  const { instance, clock, delivered } = await scheduler(at(7, 30));
  await instance.scanNow();
  clock.current = at(7, 52);
  await instance.scanNow();
  assert.equal(delivered.length, 0);
  instance.stop();
});

test('A1 首次启动只补最近一个扫描间隔，不弹早已过点的提醒', async () => {
  const late = await scheduler(at(7, 50));
  await late.instance.scanNow();
  assert.equal(late.delivered.length, 0);
  late.instance.stop();

  const justMissed = await scheduler(at(7, 45, 10));
  await justMissed.instance.scanNow();
  assert.equal(justMissed.delivered.length, 1);
  justMissed.instance.stop();
});

test('A1 待提醒列表只给未到点的', async () => {
  const { instance, clock, upcoming } = await scheduler(at(7, 45, 10));
  await instance.scanNow();
  assert.ok(upcoming.every((triggerAt) => triggerAt >= clock.now()));
  instance.stop();
});

test('A1 停止后撤掉未触发的定时投递', async () => {
  const { instance, clock, delivered } = await scheduler(at(7, 44, 50));
  await instance.scanNow();
  assert.equal(clock.pendingCount(), 1);
  instance.stop();
  assert.equal(clock.pendingCount(), 0);
  await clock.advanceTo(TRIGGER);
  assert.equal(delivered.length, 0);
});

for (const { name, moved } of [
  { name: '提前', moved: at(10, 0, 10) },
  { name: '推后', moved: at(10, 0, 28) },
]) {
  test(`到点前 30 秒内${name}：只按新时刻响一次`, async () => {
    const { instance, clock, delivered, storage, semesterId } = await scheduler(at(10, 0, 0));
    const event = await createEvent(storage, { userId: 'u1', semesterId, type: 'temp', title: '集合', startAt: at(10, 0, 20) });
    const eventId = String(event['id']);
    await setReminder(storage, { userId: 'u1', targetType: 'event', targetId: eventId, advanceMinutes: 0 });
    await instance.scanNow();
    assert.equal(clock.pendingCount(), 1);
    await clock.advanceTo(at(10, 0, 5));
    await updateEvent(storage, eventId, { startAt: moved });
    await instance.scanNow();
    assert.equal(clock.pendingCount(), 1, '旧的定时已撤掉');
    await clock.advanceTo(at(10, 0, 30));
    await instance.scanNow();
    await clock.advanceTo(at(10, 1));
    await instance.scanNow();
    assert.deepEqual(delivered.map((item) => item.triggerAt), [moved]);
    instance.stop();
  });
}

test('同一条提醒改了提前量：已排的定时撤掉，只按新时刻响一次', async () => {
  const { instance, clock, delivered, storage, semesterId } = await scheduler(at(9, 59, 50));
  const event = await createEvent(storage, { userId: 'u1', semesterId, type: 'temp', title: '集合', startAt: at(10, 5) });
  const target = { userId: 'u1', targetType: 'event' as const, targetId: String(event['id']) };
  await setReminder(storage, { ...target, advanceMinutes: 5 });
  await instance.scanNow();
  assert.equal(clock.pendingCount(), 1);
  await setReminder(storage, { ...target, advanceMinutes: 4 });
  await instance.scanNow();
  assert.equal(clock.pendingCount(), 0);
  await clock.advanceTo(at(10, 0, 40));
  assert.equal(delivered.length, 0, '旧时刻不响');
  await instance.scanNow();
  await clock.advanceTo(at(10, 1, 20));
  await instance.scanNow();
  assert.deepEqual(delivered.map((item) => item.triggerAt), [at(10, 1)]);
  instance.stop();
});

test('没有改动的提醒：多次扫描重排定时，仍只响一次', async () => {
  const { instance, clock, delivered } = await scheduler(at(7, 44, 35));
  for (const second of [40, 45, 50, 59]) {
    await instance.scanNow();
    assert.equal(clock.pendingCount(), 1);
    await clock.advanceTo(at(7, 44, second));
  }
  await instance.scanNow();
  await clock.advanceTo(at(7, 45, 20));
  await instance.scanNow();
  assert.deepEqual(delivered.map((item) => item.triggerAt), [TRIGGER]);
  instance.stop();
});

test('A2 Android 一次排定完整前瞻窗口，不再只排 1 小时内', async (t) => {
  t.after(installCapacitorPlatform());
  const native = new Map<number, number>();
  const { instance, log, delivered } = await scheduler(at(6, 0), native);
  await instance.scanNow();
  assert.ok(log.scheduled.some((item) => item.triggerAt === TRIGGER), '1 小时 45 分钟后的提醒也已交给原生');
  assert.equal(delivered.length, 0, 'Android 不由页面投递');
  const before = log.scheduled.length;
  await instance.scanNow();
  assert.equal(log.scheduled.length, before, '原生已有且时刻相同的不重复排');
  instance.stop();
});

test('A2 Android 对账：撤销扫描结果里已不存在的未来排定，不碰已到点与贪睡', async (t) => {
  t.after(installCapacitorPlatform());
  const stale = 4242;
  const shown = 4343;
  const native = new Map<number, number>([
    [stale, at(9, 0)],
    [shown, at(5, 0)],
  ]);
  const { instance, log } = await scheduler(at(6, 0), native);
  await instance.scanNow();
  assert.deepEqual(log.cancelled, [stale]);
  assert.ok(native.has(shown), '已展示的记录保留给动作回传');
  instance.stop();
});

test('A2 Android 对账：同一通知 id 的时刻变了就按新时刻重排', async (t) => {
  t.after(installCapacitorPlatform());
  const native = new Map<number, number>();
  const { instance, log } = await scheduler(at(6, 0), native);
  await instance.scanNow();
  const item = log.scheduled.find((entry) => entry.triggerAt === TRIGGER);
  assert.ok(item !== undefined);

  // 原生里留着旧时刻（例如改提前量前排的）：下一轮对账覆盖为扫描结果的时刻
  native.set(item.notificationId, TRIGGER - 5 * 60 * 1000);
  await instance.scanNow();
  assert.equal(native.get(item.notificationId), TRIGGER);
  instance.stop();
});

/** 可以重建的调度器：每次 build 共用同一份库、时钟与运行时状态。 */
async function rebuildable(start: number) {
  const { storage, semesterId } = await seed();
  const clock = new ManualClock(start);
  const delivered: DeliveryItem[] = [];
  const memory: ReminderMemory = createReminderMemory();
  let send: Parameters<ReminderBridgeLike['connect']>[0] = () => {};
  const build = (minutes = 15): ReminderScheduler =>
    new ReminderScheduler({
      storage,
      semesterId,
      timeZone: TIME_ZONE,
      defaults: { enabled: true, minutes },
      onUpcoming: () => {},
      onPermission: () => {},
      clock,
      bridge: {
        ...stubBridge(delivered),
        connect: async (listener) => {
          send = listener;
          return null;
        },
      },
      memory,
    });
  /** 点通知或托盘上的动作，等落库与托盘同步跑完 */
  const act = async (action: string): Promise<void> => {
    const last = delivered.at(-1);
    assert.ok(last !== undefined);
    send({ id: last.key, action, targetId: last.targetId, kind: last.kind }, 'desktop');
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  return { clock, delivered, build, act };
}

/** 伪装成桌面端；贪睡到点走系统通知，标题收进 `shown`。 */
function installDesktopPlatform(shown: string[] = []): () => void {
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown; window?: unknown };
  scope.__TAURI_INTERNALS__ = {};
  scope.window = {
    Notification: class {
      static permission = 'granted';
      constructor(title: string) {
        shown.push(title);
      }
    },
  };
  return () => {
    delete scope.__TAURI_INTERNALS__;
    delete scope.window;
  };
}

test('B8 重建调度器后贪睡照常再提醒，已投递的不重复', async (t) => {
  const shown: string[] = [];
  t.after(installDesktopPlatform(shown));
  const { clock, delivered, build, act } = await rebuildable(TRIGGER);
  const first = build();
  await first.start();
  assert.equal(delivered.length, 1);
  await act('snooze');
  first.stop();

  clock.current = at(7, 45, 20);
  const second = build();
  await second.start();
  assert.equal(delivered.length, 1, '重建后不再投递同一条');
  assert.deepEqual(shown, []);
  clock.current = at(7, 55, 5);
  await second.scanNow();
  await second.scanNow();
  assert.equal(shown.length, 1, '贪睡 10 分钟后再提醒一次');
  second.stop();
});

test('B8 重建调度器后勿扰仍生效', async (t) => {
  t.after(installDesktopPlatform());
  const { clock, delivered, build, act } = await rebuildable(TRIGGER);
  const first = build();
  await first.start();
  await act('mute');
  first.stop();
  // 改成提前 5 分钟：7:55 到点，仍在勿扰时段内
  clock.current = at(7, 50);
  const second = build(5);
  await second.start();
  clock.current = at(7, 55, 10);
  await second.scanNow();
  assert.equal(delivered.length, 1);
  second.stop();
});

test('B8 改了提前量的提醒按新时刻再提醒一次', async () => {
  const { clock, delivered, build } = await rebuildable(TRIGGER);
  const first = build();
  await first.start();
  assert.equal(delivered.length, 1);
  first.stop();
  clock.current = at(7, 50);
  const second = build(5);
  await second.start();
  clock.current = at(7, 55, 10);
  await second.scanNow();
  assert.deepEqual(delivered.map((item) => item.triggerAt), [TRIGGER, at(7, 55)]);
  second.stop();
});

test('B8 Android 原生标为贪睡的排定不撤销也不改时刻', async (t) => {
  t.after(installCapacitorPlatform());
  const { storage, semesterId } = await seed();
  const native = new Map<number, { at: number; snoozed: boolean }>();
  const log: NativeLog = { scheduled: [], cancelled: [] };
  const clock = new ManualClock(at(7, 40));
  const bridge: ReminderBridgeLike = {
    ...stubBridge([], null, log),
    schedule: async (item) => {
      log.scheduled.push(item);
      native.set(item.notificationId, { at: item.triggerAt, snoozed: false });
      return true;
    },
    cancel: async (id) => {
      log.cancelled.push(id);
      native.delete(id);
    },
    pending: async () => new Map(native),
  };
  const build = (): ReminderScheduler =>
    new ReminderScheduler({
      storage,
      semesterId,
      timeZone: TIME_ZONE,
      defaults: { enabled: true, minutes: 15 },
      onUpcoming: () => {},
      onPermission: () => {},
      clock,
      bridge,
    });
  const first = build();
  await first.scanNow();
  first.stop();
  const id = log.scheduled.find((item) => item.triggerAt === TRIGGER)?.notificationId;
  assert.ok(id !== undefined);

  // 应用没开时在通知上点了贪睡：原生改了时刻，动作队列里没有记录
  native.set(id, { at: at(7, 56), snoozed: true });
  clock.current = at(7, 47);
  log.scheduled.length = 0;
  const second = build();
  await second.scanNow();
  second.stop();
  assert.deepEqual(log.cancelled, []);
  assert.ok(log.scheduled.every((item) => item.notificationId !== id));
  assert.deepEqual(native.get(id), { at: at(7, 56), snoozed: true });
});

/** 前一天（周一）某时刻；第二天就是有课的 DAY。 */
const eve = (hh: number, mm: number, ss = 0): number => at(hh, mm, ss) - 24 * 60 * 60 * 1000;

test('每晚预告到点投递一次，不进待提醒列表与 Windows 托盘', async (t) => {
  t.after(installDesktopPlatform());
  const tray: string[][] = [];
  const { instance, clock, delivered, upcoming } = await scheduler(eve(20, 59, 50), null, {
    nightlyPreviewTime: '21:00',
    syncTray: async (items) => {
      tray.push(items.map((item) => item.kind));
    },
  });
  await instance.scanNow();
  assert.ok(upcoming.includes(TRIGGER));
  assert.equal(upcoming.includes(eve(21, 0)), false);
  await clock.advanceTo(eve(21, 0));
  clock.current = eve(21, 0, 20);
  await instance.scanNow();
  assert.deepEqual(delivered.map((item) => [item.kind, item.triggerAt]), [['preview', eve(21, 0)]]);
  assert.ok(tray.length > 0);
  assert.ok(tray.flat().every((kind) => kind === 'class'), JSON.stringify(tray));
  instance.stop();
});

test('每晚预告设在 23:59，过了零点由下一轮补投', async () => {
  const { instance, clock, delivered } = await scheduler(eve(23, 58, 0), null, { nightlyPreviewTime: '23:59' });
  await instance.scanNow();
  clock.current = at(0, 0, 10);
  await instance.scanNow();
  await instance.scanNow();
  assert.deepEqual(delivered.map((item) => [item.kind, item.triggerAt]), [['preview', eve(23, 59)]]);
  instance.stop();
});

test('Android 对账：课表变了，撤掉旧预告排上新的', async (t) => {
  t.after(installCapacitorPlatform());
  const native = new Map<number, number>();
  const { instance, log, storage, semesterId } = await scheduler(eve(12, 0), native, { nightlyPreviewTime: '21:00' });
  const tonight = () => log.scheduled.filter((item) => item.kind === 'preview' && item.triggerAt === eve(21, 0));
  await instance.scanNow();
  const [before] = tonight();
  assert.ok(before !== undefined);
  assert.ok(native.has(before.notificationId));

  await createEvent(storage, { userId: 'u1', semesterId, type: 'exam', title: '期中', onDate: DAY, startAt: at(14, 0) });
  await instance.scanNow();
  assert.deepEqual(log.cancelled, [before.notificationId]);
  const after = tonight().at(-1);
  assert.match(after?.detail ?? '', /期中/);
  assert.equal(native.get(after?.notificationId ?? -1), eve(21, 0));
  instance.stop();
});

/** 只看每晚预告；课前提醒关掉。 */
async function previewsOf(
  seeded: { storage: Storage; semesterId: string },
  now: number,
  defaults: Omit<ClassReminderDefaults, 'enabled' | 'minutes'>,
): Promise<DeliveryItem[]> {
  const items = await collect(seeded.storage, seeded.semesterId, TIME_ZONE, { enabled: false, minutes: 15, ...defaults }, { now });
  return items.filter((item) => item.kind === 'preview');
}

test('预告的闹钟时刻是第一节课减提前量，没给提前量就没有', async () => {
  const seeded = await seed();
  const alarmOf = async (nightlyAlarmMinutes?: number) => {
    const [tonight] = await previewsOf(seeded, eve(12, 0), {
      nightlyPreviewTime: '21:00',
      ...(nightlyAlarmMinutes === undefined ? {} : { nightlyAlarmMinutes }),
    });
    assert.equal(tonight?.triggerAt, eve(21, 0));
    return tonight;
  };
  assert.equal((await alarmOf(60))?.alarmAt, at(7, 0));
  assert.equal((await alarmOf(0))?.alarmAt, at(8, 0));
  const without = await alarmOf();
  assert.ok(without !== undefined && !('alarmAt' in without));
  assert.notEqual((await alarmOf(60))?.notificationId, (await alarmOf(90))?.notificationId, '改提前量后是另一条');
  assert.notEqual((await alarmOf(60))?.notificationId, without.notificationId);
});

test('只给闹钟提前量、没开每晚预告时不发', async () => {
  assert.deepEqual(await previewsOf(await seed(), eve(12, 0), { nightlyAlarmMinutes: 60 }), []);
});

test('闹钟时刻要晚于预告、且在 24 小时以内，否则不给', async () => {
  const seeded = await seed();
  const alarmAt = async (nightlyPreviewTime: string, nightlyAlarmMinutes: number) => {
    const [tonight] = await previewsOf(seeded, eve(5, 0), { nightlyPreviewTime, nightlyAlarmMinutes });
    assert.ok(tonight !== undefined);
    return tonight.alarmAt;
  };
  // 06:00 发出，08:00 的课在 26 小时后
  assert.equal(await alarmAt('06:00', 60), undefined);
  assert.equal(await alarmAt('06:00', 120), undefined, '正好 24 小时');
  assert.equal(await alarmAt('06:00', 121), at(5, 59));

  const course = await createCourse(seeded.storage, { semesterId: seeded.semesterId, name: '观星' });
  await createSchedule(seeded.storage, {
    courseId: String(course['id']),
    dayOfWeek: dayOfWeek(DAY),
    periodStart: 1,
    periodEnd: 1,
    startTime: '03:00',
    endTime: '03:45',
    weeks: [1],
  });
  assert.equal(await alarmAt('23:59', 180), at(0, 0));
  assert.equal(await alarmAt('23:59', 181), undefined, '与预告同一时刻');
  assert.equal(await alarmAt('23:59', 240), undefined);
});

test('每晚按各自发出的时刻算逾期作业，没有课的晚上不带闹钟', async () => {
  const seeded = await seed();
  const due = at(18, 0) + 24 * 60 * 60 * 1000;
  await createEvent(seeded.storage, { userId: 'u1', semesterId: seeded.semesterId, type: 'homework', title: '周报', onDate: '2026-10-14', startAt: due, dueAt: due, manualDone: true });
  const items = await previewsOf(seeded, eve(12, 0), { nightlyPreviewTime: '21:00', nightlyAlarmMinutes: 60 });
  const [monday, tuesday, wednesday] = items;
  assert.doesNotMatch(monday?.detail ?? '', /周报/);
  assert.deepEqual([tuesday?.triggerAt, tuesday?.detail, tuesday?.alarmAt], [at(21, 0), '作业 1 项：18:00 周报', undefined]);
  assert.deepEqual([wednesday?.title, wednesday?.detail, wednesday?.alarmAt], ['有逾期作业', '逾期作业 1 项：10月14日 周报', undefined]);
});

test('排定与立即投递都把闹钟时刻交给原生插件，没有时不带这个字段', async (t) => {
  t.after(installCapacitorPlatform());
  const calls: Array<Parameters<ReminderActionsPlugin['schedule']>[0]> = [];
  const bridge = new ReminderBridge();
  Object.assign(bridge, { plugin: { schedule: async (options: (typeof calls)[number]) => void calls.push(options) } });
  const [item] = await previewsOf(await seed(), eve(12, 0), { nightlyPreviewTime: '21:00', nightlyAlarmMinutes: 60 });
  assert.ok(item !== undefined);
  const { alarmAt, ...plain } = item;
  assert.equal(alarmAt, at(7, 0));
  assert.equal(await bridge.schedule(item), true);
  await bridge.deliver(item);
  assert.deepEqual(calls.map((call) => [call.kind, call.alarmAt]), [['preview', at(7, 0)], ['preview', at(7, 0)]]);
  calls.length = 0;
  await bridge.schedule(plain);
  await bridge.deliver(plain);
  assert.deepEqual(calls.map((call) => 'alarmAt' in call), [false, false]);
});

/** 学期第 1 周从 2026-10-12 起；一条每周重复的作业，给出第一次的日期、周次与提前量。 */
async function weeklyHomework(options: { date: string; time: string; weeks: number[]; advance: number; displayZone?: string }) {
  const { storage, semesterId } = await seed();
  const due = dateWallClockToEpoch(options.date, options.time, TIME_ZONE);
  const event = await createEvent(storage, {
    userId: 'u1',
    semesterId,
    type: 'homework',
    title: '周报',
    onDate: options.date,
    startAt: due,
    dueAt: due,
    weeksMask: weeksToMask(options.weeks),
    asDayOfWeek: dayOfWeek(options.date),
    manualDone: true,
  });
  const id = String(event['id']);
  await setReminder(storage, { userId: 'u1', targetType: 'event', targetId: id, advanceMinutes: options.advance, skipHolidays: false });
  const clock = new ManualClock(0);
  const delivered: DeliveryItem[] = [];
  const log: NativeLog = { scheduled: [], cancelled: [] };
  let send: Parameters<ReminderBridgeLike['connect']>[0] = () => {};
  const build = (memory: ReminderMemory = createReminderMemory()): ReminderScheduler =>
    new ReminderScheduler({
      storage,
      semesterId,
      timeZone: options.displayZone ?? TIME_ZONE,
      defaults: { enabled: false, minutes: 15 },
      onUpcoming: () => {},
      onPermission: () => {},
      clock,
      bridge: {
        ...stubBridge(delivered, null, log),
        connect: async (listener) => {
          send = listener;
          return null;
        },
      },
      memory,
    });
  const row = async (): Promise<EventRow> => (await storage.collection<EventRow>('events').get(id))!;
  /** 点「完成」并等写库；一直没写进去时返回原样 */
  const done = async (item: DeliveryItem, source: 'desktop' | 'android' = 'desktop'): Promise<[number, number | undefined]> => {
    const before = (await row()).rev;
    send({ id: source === 'android' ? item.notificationId : item.key, action: 'done', targetId: item.targetId, kind: item.kind }, source);
    for (let round = 0; round < 50 && (await row()).rev === before; round += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    // 写库之后还要撤销同一次的投递
    await new Promise((resolve) => setTimeout(resolve, 20));
    const after = await row();
    return [after.done, after.done_mask];
  };
  return { clock, delivered, log, build, done };
}

test('重复作业点「完成」：只标这一周，下一周照常提醒', async () => {
  const { clock, delivered, build, done } = await weeklyHomework({ date: DAY, time: '20:00', weeks: [1, 2, 3], advance: 30 });
  clock.current = at(19, 30, 5);
  const instance = build();
  await instance.start();
  assert.deepEqual(delivered.map((item) => item.startsAt), [at(20, 0)]);
  assert.deepEqual(await done(delivered[0]!), [0, weeksToMask([1])]);

  clock.current = at(19, 31);
  await instance.scanNow();
  assert.equal(delivered.length, 1, '这一周不再提醒');
  instance.stop();
  for (const week of [1, 2]) {
    clock.current = at(19, 30, 5) + week * 7 * 86_400_000;
    const next = build();
    await next.scanNow();
    next.stop();
  }
  assert.deepEqual(delivered.map((item) => item.startsAt), [0, 1, 2].map((week) => at(20, 0) + week * 7 * 86_400_000));
});

test('重复作业提前一周提醒：点「完成」标的是提醒里的那一周，不是今天', async () => {
  const { clock, delivered, build, done } = await weeklyHomework({ date: DAY, time: '20:00', weeks: [1, 2, 3], advance: 10080 });
  clock.current = at(20, 0, 5);
  const instance = build();
  await instance.start();
  assert.deepEqual(delivered.map((item) => item.startsAt), [at(20, 0) + 7 * 86_400_000]);
  assert.deepEqual(await done(delivered[0]!), [0, weeksToMask([2])]);
  instance.stop();
});

test('冷启动后点「完成」：按通知 id 找回是哪一周，桌面与安卓都行', async () => {
  for (const source of ['desktop', 'android'] as const) {
    const { clock, delivered, build, done } = await weeklyHomework({ date: DAY, time: '20:00', weeks: [1, 2, 3], advance: 30 });
    clock.current = at(19, 30, 5) + 7 * 86_400_000;
    const first = build();
    await first.scanNow();
    first.stop();
    assert.equal(delivered.length, 1);
    // 三天后才点，内存已清空
    clock.current += 3 * 86_400_000;
    const second = build();
    await second.start();
    assert.equal(delivered.length, 1);
    assert.deepEqual(await done(delivered[0]!, source), [0, weeksToMask([2])], source);
    second.stop();
  }
});

test('认不出是哪一周时不写完成状态', async () => {
  const { clock, delivered, build, done } = await weeklyHomework({ date: DAY, time: '20:00', weeks: [1, 2, 3], advance: 30 });
  clock.current = at(19, 30, 5);
  const first = build();
  await first.scanNow();
  first.stop();
  const second = build();
  await second.start();
  assert.deepEqual(await done({ ...delivered[0]!, key: 'gone' }), [0, 0]);
  second.stop();
});

test('显示时区与学期时区不同：点「完成」仍标提醒里的那一周', async () => {
  const { clock, delivered, build, done } = await weeklyHomework({
    date: '2026-10-19', time: '09:00', weeks: [1, 2, 3], advance: 30, displayZone: 'America/New_York',
  });
  clock.current = dateWallClockToEpoch('2026-10-19', '08:30', TIME_ZONE) + 5000;
  const instance = build();
  await instance.start();
  assert.equal(delivered.length, 1);
  const state = await done(delivered[0]!);
  instance.stop();
  assert.deepEqual(state, [0, weeksToMask([2])]);
});
