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

/** 手动触发的恢复信号；退订后仍留着最后一个回调，用来模拟迟到的信号。 */
function recoverySource() {
  let current: (() => void) | null = null;
  let last: () => void = () => {};
  return {
    onRecovery: (signal: () => void) => {
      current = last = signal;
      return () => {
        current = null;
      };
    },
    signal: () => current?.(),
    lateSignal: () => last(),
    subscribed: () => current !== null,
  };
}

const SETTLE = 3_000;

test('失败后很快收到信号：距失败满 1 分钟补查', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock, ['failed']);
  const { onRecovery, signal } = recoverySource();
  const stop = startUpdateSchedule(check, { clock, onRecovery });
  await advance(MINUTE + 10_000);
  signal();
  await advance(50_000 - 1);
  assert.deepEqual(times, [MINUTE]);
  await advance(1);
  assert.deepEqual(times, [MINUTE, 2 * MINUTE]);
  await advance(24 * HOUR);
  assert.deepEqual(times, [MINUTE, 2 * MINUTE, 2 * MINUTE + 24 * HOUR], '补查成功后恢复每天一次');
  stop();
});

test('失败很久后收到信号：信号后 3 秒补查', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock, ['failed']);
  const { onRecovery, signal } = recoverySource();
  const stop = startUpdateSchedule(check, { clock, onRecovery });
  await advance(MINUTE + 2 * HOUR);
  signal();
  await advance(SETTLE - 1);
  assert.deepEqual(times, [MINUTE]);
  await advance(1);
  assert.deepEqual(times, [MINUTE, MINUTE + 2 * HOUR + SETTLE]);
  stop();
});

test('检查抛错后收到信号：同样补查', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock, [new Error('boom')]);
  const { onRecovery, signal } = recoverySource();
  const stop = startUpdateSchedule(check, { clock, onRecovery });
  await advance(MINUTE);
  signal();
  await advance(MINUTE);
  assert.deepEqual(times, [MINUTE, 2 * MINUTE]);
  stop();
});

test('连续失败：补查间隔依次为 1、4、16、64、256 分钟，上限 6 小时', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock, Array.from({ length: 8 }, () => 'failed' as const));
  const { onRecovery, signal } = recoverySource();
  const stop = startUpdateSchedule(check, { clock, onRecovery });
  await advance(MINUTE);
  const expected = [MINUTE];
  for (const minutes of [1, 4, 16, 64, 256, 360, 360]) {
    signal();
    await advance(minutes * MINUTE - 1);
    assert.deepEqual(times, expected, `${minutes} 分钟未满`);
    await advance(1);
    expected.push(expected.at(-1)! + minutes * MINUTE);
    assert.deepEqual(times, expected, `${minutes} 分钟已满`);
  }
  stop();
});

test('成功后失败计数清零：再次失败仍从 1 分钟起', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock, ['failed', 'failed', 'current', 'failed']);
  const { onRecovery, signal } = recoverySource();
  const stop = startUpdateSchedule(check, { clock, onRecovery });
  await advance(MINUTE);
  signal();
  await advance(MINUTE);
  signal();
  await advance(4 * MINUTE);
  await advance(24 * HOUR);
  signal();
  await advance(MINUTE);
  const success = 6 * MINUTE;
  assert.deepEqual(times, [MINUTE, 2 * MINUTE, success, success + 24 * HOUR, success + 24 * HOUR + MINUTE]);
  stop();
});

test('已订阅但没有信号：失败后仍隔 6 小时重试', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock, ['failed', 'failed']);
  const { onRecovery } = recoverySource();
  const stop = startUpdateSchedule(check, { clock, onRecovery });
  await advance(MINUTE + 12 * HOUR);
  assert.deepEqual(times, [MINUTE, MINUTE + 6 * HOUR, MINUTE + 12 * HOUR]);
  stop();
});

for (const [outcome, interval] of [
  ['current', 24 * HOUR],
  ['ready', 24 * HOUR],
  ['available', 24 * HOUR],
  ['waiting-wifi', 6 * HOUR],
] as const) {
  test(`${outcome}：信号不提前下一次检查`, async () => {
    const { clock, advance } = fakeClock();
    const { times, check } = recorder(clock, [outcome]);
    const { onRecovery, signal } = recoverySource();
    const stop = startUpdateSchedule(check, { clock, onRecovery });
    await advance(MINUTE + HOUR);
    signal();
    await advance(interval - HOUR - 1);
    assert.deepEqual(times, [MINUTE]);
    await advance(1);
    assert.deepEqual(times, [MINUTE, MINUTE + interval]);
    stop();
  });
}

for (const [outcome, interval] of [
  ['failed', MINUTE],
  ['current', 24 * HOUR],
] as const) {
  test(`检查途中收到信号，结果为 ${outcome}：${outcome === 'failed' ? '1 分钟后补查' : '仍隔天再查'}`, async () => {
    const { clock, advance } = fakeClock();
    const { onRecovery, signal } = recoverySource();
    const times: number[] = [];
    let finish: (value: AutoUpdateOutcome) => void = () => {};
    const stop = startUpdateSchedule(
      () => {
        times.push(clock.now() - START);
        return new Promise((resolve) => (finish = resolve));
      },
      { clock, onRecovery },
    );
    await advance(MINUTE);
    signal();
    // 检查耗时 20 秒，间隔从检查结束算起
    await advance(20_000);
    assert.deepEqual(times, [MINUTE], '途中的信号不并发检查');
    finish(outcome);
    await advance(0);
    await new Promise((resolve) => setImmediate(resolve));
    await advance(interval - 1);
    assert.deepEqual(times, [MINUTE]);
    await advance(1);
    assert.deepEqual(times, [MINUTE, MINUTE + 20_000 + interval]);
    stop();
  });
}

test('到点前瞬间收到信号：推迟到信号后 3 秒', async () => {
  const { clock, advance } = fakeClock();
  const { times, check } = recorder(clock, ['failed']);
  const { onRecovery, signal } = recoverySource();
  const stop = startUpdateSchedule(check, { clock, onRecovery });
  await advance(MINUTE + 6 * HOUR - 1);
  signal();
  await advance(SETTLE - 1);
  assert.deepEqual(times, [MINUTE]);
  await advance(1);
  assert.deepEqual(times, [MINUTE, MINUTE + 6 * HOUR - 1 + SETTLE]);
  stop();
});

test('睡眠后定时器未触发就收到信号：信号后 3 秒只查一次', async () => {
  const { clock, advance, sleep } = fakeClock();
  const { times, check } = recorder(clock);
  const { onRecovery, signal } = recoverySource();
  const stop = startUpdateSchedule(check, { clock, onRecovery });
  await advance(MINUTE);
  sleep(72 * HOUR);
  signal();
  await advance(HOUR);
  assert.deepEqual(times, [MINUTE, MINUTE + 72 * HOUR + SETTLE]);
  stop();
});

test('停止后退订，迟到的信号不再安排检查', async () => {
  const { clock, advance, hasTimer } = fakeClock();
  const { times, check } = recorder(clock, ['failed']);
  const { onRecovery, lateSignal, subscribed } = recoverySource();
  const stop = startUpdateSchedule(check, { clock, onRecovery });
  await advance(MINUTE);
  assert.equal(subscribed(), true);
  stop();
  assert.equal(subscribed(), false);
  lateSignal();
  assert.equal(hasTimer(), false);
  await advance(48 * HOUR);
  assert.deepEqual(times, [MINUTE]);
});
