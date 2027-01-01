import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  MemoryStorage,
  createEvent,
  createSemester,
  deleteEvent,
  maskToWeeks,
  setEventSkipped,
  validatedStorage,
  weeksToMask,
  type EventRow,
  type Storage,
} from '@dawn-tick/core';
import type { WidgetRefreshPlugin, WidgetTodoMark } from '../src/lib/plugins.ts';
import { connectWidgetTodos, drainWidgetTodos } from '../src/lib/widget-todos.ts';
import { clearLogs, logEntries } from '../src/log.ts';

/** 假插件：pending 模拟原生侧存着的勾选，取后仍保留，clearTodos 才去掉。 */
function fakePlugin(pending: WidgetTodoMark[] = []) {
  const listeners = new Set<() => void>();
  const state = {
    pending: [...pending],
    reads: 0,
    cleared: [] as WidgetTodoMark[][],
    removes: 0,
    /** 每次取之前执行，用来卡住或抛错 */
    beforeRead: async (): Promise<void> => undefined,
    beforeClear: async (): Promise<void> => undefined,
  };
  const plugin: WidgetRefreshPlugin = {
    refresh: async () => undefined,
    async pendingTodos() {
      state.reads += 1;
      await state.beforeRead();
      return { todos: [...state.pending] };
    },
    async clearTodos({ todos }) {
      await state.beforeClear();
      state.cleared.push([...todos]);
      state.pending = state.pending.filter((mark) => !todos.some((item) => item.id === mark.id && item.date === mark.date));
    },
    async addListener(name, listener) {
      assert.equal(name, 'todoMarked');
      listeners.add(listener);
      return {
        remove: async () => {
          state.removes += 1;
          listeners.delete(listener);
        },
      };
    },
  };
  /** 在小组件里勾选：先存下来，再发事件。 */
  const mark = (id: string, date = ''): void => {
    state.pending.push({ id, date });
    for (const listener of [...listeners]) listener();
  };
  return { plugin, state, listeners, mark };
}

/** 让已排队的微任务与回调都跑完。 */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const memory = (): Storage => validatedStorage(new MemoryStorage());

async function addTodo(storage: Storage, title = '买书'): Promise<string> {
  return String((await createEvent(storage, { userId: 'u1', type: 'todo', title }))['id']);
}

/** 每周四的作业，第 4-6 周；第 4 周周四是 2026-10-01。 */
async function addWeekly(storage: Storage): Promise<string> {
  const semester = await createSemester(storage, {
    userId: 'u1',
    name: '测试学期',
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: 'Asia/Shanghai',
  });
  const row = await createEvent(storage, {
    userId: 'u1',
    type: 'homework',
    title: '周报',
    semesterId: String(semester['id']),
    onDate: '2026-10-01',
    dueAt: Date.parse('2026-10-01T20:00:00+08:00'),
    weeksMask: weeksToMask([4, 5, 6]),
    asDayOfWeek: 4,
  });
  return String(row['id']);
}

/** 每天重复的日程，2026-10-01 至 10-04，跳过 10-03。 */
async function addDaily(storage: Storage): Promise<string> {
  const row = await createEvent(storage, {
    userId: 'u1',
    type: 'todo',
    title: '晨读',
    onDate: '2026-10-01',
    startAt: Date.parse('2026-10-01T07:30:00+08:00'),
    repeatFreq: 'day',
    repeatUntil: '2026-10-04',
  });
  const id = String(row['id']);
  await setEventSkipped(storage, id, '2026-10-03', true);
  return id;
}

async function rowOf(storage: Storage, id: string): Promise<EventRow> {
  const row = await storage.collection<EventRow>('events').get(id);
  assert.ok(row, `条目不存在：${id}`);
  return row;
}

const doneOf = async (storage: Storage, id: string): Promise<number> => (await rowOf(storage, id)).done;

