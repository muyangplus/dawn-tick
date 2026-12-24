import test from 'node:test';
import assert from 'node:assert/strict';
import { exportBackup, importBackup, type BackupPayload } from '../src/backup.ts';
import {
  createEvent,
  createReschedule,
  deleteCourse,
  deleteEvent,
  deleteReminder,
  deleteSchedule,
  restoreRemoved,
  saveEventSteps,
  setReminders,
  type RemovedRow,
} from '../src/mutations.ts';
import type { Storage, StoreName } from '../src/storage.ts';
import type { ReminderTargetType } from '../src/types.ts';
import { ValidationError, validatedStorage } from '../src/validation.ts';
import { NOW, SEMESTER_ID, USER_ID, createStorage, scheduleRow, seedStorage, weekRange } from './kit/index.ts';

type Row = Record<string, unknown>;

const STORES = ['courses', 'course_schedules', 'events', 'reminders'] as const satisfies readonly StoreName[];
const DELETE_AT = NOW + 1000;
const UNDO_AT = NOW + 2000;
const HOLIDAY = '2026-10-01';

const at = (now: number) => ({ now: () => now });
const withId = (id: string) => ({ id: () => id, now: () => NOW });

/** 各表全部行（含已删除），键为「表/id」。 */
async function dump(storage: Storage): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  for (const store of STORES) {
    for (const row of await storage.collection<Row>(store).getAll()) out.set(`${store}/${String(row['id'])}`, { ...row });
  }
  return out;
}

/** 去掉每次写入都会变的记账列，按键排序后比较。 */
function content(rows: Map<string, Row>): Array<[string, Row]> {
  return [...rows]
    .map(([key, row]): [string, Row] => {
      const { updated_at: _updatedAt, rev: _rev, dirty: _dirty, ...rest } = row;
      return [key, rest];
    })
    .sort(([left], [right]) => (left < right ? -1 : 1));
}

function keysOf(removed: readonly RemovedRow[]): string[] {
  return removed.map((row) => `${row.store}/${row.id}`).sort();
}

async function isDeleted(storage: Storage, store: StoreName, id: string): Promise<boolean> {
  const row = await storage.collection<Row>(store).get(id);
  assert.ok(row, `${store}/${id} 应当还在库里`);
  return row['deleted_at'] !== null;
}

async function remind(storage: Storage, targetType: ReminderTargetType, targetId: string, advances: number[]): Promise<void> {
  let next = 0;
  await setReminders(
    storage,
    { userId: USER_ID, targetType, targetId, advances },
    { now: () => NOW, id: () => `r-${targetId}-${(next += 1)}` },
  );
}

/** 样例学期：c-1 有两条排课、三种提醒、一条调课及其两层子孙。 */
async function seeded(): Promise<Storage> {
  const storage = createStorage();
  await seedStorage(storage);
  await storage
    .collection('course_schedules')
    .put(scheduleRow('s-1b', 'c-1', weekRange(1, 8), { day_of_week: 4, room: '教三-202' }));
  await remind(storage, 'course', 'c-1', [10, 30]);
  await remind(storage, 'schedule', 's-1', [5]);
  await createReschedule(
    storage,
    {
      userId: USER_ID,
      semesterId: SEMESTER_ID,
      refScheduleId: 's-1',
      onDate: '2026-09-14',
      action: 'move',
      newDate: '2026-09-15',
      newPeriodStart: 3,
      newPeriodEnd: 4,
    },
    withId('move-1'),
  );
  const base = { userId: USER_ID, semesterId: SEMESTER_ID, type: 'todo' } as const;
  await createEvent(storage, { ...base, title: '通知同学', parentId: 'move-1' }, withId('child-1'));
  await createEvent(storage, { ...base, title: '确认教室', parentId: 'child-1' }, withId('grandchild-1'));
  await remind(storage, 'event', 'grandchild-1', [15]);
  return storage;
}

/** c-1 整棵删除时涉及的全部行。 */
const COURSE_ROWS = [
  'course_schedules/s-1',
  'course_schedules/s-1b',
  'courses/c-1',
  'events/child-1',
  'events/grandchild-1',
  'events/move-1',
  'reminders/r-c-1-1',
  'reminders/r-c-1-2',
  'reminders/r-grandchild-1-1',
  'reminders/r-s-1-1',
];

