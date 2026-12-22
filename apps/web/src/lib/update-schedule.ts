/** 自动检查更新的时间安排：启动 1 分钟后第一次，之后每天一次，没成功的隔 6 小时重试。纯函数。 */

export const FIRST_UPDATE_CHECK_DELAY_MS = 60_000;
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60_000;
export const UPDATE_RETRY_INTERVAL_MS = 6 * 60 * 60_000;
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
  options: { firstDelayMs?: number; clock?: UpdateScheduleClock } = {},
): () => void {
  const clock = options.clock ?? SYSTEM_CLOCK;
  let stopped = false;
  let dueAt = clock.now() + (options.firstDelayMs ?? FIRST_UPDATE_CHECK_DELAY_MS);
  let timer: unknown;

  const arm = (): void => {
    if (stopped) return;
    const wait = Math.min(UPDATE_SCHEDULE_TICK_MS, Math.max(0, dueAt - clock.now()));
    timer = clock.setTimeout(() => void tick(), wait);
  };
  const tick = async (): Promise<void> => {
    if (stopped) return;
    if (clock.now() >= dueAt) {
      let outcome: AutoUpdateOutcome = 'failed';
      try {
        outcome = await check();
      } catch {
        // 原因由 check 自己记日志
      }
      dueAt = nextUpdateCheckAt(outcome, clock.now());
    }
    arm();
  };

  arm();
  return () => {
    stopped = true;
    clock.clearTimeout(timer);
  };
}
