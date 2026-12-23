// 整表读取的短期复用：库没写过就不重复读。
import type { Storage } from './storage.ts';
import { writeGeneration } from './validation.ts';

interface CachedRead {
  generation: number;
  readAt: number;
  value: unknown;
}

let cache = new WeakMap<Storage, Map<string, CachedRead>>();

/** 单测与冒烟用：绕过应用的存储直接改库后，丢掉已读出的数据（生产代码不调用）。 */
export function resetReadCacheForTests(): void {
  cache = new WeakMap();
}

export interface ReuseOptions {
  /** false 时必定重读，并用读到的结果更新缓存 */
  reuse?: boolean;
  /** 复用的最长时间：其它窗口或标签页写库不会改变本页的写入代数 */
  maxAgeMs?: number;
}

/** 存储没有写入代数（未经 `validatedStorage` 包装）时始终重读。 */
export async function cachedRead<T>(
  storage: Storage,
  key: string,
  load: () => Promise<T>,
  options: ReuseOptions,
): Promise<T> {
  const generation = writeGeneration(storage);
  if (generation === null) return load();
  const entries = cache.get(storage) ?? new Map<string, CachedRead>();
  cache.set(storage, entries);
  const hit = entries.get(key);
  const age = hit === undefined ? Number.POSITIVE_INFINITY : Date.now() - hit.readAt;
  if (
    options.reuse !== false &&
    hit !== undefined &&
    hit.generation === generation &&
    age >= 0 &&
    age <= (options.maxAgeMs ?? Number.POSITIVE_INFINITY)
  ) {
    return hit.value as T;
  }
  const readAt = Date.now();
  const value = await load();
  entries.set(key, { generation, readAt, value });
  return value;
}
