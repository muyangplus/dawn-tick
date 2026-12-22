import test from 'node:test';
import assert from 'node:assert/strict';
import { errorMessage } from '../src/lib/errors.ts';

test('errorMessage 归一 Error / 字符串 / 空值 / 其他', () => {
  assert.equal(errorMessage(new Error('boom')), 'boom');
  assert.equal(errorMessage('直接是字符串'), '直接是字符串');
  assert.equal(errorMessage(null), '未知错误');
  assert.equal(errorMessage(undefined), '未知错误');
  assert.equal(errorMessage(null, '原生调用失败'), '原生调用失败');
  assert.equal(errorMessage(42), '42');
});

test('useAction：成功透出返回值，失败归一错误并对取消/重复触发返回 ok=false', async () => {
  // hook 要真的渲染一次才能断言：与 busy.test.ts 一样用 jsdom 挂空探针组件
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  const { act, createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useAction } = await import('../src/lib/action.ts');

  type Api = ReturnType<typeof useAction>;
  type Result = Awaited<ReturnType<Api['run']>>;
  const apiRef: { current: Api | null } = { current: null };
  function Probe(): null {
    apiRef.current = useAction();
    return null;
  }

  const host = dom.window.document.createElement('div');
  dom.window.document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(Probe));
  });
  assert.equal(apiRef.current?.busy, false, '初始不在进行中');

  // 成功：返回值与 ok 状态
  let success: Result | null = null;
  await act(async () => {
    success = (await apiRef.current?.run({ scope: 'app', label: '正在计算…', task: async () => 42 })) ?? null;
  });
  assert.deepEqual(success, { ok: true, value: 42, error: null });
  assert.equal(apiRef.current?.busy, false);

  // 失败：错误归一，不向调用方抛出
  let failure: Result | null = null;
  await act(async () => {
    failure =
      (await apiRef.current?.run({
        scope: 'app',
        label: '正在保存…',
        task: async () => {
          throw new Error('boom');
        },
      })) ?? null;
  });
  assert.deepEqual(failure, { ok: false, value: undefined, error: 'boom' });

  // confirm 返回 false：任务不执行，且不进入 busy
  let ran = 0;
  let cancelled: Result | null = null;
  await act(async () => {
    cancelled =
      (await apiRef.current?.run({
        scope: 'app',
        label: '正在删除…',
        confirm: () => false,
        task: async () => {
          ran += 1;
        },
      })) ?? null;
  });
  assert.deepEqual(cancelled, { ok: false, value: undefined, error: null });
  assert.equal(ran, 0, '取消后不执行任务');

  // 重复触发：进行中再点一次，直接返回 ok=false 且不重复执行
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let runs = 0;
  let first: Promise<Result> | null = null;
  await act(async () => {
    first = apiRef.current?.run({
      scope: 'app',
      label: '正在导入…',
      task: async () => {
        runs += 1;
        await gate;
        return 'done';
      },
    }) ?? null;
  });
  assert.equal(apiRef.current?.busy, true, '任务未结束时 busy 为 true');

  let duplicate: Result | null = null;
  await act(async () => {
    duplicate =
      (await apiRef.current?.run({
        scope: 'app',
        label: '正在导入…',
        task: async () => {
          runs += 1;
          return 'second';
        },
      })) ?? null;
  });
  assert.deepEqual(duplicate, { ok: false, value: undefined, error: null });
  assert.equal(runs, 1, '重复触发不会真的再执行任务');

  await act(async () => {
    release();
    if (first !== null) await first;
  });
  assert.deepEqual(await first, { ok: true, value: 'done', error: null });
  assert.equal(apiRef.current?.busy, false, '结束后 busy 复位');
  assert.equal(dom.window.document.body.contains(host), true);

  await act(async () => {
    root.unmount();
  });
});

