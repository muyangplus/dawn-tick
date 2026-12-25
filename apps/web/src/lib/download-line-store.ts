/**
 * 线路清单的获取与缓存：从官网读取，6 小时内不重复请求；取不到时用上次存下的或内置的。
 * 界面用 `useLineList` 读取同一份，列出可选的镜像。
 */

import { useSyncExternalStore } from 'react';
import type { Storage } from '@dawn-tick/core';
import { logDebug } from '../log.ts';
import { errorMessage } from './errors.ts';
import { readMetaJson, writeMetaJson } from './meta.ts';
import { DOWNLOAD_LINES_META_KEY } from './meta-keys.ts';
import {
  AUTO_CHOICE,
  BUILT_IN_LINES,
  LINE_LIST_MAX_BYTES,
  parseLineListText,
  pickLineList,
  type DownloadChoice,
  type LineList,
} from './download-lines.ts';

export const LINE_LIST_URL = 'https://www.muyangplus.top/dl/lines.json';
export const LINE_LIST_TTL_MS = 6 * 60 * 60_000;
/** 没取到时隔这么久再试。 */
export const LINE_LIST_RETRY_MS = 10 * 60_000;
export const LINE_LIST_TIMEOUT_MS = 3_000;

interface SavedLines {
  text: string;
  etag: string | null;
  fetchedAt: number;
}

let storage: Storage | null = null;
let saved: SavedLines | null = null;
let current: LineList = BUILT_IN_LINES;
let failedAt: number | null = null;
let pending: Promise<LineList> | null = null;
let restored: Promise<void> = Promise.resolve();
/** 应用当前的「来源」与「镜像」设置；下载开始时读取，改设置后重试立即生效 */
let choice: DownloadChoice = AUTO_CHOICE;
const listeners = new Set<() => void>();

function publish(next: LineList): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function lineListSnapshot(): LineList {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLineList(): LineList {
  return useSyncExternalStore(subscribe, lineListSnapshot, lineListSnapshot);
}

export function setDownloadChoice(next: DownloadChoice): void {
  choice = next;
}

export function downloadChoice(): DownloadChoice {
  return choice;
}

function parseSaved(value: unknown): SavedLines | null {
  if (typeof value !== 'object' || value === null) return null;
  const { text, etag, fetchedAt } = value as Partial<Record<keyof SavedLines, unknown>>;
  if (typeof text !== 'string' || typeof fetchedAt !== 'number' || parseLineListText(text) === null) return null;
  return { text, etag: typeof etag === 'string' ? etag : null, fetchedAt };
}

/** 应用启动后接上存储，读出上次存下的清单；传 null 断开。 */
export function attachLineListStorage(next: Storage | null): Promise<void> {
  storage = next;
  if (next === null) return Promise.resolve();
  restored = (async () => {
    const value = await readMetaJson<SavedLines | null>(next, DOWNLOAD_LINES_META_KEY, {
      parse: parseSaved,
      fallback: null,
      scope: 'update',
    });
    if (value === null || saved !== null) return;
    saved = value;
    publish(pickLineList(null, parseLineListText(value.text)));
  })();
  return restored;
}

/** 单测与冒烟复位。 */
export function resetLineList(): void {
  storage = null;
  saved = null;
  failedAt = null;
  pending = null;
  restored = Promise.resolve();
  choice = AUTO_CHOICE;
  publish(BUILT_IN_LINES);
}

function isFresh(at: number, ttlMs: number, now: number): boolean {
  return now >= at && now - at < ttlMs;
}

/** 当前该用的线路清单；到期时先向官网要一次，要不到也有结果。 */
export async function loadLineList(fetchImpl: typeof fetch, now: () => number = Date.now): Promise<LineList> {
  await restored;
  if (saved !== null && isFresh(saved.fetchedAt, LINE_LIST_TTL_MS, now())) return current;
  if (failedAt !== null && isFresh(failedAt, LINE_LIST_RETRY_MS, now())) return current;
  pending ??= refresh(fetchImpl, now).finally(() => {
    pending = null;
  });
  return pending;
}

async function refresh(fetchImpl: typeof fetch, now: () => number): Promise<LineList> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('timeout'));
      abort.abort();
    }, LINE_LIST_TIMEOUT_MS);
  });
  try {
    const next = await Promise.race([request(fetchImpl, abort.signal, now), timeout]);
    failedAt = null;
    saved = next;
    publish(pickLineList(parseLineListText(next.text), null));
    // 存不下时本次运行照常使用，writeMetaJson 已记日志
    if (storage !== null) void writeMetaJson(storage, DOWNLOAD_LINES_META_KEY, next, { scope: 'update' }).catch(() => undefined);
  } catch (cause: unknown) {
    failedAt = now();
    logDebug('update', '没有取到线路清单，沿用现有的', { message: errorMessage(cause), version: current.version });
  } finally {
    clearTimeout(timer);
  }
  return current;
}

async function request(fetchImpl: typeof fetch, signal: AbortSignal, now: () => number): Promise<SavedLines> {
  const etag = saved?.etag ?? null;
  const response = await fetchImpl(LINE_LIST_URL, { signal, ...(etag === null ? {} : { headers: { 'if-none-match': etag } }) });
  if (response.status === 304 && saved !== null) return { ...saved, fetchedAt: now() };
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > LINE_LIST_MAX_BYTES || parseLineListText(text) === null) throw new Error('线路清单格式不对');
  return { text, etag: response.headers.get('etag'), fetchedAt: now() };
}
