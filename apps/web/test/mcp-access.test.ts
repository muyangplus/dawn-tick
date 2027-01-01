import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_QUERY_ACTIONS,
  AI_TIMETABLE_ACTIONS,
  MCP_MODERN_VERSION,
  activateSemester,
  activeSemester,
  createSemester,
  exportBackup,
  handleMcpRequest,
  listTimeSlots,
  type EventRow,
  type Storage,
} from '@dawn-tick/core';
import { createStorage } from '@dawn-tick/core/testing';
import { AI_ADJUST_ACTIONS } from '../src/assistant/actions-adjust.ts';
import { AI_APP_ACTIONS } from '../src/assistant/actions-app.ts';
import { AI_EVENT_ACTIONS } from '../src/assistant/actions-events.ts';
import { mcpAccessCopy, mcpAccessModelCopy } from '../src/copy/mcp-access.ts';
import { setSecretStoreForTests } from '../src/lib/credentials.ts';
import { MCP_ACCESS_META_KEY } from '../src/lib/meta-keys.ts';
import {
  CHANGE_TTL_MS,
  SNAPSHOT_REUSE_MS,
  WAITING_LIMIT,
  WRITE_LIMIT,
  WRITE_WINDOW_MS,
  createAccessCalls,
  type AccessCalls,
} from '../src/mcp-access/changes.ts';
import {
  MCP_ACCESS_DEFAULTS,
  accessToken,
  accessUrl,
  claudeCodeCommand,
  claudeDesktopConfig,
  isValidPort,
  loadAccessConfig,
  newAccessToken,
  parseAccessConfig,
  saveAccessConfig,
  withNewToken,
} from '../src/mcp-access/config.ts';
import { ACCESS_ACTIONS, ACCESS_TOOLS, isDirectWrite } from '../src/mcp-access/tools.ts';
import { cipherStore } from './kit/mcp.ts';
import { USER_ID, accessFixture, courseNames, type AccessFixture } from './kit/mcp-access.ts';

const call = (calls: AccessCalls, name: string, args: Record<string, unknown> = {}, client: string | null = null): Promise<unknown> =>
  calls.call({ name, args, client });

async function setup() {
  const fixture = await accessFixture();
  return { ...fixture, calls: createAccessCalls(fixture.deps) };
}

/** 提交一条改名，返回改动编号。 */
async function rename(fixture: AccessFixture & { calls: AccessCalls }, name: string): Promise<string> {
  await call(fixture.calls, 'update_course', { id: fixture.courseId, name });
  return fixture.waiting.at(-1)!.id;
}

const statusOf = (calls: AccessCalls, id: string): Promise<unknown> => call(calls, 'get_change_status', { id });

// ---- 设置 ----

test('默认关闭、只限本机、没有令牌；没有或损坏时按默认', async () => {
  assert.deepEqual(MCP_ACCESS_DEFAULTS, { enabled: false, lan: false, port: 17645, secret: '' });
  const storage = createStorage();
  assert.deepEqual(await loadAccessConfig(storage), MCP_ACCESS_DEFAULTS);
  await storage.writeMeta(MCP_ACCESS_META_KEY, '{坏');
  assert.deepEqual(await loadAccessConfig(storage), MCP_ACCESS_DEFAULTS);
});

test('parseAccessConfig：结构不对返回 null，开关只认 true', () => {
  const good = { version: 1, enabled: true, lan: true, port: 20000, secret: 'enc:v1:a' };
  assert.deepEqual(parseAccessConfig(good), { enabled: true, lan: true, port: 20000, secret: 'enc:v1:a' });
  assert.deepEqual(parseAccessConfig({ ...good, enabled: 1, lan: 'true' }), { enabled: false, lan: false, port: 20000, secret: 'enc:v1:a' });
  for (const bad of [null, 1, {}, { ...good, version: 2 }, { ...good, port: 80 }, { ...good, port: '20000' }, { ...good, secret: null }]) {
    assert.equal(parseAccessConfig(bad), null, JSON.stringify(bad));
  }
});

test('端口只收 1024-65535 的整数', () => {
  for (const port of [1024, 17645, 65535]) assert.equal(isValidPort(port), true, String(port));
  for (const port of [0, 1023, 65536, 2000.5, Number.NaN]) assert.equal(isValidPort(port), false, String(port));
});

