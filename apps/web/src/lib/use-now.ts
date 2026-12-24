import { useEffect, useState } from 'react';

type Listener = (now: number) => void;

interface Ticker {
  listeners: Set<Listener>;
  timer: ReturnType<typeof setTimeout> | null;
}

/** 间隔相同的订阅共用一个计时器，一次触发合并成一次渲染 */
const tickers = new Map<number, Ticker>();

function hidden(): boolean {
  return globalThis.document?.visibilityState === 'hidden';
}

/** 距下一个整间隔还有多久：60 秒的间隔落在整分，与上下课时刻对齐。 */
export function msToNextTick(now: number, intervalMs: number): number {
  return intervalMs - (now % intervalMs);
}

function schedule(intervalMs: number, ticker: Ticker): void {
  // 最后一个订阅可能刚在回调里取消
  if (ticker.listeners.size === 0) return;
  ticker.timer = setTimeout(() => {
    ticker.timer = null;
    // 看不见时停表，回到前台由 onVisible 补一次
    if (hidden()) return;
    fire(ticker);
    schedule(intervalMs, ticker);
  }, msToNextTick(Date.now(), intervalMs));
}

function fire(ticker: Ticker): void {
  const now = Date.now();
  for (const listener of ticker.listeners) listener(now);
}

function onVisible(): void {
  if (hidden()) return;
  for (const [intervalMs, ticker] of tickers) {
    if (ticker.timer !== null) clearTimeout(ticker.timer);
    fire(ticker);
    schedule(intervalMs, ticker);
  }
}

/** 每到整间隔回调一次；返回取消函数。 */
export function subscribeTick(intervalMs: number, listener: Listener): () => void {
  if (tickers.size === 0) globalThis.document?.addEventListener('visibilitychange', onVisible);
  let ticker = tickers.get(intervalMs);
  if (ticker === undefined) {
    ticker = { listeners: new Set(), timer: null };
    tickers.set(intervalMs, ticker);
  }
  const current = ticker;
  current.listeners.add(listener);
  if (current.timer === null) schedule(intervalMs, current);
  return () => {
    current.listeners.delete(listener);
    if (current.listeners.size > 0) return;
    if (current.timer !== null) clearTimeout(current.timer);
    tickers.delete(intervalMs);
    if (tickers.size === 0) globalThis.document?.removeEventListener('visibilitychange', onVisible);
  };
}

/**
 * 每 intervalMs 取一次当前时刻，供「进行中 / 已完成 / 剩余时间」这类只随时间变化的状态使用。
 * 整个列表用 60 秒，要逐秒走的数字单独放进小组件，避免每秒重渲染整页。
 */
export function useNowTick(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => subscribeTick(intervalMs, setNow), [intervalMs]);
  return now;
}