async function addHoliday(storage: Storage, id: string, title: string): Promise<void> {
  await createEvent(
    storage,
    { userId: USER_ID, semesterId: SEMESTER_ID, type: 'holiday', title, onDate: HOLIDAY, source: 'manual' },
    withId(id),
  );
}

for (const [name, wrap] of [
  ['普通存储', (storage: Storage) => storage],
  ['带校验的存储', validatedStorage],
] as const) {
  test(`撤销删除课程：排课、提醒、调课与子孙条目一并恢复（${name}）`, async () => {
    const storage = wrap(await seeded());
    const before = await dump(storage);
    const removed: RemovedRow[] = [];
    await deleteCourse(storage, 'c-1', { ...at(DELETE_AT), removed });
    assert.deepEqual(keysOf(removed), COURSE_ROWS);
    for (const row of removed) assert.ok(await isDeleted(storage, row.store, row.id));

    assert.equal(await restoreRemoved(storage, removed, at(UNDO_AT)), COURSE_ROWS.length);
    const after = await dump(storage);
    assert.deepEqual(content(after), content(before));
    for (const [key, row] of after) {
      if (COURSE_ROWS.includes(key)) {
        assert.equal(row['updated_at'], UNDO_AT, key);
        assert.equal(row['rev'], Number(before.get(key)?.['rev']) + 2, `${key} 删除与恢复各记一次`);
        assert.equal(row['dirty'], 1, key);
      } else {
        assert.deepEqual(row, before.get(key), `${key} 与这次删除无关，不改动`);
      }
    }
  });
}

test('撤销只恢复这一次删掉的行，更早删除的保持删除', async () => {
  const storage = await seeded();
  await deleteSchedule(storage, 's-1b', at(NOW + 100));
  await deleteReminder(storage, 'r-c-1-1', at(NOW + 200));
  await deleteEvent(storage, 'child-1', at(NOW + 300));
  const before = await dump(storage);

  const removed: RemovedRow[] = [];
  await deleteCourse(storage, 'c-1', { ...at(DELETE_AT), removed });
  assert.deepEqual(keysOf(removed), [
    'course_schedules/s-1',
    'courses/c-1',
    'events/move-1',
    'reminders/r-c-1-2',
    'reminders/r-s-1-1',
  ]);
  assert.equal(await restoreRemoved(storage, removed, at(UNDO_AT)), 5);
  assert.deepEqual(content(await dump(storage)), content(before));
  assert.ok(await isDeleted(storage, 'course_schedules', 's-1b'));
  assert.ok(await isDeleted(storage, 'reminders', 'r-c-1-1'));
  assert.ok(await isDeleted(storage, 'events', 'grandchild-1'));
});

test('重复删除同一门课：第二次没有删掉任何行，撤销清单为空', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  await deleteCourse(storage, 'c-1', at(DELETE_AT));
  const before = await dump(storage);
  const removed: RemovedRow[] = [];
  await deleteCourse(storage, 'c-1', { ...at(UNDO_AT), removed });
  assert.deepEqual(removed, []);
  assert.deepEqual(await dump(storage), before, '已删除的行不再改写');
});

test('撤销删除作业：步骤与各次提醒一并恢复', async () => {
  const storage = await seeded();
  await createEvent(
    storage,
    { userId: USER_ID, semesterId: SEMESTER_ID, type: 'homework', title: '课程论文', onDate: '2026-09-20' },
    withId('hw-1'),
  );
  await saveEventSteps(
    storage,
    { id: 'hw-1', userId: USER_ID, semesterId: SEMESTER_ID },
    [
      { id: 'step-1', title: '找资料', done: true },
      { id: 'step-2', title: '写初稿', done: false },
    ],
    at(NOW),
  );
  await remind(storage, 'event', 'hw-1', [60, 1440]);
  const before = await dump(storage);

  const removed: RemovedRow[] = [];
  await deleteEvent(storage, 'hw-1', { ...at(DELETE_AT), removed });
  assert.deepEqual(keysOf(removed), [
    'events/hw-1',
    'events/step-1',
    'events/step-2',
    'reminders/r-hw-1-1',
    'reminders/r-hw-1-2',
  ]);
  assert.equal(await restoreRemoved(storage, removed, at(UNDO_AT)), 5);
  assert.deepEqual(content(await dump(storage)), content(before));
});

