import test from 'node:test';
import assert from 'node:assert/strict';
import type { SqlDriver, SqlValue } from '../src/db.ts';
import { sqliteStorage } from '../src/sqlite-storage.ts';
import type { Storage } from '../src/storage.ts';
import type { CourseRow } from '../src/types.ts';
import { courseRow, createSqlite, semesterRow, userRow } from './kit/index.ts';

interface Statement {
  sql: string;
  params: readonly SqlValue[];
}

/** 记下 `all` 与 `run` 执行的语句。 */
async function open(): Promise<{ storage: Storage; statements: Statement[] }> {
  const db = await createSqlite();
  const statements: Statement[] = [];
  const driver: SqlDriver = {
    exec: (sql) => db.exec(sql),
    get: (sql, params) => db.get(sql, params),
    all: (sql, params = []) => {
      statements.push({ sql, params });
      return db.all(sql, params);
    },
    run: (sql, params = []) => {
      statements.push({ sql, params });
      return db.run(sql, params);
    },
    close: () => db.close(),
  };
  const storage = sqliteStorage(driver);
  await storage.collection('users').put(userRow());
  await storage.collection('semesters').put(semesterRow());
  statements.length = 0;
  return { storage, statements };
}

test('putMany 把整批合成一条语句，空数组不写', async () => {
  const { storage, statements } = await open();
  const courses = storage.collection<CourseRow>('courses');
  await courses.putMany([]);
  assert.equal(statements.length, 0);

  const rows = Array.from({ length: 10 }, (_, index) => courseRow(`c-${index}`, `课程${index}`, { credits: index }));
  await courses.putMany(rows);
  assert.equal(statements.length, 1);
  assert.deepEqual((await courses.getAll()).map((row) => ({ ...row })), rows);
});

test('putMany 按参数上限分批，每条不超过 999 个', async () => {
  const { storage, statements } = await open();
  const courses = storage.collection<CourseRow>('courses');
  const columns = Object.keys(courseRow('c', '课程')).length;
  const perStatement = Math.floor(999 / columns);
  const rows = Array.from({ length: perStatement * 2 + 1 }, (_, index) => courseRow(`c-${index}`, `课程${index}`));
  await courses.putMany(rows);
  assert.deepEqual(
    statements.map((item) => item.params.length),
    [perStatement * columns, perStatement * columns, columns],
  );
  assert.deepEqual((await courses.getAll()).map((row) => row.name), rows.map((row) => row.name));
});

test('putMany 列不同的行分开写，没给的列保持原值', async () => {
  const { storage, statements } = await open();
  const courses = storage.collection<Partial<CourseRow>>('courses');
  await courses.put(courseRow('c-1', '高等数学', { teacher: '张老师' }));
  statements.length = 0;

  const { teacher: _teacher, ...withoutTeacher } = courseRow('c-1', '高等数学（改）');
  await courses.putMany([withoutTeacher, courseRow('c-2', '大学物理', { teacher: '李老师' }), courseRow('c-3', '大学英语')]);
  assert.equal(statements.length, 2);
  const saved = await courses.getAll();
  assert.deepEqual(
    saved.map((row) => [row.name, row.teacher]),
    [['高等数学（改）', '张老师'], ['大学物理', '李老师'], ['大学英语', null]],
  );
});

test('putMany 同一批里重复的 id 以后者为准', async () => {
  const { storage } = await open();
  const courses = storage.collection<CourseRow>('courses');
  await courses.putMany([courseRow('c-1', '旧名'), courseRow('c-2', '大学物理'), courseRow('c-1', '新名')]);
  assert.deepEqual((await courses.getAll()).map((row) => row.name), ['新名', '大学物理']);
});

test('readMetaMany 一条语句读完，与逐个读取一致', async () => {
  const { storage, statements } = await open();
  await storage.writeMeta('a', '1');
  await storage.writeMeta('b', '');
  statements.length = 0;

  const keys = ['b', 'missing', 'a', 'b'];
  const values = await storage.readMetaMany?.(keys);
  assert.equal(statements.length, 1);
  assert.deepEqual(values, ['', undefined, '1', '']);
  assert.deepEqual(values, await Promise.all(keys.map((key) => storage.readMeta(key))));
});

test('readMetaMany 键很多时分批，空列表不查库', async () => {
  const { storage, statements } = await open();
  await storage.writeMeta('k-0', '头');
  await storage.writeMeta('k-999', '尾');
  statements.length = 0;

  assert.deepEqual(await storage.readMetaMany?.([]), []);
  assert.equal(statements.length, 0);
  const values = await storage.readMetaMany?.(Array.from({ length: 1000 }, (_, index) => `k-${index}`));
  assert.deepEqual(statements.map((item) => item.params.length), [999, 1]);
  assert.equal(values?.length, 1000);
  assert.deepEqual([values?.[0], values?.[1], values?.[999]], ['头', undefined, '尾']);
});