/** 读 events 单条时先执行 `before`，其余原样转给 `storage`。 */
function interceptGet(storage: Storage, before: (id: string) => void): Storage {
  const wrap = <T extends object>(target: T, name: string, replace: (...args: never[]) => unknown): T =>
    new Proxy(target, {
      get(source, key) {
        if (key === name) return replace;
        const value = Reflect.get(source, key, source) as unknown;
        return typeof value === 'function' ? value.bind(source) : value;
      },
    });
  return wrap(storage, 'collection', (name: never) => {
    const rows = storage.collection<EventRow>(name);
    if (name !== 'events') return rows;
    return wrap(rows, 'get', async (id: never) => {
      before(id);
      return rows.get(id);
    });
  });
}

const warnings = (message: string): string[] =>
  logEntries()
    .filter((entry) => entry.level === 'warn' && entry.message === message)
    .map((entry) => String(entry.detail?.message));

/** 换上可控的 document，用例结束后还原。 */
function fakeDocument(t: TestContext) {
  const target = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: target, configurable: true, writable: true });
  t.after(() => {
    if (before === undefined) delete (globalThis as Record<string, unknown>)['document'];
    else Object.defineProperty(globalThis, 'document', before);
  });
  return (state: 'visible' | 'hidden'): void => {
    target.visibilityState = state;
    target.dispatchEvent(new Event('visibilitychange'));
  };
}

/* ---------- drainWidgetTodos ---------- */

test('没有勾选时不清也不写', async () => {
  const fake = fakePlugin();
  assert.equal(await drainWidgetTodos(memory(), fake.plugin), 0);
  assert.deepEqual(fake.state.cleared, []);
  // 旧版原生侧可能不带 todos
  assert.equal(await drainWidgetTodos(memory(), { ...fake.plugin, pendingTodos: async () => ({}) }), 0);
  assert.deepEqual(fake.state.cleared, []);
});

test('先写库再清，返回处理的条数', async () => {
  const storage = memory();
  const ids = [await addTodo(storage), await addTodo(storage)];
  const marks = ids.map((id) => ({ id, date: '' }));
  const fake = fakePlugin(marks);
  let doneAtClear: number[] = [];
  fake.state.beforeClear = async () => {
    doneAtClear = await Promise.all(ids.map((id) => doneOf(storage, id)));
  };
  assert.equal(await drainWidgetTodos(storage, fake.plugin), 2);
  assert.deepEqual(doneAtClear, [1, 1]);
  assert.deepEqual(fake.state.cleared, [marks]);
  assert.deepEqual(fake.state.pending, []);
});

test('清掉失败时勾选保留，重来一次结果相同', async () => {
  const storage = memory();
  const id = await addTodo(storage);
  const fake = fakePlugin([{ id, date: '' }]);
  fake.state.beforeClear = async () => {
    throw new Error('原生调用失败');
  };
  await assert.rejects(drainWidgetTodos(storage, fake.plugin), /原生调用失败/);
  assert.equal(await doneOf(storage, id), 1);
  assert.equal(fake.state.pending.length, 1);
  fake.state.beforeClear = async () => undefined;
  assert.equal(await drainWidgetTodos(storage, fake.plugin), 1);
  assert.equal(await doneOf(storage, id), 1);
  assert.deepEqual(fake.state.pending, []);
});

test('有日期的单次条目整条完成', async () => {
  const storage = memory();
  const row = await createEvent(storage, { userId: 'u1', type: 'todo', title: '报名', onDate: '2026-10-08' });
  const id = String(row['id']);
  await drainWidgetTodos(storage, fakePlugin([{ id, date: '2026-10-08' }]).plugin);
  assert.equal(await doneOf(storage, id), 1);
});

test('重复作业只完成勾选的那一周，全部勾完才算整条完成', async () => {
  const storage = memory();
  const id = await addWeekly(storage);
  await drainWidgetTodos(storage, fakePlugin([{ id, date: '2026-10-08' }]).plugin);
  let row = await rowOf(storage, id);
  assert.deepEqual([row.done, maskToWeeks(row.done_mask ?? 0, 20)], [0, [5]]);

  // 同一条的两周在同一批里
  await drainWidgetTodos(storage, fakePlugin([{ id, date: '2026-10-01' }, { id, date: '2026-10-15' }]).plugin);
  row = await rowOf(storage, id);
  assert.deepEqual([row.done, maskToWeeks(row.done_mask ?? 0, 20)], [1, [4, 5, 6]]);
});

