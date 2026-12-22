import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nextUpdateCheckAt,
  startUpdateSchedule,
  type AutoUpdateOutcome,
  type UpdateScheduleClock,
} from '../src/lib/update-schedule.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = 1_000_000;

/** 手动推进的时钟：同一时刻最多挂一个定时器。 */
function fakeClock() {
  let now = START;
  let pending: { at: number; run: () => void } | null = null;
  const clock: UpdateScheduleClock = {
    now: () => now,
    setTimeout: (run, ms) => (pending = { at: now + ms, run }),
    clearTimeout: (timer) => {
      if (pending === timer) pending = null;
    },
  };
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  return {
    clock,
    hasTimer: () => pending !== null,
    async advance(ms: number): Promise<void> {
      const end = now + ms;
      while (pending !== null && pending.at <= end) {
        const due: { at: number; run: () => void } = pending;
        pending = null;
        now = due.at;
        due.run();
        await settle();
      }
      now = end;
    },
    /** 睡眠：时间走了，定时器还没触发 */
    sleep(ms: number): void {
      now += ms;
      if (pending !== null) pending.at = Math.max(pending.at, now);
    },
  };
}

/** 记下每次检查的时刻，结果按 outcomes 依次给出，用完后固定为 current。 */
function recorder(clock: UpdateScheduleClock, outcomes: Array<AutoUpdateOutcome | Error> = []) {
  const times: number[] = [];
  const check = async (): Promise<AutoUpdateOutcome> => {
    times.push(clock.now() - START);
    const next = outcomes.shift() ?? 'current';
    if (next instanceof Error) throw next;
    return next;
  };
  return { times, check };
}

test('启动 1 分钟后检查第一次，之后每天一次', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock);
  const stop = startUpdateSchedule(check, { clock });
  await advance(MINUTE - 1);
  assert.deepEqual(times, []);
  await advance(1);
  assert.deepEqual(times, [MINUTE]);
  await advance(48 * HOUR);
  assert.deepEqual(times, [MINUTE, MINUTE + 24 * HOUR, MINUTE + 48 * HOUR]);
  stop();
});

for (const outcome of ['failed', 'waiting-wifi'] as const) {
  test(`${outcome}：6 小时后重试，成功后恢复每天一次`, async () => {
    const { clock, advance } = fakeClock();
    const { times, check } = recorder(clock, [outcome]);
    const stop = startUpdateSchedule(check, { clock });
    await advance(MINUTE + 30 * HOUR);
    assert.deepEqual(times, [MINUTE, MINUTE + 6 * HOUR, MINUTE + 30 * HOUR]);
    stop();
  });
}

test('正在下载：10 分钟后再查', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock, ['busy']);
  const stop = startUpdateSchedule(check, { clock });
  await advance(HOUR);
  assert.deepEqual(times, [MINUTE, 11 * MINUTE]);
  stop();
});

test('检查抛错按失败处理，不中断后续安排', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock, [new Error('boom')]);
  const stop = startUpdateSchedule(check, { clock });
  await advance(MINUTE + 6 * HOUR);
  assert.deepEqual(times, [MINUTE, MINUTE + 6 * HOUR]);
  stop();
});

test('已就绪与等待点击：隔天再查', () => {
  for (const outcome of ['current', 'ready', 'available'] as const) {
    assert.equal(nextUpdateCheckAt(outcome, START), START + 24 * HOUR, outcome);
  }
});

test('睡眠跨过到点时间：唤醒后立即补查一次', async () => {
  const { clock, advance, sleep } = fakeClock();
  const { times, check } = recorder(clock);
  const stop = startUpdateSchedule(check, { clock });
  await advance(MINUTE);
  sleep(72 * HOUR);
  await advance(10 * MINUTE);
  assert.deepEqual(times, [MINUTE, MINUTE + 72 * HOUR]);
  stop();
});

test('firstDelayMs 为 0：立即检查', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock);
  const stop = startUpdateSchedule(check, { clock, firstDelayMs: 0 });
  await advance(0);
  assert.deepEqual(times, [0]);
  stop();
});

test('停止后不再检查，也不留定时器', async () => {
  const { clock, advance, hasTimer } = fakeClock();
  const { times, check } = recorder(clock);
  const stop = startUpdateSchedule(check, { clock });
  await advance(MINUTE);
  stop();
  assert.equal(hasTimer(), false);
  await advance(48 * HOUR);
  assert.deepEqual(times, [MINUTE]);
});

test('检查途中停止：检查结束后不再安排下一次', async () => {
  const { clock, advance, hasTimer } = fakeClock();
  let finish: (outcome: AutoUpdateOutcome) => void = () => {};
  const stop = startUpdateSchedule(() => new Promise((resolve) => (finish = resolve)), { clock });
  await advance(MINUTE);
  stop();
  finish('current');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(hasTimer(), false);
});