test('已经恢复或被彻底清掉的行跳过', async () => {
  const storage = await seeded();
  const removed: RemovedRow[] = [];
  await deleteCourse(storage, 'c-1', { ...at(DELETE_AT), removed });
  await storage.collection('reminders').delete('r-c-1-1');
  const early = removed.filter((row) => row.id === 'c-1');
  assert.equal(await restoreRemoved(storage, early, at(UNDO_AT)), 1);
  const course = await storage.collection<Row>('courses').get('c-1');

  assert.equal(await restoreRemoved(storage, removed, at(UNDO_AT + 1000)), COURSE_ROWS.length - 2);
  assert.deepEqual(await storage.collection<Row>('courses').get('c-1'), course, '已恢复的行不再改写');
  assert.equal(await storage.collection<Row>('reminders').get('r-c-1-1'), undefined, '清掉的行不会重建');

  const settled = await dump(storage);
  assert.equal(await restoreRemoved(storage, removed, at(UNDO_AT + 2000)), 0);
  assert.equal(await restoreRemoved(storage, [], at(UNDO_AT + 2000)), 0);
  assert.deepEqual(await dump(storage), settled);
});

for (const [name, undoAt] of [
  ['时钟正常前进', UNDO_AT],
  ['时钟与删除时相同', DELETE_AT],
  ['时钟被调回过去', NOW - 5000],
] as const) {
  test(`对方已收到删除时，合并以恢复为准（${name}）`, async () => {
    const local = await seeded();
    const remote = createStorage();
    const sync = async (): Promise<BackupPayload> => {
      const payload = await exportBackup(local);
      await importBackup(remote, payload, { mode: 'merge', now: UNDO_AT });
      return payload;
    };
    await sync();
    const before = content(await dump(remote));
    const removed: RemovedRow[] = [];
    await deleteCourse(local, 'c-1', { ...at(DELETE_AT), removed });
    const deletion = await sync();
    for (const row of removed) assert.ok(await isDeleted(remote, row.store, row.id), `对方应先收到删除：${row.id}`);

    await restoreRemoved(local, removed, at(undoAt));
    await sync();
    assert.deepEqual(content(await dump(remote)), before);
    for (const row of removed) assert.equal(await isDeleted(remote, row.store, row.id), false, row.id);

    // 迟到的删除包不能把恢复的内容再删掉
    await importBackup(local, deletion, { mode: 'merge', now: UNDO_AT });
    for (const row of removed) assert.equal(await isDeleted(local, row.store, row.id), false, row.id);
  });
}

test('撤销删除放假：当天没有新的判定时恢复', async () => {
  const storage = await seeded();
  await addHoliday(storage, 'day-1', '国庆');
  const before = await dump(storage);
  const removed: RemovedRow[] = [];
  await deleteEvent(storage, 'day-1', { ...at(DELETE_AT), removed });
  assert.equal(await restoreRemoved(storage, removed, at(UNDO_AT)), 1);
  assert.deepEqual(content(await dump(storage)), content(before));
});

for (const [name, wrap] of [
  ['普通存储', (storage: Storage) => storage],
  ['带校验的存储', validatedStorage],
] as const) {
  test(`撤销删除放假：当天又设了放假时拒绝，原记录保持删除（${name}）`, async () => {
    const storage = wrap(await seeded());
    await addHoliday(storage, 'day-1', '国庆');
    const removed: RemovedRow[] = [];
    await deleteEvent(storage, 'day-1', { ...at(DELETE_AT), removed });
    await addHoliday(storage, 'day-2', '校庆');
    const before = await dump(storage);

    await assert.rejects(restoreRemoved(storage, removed, at(UNDO_AT)), (error: unknown) => {
      assert.ok(error instanceof ValidationError);
      assert.deepEqual(error.violations.map((item) => item.rule), ['ux_events_day_kind']);
      return true;
    });
    assert.deepEqual(await dump(storage), before);
  });
}
