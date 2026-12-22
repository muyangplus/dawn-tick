import test from 'node:test';
import assert from 'node:assert/strict';
import type { Occurrence } from '@dawn-tick/core';
import { buildClassSessions, openDndSettings, readDndAccess, syncClassSessions, type ClassSessionInput } from '../src/class-sessions.ts';
import { classSessionCopy } from '../src/copy/class-session.ts';
import type { ClassSessionPayload } from '../src/lib/plugins.ts';
import { clearLogs, logEntries } from '../src/log.ts';
import { installCapacitorPlatform } from './kit/platform.ts';

const DAY = 24 * 60 * 60 * 1000;
/** 上海时间 → epoch 毫秒 */
const at = (date: string, time: string): number => Date.parse(`${date}T${time}:00+08:00`);
const MONDAY = '2026-09-07';

function lesson(name: string, start: string, end: string, patch: Partial<Occurrence> = {}): Occurrence {
  const date = patch.date ?? MONDAY;
  return {
    date,
    semesterId: 's1',
    scheduleId: `sch-${name}`,
    courseId: `id-${name}`,
    courseName: name,
    shortName: null,
    color: '#000000',
    periodStart: 1,
    periodEnd: 2,
    startAt: at(date, start),
    endAt: at(date, end),
    room: null,
    cancelled: false,
    ...patch,
  };
}

function build(lessons: readonly Occurrence[], patch: Partial<ClassSessionInput> = {}): ClassSessionPayload[] {
  const lessonsByDate = new Map<string, Occurrence[]>();
  for (const item of lessons) lessonsByDate.set(item.date, [...(lessonsByDate.get(item.date) ?? []), item]);
  return buildClassSessions({
    lessonsByDate,
    timeZone: 'Asia/Shanghai',
    now: at(MONDAY, '07:00'),
    mute: true,
    muteExcluded: [],
    progress: true,
    ...patch,
  });
}

const titles = (sessions: readonly ClassSessionPayload[]): string[] => sessions.map((item) => item.title);

test('两项都关时没有课次', () => {
  assert.deepEqual(build([lesson('高数', '08:00', '09:40')], { mute: false, progress: false }), []);
});

test('课次字段：时刻、课程名、正文与两个开关', () => {
  const sessions = build([
    lesson('高数', '08:00', '09:40', { room: '教三-201' }),
    lesson('线代', '10:00', '11:40', { room: '教一-101' }),
  ]);
  assert.deepEqual(sessions, [
    {
      start: at(MONDAY, '08:00'),
      end: at(MONDAY, '09:40'),
      title: '高数',
      body: '09:40 下课 · 教三-201\n下一节 10:00 线代 · 教一-101',
      mute: true,
      notify: true,
    },
    {
      start: at(MONDAY, '10:00'),
      end: at(MONDAY, '11:40'),
      title: '线代',
      body: '11:40 下课 · 教一-101\n今天后面没有课',
      mute: true,
      notify: true,
    },
  ]);
});

test('正文没有教室时不带分隔点，空串与 null 一样', () => {
  for (const room of [null, '']) {
    assert.equal(classSessionCopy.body({ room, end: '09:40' }, null), '09:40 下课\n今天后面没有课');
    assert.equal(
      classSessionCopy.body({ room, end: '09:40' }, { name: '线代', room, start: '10:00' }),
      '09:40 下课\n下一节 10:00 线代',
    );
  }
});

test('正文时刻按传入的时区显示', () => {
  const lessons = [lesson('高数', '08:00', '09:40'), lesson('线代', '10:00', '11:40')];
  assert.equal(build(lessons, { timeZone: 'Asia/Tokyo' })[0]?.body, '10:40 下课\n下一节 11:00 线代');
});

test('按课程关闭：不静音但进度照常；只开静音时整条不列', () => {
  const lessons = [lesson('高数', '08:00', '09:40'), lesson('线代', '10:00', '11:40')];
  const muteExcluded = ['id-高数', '已删除的课程'];
  assert.deepEqual(
    build(lessons, { muteExcluded }).map((item) => [item.title, item.mute, item.notify]),
    [
      ['高数', false, true],
      ['线代', true, true],
    ],
  );
  assert.deepEqual(
    build(lessons, { muteExcluded, progress: false }).map((item) => [item.title, item.mute, item.notify]),
    [['线代', true, false]],
  );
});

test('只开进度时都不静音', () => {
  assert.deepEqual(
    build([lesson('高数', '08:00', '09:40')], { mute: false }).map((item) => [item.mute, item.notify]),
    [[false, true]],
  );
});

test('正在上的课留着，到下课时刻就不列', () => {
  const lessons = [lesson('高数', '08:00', '09:40')];
  assert.deepEqual(titles(build(lessons, { now: at(MONDAY, '08:00') })), ['高数']);
  assert.deepEqual(titles(build(lessons, { now: at(MONDAY, '09:40') - 1 })), ['高数']);
  assert.deepEqual(build(lessons, { now: at(MONDAY, '09:40') }), []);
});

