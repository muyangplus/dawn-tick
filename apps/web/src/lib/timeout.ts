/**
 * Promise 超时工具：`withTimeout` 只负责「到点拒绝」，`withDeadline` 同时取消底层请求。
 *
 * 局域网同步的启动与配对都要在用户可接受的等待内回到可重试状态；底层原生调用或
 * `fetch` 可能卡住不回调，这里统一给一句可展示的原因。调用方把超时当成普通失败处理。
 */
export function withTimeout<T>(task: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    task.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (cause: unknown) => {
        clearTimeout(timer);
        reject(cause);
      },
    );
  });
}

/**
 * 限时完成 `run`：到点先拒绝再触发 `signal`，不响应取消的请求也不会一直等。
 * 读响应正文要放在 `run` 里，否则响应头到了之后中断的连接没有上限。
 */
export function withDeadline<T>(
  timeoutMs: number,
  message: string,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const result = withTimeout(run(controller.signal), timeoutMs, message);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const clear = (): void => clearTimeout(timer);
  result.then(clear, clear);
  return result;
}
