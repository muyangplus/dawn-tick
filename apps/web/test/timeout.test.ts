import test from 'node:test';
import assert from 'node:assert/strict';
import { withDeadline } from '../src/lib/timeout.ts';

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test('withDeadline：按时完成时返回结果，之后也不触发取消', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal: AbortSignal | undefined;
  const result = await withDeadline(1000, '超时了', async (given) => {
    signal = given;
    return '好了';
  });
  assert.equal(result, '好了');
  await settle();
  t.mock.timers.tick(5000);
  assert.equal(signal?.aborted, false);
});

test('withDeadline：run 不理会取消，到点照样按给定文案拒绝并触发取消', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal: AbortSignal | undefined;
  const failures: unknown[] = [];
  const task = withDeadline(1000, '超时了', (given) => {
    signal = given;
    return new Promise<never>(() => {});
  }).catch((cause: unknown) => {
    failures.push(cause);
  });
  t.mock.timers.tick(999);
  await settle();
  assert.deepEqual(failures, []);
  assert.equal(signal?.aborted, false);
  t.mock.timers.tick(1);
  await task;
  assert.deepEqual(failures, [new Error('超时了')]);
  assert.equal(signal?.aborted, true);
});

test('withDeadline：run 随取消报错时仍给超时文案', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const task = withDeadline(
    1000,
    '超时了',
    (signal) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('已取消')))),
  );
  t.mock.timers.tick(1000);
  await assert.rejects(task, { message: '超时了' });
});

test('withDeadline：run 自己的错误原样抛出，不触发取消', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failure = new Error('连接被拒绝');
  let signal: AbortSignal | undefined;
  await assert.rejects(
    withDeadline(1000, '超时了', async (given) => {
      signal = given;
      throw failure;
    }),
    (cause: unknown) => cause === failure,
  );
  await settle();
  t.mock.timers.tick(5000);
  assert.equal(signal?.aborted, false);
});