test('按日期重复的日程只完成勾选的那几天，其余日期全部勾完才算整条完成', async () => {
  const storage = memory();
  const id = await addDaily(storage);
  await drainWidgetTodos(storage, fakePlugin([{ id, date: '2026-10-02' }]).plugin);
  let row = await rowOf(storage, id);
  assert.deepEqual([row.done, row.done_dates, row.skip_dates], [0, '2026-10-02', '2026-10-03']);

  // 重复勾选同一天结果不变；同一条的两天在同一批里
  const marks = ['2026-10-02', '2026-10-04', '2026-10-01'].map((date) => ({ id, date }));
  assert.equal(await drainWidgetTodos(storage, fakePlugin(marks).plugin), 3);
  row = await rowOf(storage, id);
  assert.deepEqual([row.done, row.done_dates], [1, '2026-10-01,2026-10-02,2026-10-04']);
});

test('按日期重复的日程：已跳过、不在重复内或没带日期的勾选丢弃，有效的照常写入', async () => {
  await clearLogs();
  const storage = memory();
  const id = await addDaily(storage);
  const marks = ['2026-10-03', '2026-09-30', '2026-10-05', '', '2026-10-04'].map((date) => ({ id, date }));
  const fake = fakePlugin(marks);
  assert.equal(await drainWidgetTodos(storage, fake.plugin), marks.length);
  const row = await rowOf(storage, id);
  assert.deepEqual([row.done, row.done_dates, row.skip_dates], [0, '2026-10-04', '2026-10-03']);
  assert.deepEqual(fake.state.cleared, [marks]);
  assert.deepEqual(fake.state.pending, []);
  assert.equal(warnings('小组件勾选对不上条目，已丢弃').length, 4);
});

test('条目已删、不存在或日期不对时丢弃，其余照常写入并一起清掉', async () => {
  await clearLogs();
  const storage = memory();
  const deleted = await addTodo(storage);
  await deleteEvent(storage, deleted);
  const weekly = await addWeekly(storage);
  const kept = await addTodo(storage);
  const marks = [
    { id: deleted, date: '' },
    { id: 'missing', date: '' },
    { id: weekly, date: '2026-11-05' },
    { id: weekly, date: '' },
    { id: kept, date: '' },
  ];
  const fake = fakePlugin(marks);
  assert.equal(await drainWidgetTodos(storage, fake.plugin), marks.length);
  assert.equal(await doneOf(storage, kept), 1);
  const row = await rowOf(storage, weekly);
  assert.deepEqual([row.done, row.done_mask], [0, 0]);
  assert.deepEqual(fake.state.cleared, [marks]);
  assert.equal(warnings('小组件勾选对不上条目，已丢弃').length, 4);
});

test('读库抛错的那条留着，其余写入并清掉；下次重来', async () => {
  const storage = memory();
  const first = await addTodo(storage);
  const second = await addTodo(storage);
  const fake = fakePlugin([{ id: first, date: '' }, { id: second, date: '' }]);
  const broken = interceptGet(storage, (id) => {
    if (id === first) throw new Error('数据库无法打开');
  });
  assert.equal(await drainWidgetTodos(broken, fake.plugin), 1);
  assert.deepEqual(fake.state.pending, [{ id: first, date: '' }]);
  assert.deepEqual([await doneOf(storage, first), await doneOf(storage, second)], [0, 1]);

  assert.equal(await drainWidgetTodos(storage, fake.plugin), 1);
  assert.equal(await doneOf(storage, first), 1);
  assert.deepEqual(fake.state.pending, []);
});