test('令牌是 256 位随机数，每次不同', () => {
  const tokens = Array.from({ length: 20 }, newAccessToken);
  for (const token of tokens) assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(new Set(tokens).size, tokens.length);
});

test('令牌加密保存，读回一致；更换后不同；不进备份', async (t: TestContext) => {
  setSecretStoreForTests(cipherStore());
  t.after(() => setSecretStoreForTests(undefined));
  const storage = createStorage();
  const config = await withNewToken({ ...MCP_ACCESS_DEFAULTS, enabled: true });
  const token = await accessToken(config);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(config.secret, `enc:v1:cipher(${token})`);
  await saveAccessConfig(storage, config);
  assert.deepEqual(await loadAccessConfig(storage), config);
  assert.notEqual(await accessToken(await withNewToken(config)), token);
  const payload = await exportBackup(storage);
  assert.equal(payload.meta[MCP_ACCESS_META_KEY], undefined);
  assert.equal(JSON.stringify(payload).includes(token), false);
});

test('给外部软件的地址、命令与配置', () => {
  const url = accessUrl('127.0.0.1', 17645);
  assert.equal(url, 'http://127.0.0.1:17645/mcp');
  assert.equal(claudeCodeCommand(url, 'tk'), 'claude mcp add --transport http dawntick http://127.0.0.1:17645/mcp --header "Authorization: Bearer tk"');
  const program = 'C:\\Program Files\\晓刻\\dawn-tick.exe';
  assert.deepEqual(JSON.parse(claudeDesktopConfig(program, url, 'tk')), {
    mcpServers: { dawntick: { command: program, args: ['--mcp-relay'], env: { DAWNTICK_MCP_URL: url, DAWNTICK_MCP_TOKEN: 'tk' } } },
  });
});

// ---- 工具清单 ----

const READ_TOOLS = [
  'get_today',
  'list_semesters',
  'list_periods',
  'list_courses',
  'get_lessons',
  'list_events',
  'search',
  'list_reminders',
  'semester_stats',
  'get_change_status',
];
const DIRECT_TOOLS = ['create_course', 'add_schedule', 'add_period', 'create_event', 'add_extra_lesson'];
const CONFIRM_TOOLS = [
  'create_semester',
  'update_semester',
  'set_active_semester',
  'update_period',
  'delete_period',
  'update_course',
  'delete_course',
  'update_schedule',
  'delete_schedule',
  'set_day_kind',
  'delete_event',
  'set_event_done',
  'set_reminder',
  'delete_reminder',
  'update_event',
  'move_lesson',
  'cancel_lessons',
  'swap_day',
  'lesson_to_exam',
  'delete_adjustment',
];

test('对外工具清单：增减都要改这里', () => {
  assert.deepEqual(ACCESS_TOOLS.map((tool) => tool.name).toSorted(), [...READ_TOOLS, ...DIRECT_TOOLS, ...CONFIRM_TOOLS].toSorted());
});

test('设置、界面、备份、同步与危险动作都不开放', () => {
  const names = new Set(ACCESS_TOOLS.map((tool) => tool.name));
  for (const action of AI_APP_ACTIONS) assert.equal(names.has(action.name), action.name === 'semester_stats', action.name);
  for (const action of [...AI_QUERY_ACTIONS, ...AI_TIMETABLE_ACTIONS, ...AI_EVENT_ACTIONS, ...AI_ADJUST_ACTIONS]) {
    if (action.risk === 'danger' || action.risk === 'external') assert.equal(names.has(action.name), false, action.name);
  }
  assert.equal(names.has('delete_semester'), false);
  for (const action of ACCESS_ACTIONS) assert.ok(action.risk === 'query' || action.risk === 'write', action.name);
});

test('直接写入只限纯新增；新建学期要明确不切换', () => {
  const writes = ACCESS_ACTIONS.filter((action) => action.risk === 'write').map((action) => action.name);
  assert.deepEqual(writes.filter((name) => isDirectWrite(name, {})).toSorted(), DIRECT_TOOLS.toSorted());
  assert.equal(isDirectWrite('create_semester', { active: false }), true);
  for (const active of [undefined, true, null, 0, 'false']) assert.equal(isDirectWrite('create_semester', { active }), false, String(active));
  assert.equal(isDirectWrite('update_course', { active: false }), false);
});