/** 挂一个只调用 useAction 的探针组件，返回 run 与卸载函数。 */
async function mountUseAction(): Promise<{
  run: ReturnType<typeof import('../src/lib/action.ts').useAction>['run'];
  unmount: () => Promise<void>;
}> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { act, createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useAction } = await import('../src/lib/action.ts');
  const apiRef: { current: ReturnType<typeof useAction> | null } = { current: null };
  function Probe(): null {
    apiRef.current = useAction();
    return null;
  }
  const host = dom.window.document.createElement('div');
  dom.window.document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(Probe));
  });
  return {
    run: async (spec) => {
      let result: Awaited<ReturnType<ReturnType<typeof useAction>['run']>> | undefined;
      await act(async () => {
        result = await apiRef.current?.run(spec);
      });
      assert.ok(result !== undefined);
      return result as never;
    },
    unmount: () =>
      act(async () => {
        root.unmount();
      }),
  };
}

test('useAction：失败日志默认记 error，logLevel: warn 降为 warn，log: false 不记', async () => {
  const { logEntries } = await import('../src/log.ts');
  const { run, unmount } = await mountUseAction();
  const failing = async (): Promise<never> => {
    throw new Error('磁盘已满');
  };
  const added = async (spec: Parameters<typeof run>[0]) => {
    const before = new Set(logEntries());
    await run(spec);
    return logEntries().filter((entry) => !before.has(entry) && entry.scope === spec.scope);
  };

  const byDefault = await added({ scope: 'backup', label: '正在导出…', fail: { what: '导出失败' }, task: failing });
  assert.deepEqual(
    byDefault.map((entry) => [entry.level, entry.message, entry.detail?.['message']]),
    [['error', '导出失败', '磁盘已满']],
  );

  const asWarn = await added({
    scope: 'sync',
    label: '正在检查…',
    fail: false,
    log: '连接检查失败',
    logLevel: 'warn',
    task: failing,
  });
  assert.deepEqual(
    asWarn.map((entry) => [entry.level, entry.message]),
    [['warn', '连接检查失败']],
  );

  const explicitError = await added({ scope: 'todo', label: '正在保存…', logLevel: 'error', task: failing });
  assert.deepEqual(
    explicitError.map((entry) => [entry.level, entry.message]),
    [['error', '操作失败']],
  );

  const silent = await added({ scope: 'timetable', label: '正在保存…', log: false, task: failing });
  assert.deepEqual(silent, []);

  // 成功不记失败日志
  const ok = await added({ scope: 'settings', label: '正在保存…', task: async () => 1 });
  assert.deepEqual(
    ok.filter((entry) => entry.level === 'error' || entry.level === 'warn'),
    [],
  );

  await unmount();
});

test('useAction：timeoutMs 到时以超时结束并中止 signal；不给时用默认时限', async (t) => {
  const { BUSY_TIMEOUT_MS, busySnapshot } = await import('../src/lib/busy.ts');
  const { run, unmount } = await mountUseAction();
  t.mock.timers.enable({ apis: ['setTimeout'] });

  /** 跑一个永不结束的动作，返回它在哪个时刻超时。 */
  const timesOutAt = async (timeoutMs: number | undefined, probes: readonly number[]): Promise<number | null> => {
    let signal: AbortSignal | undefined;
    let settled: Awaited<ReturnType<typeof run>> | null = null;
    const pending = run({
      scope: 'import',
      label: '正在识别…',
      log: false,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      task: (given) => {
        signal = given;
        return new Promise<never>(() => undefined);
      },
    }).then((result) => (settled = result));
    const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    await settle();
    let now = 0;
    for (const probe of probes) {
      t.mock.timers.tick(probe - now);
      now = probe;
      await settle();
      if (signal?.aborted !== true) continue;
      await pending;
      const result = settled as Awaited<ReturnType<typeof run>> | null;
      assert.equal(result?.ok, false);
      assert.match(result?.error ?? '', /正在识别/);
      assert.equal(result?.cancelled, undefined, '超时不算用户取消');
      assert.equal(busySnapshot(), null, '蒙版收起');
      return probe;
    }
    return null;
  };

  assert.equal(await timesOutAt(undefined, [BUSY_TIMEOUT_MS - 1, BUSY_TIMEOUT_MS]), BUSY_TIMEOUT_MS);
  const longer = BUSY_TIMEOUT_MS * 3;
  assert.equal(await timesOutAt(longer, [BUSY_TIMEOUT_MS, longer - 1, longer]), longer, '放宽后默认时限不再生效');
  assert.equal(await timesOutAt(50, [49, 50]), 50);
  t.mock.timers.reset();
  await unmount();
});
