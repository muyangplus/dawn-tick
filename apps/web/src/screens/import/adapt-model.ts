import {
  adaptEntryPath,
  adaptHost,
  buildAdaptPack,
  detectSystem,
  systemEntry,
  type AdaptMethod,
  type AdaptPage,
  type AdaptPack,
  type AdaptPeriod,
  type AdaptPlatform,
  type ImportedSchedule,
  type PageMapping,
  type SchoolEntry,
} from '@dawn-tick/core';
import type { AdaptPromptMemory } from '../../lib/adapt-memory.ts';

/** 一次识别的来历：导入成功后据此判断要不要问、能传什么。只留在内存里。 */
export interface ImportOrigin {
  /** 去掉书签标记后的页面内容 */
  html: string;
  totalWeeks: number;
  by: AdaptMethod;
  mapping: PageMapping | null;
  schedules: readonly ImportedSchedule[];
  /** 课表页面的地址 */
  pageUrl: string | null;
  /** 从内嵌窗口打开的登录入口 */
  entryUrl: string | null;
}

export function originHost(origin: ImportOrigin): string | null {
  return adaptHost(origin.pageUrl) ?? adaptHost(origin.entryUrl);
}

/** 登录入口的路径；和课表页面不在同一个域名时不带。 */
export function originEntry(origin: ImportOrigin): string | null {
  if (origin.entryUrl === null || adaptHost(origin.entryUrl) !== originHost(origin)) return null;
  return adaptEntryPath(origin.entryUrl);
}

export function askedKeys(school: string | null, host: string | null): string[] {
  return [school, host].filter((key): key is string => key !== null && key !== '');
}

export interface AdaptPromptInput {
  origin: ImportOrigin | null;
  school: string | null;
  /** 预设里有没有这所学校 */
  known: boolean;
  memory: AdaptPromptMemory;
}

/** 学校还没有预设，或者靠手动指定、AI 才认出来时才问；同一所学校只问一次。 */
export function shouldAskAdapt({ origin, school, known, memory }: AdaptPromptInput): boolean {
  if (origin === null || origin.by === 'failed' || memory.muted) return false;
  if (known && origin.by === 'auto') return false;
  return !askedKeys(school, originHost(origin)).some((key) => memory.asked.includes(key));
}

/** 教务网址是否已经在预设的学校入口里。 */
export function hostKnown(entries: readonly SchoolEntry[], host: string | null): boolean {
  return host !== null && entries.some((entry) => adaptHost(entry.url) === host);
}

export interface AdaptForm {
  school: string;
  host: string;
  includeEntry: boolean;
  includePeriods: boolean;
}

export interface AdaptPackContext {
  origin: ImportOrigin;
  page: AdaptPage;
  periods: readonly AdaptPeriod[];
  app: { version: string; platform: AdaptPlatform };
}

/** 按表单组装；学校或网址没填好时返回 null。 */
export function packFromForm(form: AdaptForm, context: AdaptPackContext): AdaptPack | null {
  const host = adaptHost(form.host);
  if (host === null || form.school.trim() === '') return null;
  const { origin, page, periods, app } = context;
  const detected = detectSystem(origin.html).id;
  const system = systemEntry(detected as SchoolEntry['system']).id;
  return buildAdaptPack({
    school: form.school,
    host,
    entry: form.includeEntry && host === originHost(origin) ? originEntry(origin) : null,
    system: system === detected ? system : 'other',
    by: origin.by,
    mapping: origin.mapping,
    periods: form.includePeriods ? periods : null,
    page,
    app,
  });
}