test('工具标注：只读、是否改动已有数据，说明里写明要不要确认', () => {
  for (const { name, annotations, description } of ACCESS_TOOLS) {
    assert.equal(annotations?.['readOnlyHint'], READ_TOOLS.includes(name), name);
    assert.equal(annotations?.['openWorldHint'], false, name);
    if (READ_TOOLS.includes(name)) continue;
    assert.equal(annotations?.['destructiveHint'], !DIRECT_TOOLS.includes(name), name);
    const note =
      name === 'create_semester' ? mcpAccessModelCopy.semesterNote : DIRECT_TOOLS.includes(name) ? mcpAccessModelCopy.directNote : mcpAccessModelCopy.confirmNote;
    assert.ok(description.endsWith(note), name);
  }
});

// ---- 查询与直接写入 ----

test('get_today：按学期时区给出日期与周次', async () => {
  const { calls, semesterId } = await setup();
  const today = (await call(calls, 'get_today')) as Record<string, unknown>;
  assert.equal(today['date'], '2026-03-05');
  assert.equal(today['dayOfWeek'], 4);
  assert.equal(today['timeZone'], 'Asia/Shanghai');
  assert.equal(today['week'], 1);
  assert.equal((today['semester'] as { id: string }).id, semesterId);
});

test('查询不做快照、不要写入权限，只留记录', async () => {
  const { calls, flags, snapshots, waiting } = await setup();
  flags.canWrite = false;
  assert.match(JSON.stringify(await call(calls, 'list_courses')), /高等数学/);
  assert.deepEqual(await call(calls, 'semester_stats'), { lessons: 3 });
  assert.deepEqual([snapshots.length, waiting.length, calls.view().calls], [0, 0, 2]);
  assert.deepEqual(calls.view().log.map((entry) => entry.kind), ['read', 'read']);
});

test('纯新增先做快照再直接写入，并通知界面刷新', async () => {
  const { calls, storage, snapshots, waiting, changed } = await setup();
  assert.equal(await call(calls, 'create_course', { name: '大学英语' }), '已添加课程「大学英语」');
  assert.deepEqual(await courseNames(storage), ['大学英语', '高等数学']);
  assert.deepEqual(snapshots, [1], '快照在写入之前');
  assert.deepEqual([waiting.length, changed.count], [0, 1]);
  assert.equal(calls.view().log[0]?.kind, 'added');
});

test('五个新增动作与不切换的新学期都直接写入', async () => {
  const { calls, courseId, semesterId, storage, waiting } = await setup();
  await call(calls, 'create_course', { name: '大学英语' });
  await call(calls, 'add_schedule', { courseId, dayOfWeek: 1, periodStart: 1, periodEnd: 2 });
  await call(calls, 'add_period', { start: '23:00', end: '23:30' });
  await call(calls, 'create_event', { kind: 'todo', title: '交材料', date: '2026-03-10', time: '09:00' });
  await call(calls, 'add_extra_lesson', { courseId, date: '2026-03-07', periodStart: 1 });
  await call(calls, 'create_semester', { name: '下学期', startDate: '2026-09-07', active: false });
  assert.equal(waiting.length, 0);
  assert.equal((await activeSemester(storage, 'u1'))?.id, semesterId, '当前学期不变');
  assert.equal(calls.view().log.filter((entry) => entry.kind === 'added').length, 6);
});

test('快照没做成：直接写入与确认后的写入都不落库', async () => {
  const fixture = await setup();
  const { calls, flags, storage, changed } = fixture;
  flags.snapshotOk = false;
  await assert.rejects(call(calls, 'create_course', { name: '大学英语' }), new RegExp(mcpAccessCopy.snapshotFailed));
  const id = await rename(fixture, '高数');
  await calls.decide([id], [id]);
  assert.equal(await statusOf(calls, id), mcpAccessModelCopy.failed(mcpAccessCopy.snapshotFailed));
  assert.deepEqual(await courseNames(storage), ['高等数学']);
  assert.equal(changed.count, 0);

  // 没做成的快照不算数，下一次重新做
  flags.snapshotOk = true;
  await call(calls, 'create_course', { name: '大学英语' });
  assert.equal(fixture.snapshots.length, 3);
});

