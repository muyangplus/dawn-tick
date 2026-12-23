import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_QUERY_ACTIONS, findAction } from '../src/ai/index.ts';
import { exportBackup, importBackup } from '../src/backup.ts';
import { groupSteps, isStepRow } from '../src/event-steps.ts';
import { createEvent, deleteEvent, deleteSemesterDeep, saveEventSteps, type StepInput } from '../src/mutations.ts';
import { loadSemesterSnapshot } from '../src/repository.ts';
import { searchAll } from '../src/search.ts';
import type { Storage } from '../src/storage.ts';
import type { EventRow } from '../src/types.ts';
import { NOW, SEMESTER_ID, USER_ID, createStorage, eventRow, seedStorage } from './kit/index.ts';

const PARENT = { id: 'hw-1', userId: USER_ID, semesterId: SEMESTER_ID };
const at = (now: number) => ({ now: () => now });

function step(id: string, title: string, done = false): StepInput {
  return { id, title, done };
}

/** 样例学期加一条作业 hw-1。 */
async function withHomework(): Promise<Storage> {
  const storage = createStorage();
  await seedStorage(storage);
  await createEvent(
    storage,
    { userId: USER_ID, semesterId: SEMESTER_ID, type: 'homework', title: '课程论文', onDate: '2026-09-20' },
    { id: () => PARENT.id, now: () => NOW },
  );
  return storage;
}

async function liveSteps(storage: Storage, parentId = PARENT.id): Promise<EventRow[]> {
  return groupSteps(await storage.collection<EventRow>('events').getAll()).get(parentId) ?? [];
}

async function titles(storage: Storage, parentId = PARENT.id): Promise<string[]> {
  return (await liveSteps(storage, parentId)).map((row) => row.title);
}

test('步骤行：只认挂在父条目下的待办', () => {
  assert.equal(isStepRow(eventRow('a', 'todo', { parent_id: 'p' })), true);
  assert.equal(isStepRow(eventRow('b', 'todo')), false);
  assert.equal(isStepRow(eventRow('c', 'homework', { parent_id: 'p' })), false);
});

test('步骤归组：按父条目分开、按添加先后，已删除的不算', () => {
  const groups = groupSteps([
    eventRow('s-3', 'todo', { parent_id: 'p', created_at: 30 }),
    eventRow('s-b', 'todo', { parent_id: 'p', created_at: 10 }),
    eventRow('s-a', 'todo', { parent_id: 'p', created_at: 10 }),
    eventRow('s-gone', 'todo', { parent_id: 'p', created_at: 5, deleted_at: 6 }),
    eventRow('q-1', 'todo', { parent_id: 'q' }),
    eventRow('p', 'homework'),
  ]);
  assert.deepEqual([...groups.keys()].sort(), ['p', 'q']);
  assert.deepEqual(groups.get('p')?.map((row) => row.id), ['s-a', 's-b', 's-3']);
});

test('保存步骤：先后与输入一致，不受 id 大小影响；标题去空格，空标题忽略', async () => {
  const storage = await withHomework();
  await saveEventSteps(storage, PARENT, [step('z', ' 查资料 '), step('m', '   '), step('k', '写提纲', true), step('a', '写初稿')], at(NOW));
  const rows = await liveSteps(storage);
  assert.deepEqual(rows.map((row) => [row.id, row.title, row.done]), [['z', '查资料', 0], ['k', '写提纲', 1], ['a', '写初稿', 0]]);
  assert.ok(rows.every((row) => row.type === 'todo' && row.parent_id === PARENT.id && row.semester_id === SEMESTER_ID));
});

test('后加的步骤排在已有的后面，时钟回拨也一样', async () => {
  const storage = await withHomework();
  await saveEventSteps(storage, PARENT, [step('z', '一'), step('y', '二')], at(NOW));
  await saveEventSteps(storage, PARENT, [step('z', '一'), step('y', '二'), step('b', '三'), step('a', '四')], at(NOW - 60_000));
  assert.deepEqual(await titles(storage), ['一', '二', '三', '四']);
});

