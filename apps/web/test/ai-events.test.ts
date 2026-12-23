import test from 'node:test';
import assert from 'node:assert/strict';
import type { AiClient, AiEventDraft, AiRequest } from '@dawn-tick/core';
import { AI_DEFAULT_TIME, eventInputOfDraft, generateEventDrafts } from '../src/screens/todo-form/ai-events.ts';

const CONTEXT = { userId: 'u1', semesterId: 'sem-1', timeZone: 'Asia/Shanghai' };

function draftOf(overrides: Partial<AiEventDraft> = {}): AiEventDraft {
  return {
    kind: 'todo',
    title: '交材料',
    date: '2026-11-27',
    startTime: null,
    endTime: null,
    location: null,
    note: null,
    ...overrides,
  };
}

/** 上海墙钟 → UTC 毫秒（上海无夏令时，固定 +8），不依赖本机时区。 */
function shanghai(date: string, time: string): number {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  return Date.UTC(year, month - 1, day, hour - 8, minute);
}

test('普通日程：类型为 temp，没有时刻按 09:00，不带截止，地点写进备注', () => {
  const input = eventInputOfDraft(draftOf({ location: '图书馆', note: '带学生证' }), CONTEXT);
  assert.equal(AI_DEFAULT_TIME, '09:00');
  assert.deepEqual(input, {
    userId: 'u1',
    type: 'temp',
    title: '交材料',
    semesterId: 'sem-1',
    onDate: '2026-11-27',
    startAt: shanghai('2026-11-27', '09:00'),
    endAt: null,
    dueAt: null,
    subject: null,
    location: null,
    seatNo: null,
    note: '地点：图书馆\n带学生证',
    countdown: false,
    manualDone: false,
    startTime: null,
    endTime: null,
    showInTimetable: false,
  });
});

test('普通日程：起止时刻齐全时按自定义时间写', () => {
  const input = eventInputOfDraft(draftOf({ startTime: '14:00', endTime: '15:30' }), CONTEXT);
  assert.equal(input.startAt, shanghai('2026-11-27', '14:00'));
  assert.equal(input.endAt, shanghai('2026-11-27', '15:30'));
  assert.equal(input.startTime, '14:00');
  assert.equal(input.endTime, '15:30');
  assert.equal(input.dueAt, null);
});

test('只有开始时刻：开始按该时刻，不算自定义时间', () => {
  const input = eventInputOfDraft(draftOf({ startTime: '14:00' }), CONTEXT);
  assert.equal(input.startAt, shanghai('2026-11-27', '14:00'));
  assert.equal(input.endAt, null);
  assert.equal(input.startTime, null);
  assert.equal(input.endTime, null);
});

test('作业：截止取结束时刻，没有结束取开始；默认倒计时与手动完成', () => {
  const withEnd = eventInputOfDraft(draftOf({ kind: 'homework', startTime: '14:00', endTime: '23:59', location: '教三' }), CONTEXT);
  assert.equal(withEnd.type, 'homework');
  assert.equal(withEnd.dueAt, shanghai('2026-11-27', '23:59'));
  assert.equal(withEnd.location, null, '地点栏只给考试');
  assert.equal(withEnd.note, '地点：教三');
  assert.equal(withEnd.countdown, true);
  assert.equal(withEnd.manualDone, true);

  const startOnly = eventInputOfDraft(draftOf({ kind: 'homework', startTime: '15:00' }), CONTEXT);
  assert.equal(startOnly.dueAt, shanghai('2026-11-27', '15:00'));
  assert.equal(startOnly.dueAt, startOnly.startAt);

  const noTime = eventInputOfDraft(draftOf({ kind: 'homework' }), CONTEXT);
  assert.equal(noTime.dueAt, shanghai('2026-11-27', '09:00'));
});

test('地点写进备注：日程与作业一致，没有地点时备注不变', () => {
  for (const kind of ['todo', 'homework'] as const) {
    const noteOf = (location: string | null, note: string | null): unknown =>
      eventInputOfDraft(draftOf({ kind, location, note }), CONTEXT).note;
    assert.equal(noteOf('教三-201', '带学生证'), '地点：教三-201\n带学生证', kind);
    assert.equal(noteOf('教三-201', null), '地点：教三-201', kind);
    assert.equal(noteOf(null, '带学生证'), '带学生证', kind);
    assert.equal(noteOf(null, null), null, kind);
  }
});

test('考试：地点留在地点栏，备注不重复', () => {
  const noted = eventInputOfDraft(draftOf({ kind: 'exam', location: 'A101', note: '带计算器' }), CONTEXT);
  assert.equal(noted.location, 'A101');
  assert.equal(noted.note, '带计算器');
  const bare = eventInputOfDraft(draftOf({ kind: 'exam', location: 'A101' }), CONTEXT);
  assert.equal(bare.location, 'A101');
  assert.equal(bare.note, null);
});

test('考试：保留地点，倒计时开、手动完成关', () => {
  const input = eventInputOfDraft(
    draftOf({ kind: 'exam', title: '高数期中', date: '2026-12-01', startTime: '09:00', endTime: '11:00', location: 'A101' }),
    CONTEXT,
  );
  assert.equal(input.type, 'exam');
  assert.equal(input.location, 'A101');
  assert.equal(input.dueAt, null);
  assert.equal(input.countdown, true);
  assert.equal(input.manualDone, false);
  assert.equal(input.startAt, shanghai('2026-12-01', '09:00'));
  assert.equal(input.endAt, shanghai('2026-12-01', '11:00'));
  assert.equal(input.showInTimetable, false);
});

