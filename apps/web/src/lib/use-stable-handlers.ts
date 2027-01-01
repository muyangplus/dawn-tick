import { useRef } from 'react';

type Handler = (...args: never[]) => void;

/**
 * 引用不变的一组事件回调，调用时转到最近一次渲染传入的版本：交给 memo 组件，父级重画不牵连它。
 * 只能在事件里调用，不能在渲染期间调用。回调的名字以首次渲染为准。
 */
export function useStableHandlers<T extends Record<string, Handler>>(handlers: T): T {
  const latest = useRef(handlers);
  latest.current = handlers;
  const stable = useRef<T | null>(null);
  stable.current ??= Object.fromEntries(
    Object.keys(handlers).map((name) => [name, (...args: never[]) => latest.current[name]?.(...args)]),
  ) as T;
  return stable.current;
}
