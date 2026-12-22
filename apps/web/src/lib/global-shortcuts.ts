import { useSyncExternalStore } from 'react';
import type { AppSettings } from '@dawn-tick/core';
import { logWarn } from '../log.ts';
import { isDesktopApp } from './capabilities.ts';
import { errorMessage } from './errors.ts';
import { invokeNative } from './native.ts';

/**
 * Windows 全局快捷键的注册：把设置整组下发给原生层，并记住哪几项没注册上。
 *
 * 动作 `show` 由原生层直接唤出窗口，`todo` 经 `lib/quick-actions.ts` 回到界面执行。
 */
export type GlobalShortcutAction = 'show' | 'todo';

export interface GlobalShortcutBinding {
  action: GlobalShortcutAction;
  keys: string;
}

export type GlobalShortcutSettings = Pick<AppSettings, 'globalShortcuts' | 'globalShortcutShow' | 'globalShortcutTodo'>;

/** 要注册的项；总开关关闭时为空，没设按键的项跳过。 */
export function globalShortcutBindings(settings: GlobalShortcutSettings): GlobalShortcutBinding[] {
  if (!settings.globalShortcuts) return [];
  const all: GlobalShortcutBinding[] = [
    { action: 'show', keys: settings.globalShortcutShow },
    { action: 'todo', keys: settings.globalShortcutTodo },
  ];
  return all.filter((item) => item.keys !== '');
}

type Failures = ReadonlySet<GlobalShortcutAction>;

const NONE: Failures = new Set();
let failures: Failures = NONE;
const listeners = new Set<() => void>();
/** 逐次下发：连续改动时后一次总在前一次之后生效 */
let queue: Promise<void> = Promise.resolve();
/** 最近一次按设置下发的内容；录制按键时临时停用，结束后按它恢复 */
let current: GlobalShortcutBinding[] = [];
let suspended = false;

function setFailures(next: Failures): void {
  failures = next;
  for (const listener of listeners) listener();
}

function send(bindings: GlobalShortcutBinding[]): Promise<void> {
  queue = queue.then(async () => {
    try {
      const failed = await invokeNative<{ action: GlobalShortcutAction }[]>('set_global_shortcuts', { bindings });
      setFailures(new Set((failed ?? []).map((item) => item.action)));
    } catch (cause: unknown) {
      logWarn('app', '全局快捷键设置失败', { message: errorMessage(cause) });
      setFailures(new Set(bindings.map((item) => item.action)));
    }
  });
  return queue;
}

/** 按设置注册；非桌面端不做事。 */
export function applyGlobalShortcuts(settings: GlobalShortcutSettings): Promise<void> {
  if (!isDesktopApp()) return Promise.resolve();
  const next = globalShortcutBindings(settings);
  // 从没启用过就不必打扰原生层
  if (next.length === 0 && current.length === 0) return queue;
  current = next;
  return suspended ? queue : send(current);
}

/** 录制按键期间停用：否则按到已注册的组合会直接触发，界面收不到按键。 */
export function suspendGlobalShortcuts(): void {
  if (suspended) return;
  suspended = true;
  if (current.length > 0) void send([]);
}

export function resumeGlobalShortcuts(): void {
  if (!suspended) return;
  suspended = false;
  if (current.length > 0) void send(current);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 没注册上的动作，多数是按键被其他程序占用。 */
export function useGlobalShortcutFailures(): Failures {
  return useSyncExternalStore(subscribe, () => failures, () => NONE);
}