test('时刻按上下文时区换算，不看本机时区', () => {
  const tokyo = eventInputOfDraft(draftOf({ startTime: '09:00' }), { ...CONTEXT, timeZone: 'Asia/Tokyo' });
  assert.equal(tokyo.startAt, Date.UTC(2026, 10, 27, 0, 0));
  const newYork = eventInputOfDraft(draftOf({ startTime: '09:00' }), { ...CONTEXT, timeZone: 'America/New_York' });
  assert.equal(newYork.startAt, Date.UTC(2026, 10, 27, 14, 0), '11 月纽约为 UTC-5');
});

function fakeClient(output: string): { client: AiClient; requests: AiRequest[] } {
  const requests: AiRequest[] = [];
  return {
    requests,
    client: {
      complete: async (request) => {
        requests.push(request);
        return output;
      },
    },
  };
}

test('generateEventDrafts：按给定时区的今天与星期写进提示词', async () => {
  // UTC 2026-11-20 17:00：上海已是 11-21 周六，UTC 仍是 11-20 周五
  const now = Date.UTC(2026, 10, 20, 17, 0);
  const output = JSON.stringify([{ kind: 'exam', title: '期中', date: '2026-11-24', startTime: '09:00', endTime: '08:00' }]);

  const shanghaiRun = fakeClient(output);
  const result = await generateEventDrafts(shanghaiRun.client, { text: '下周二 9 点期中考试', image: null }, now, 'Asia/Shanghai');
  const [system, user] = shanghaiRun.requests[0]!.messages;
  assert.match(system!.content, /今天是 2026-11-21，星期 6，时区 Asia\/Shanghai/);
  assert.equal(user!.content, '下周二 9 点期中考试');
  assert.deepEqual(result.items, [
    { kind: 'exam', title: '期中', date: '2026-11-24', startTime: '09:00', endTime: null, location: null, note: null },
  ]);
  assert.deepEqual(result.warnings, ['「期中」结束时刻无法识别，已去掉']);

  const utcRun = fakeClient('[]');
  await generateEventDrafts(utcRun.client, { text: 'x', image: null }, now, 'UTC');
  assert.match(utcRun.requests[0]!.messages[0]!.content, /今天是 2026-11-20，星期 5，时区 UTC/);

  const sundayRun = fakeClient('[]');
  await generateEventDrafts(sundayRun.client, { text: 'x', image: null }, Date.UTC(2026, 10, 22, 4, 0), 'America/New_York');
  assert.match(sundayRun.requests[0]!.messages[0]!.content, /今天是 2026-11-21，星期 6/);
  await generateEventDrafts(sundayRun.client, { text: 'x', image: null }, Date.UTC(2026, 10, 22, 12, 0), 'America/New_York');
  assert.match(sundayRun.requests[1]!.messages[0]!.content, /今天是 2026-11-22，星期 7/, '周日为 7');
});

test('generateEventDrafts：带图片时发出图片与补充说明，不带时只发文字', async () => {
  const now = Date.UTC(2026, 10, 20, 17, 0);
  const image = 'data:image/jpeg;base64,AA==';

  const withImage = fakeClient('[]');
  await generateEventDrafts(withImage.client, { text: '只要周五的', image }, now, 'Asia/Shanghai');
  const [system, user] = withImage.requests[0]!.messages;
  assert.match(system!.content, /今天是 2026-11-21，星期 6，时区 Asia\/Shanghai/);
  assert.equal(system!.images, undefined);
  assert.deepEqual(user!.images, [image]);
  assert.match(user!.content, /只要周五的/);

  const imageOnly = fakeClient('[]');
  await generateEventDrafts(imageOnly.client, { text: '', image }, now, 'Asia/Shanghai');
  assert.deepEqual(imageOnly.requests[0]!.messages[1]!.images, [image]);
  assert.doesNotMatch(imageOnly.requests[0]!.messages[1]!.content, /补充说明/);

  const textOnly = fakeClient('[]');
  await generateEventDrafts(textOnly.client, { text: '周五交作业', image: null }, now, 'Asia/Shanghai');
  assert.ok(textOnly.requests[0]!.messages.every((message) => message.images === undefined));
  assert.equal(textOnly.requests[0]!.messages[1]!.content, '周五交作业');
});

test('generateEventDrafts：模型输出无法解析时抛可读错误', async () => {
  const { client } = fakeClient('好的，已为你添加');
  await assert.rejects(generateEventDrafts(client, { text: 'x', image: null }, Date.UTC(2026, 10, 20), 'Asia/Shanghai'), /没有 JSON/);
});

test('generateEventDrafts：把 signal 交给模型请求，超时或取消时能中止', async () => {
  const seen: Array<AbortSignal | undefined> = [];
  const client: AiClient = {
    complete: async (request: AiRequest) => {
      seen.push(request.signal);
      return '[]';
    },
  };
  const controller = new AbortController();
  await generateEventDrafts(client, { text: 'x', image: null }, Date.UTC(2026, 10, 20), 'Asia/Shanghai', controller.signal);
  await generateEventDrafts(client, { text: 'x', image: null }, Date.UTC(2026, 10, 20), 'Asia/Shanghai');
  assert.equal(seen[0], controller.signal);
  assert.equal(seen[1], undefined);
});