test('10 分钟内的新增共用一份快照，之后重新做', async () => {
  const { calls, clock, snapshots } = await setup();
  await Promise.all(['甲', '乙', '丙'].map((name) => call(calls, 'create_course', { name })));
  clock.now += SNAPSHOT_REUSE_MS - 1;
  await call(calls, 'create_course', { name: '丁' });
  assert.equal(snapshots.length, 1);
  clock.now += 1;
  await call(calls, 'create_course', { name: '戊' });
  assert.equal(snapshots.length, 2);
});

test('只读时不写入，也不排队', async () => {
  const fixture = await setup();
  const { calls, flags, storage, waiting } = fixture;
  flags.canWrite = false;
  await assert.rejects(call(calls, 'create_course', { name: '大学英语' }), new RegExp(mcpAccessCopy.readOnly));
  await assert.rejects(call(calls, 'delete_course', { id: fixture.courseId }), new RegExp(mcpAccessCopy.readOnly));
  assert.equal(waiting.length, 0);
  assert.deepEqual(await courseNames(storage), ['高等数学']);

  flags.canWrite = true;
  const id = await rename(fixture, '高数');
  flags.canWrite = false;
  await calls.decide([id], [id]);
  assert.equal(await statusOf(calls, id), mcpAccessModelCopy.failed(mcpAccessCopy.readOnly));
  assert.deepEqual(await courseNames(storage), ['高等数学']);
});

test('10 分钟内最多直接写入 200 次', async () => {
  assert.equal(WRITE_LIMIT, 200);
  const { calls, clock, storage } = await setup();
  for (let index = 0; index < WRITE_LIMIT; index += 1) await call(calls, 'create_course', { name: `课${index}` });
  await assert.rejects(call(calls, 'create_course', { name: '多出来的' }), new RegExp(mcpAccessCopy.tooManyWrites));
  assert.equal((await courseNames(storage)).includes('多出来的'), false);
  clock.now += WRITE_WINDOW_MS;
  await call(calls, 'create_course', { name: '过后的' });
  assert.ok((await courseNames(storage)).includes('过后的'));
});

test('参数不对或工具不存在：报错并留记录，不写入', async () => {
  const { calls, snapshots, waiting } = await setup();
  await assert.rejects(call(calls, 'create_course', {}), /name/);
  await assert.rejects(call(calls, 'delete_course', { id: '没有' }));
  assert.deepEqual(calls.view().log.map((entry) => entry.kind), ['failed', 'failed']);
  for (const name of ['delete_semester', 'update_settings', 'webdav_upload']) await assert.rejects(call(calls, name), /Unknown tool/);
  assert.deepEqual([snapshots.length, waiting.length], [0, 0]);
});

// ---- 确认 ----

test('修改与删除先排队：告诉对方等确认，数据不动', async () => {
  const { calls, courseId, storage, snapshots, waiting } = await setup();
  const reply = await call(calls, 'delete_course', { id: courseId }, 'Claude');
  const [change] = waiting;
  assert.ok(change !== undefined);
  assert.equal(reply, mcpAccessModelCopy.waiting(change.id, change.step.preview));
  assert.equal(change.client, 'Claude');
  assert.match(change.step.preview, /高等数学/);
  assert.equal(await statusOf(calls, change.id), reply);
  assert.deepEqual(calls.view().waiting.map((item) => item.id), [change.id]);
  assert.deepEqual(await courseNames(storage), ['高等数学']);
  assert.equal(snapshots.length, 0);
});

test('新建并切换学期要确认', async () => {
  const { calls, waiting, storage } = await setup();
  await call(calls, 'create_semester', { name: '下学期', startDate: '2026-09-07' });
  await call(calls, 'create_semester', { name: '下学期', startDate: '2026-09-07', active: true });
  assert.equal(waiting.length, 2);
  assert.equal((await storage.collection('semesters').getAll()).length, 1);
});

