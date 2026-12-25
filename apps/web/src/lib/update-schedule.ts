/** 自动检查更新的时间安排：启动 1 分钟后第一次，之后每天一次，没成功的隔 6 小时重试；失败后遇到恢复信号提前补查。 */

export const FIRST_UPDATE_CHECK_DELAY_MS = 60_000;
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60_000;
export const UPDATE_RETRY_INTERVAL_MS = 6 * 60 * 60_000;
/** 失败后收到恢复信号，距上次失败至少隔这么久再查；连续失败每次放大 4 倍，不超过 `UPDATE_RETRY_INTERVAL_MS`。 */
export const UPDATE_RECOVERY_BASE_MS = 60_000;
/** 刚联网或刚回到前台时网络可能还没就绪，等一会再发请求。 */
export const UPDATE_RECOVERY_SETTLE_MS = 3_000;
/** 多久看一次是否到点：电脑睡眠会让长定时器推迟，短间隔对照时间更准。 */
export const UPDATE_SCHEDULE_TICK_MS = 10 * 60_000;

/**
 * 一次自动检查的结果：
 * - `current` 没有要处理的更新；
 * - `ready` 安装包已就绪；
 * - `available` 有新版本，等用户点击下载；
 * - `waiting-wifi` 有新版本，等连上 Wi-Fi 再下载；
 * - `busy` 正在下载，这次没有检查；
 * - `failed` 检查或下载失败。
 */
export type AutoUpdateOutcome = 'current' | 'ready' | 'available' | 'waiting-wifi' | 'busy' | 'failed';

export function nextUpdateCheckAt(outcome: AutoUpdateOutcome, now: number): number {
  if (outcome === 'busy') return now + UPDATE_SCHEDULE_TICK_MS;
  if (outcome === 'failed' || outcome === 'waiting-wifi') return now + UPDATE_RETRY_INTERVAL_MS;
  return now + UPDATE_CHECK_INTERVAL_MS;
}

/** 第 `failures` 次连续失败后，收到恢复信号时要隔多久才能补查。 */
export function recoveryDelay(failures: number): number {
  return Math.min(UPDATE_RETRY_INTERVAL_MS, UPDATE_RECOVERY_BASE_MS * 4 ** Math.max(0, failures - 1));
}

export interface UpdateScheduleClock {
  now: () => number;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

const SYSTEM_CLOCK: UpdateScheduleClock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (timer) => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/** 按上面的安排反复执行 `check`；抛错按失败算。返回停止函数。 */
export function startUpdateSchedule(
  check: () => Promise<AutoUpdateOutcome>,
  options: {
    firstDelayMs?: number;
    clock?: UpdateScheduleClock;
    /** 订阅恢复信号（联网、回到前台），返回退订函数 */
    onRecovery?: (signal: () => void) => () => void;
  } = {},
): () => void {
  const clock = options.clock ?? SYSTEM_CLOCK;
  let stopped = false;
  let dueAt = clock.now() + (options.firstDelayMs ?? FIRST_UPDATE_CHECK_DELAY_MS);
  let timer: unknown;
  let running = false;
  /** 检查途中收到过信号：这次若失败，按收到信号处理 */
  let signalled = false;
  let failures = 0;
  let failedAt = 0;

  const arm = (): void => {
    if (stopped) return;
    const wait = Math.min(UPDATE_SCHEDULE_TICK_MS, Math.max(0, dueAt - clock.now()));
    timer = clock.setTimeout(() => void tick(), wait);
  };
  const recover = (): void => {
    if (failures > 0) dueAt = Math.min(dueAt, failedAt + recoveryDelay(failures));
    dueAt = Math.max(dueAt, clock.now() + UPDATE_RECOVERY_SETTLE_MS);
  };
  const signal = (): void => {
    if (stopped) return;
    if (running) {
      signalled = true;
      return;
    }
    recover();
    clock.clearTimeout(timer);
    arm();
  };
  const tick = async (): Promise<void> => {
    if (stopped) return;
    if (clock.now() >= dueAt) {
      let outcome: AutoUpdateOutcome = 'failed';
      running = true;
      signalled = false;
      try {
        outcome = await check();
      } catch {
        // 原因由 check 自己记日志
      }
      running = false;
      dueAt = nextUpdateCheckAt(outcome, clock.now());
      if (outcome === 'failed') {
        failures += 1;
        failedAt = clock.now();
        if (signalled) recover();
      } else {
        failures = 0;
      }
    }
    arm();
  };

  arm();
  const unsubscribe = options.onRecovery?.(signal);
  return () => {
    stopped = true;
    unsubscribe?.();
    clock.clearTimeout(timer);
  };
}