test('写库抛错时不清，勾选留到下次', async () => {
  const storage = memory();
  const id = await addTodo(storage);
  const fake = fakePlugin([{ id, date: '' }]);
  const locked = new Proxy(storage, {
    get(target, key) {
      if (key !== 'collection') return Reflect.get(target, key, target);
      return (name: Parameters<Storage['collection']>[0]) => {
        const rows = target.collection<EventRow>(name);
        return new Proxy(rows, {
          get(inner, method) {
            if (method === 'put') return async () => Promise.reject(new Error('SQLITE_BUSY'));
            const value: unknown = Reflect.get(inner, method, inner);
            return typeof value === 'function' ? value.bind(inner) : value;
          },
        });
      };
    },
  });
  assert.equal(await drainWidgetTodos(locked, fake.plugin), 0);
  assert.deepEqual([fake.state.cleared.length, fake.state.pending.length], [0, 1]);
  assert.equal(await doneOf(storage, id), 0);
  assert.equal(await drainWidgetTodos(storage, fake.plugin), 1);
  assert.equal(await doneOf(storage, id), 1);
});

/* ---------- connectWidgetTodos ---------- */

/** 接上并等首次取完。 */
async function connected(storage: Storage, fake: ReturnType<typeof fakePlugin>) {
  const applied = { count: 0 };
  const stop = connectWidgetTodos(storage, () => (applied.count += 1), async () => fake.plugin);
  await flush();
  return { applied, stop };
}

test('启动时取一次应用关闭期间的勾选，清掉之后才通知刷新', async () => {
  const storage = memory();
  const id = await addTodo(storage);
  const fake = fakePlugin([{ id, date: '' }]);
  const clearedAtApplied: number[] = [];
  const stop = connectWidgetTodos(storage, () => clearedAtApplied.push(fake.state.cleared.length), async () => fake.plugin);
  await flush();
  assert.equal(await doneOf(storage, id), 1);
  assert.equal(fake.state.reads, 1);
  assert.deepEqual(clearedAtApplied, [1]);
  stop();
});

test('没有勾选时不通知刷新', async () => {
  const fake = fakePlugin();
  const { applied, stop } = await connected(memory(), fake);
  assert.deepEqual([fake.state.reads, applied.count], [1, 0]);
  stop();
});

test('事件到来时取一次', async () => {
  const storage = memory();
  const id = await addTodo(storage);
  const fake = fakePlugin();
  const { applied, stop } = await connected(storage, fake);
  fake.mark(id);
  await flush();
  assert.equal(await doneOf(storage, id), 1);
  assert.deepEqual([fake.state.reads, applied.count], [2, 1]);
  stop();
});

test('回到前台取一次，转到后台不取', async (t) => {
  const setVisible = fakeDocument(t);
  const storage = memory();
  const id = await addTodo(storage);
  const fake = fakePlugin();
  const { applied, stop } = await connected(storage, fake);
  fake.state.pending.push({ id, date: '' });
  setVisible('hidden');
  await flush();
  assert.deepEqual([fake.state.reads, await doneOf(storage, id)], [1, 0]);
  setVisible('visible');
  await flush();
  assert.deepEqual([fake.state.reads, await doneOf(storage, id), applied.count], [2, 1, 1]);
  stop();
});

test('连续事件依次处理：前一批没写完不取下一批', async () => {
  const storage = memory();
  const ids = [await addTodo(storage), await addTodo(storage), await addTodo(storage)];
  const fake = fakePlugin();
  const { applied, stop } = await connected(storage, fake);
  const gate = deferred();
  fake.state.beforeClear = () => gate.promise;
  for (const id of ids.slice(0, 2)) fake.mark(id);
  await flush();
  fake.mark(ids[2]!);
  await flush();
  assert.equal(fake.state.reads, 2);

  gate.resolve();
  await flush();
  // 三个事件各取一次；头两条在同一批里，第二次取到后来的一条，最后一次没有内容
  assert.equal(fake.state.reads, 4);
  assert.deepEqual(fake.state.cleared.map((marks) => marks.map((item) => item.id)), [ids.slice(0, 2), [ids[2]]]);
  assert.equal(applied.count, 2);
  assert.deepEqual(await Promise.all(ids.map((id) => doneOf(storage, id))), [1, 1, 1]);
  stop();
});