test('decide：勾选的执行，展示过没勾选的拒绝，没展示的不动', async () => {
  const fixture = await setup();
  const { calls, storage, snapshots, changed } = fixture;
  const allowed = await rename(fixture, '高数甲');
  const denied = await rename(fixture, '高数乙');
  const unseen = await rename(fixture, '高数丙');
  // 勾选了没展示的也不算
  await calls.decide([allowed, denied], [allowed, unseen]);
  assert.deepEqual(await courseNames(storage), ['高数甲']);
  assert.deepEqual([snapshots.length, changed.count], [1, 1]);
  assert.match(String(await statusOf(calls, allowed)), /高数甲|已修改/);
  assert.equal(await statusOf(calls, denied), mcpAccessModelCopy.denied);
  assert.deepEqual(calls.view().waiting.map((item) => item.id), [unseen]);

  // 已有结果的不能再改
  await calls.decide([allowed, denied], [denied]);
  assert.deepEqual(await courseNames(storage), ['高数甲']);
  assert.equal(await statusOf(calls, denied), mcpAccessModelCopy.denied);
  assert.equal(calls.view().applying, false);
});

test('全部拒绝不做快照', async () => {
  const fixture = await setup();
  const id = await rename(fixture, '高数');
  await fixture.calls.decide([id], []);
  assert.equal(fixture.snapshots.length, 0);
  assert.deepEqual(await courseNames(fixture.storage), ['高等数学']);
});

test('同一批里一条失败不影响其余', async () => {
  const fixture = await setup();
  const { calls, courseId, storage, waiting } = fixture;
  await call(calls, 'create_course', { name: '大学英语' });
  await call(calls, 'delete_course', { id: courseId });
  await call(calls, 'update_course', { id: courseId, name: '高数' });
  const english = (await storage.collection<{ id: string; name: string }>('courses').getAll()).find((row) => row.name === '大学英语')!;
  await call(calls, 'update_course', { id: english.id, name: '英语' });
  const ids = waiting.map((item) => item.id);
  await calls.decide(ids, ids);
  assert.deepEqual(await courseNames(storage), ['英语']);
  assert.match(String(await statusOf(calls, ids[1]!)), /^没有写入：/);
});

test('等待期间用户确认：调用直接拿到结果；拒绝与失败也及时答复', async () => {
  const fixture = await setup();
  const { calls, flags, waiting, courseId } = fixture;
  flags.waitMs = 60_000;
  const submit = async (name: string): Promise<{ reply: Promise<unknown>; id: string }> => {
    const count = waiting.length;
    const reply = call(calls, 'update_course', { id: courseId, name });
    reply.catch(() => undefined);
    while (waiting.length === count) await new Promise((resolve) => setImmediate(resolve));
    return { reply, id: waiting.at(-1)!.id };
  };
  const ok = await submit('高数');
  await calls.decide([ok.id], [ok.id]);
  assert.equal(await ok.reply, await statusOf(calls, ok.id));
  assert.deepEqual(await courseNames(fixture.storage), ['高数']);

  const no = await submit('别的');
  await calls.decide([no.id], []);
  assert.equal(await no.reply, mcpAccessModelCopy.denied);

  const failed = await submit('再改');
  flags.snapshotOk = false;
  await calls.decide([failed.id], [failed.id]);
  await assert.rejects(failed.reply, new RegExp(mcpAccessCopy.snapshotFailed));
});

test('等到时限还没处理：先答复等待确认，之后仍可确认', async () => {
  const fixture = await setup();
  fixture.flags.waitMs = 5;
  const reply = await call(fixture.calls, 'update_course', { id: fixture.courseId, name: '高数' });
  const [change] = fixture.waiting;
  assert.equal(reply, mcpAccessModelCopy.waiting(change!.id, change!.step.preview));
  await fixture.calls.decide([change!.id], [change!.id]);
  assert.deepEqual(await courseNames(fixture.storage), ['高数']);
});

test('10 分钟没处理就过期，之后允许也不写入', async () => {
  const fixture = await setup();
  const { calls, clock } = fixture;
  const id = await rename(fixture, '高数');
  clock.now += CHANGE_TTL_MS - 1;
  calls.sweep();
  assert.equal(calls.view().waiting.length, 1);
  clock.now += 1;
  // 不经定时清理，直接点允许
  await calls.decide([id], [id]);
  assert.equal(await statusOf(calls, id), mcpAccessModelCopy.expired);
  assert.equal(calls.view().waiting.length, 0);
  assert.deepEqual(await courseNames(fixture.storage), ['高等数学']);
});