test('用同一批 id 重复保存：不多出一条，没改的行不重写', async () => {
  const storage = await withHomework();
  const steps = [step('s-1', '一'), step('s-2', '二', true)];
  await saveEventSteps(storage, PARENT, steps, at(NOW));
  const before = await liveSteps(storage);
  await saveEventSteps(storage, PARENT, steps, at(NOW + 1000));
  assert.deepEqual(await liveSteps(storage), before);
});

test('改名、勾选与删除：只动对应的行，别的条目的步骤不受影响', async () => {
  const storage = await withHomework();
  await createEvent(storage, { userId: USER_ID, semesterId: SEMESTER_ID, type: 'homework', title: '另一份' }, { id: () => 'hw-2', now: () => NOW });
  await saveEventSteps(storage, { ...PARENT, id: 'hw-2' }, [step('o-1', '别动')], at(NOW));
  await saveEventSteps(storage, PARENT, [step('s-1', '一'), step('s-2', '二'), step('s-3', '三')], at(NOW));
  await saveEventSteps(storage, PARENT, [step('s-1', '第一步'), step('s-3', '三', true)], at(NOW + 1000));
  assert.deepEqual((await liveSteps(storage)).map((row) => [row.id, row.title, row.done]), [['s-1', '第一步', 0], ['s-3', '三', 1]]);
  assert.deepEqual(await titles(storage, 'hw-2'), ['别动']);
  await saveEventSteps(storage, PARENT, [], at(NOW + 2000));
  assert.deepEqual(await titles(storage), []);
});

test('步骤不进学期快照的条目，按父条目单独给出', async () => {
  const storage = await withHomework();
  await saveEventSteps(storage, PARENT, [step('s-1', '查资料'), step('s-2', '写初稿')], at(NOW));
  const snapshot = await loadSemesterSnapshot(storage, SEMESTER_ID);
  assert.deepEqual(snapshot?.events.map((row) => row.id), [PARENT.id]);
  assert.deepEqual(snapshot?.steps.get(PARENT.id)?.map((row) => row.title), ['查资料', '写初稿']);
});

test('搜索与助手的日程列表不出现步骤', async () => {
  const storage = await withHomework();
  await saveEventSteps(storage, PARENT, [step('s-1', '论文查资料')], at(NOW));
  const hits = await searchAll(storage, SEMESTER_ID, '论文');
  assert.deepEqual(hits.filter((hit) => hit.kind === 'event').map((hit) => hit.title), ['课程论文']);
  const list = findAction(AI_QUERY_ACTIONS, 'list_events');
  assert.ok(list !== undefined);
  const context = { storage, userId: USER_ID, now: () => NOW, timeZone: 'Asia/Shanghai' };
  const result = (await list.run(await list.parse({ includeDone: true }, context), context)) as { total: number; items: Array<{ id: string }> };
  assert.equal(result.total, 1);
  assert.deepEqual(result.items.map((item) => item.id), [PARENT.id]);
});

test('删除作业时步骤一起删除', async () => {
  const storage = await withHomework();
  await saveEventSteps(storage, PARENT, [step('s-1', '一'), step('s-2', '二')], at(NOW));
  await deleteEvent(storage, PARENT.id, at(NOW + 1000));
  const rows = await storage.collection<EventRow>('events').getAll();
  assert.equal(rows.length, 3);
  assert.ok(rows.every((row) => row.deleted_at !== null));
});

test('删除学期：步骤一起删除，但不计入条目数', async () => {
  const storage = await withHomework();
  await saveEventSteps(storage, PARENT, [step('s-1', '一'), step('s-2', '二')], at(NOW));
  const counts = await deleteSemesterDeep(storage, SEMESTER_ID, at(NOW + 1000));
  assert.equal(counts.events, 1);
  assert.deepEqual(await titles(storage), []);
});

test('备份导出再导入后步骤、完成状态与先后都保留', async () => {
  const storage = await withHomework();
  await saveEventSteps(storage, PARENT, [step('z', '一', true), step('a', '二')], at(NOW));
  const payload = await exportBackup(storage);
  // 步骤排在作业前面也要能导入
  payload.stores.events = [...(payload.stores.events ?? [])].reverse();
  const target = createStorage();
  const result = await importBackup(target, payload);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual((await liveSteps(target)).map((row) => [row.id, row.title, row.done]), [['z', '一', 1], ['a', '二', 0]]);
});