test('停止后移除监听，事件与回到前台都不再取', async (t) => {
  const setVisible = fakeDocument(t);
  const storage = memory();
  const id = await addTodo(storage);
  const fake = fakePlugin();
  const { applied, stop } = await connected(storage, fake);
  const [late] = [...fake.listeners];
  stop();
  stop();
  await flush();
  assert.deepEqual([fake.state.removes, fake.listeners.size], [1, 0]);

  fake.state.pending.push({ id, date: '' });
  // 移除完成前已派发的事件
  late!();
  setVisible('visible');
  await flush();
  assert.deepEqual([fake.state.reads, applied.count, await doneOf(storage, id)], [1, 0, 0]);
  assert.equal(fake.state.pending.length, 1);
});

test('排队中停止：还没开始的那次不取', async () => {
  const fake = fakePlugin();
  const { stop } = await connected(memory(), fake);
  const gate = deferred();
  fake.state.beforeRead = () => gate.promise;
  const [listener] = [...fake.listeners];
  listener!();
  listener!();
  await flush();
  assert.equal(fake.state.reads, 2);
  stop();
  gate.resolve();
  await flush();
  assert.equal(fake.state.reads, 2);
});

test('加载插件或挂监听途中停止：不取，监听不残留', async () => {
  const loading = deferred();
  const early = fakePlugin([{ id: 'x', date: '' }]);
  const stopEarly = connectWidgetTodos(memory(), () => assert.fail('不应刷新'), async () => {
    await loading.promise;
    return early.plugin;
  });
  stopEarly();
  loading.resolve();
  await flush();
  assert.deepEqual([early.state.reads, early.state.removes, early.listeners.size], [0, 0, 0]);

  const adding = deferred();
  const late = fakePlugin([{ id: 'x', date: '' }]);
  const plugin: WidgetRefreshPlugin = {
    ...late.plugin,
    addListener: async (name, listener) => {
      await adding.promise;
      return late.plugin.addListener(name, listener);
    },
  };
  const stopLate = connectWidgetTodos(memory(), () => assert.fail('不应刷新'), async () => plugin);
  await flush();
  stopLate();
  adding.resolve();
  await flush();
  assert.deepEqual([late.state.reads, late.state.removes, late.listeners.size], [0, 1, 0]);
});

test('读库抛错只记日志，不清也不刷新；下次事件重来', async () => {
  await clearLogs();
  const storage = memory();
  const id = await addTodo(storage);
  let broken = true;
  const flaky = interceptGet(storage, () => {
    if (broken) throw new Error('数据库无法打开');
  });
  const fake = fakePlugin([{ id, date: '' }]);
  const { applied, stop } = await connected(flaky, fake);
  assert.deepEqual(warnings('小组件勾选写入失败，下次重试'), ['数据库无法打开']);
  assert.deepEqual([fake.state.cleared.length, fake.state.pending.length, applied.count], [0, 1, 0]);

  broken = false;
  for (const listener of [...fake.listeners]) listener();
  await flush();
  assert.equal(await doneOf(storage, id), 1);
  assert.deepEqual([fake.state.pending.length, applied.count], [0, 1]);
  stop();
});

test('没有插件时安静结束，加载失败只记日志', async () => {
  await clearLogs();
  const stops = [
    connectWidgetTodos(memory(), () => assert.fail('不应刷新'), async () => null),
    connectWidgetTodos(memory(), () => assert.fail('不应刷新')),
  ];
  await flush();
  for (const stop of stops) stop();
  assert.deepEqual(logEntries(), []);

  const stop = connectWidgetTodos(memory(), () => assert.fail('不应刷新'), async () => {
    throw new Error('插件加载失败');
  });
  await flush();
  stop();
  assert.deepEqual(warnings('小组件勾选读取失败'), ['插件加载失败']);
});
