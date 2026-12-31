/** 适配包：学校还没有预设时，由用户自愿交给收集接口的内容。字段见 docs/design/adapt.contract.md。 */

import type { AdaptPage } from './adapt-page.ts';
import type { PageMapping } from './page-tables.ts';
import type { SchoolSystemId } from '../config/index.ts';

/** 课表是怎么认出来的；`failed` 表示没有认出来。 */
export type AdaptMethod = 'auto' | 'mapping' | 'ai' | 'failed';
export type AdaptPlatform = 'windows' | 'android' | 'web';

export interface AdaptPeriod {
  periodNo: number;
  start: string;
  end: string;
}

export interface AdaptPack {
  version: 1;
  school: string;
  /** 协议加域名，不带路径 */
  host: string;
  /** 登录入口的路径，不带参数 */
  entry?: string;
  system: SchoolSystemId;
  by: AdaptMethod;
  mapping: PageMapping | null;
  periods?: AdaptPeriod[];
  page: string;
  app: { version: string; platform: AdaptPlatform };
}

export const ADAPT_PACK_VERSION = 1;
export const ADAPT_PACK_MAX_BYTES = 64 * 1024;
const MAX_SCHOOL_CHARS = 40;
const MAX_ENTRY_CHARS = 200;
const MAX_ADAPT_PERIODS = 24;

function httpUrl(raw: string | null | undefined): URL | null {
  const text = raw?.trim() ?? '';
  if (text === '') return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    // 不带协议时要求像个域名，挡住 javascript:1 这类写法
    return url.hostname.includes('.') && !/[@\s]/.test(url.host) ? url : null;
  } catch {
    return null;
  }
}

/** 教务地址的协议与域名；不是网址时返回 null。 */
export function adaptHost(raw: string | null | undefined): string | null {
  return httpUrl(raw)?.origin ?? null;
}

/**
 * 登录入口的路径：去掉参数与会话号。
 * 带五位以上数字或很长的随机串时可能指向个人，整个不要。
 */
export function adaptEntryPath(raw: string | null | undefined): string | null {
  const url = httpUrl(raw);
  if (url === null) return null;
  const path = url.pathname.replace(/;[^/]*/g, '');
  if (path === '' || path === '/' || path.length > MAX_ENTRY_CHARS) return null;
  if (!/^[\w./~-]+$/.test(path) || /\d{5,}/.test(path)) return null;
  const random = path.split(/[/.]/).some((part) => part.length >= 20 && /\d/.test(part) && /[a-z]/i.test(part));
  return random ? null : path;
}

export interface AdaptPackInput {
  school: string;
  host: string;
  entry?: string | null;
  system: SchoolSystemId;
  by: AdaptMethod;
  mapping?: PageMapping | null | undefined;
  periods?: readonly AdaptPeriod[] | null;
  page: AdaptPage;
  app: AdaptPack['app'];
}

/** 组装适配包。没有填的可选项不写进去：接口遇到多余的字段会整份不收。 */
export function buildAdaptPack(input: AdaptPackInput): AdaptPack {
  const { mapping, entry, periods } = input;
  return {
    version: ADAPT_PACK_VERSION,
    school: [...input.school.trim()].slice(0, MAX_SCHOOL_CHARS).join(''),
    host: input.host,
    ...(entry === undefined || entry === null ? {} : { entry }),
    system: input.system,
    by: input.by,
    mapping:
      mapping === undefined || mapping === null
        ? null
        : {
            headerRow: mapping.headerRow,
            dayStartColumn: mapping.dayStartColumn,
            dayCount: mapping.dayCount,
            periodColumn: mapping.periodColumn,
          },
    ...(periods === undefined || periods === null || periods.length === 0
      ? {}
      : { periods: periods.slice(0, MAX_ADAPT_PERIODS).map(({ periodNo, start, end }) => ({ periodNo, start, end })) }),
    page: input.page.page,
    app: { version: input.app.version, platform: input.app.platform },
  };
}