test('只列未来 14 天内开始的课次', () => {
  const lessons = [lesson('高数', '08:00', '09:40')];
  const start = at(MONDAY, '08:00');
  assert.equal(build(lessons, { now: start - 14 * DAY }).length, 1);
  assert.equal(build(lessons, { now: start - 14 * DAY - 1 }).length, 0);
});

test('停课的课次不列，也不当作下一节', () => {
  const sessions = build([
    lesson('高数', '08:00', '09:40'),
    lesson('停的课', '10:00', '11:40', { cancelled: true }),
    lesson('线代', '14:00', '15:40'),
  ]);
  assert.deepEqual(titles(sessions), ['高数', '线代']);
  assert.match(sessions[0]?.body ?? '', /下一节 14:00 线代$/);
});

test('下一节取下课后最早的一节：背靠背算，重叠与隔天的不算', () => {
  const overlap = build([lesson('高数', '08:00', '10:00'), lesson('实验', '09:00', '11:00'), lesson('英语', '10:00', '11:00')]);
  assert.match(overlap[0]?.body ?? '', /下一节 10:00 英语$/);
  assert.match(overlap[1]?.body ?? '', /今天后面没有课$/);
  const unsorted = build([lesson('高数', '08:00', '09:40'), lesson('晚课', '19:00', '20:40'), lesson('线代', '10:00', '11:40')]);
  assert.match(unsorted[0]?.body ?? '', /下一节 10:00 线代$/);
  const nextDay = build([lesson('高数', '08:00', '09:40'), lesson('线代', '08:00', '09:40', { date: '2026-09-08' })]);
  assert.match(nextDay[0]?.body ?? '', /今天后面没有课$/);
});

test('不静音的课也会作为下一节写进正文', () => {
  const [first] = build([lesson('高数', '08:00', '09:40'), lesson('线代', '10:00', '11:40')], {
    muteExcluded: ['id-线代'],
    progress: false,
  });
  assert.match(first?.body ?? '', /下一节 10:00 线代$/);
});

test('跨日期按开始时刻升序', () => {
  const sessions = build([
    lesson('周三课', '08:00', '09:40', { date: '2026-09-09' }),
    lesson('周一晚课', '19:00', '20:40'),
    lesson('周一早课', '08:00', '09:40'),
  ]);
  assert.deepEqual(titles(sessions), ['周一早课', '周一晚课', '周三课']);
});

type Reply = (method: string, options: unknown) => unknown;

/** 装成安卓，ClassSession 的调用交给 reply。插件头在首次注册时读取，方法每次现取。 */
async function onAndroid<T>(reply: Reply, run: () => Promise<T>): Promise<T> {
  const core = (await import('@capacitor/core')).Capacitor as unknown as Record<string, unknown>;
  core['PluginHeaders'] = [
    {
      name: 'ClassSession',
      methods: ['sync', 'policyAccess', 'openPolicySettings'].map((name) => ({ name, rtype: 'promise' })),
    },
  ];
  core['nativePromise'] = async (plugin: string, method: string, options: unknown) => {
    assert.equal(plugin, 'ClassSession');
    return reply(method, options);
  };
  const restore = installCapacitorPlatform();
  try {
    return await run();
  } finally {
    restore();
  }
}

const failing: Reply = () => {
  throw new Error('插件出错');
};

const warnings = (): string[] =>
  logEntries()
    .filter((entry) => entry.level === 'warn')
    .map((entry) => entry.message);

test('不是安卓时不同步，也读不到勿扰权限', async () => {
  assert.equal(await syncClassSessions([]), false);
  assert.equal(await readDndAccess(), null);
  assert.equal(await openDndSettings(), false);
});

test('同步把课次整体交给原生侧，空数组也照样交', async () => {
  const calls: unknown[] = [];
  const sessions = build([lesson('高数', '08:00', '09:40')]);
  await onAndroid(
    (method, options) => {
      calls.push([method, options]);
    },
    async () => {
      assert.equal(await syncClassSessions(sessions), true);
      assert.equal(await syncClassSessions([]), true);
    },
  );
  assert.deepEqual(calls, [
    ['sync', { sessions }],
    ['sync', { sessions: [] }],
  ]);
});

test('勿扰权限只在原生侧明确返回 true 时算已允许', async () => {
  for (const [reply, expected] of [
    [{ granted: true }, true],
    [{ granted: false }, false],
    [{}, false],
  ] as const) {
    assert.equal(await onAndroid(() => reply, readDndAccess), expected);
  }
});

test('打开勿扰权限页返回是否打开', async () => {
  assert.equal(await onAndroid(() => ({ opened: true }), openDndSettings), true);
  assert.equal(await onAndroid(() => ({ opened: false }), openDndSettings), false);
  assert.equal(await onAndroid(() => ({}), openDndSettings), false);
});

test('原生侧出错时返回失败并记警告，不抛出', async () => {
  clearLogs();
  assert.equal(await onAndroid(failing, () => syncClassSessions([])), false);
  assert.equal(await onAndroid(failing, readDndAccess), null);
  assert.equal(await onAndroid(failing, openDndSettings), false);
  assert.deepEqual(warnings().toSorted(), ['上课静音与进度同步失败', '勿扰权限读取失败', '勿扰权限页打开失败'].toSorted());
});