test('最多 50 条等待确认；过期的让出位置', async () => {
  assert.equal(WAITING_LIMIT, 50);
  const fixture = await setup();
  for (let index = 0; index < WAITING_LIMIT; index += 1) await rename(fixture, `名${index}`);
  await assert.rejects(rename(fixture, '多出来的'), new RegExp(mcpAccessCopy.tooManyWaiting));
  assert.equal(fixture.calls.view().waiting.length, WAITING_LIMIT);
  fixture.clock.now += CHANGE_TTL_MS;
  await rename(fixture, '过后的');
  assert.equal(fixture.calls.view().waiting.length, 1);
});

test('查没有的编号：报错', async () => {
  const { calls } = await setup();
  await assert.rejects(statusOf(calls, 'zz9'), new RegExp('zz9'));
  await assert.rejects(call(calls, 'get_change_status', {}));
});

test('cancelAll：等待中的全部作废，正在等的调用收到拒绝', async () => {
  const fixture = await setup();
  const { calls, flags, waiting } = fixture;
  const first = await rename(fixture, '甲');
  flags.waitMs = 60_000;
  const reply = call(calls, 'update_course', { id: fixture.courseId, name: '乙' });
  while (waiting.length < 2) await new Promise((resolve) => setImmediate(resolve));
  calls.cancelAll();
  assert.equal(await reply, mcpAccessModelCopy.denied);
  assert.equal(await statusOf(calls, first), mcpAccessModelCopy.denied);
  await calls.decide(waiting.map((item) => item.id), waiting.map((item) => item.id));
  assert.deepEqual(await courseNames(fixture.storage), ['高等数学']);
});

// ---- 写入哪个学期 ----

/** 再建一个学期，不切换过去。 */
async function otherSemester(storage: Storage): Promise<string> {
  const row = await createSemester(storage, { userId: USER_ID, name: '下学期', startDate: '2026-09-07', isActive: false });
  return String(row['id']);
}

const periodTimes = async (storage: Storage, semesterId: string): Promise<string[]> =>
  (await listTimeSlots(storage, semesterId)).map((slot) => `${slot.period_no} ${slot.start_time}-${slot.end_time}`);

for (const [label, args] of [
  ['没写', {}],
  ['null', { semesterId: null }],
  ['空串', { semesterId: '' }],
  ['纯空格', { semesterId: '  ' }],
] as const) {
  test(`等确认时切换学期，仍写进提交时的学期：semesterId ${label}`, async () => {
    const { calls, storage, semesterId, waiting } = await setup();
    const other = await otherSemester(storage);
    const before = await periodTimes(storage, other);
    await call(calls, 'update_period', { ...args, period: 1, start: '07:30' });
    const { id } = waiting[0]!;
    await activateSemester(storage, other);
    await calls.decide([id], [id]);
    assert.equal(calls.view().log[0]?.kind, 'changed');
    assert.equal((await listTimeSlots(storage, semesterId))[0]?.start_time, '07:30');
    assert.deepEqual(await periodTimes(storage, other), before);
    assert.equal((await activeSemester(storage, USER_ID))?.id, other, '不改回当前学期');
  });
}

test('快照期间切换学期，直接写入仍写进提交时的学期', async () => {
  for (const [name, args] of [
    ['add_period', { start: '23:00', end: '23:30' }],
    ['create_event', { kind: 'todo', title: '交材料', date: '2026-03-10' }],
  ] as const) {
    const fixture = await accessFixture();
    const { storage, semesterId } = fixture;
    const calls = createAccessCalls(fixture.deps);
    const other = await otherSemester(storage);
    const before = { own: await periodTimes(storage, semesterId), other: await periodTimes(storage, other) };
    fixture.hold = () => activateSemester(storage, other);
    await call(calls, name, args);
    assert.equal((await activeSemester(storage, USER_ID))?.id, other, '写入前已经切换');
    assert.deepEqual(await periodTimes(storage, other), before.other, name);
    const own = await periodTimes(storage, semesterId);
    const events = (await storage.collection<EventRow>('events').getAll()).map((row) => row.semester_id);
    if (name === 'add_period') {
      assert.deepEqual(own, [...before.own, `${before.own.length + 1} 23:00-23:30`]);
      assert.deepEqual(events, []);
    } else {
      assert.deepEqual(own, before.own);
      assert.deepEqual(events, [semesterId]);
    }
  }
});

