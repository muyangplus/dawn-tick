/** 网络可能恢复的时机：系统报告联网，或应用回到前台（Android 可能限制后台联网）。返回退订函数。 */
export function onRecoverySignal(signal: () => void): () => void {
  const onVisible = (): void => {
    if (globalThis.document?.visibilityState === 'visible') signal();
  };
  globalThis.window?.addEventListener('online', signal);
  globalThis.document?.addEventListener('visibilitychange', onVisible);
  return () => {
    globalThis.window?.removeEventListener('online', signal);
    globalThis.document?.removeEventListener('visibilitychange', onVisible);
  };
}
