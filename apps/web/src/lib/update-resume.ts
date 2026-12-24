import type { Storage } from '@dawn-tick/core';
import { readMetaJson, writeMetaJson } from './meta.ts';
import { UPDATE_RESUME_META_KEY } from './meta-keys.ts';

/** 更新重启后回到原来的页面：退出前记下，下次启动用一次就清掉。 */

const VIEWS = ['timetable', 'schedule', 'settings', 'help'] as const;
export type ResumeView = (typeof VIEWS)[number];

/** 超过这个时间才重新打开，就不算更新后的自动重启。 */
export const UPDATE_RESUME_MAX_AGE_MS = 30 * 60_000;

interface ResumeRecord {
  view: ResumeView;
  at: number;
}

function parseResume(value: unknown): ResumeRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const { view, at } = value as Record<string, unknown>;
  // 0.12.0 及更早的「设备与同步」页已并入设置
  const known = view === 'devices' ? 'settings' : VIEWS.find((item) => item === view);
  return known === undefined || typeof at !== 'number' ? null : { view: known, at };
}

export async function saveUpdateResume(
  storage: Pick<Storage, 'writeMeta'>,
  view: ResumeView,
  now: number = Date.now(),
): Promise<void> {
  await writeMetaJson(storage, UPDATE_RESUME_META_KEY, { view, at: now }, { scope: 'update' });
}

export async function takeUpdateResume(
  storage: Pick<Storage, 'readMeta' | 'writeMeta'>,
  now: number = Date.now(),
): Promise<ResumeView | null> {
  const record = await readMetaJson(storage, UPDATE_RESUME_META_KEY, {
    parse: parseResume,
    fallback: null,
    scope: 'update',
  });
  if (record === null) return null;
  await storage.writeMeta(UPDATE_RESUME_META_KEY, '');
  const age = now - record.at;
  return age >= 0 && age <= UPDATE_RESUME_MAX_AGE_MS ? record.view : null;
}