test('按学期的改动一律写明学期名称，不按学期的不写', async () => {
  const { calls, courseId, storage, semesterId, waiting } = await setup();
  const other = await otherSemester(storage);
  const args = { period: 1, start: '07:30', end: '08:15' };
  const plain = '第 1 节改为 07:30-08:15';
  for (const [given, preview] of [
    [{ semesterId: other }, `学期「下学期」：${plain}`],
    [{ semesterId }, `学期「测试学期」：${plain}`],
    [{}, `学期「测试学期」：${plain}`],
  ] as const) {
    const reply = await call(calls, 'update_period', { ...args, ...given });
    const change = waiting.at(-1)!;
    assert.equal(change.step.preview, preview);
    assert.equal(reply, mcpAccessModelCopy.waiting(change.id, preview));
  }
  await call(calls, 'update_course', { id: courseId, name: '高数' });
  assert.equal(waiting.length, 4);
  assert.doesNotMatch(waiting[3]!.step.preview, /学期「/);

  // 没写学期的排队后切换当前学期，仍写着原学期
  const unnamed = waiting[2]!.id;
  await activateSemester(storage, other);
  const shown = calls.view().waiting.find((item) => item.id === unnamed)?.step.preview;
  assert.equal(shown, `学期「测试学期」：${plain}`);
  assert.equal(await statusOf(calls, unnamed), mcpAccessModelCopy.waiting(unnamed, `学期「测试学期」：${plain}`));

  // 写明的学期照样是写入的学期
  const { id } = waiting[0]!;
  const before = await periodTimes(storage, semesterId);
  await calls.decide([id], [id]);
  assert.equal((await listTimeSlots(storage, other))[0]?.start_time, '07:30');
  assert.deepEqual(await periodTimes(storage, semesterId), before);
});

test('学期不存在：报错并留失败记录，不排队也不写入', async () => {
  const { calls, snapshots, waiting } = await setup();
  await assert.rejects(call(calls, 'update_period', { semesterId: '没有', period: 1, start: '07:30' }), /找不到学期 没有/);
  await assert.rejects(call(calls, 'add_period', { semesterId: '没有', start: '23:00', end: '23:30' }), /找不到学期 没有/);
  const { log, waiting: queued } = calls.view();
  assert.deepEqual(log.map((entry) => entry.kind), ['failed', 'failed']);
  for (const entry of log) assert.match(entry.text, /找不到学期 没有/);
  assert.deepEqual([queued.length, waiting.length, snapshots.length], [0, 0, 0]);
});

// ---- 从协议到存储 ----

test('整条路径：新建日程直接入库，删除经确认后生效', async () => {
  const { calls, storage, waiting } = await setup();
  const request = async (name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> => {
    const reply = await handleMcpRequest(
      {
        headers: { 'mcp-protocol-version': MCP_MODERN_VERSION, 'mcp-method': 'tools/call', 'mcp-name': name },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name,
            arguments: args,
            _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_MODERN_VERSION, 'io.modelcontextprotocol/clientInfo': { name: 'Claude' } },
          },
        }),
      },
      {
        info: { name: 'dawn-tick', title: '晓刻', version: '0' },
        instructions: '',
        tools: ACCESS_TOOLS,
        call: (item) => calls.call(item),
      },
    );
    assert.equal(reply.status, 200, reply.body);
    const { result } = JSON.parse(reply.body) as { result: { content: [{ text: string }]; isError: boolean } };
    return { text: result.content[0].text, isError: result.isError };
  };
  const live = async (): Promise<EventRow[]> => (await storage.collection<EventRow>('events').getAll()).filter((row) => row.deleted_at === null);

  assert.equal((await request('create_event', { kind: 'todo', title: '交材料', date: '2026-03-10', time: '09:00' })).isError, false);
  const [event] = await live();
  assert.equal(event?.title, '交材料');
  assert.equal(event?.start_at, Date.UTC(2026, 2, 10, 1, 0));
  assert.match((await request('list_events', { from: '2026-03-10', to: '2026-03-10' })).text, /交材料/);

  assert.match((await request('delete_event', { id: event!.id })).text, /等待用户/);
  assert.equal(waiting[0]?.client, 'Claude');
  assert.equal((await live()).length, 1);
  await calls.decide([waiting[0]!.id], [waiting[0]!.id]);
  assert.equal((await live()).length, 0);
  assert.equal((await request('get_change_status', { id: waiting[0]!.id })).isError, false);

  assert.equal((await request('delete_event', { id: '没有' })).isError, true);
});
