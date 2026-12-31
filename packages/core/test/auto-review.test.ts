import test from 'node:test';
import assert from 'node:assert/strict';
import { autoReviewId, isMovableReview, manualReviewId, reviewRefOf } from '../src/auto-review.ts';
import { createEvents, deleteEvents, restoreRemoved, updateEvent, uuidv7, type CreateEventInput, type RemovedRow } from '../src/mutations.ts';
import type { Storage } from '../src/storage.ts';
import type { EventRow } from '../src/types.ts';
import { validatedStorage } from '../src/validation.ts';
import { NOW, SEMESTER_ID, USER_ID, createStorage, eventRow, seedStorage, trackWrites } from './kit/index.ts';

const HOUR = 3_600_000;
const EXAM_ID = 'exam_1';
const at = (now: number) => ({ now: () => now });

/** 自动排的第 index 次复习，默认一小时后开始、没动过。 */
function review(index: number, overrides: Partial<EventRow> = {}): EventRow {
  return eventRow(autoReviewId(EXAM_ID, index), 'temp', { start_at: NOW + HOUR, end_at: NOW + 2 * HOUR, ...overrides });
}

async function withEvents(...rows: EventRow[]): Promise<Storage> {
  const storage = createStorage();
  await seedStorage(storage);
  await storage.collection<EventRow>('events').putMany(rows);
  return storage;
}

async function liveIds(storage: Storage): Promise<string[]> {
  const rows = await storage.collection<EventRow>('events').getAll();
  return rows.filter((row) => row.deleted_at === null).map((row) => row.id).sort();
}

function input(title: string): CreateEventInput {
  return { userId: USER_ID, semesterId: SEMESTER_ID, type: 'temp', title };
}

test('复习 id：能认出是哪场考试、是不是自动排的', () => {
  const uuid = uuidv7(NOW);
  for (const examId of ['e1', 'exam_1', 'exam_1_2', uuid]) {
    assert.deepEqual(reviewRefOf(autoReviewId(examId, 1)), { examId, auto: true }, examId);
    assert.deepEqual(reviewRefOf(autoReviewId(examId, 12)), { examId, auto: true }, examId);
    assert.deepEqual(reviewRefOf(manualReviewId(examId, uuid)), { examId, auto: false }, examId);
  }
  assert.equal(autoReviewId(uuid, 1), autoReviewId(uuid, 1), '同一场考试的 id 固定');
  for (const id of [uuid, 'e1', 'review', 'review_e1', 'review_e1_', 'review__1', 'xreview_e1_1', 'review_e1_a']) {
    assert.equal(reviewRefOf(id), null, id);
  }
});

test('只有没动过、没开始的自动复习可以由程序改', () => {
  assert.equal(isMovableReview(review(1), NOW), true);
  assert.equal(isMovableReview(review(1, { updated_at: NOW + 1 }), NOW), false, '改过');
  assert.equal(isMovableReview(review(1, { done: 1 }), NOW), false, '已完成');
  assert.equal(isMovableReview(review(1, { deleted_at: NOW }), NOW), false, '已删除');
  assert.equal(isMovableReview(review(1, { start_at: null }), NOW), false, '没有开始时间');
  assert.equal(isMovableReview(review(1), NOW + HOUR), false, '到点即算开始');
  assert.equal(isMovableReview(review(1, { id: manualReviewId(EXAM_ID, 'x') }), NOW), false, '手动写入');
  assert.equal(isMovableReview(review(1, { id: 'plain' }), NOW), false, '普通日程');
});

test('批量新建：一次写入，可指定 id，没给的自动生成', async () => {
  const { storage, writes } = trackWrites(await withEvents());
  const rows = await createEvents(storage, [{ ...input('甲'), id: autoReviewId(EXAM_ID, 1) }, input('乙')], at(NOW));
  assert.deepEqual(writes, [{ store: 'events', rows: 2 }]);
  assert.equal(rows[0]?.['id'], autoReviewId(EXAM_ID, 1));
  assert.match(String(rows[1]?.['id']), /^[0-9a-f-]{36}$/);
  const stored = await storage.collection<EventRow>('events').getAll();
  assert.deepEqual(stored.map((row) => [row.title, row.created_at, row.updated_at]).sort(), [['乙', NOW, NOW], ['甲', NOW, NOW]]);
});

test('批量新建：任一条不过时一条都不写，空列表不写库', async () => {
  for (const wrap of [(inner: Storage) => inner, validatedStorage]) {
    const storage = wrap(await withEvents());
    await assert.rejects(createEvents(storage, [input('甲'), { ...input('乙'), type: 'nope' as never }]));
    assert.deepEqual(await liveIds(storage), []);
  }
  const { storage, writes } = trackWrites(await withEvents());
  assert.deepEqual(await createEvents(storage, []), []);
  assert.deepEqual(writes, []);
});

test('删除考试：没动过的自动复习一起删，其余留下', async () => {
  const manual = manualReviewId(EXAM_ID, 'x');
  const storage = await withEvents(
    eventRow(EXAM_ID, 'exam'),
    eventRow('other', 'exam'),
    review(1),
    review(2, { updated_at: NOW + 1 }),
    review(3, { done: 1 }),
    review(4, { start_at: NOW - HOUR, end_at: NOW }),
    review(5, { id: manual }),
    review(6, { id: autoReviewId('other', 1) }),
  );
  await deleteEvents(storage, [EXAM_ID], at(NOW));
  assert.deepEqual(
    await liveIds(storage),
    ['other', autoReviewId(EXAM_ID, 2), autoReviewId(EXAM_ID, 3), autoReviewId(EXAM_ID, 4), manual, autoReviewId('other', 1)].sort(),
  );
});

test('撤销删除考试：连带删掉的复习一起恢复', async () => {
  const storage = await withEvents(eventRow(EXAM_ID, 'exam'), review(1), review(2));
  const removed: RemovedRow[] = [];
  await deleteEvents(storage, [EXAM_ID], { ...at(NOW), removed });
  assert.deepEqual(await liveIds(storage), []);
  assert.equal(removed.length, 3);
  assert.equal(await restoreRemoved(storage, removed), 3);
  assert.deepEqual(await liveIds(storage), [EXAM_ID, autoReviewId(EXAM_ID, 1), autoReviewId(EXAM_ID, 2)].sort());
});

test('删一条复习不影响考试与其他复习；考试改名或完成时复习不变', async () => {
  const storage = await withEvents(eventRow(EXAM_ID, 'exam'), review(1), review(2));
  await deleteEvents(storage, [autoReviewId(EXAM_ID, 1)], at(NOW));
  await updateEvent(storage, EXAM_ID, { done: 1, title: '改名' }, at(NOW + 1));
  assert.deepEqual(await liveIds(storage), [EXAM_ID, autoReviewId(EXAM_ID, 2)].sort());
  assert.equal(isMovableReview((await storage.collection<EventRow>('events').get(autoReviewId(EXAM_ID, 2))) as EventRow, NOW), true);
});
