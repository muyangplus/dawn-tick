import type { PageMapping, Storage } from '@dawn-tick/core';
import { readMetaJson, writeMetaJson } from './meta.ts';
import { ADAPT_PROMPT_META_KEY, ADAPT_RECEIPTS_META_KEY, PAGE_MAPPINGS_META_KEY } from './meta-keys.ts';

/** 学校适配留在本机的三样东西：问过哪些学校、上传回执、手动指定过的表格。 */

const MAX_ASKED = 50;
const MAX_RECEIPTS = 20;
const MAX_MAPPINGS = 20;

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export interface AdaptPromptMemory {
  /** 点过「以后别问」 */
  muted: boolean;
  /** 问过的学校；值是校名或教务地址 */
  asked: string[];
}

const NOTHING_ASKED: AdaptPromptMemory = { muted: false, asked: [] };

export function readAdaptPrompt(storage: Storage): Promise<AdaptPromptMemory> {
  return readMetaJson<AdaptPromptMemory>(storage, ADAPT_PROMPT_META_KEY, {
    parse: (value) => {
      const record = recordOf(value);
      if (record === null || !Array.isArray(record['asked'])) return null;
      return {
        muted: record['muted'] === true,
        asked: record['asked'].filter((item): item is string => typeof item === 'string'),
      };
    },
    fallback: NOTHING_ASKED,
    scope: 'import',
  });
}

/** 记下问过的学校：同一所只问一次。 */
export async function rememberAsked(storage: Storage, keys: readonly string[]): Promise<void> {
  const current = await readAdaptPrompt(storage);
  const asked = [...new Set([...current.asked, ...keys])].slice(-MAX_ASKED);
  await writeMetaJson(storage, ADAPT_PROMPT_META_KEY, { ...current, asked }, { scope: 'import' });
}

/** 「以后别问」；恢复时连问过的学校一起清掉。 */
export async function setAdaptMuted(storage: Storage, muted: boolean): Promise<void> {
  const current = await readAdaptPrompt(storage);
  const next: AdaptPromptMemory = muted ? { ...current, muted } : NOTHING_ASKED;
  await writeMetaJson(storage, ADAPT_PROMPT_META_KEY, next, { scope: 'import' });
}

export interface AdaptReceipt {
  receipt: string;
  school: string;
  /** 上传时刻（毫秒） */
  at: number;
}

export function readAdaptReceipts(storage: Storage): Promise<AdaptReceipt[]> {
  return readMetaJson<AdaptReceipt[]>(storage, ADAPT_RECEIPTS_META_KEY, {
    parse: (value) => {
      if (!Array.isArray(value)) return null;
      return value.flatMap((item) => {
        const { receipt, school, at } = recordOf(item) ?? {};
        return typeof receipt === 'string' && typeof school === 'string' && typeof at === 'number'
          ? [{ receipt, school, at }]
          : [];
      });
    },
    fallback: [],
    scope: 'import',
  });
}

export async function addAdaptReceipt(storage: Storage, entry: AdaptReceipt): Promise<void> {
  const next = [entry, ...(await readAdaptReceipts(storage))].slice(0, MAX_RECEIPTS);
  await writeMetaJson(storage, ADAPT_RECEIPTS_META_KEY, next, { scope: 'import' });
}

export async function removeAdaptReceipt(storage: Storage, receipt: string): Promise<AdaptReceipt[]> {
  const next = (await readAdaptReceipts(storage)).filter((item) => item.receipt !== receipt);
  await writeMetaJson(storage, ADAPT_RECEIPTS_META_KEY, next, { scope: 'import' });
  return next;
}

function mappingOf(value: unknown): PageMapping | null {
  const { headerRow, dayStartColumn, dayCount, periodColumn } = recordOf(value) ?? {};
  const index = (item: unknown): item is number => Number.isInteger(item) && (item as number) >= 0;
  if (!index(headerRow) || !index(dayStartColumn) || !index(dayCount)) return null;
  if (periodColumn !== null && !index(periodColumn)) return null;
  return { headerRow, dayStartColumn, dayCount, periodColumn };
}

function readMappings(storage: Storage): Promise<[string, PageMapping][]> {
  return readMetaJson<[string, PageMapping][]>(storage, PAGE_MAPPINGS_META_KEY, {
    parse: (value) => {
      const record = recordOf(value);
      if (record === null) return null;
      return Object.entries(record).flatMap(([host, item]): [string, PageMapping][] => {
        const mapping = mappingOf(item);
        return mapping === null ? [] : [[host, mapping]];
      });
    },
    fallback: [],
    scope: 'import',
  });
}

/** 这个教务地址上次手动指定的表格。 */
export async function readPageMapping(storage: Storage, host: string | null): Promise<PageMapping | null> {
  if (host === null) return null;
  return (await readMappings(storage)).find(([key]) => key === host)?.[1] ?? null;
}

/** 记住或清除（传 null）某个教务地址的手动指定。 */
export async function writePageMapping(storage: Storage, host: string, mapping: PageMapping | null): Promise<void> {
  const others = (await readMappings(storage)).filter(([key]) => key !== host);
  const next = mapping === null ? others : [...others, [host, mapping] as [string, PageMapping]].slice(-MAX_MAPPINGS);
  await writeMetaJson(storage, PAGE_MAPPINGS_META_KEY, Object.fromEntries(next), { scope: 'import' });
}
