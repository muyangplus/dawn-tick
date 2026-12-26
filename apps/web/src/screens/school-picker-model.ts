// 纯逻辑（不含 JSX）：入口匹配、`adapterInfo` 徽标、作息定位、`requestSchoolUrl`。
// 筛选与分组依赖学校目录（约 400 KB），放在 `school-directory-model.ts`，只随选校界面加载；本文件不要引入它。
// 目录检索只有一条路径：组件直接调 core 的 `searchSchools`（名字/拼音/标签/省份）；
// 本文件不再包一层检索，`SchoolEntry` 只负责「入口匹配与 URL 构造」。
// 已适配 = 系统 id 有效 且 `systems` 含该系统 且 `parserPath` 非空；`schools`.`system` 恒空。
import {
  BUILTIN_PRESET_SNAPSHOT,
  DEFAULT_TIMETABLE_ID,
  entryUrlFor,
  findTimetable,
  presetToTimeSlots,
  replaceTimeSlots,
  type SchoolEntry,
  type SchoolSystem,
  type Storage,
} from '@dawn-tick/core';
import type { School } from '@dawn-tick/core/schools';
import { errorMessage } from '../lib/errors.ts';
import {
  presetIndexFromSnapshot,
  resolvePresetSource,
  type PresetIndex,
  type PresetIndexSchool,
  type PresetSnapshot,
} from '../preset-update.ts';
import { schoolCopy } from '../copy/timetable-school.ts';

export type { School };

// —— 请求适配：GitHub Issue 模板；地址只写在这一处，换仓库或模板改名只改这里。 ——
/** Issue 新建页 */
export const PRESET_ISSUE_NEW_URL = 'https://github.com/muyangplus/dawn-tick-presets/issues/new';
/** 「请求学校适配」Issue 表单的模板文件名 */
export const REQUEST_SCHOOL_TEMPLATE = 'request-school.yml';
/** 底部固定入口的默认标题 */
export const REQUEST_SCHOOL_DEFAULT_TITLE = schoolCopy.issueDefaultTitle;

/** 生成「提交学校信息 / 请求适配」的 Issue 地址；传校名则写进 `title`，不传用默认标题。 */
export function requestSchoolUrl(schoolName?: string): string {
  const title = schoolName === undefined || schoolName.trim() === '' ? REQUEST_SCHOOL_DEFAULT_TITLE : schoolCopy.issueTitle(schoolName.trim());
  return `${PRESET_ISSUE_NEW_URL}?template=${REQUEST_SCHOOL_TEMPLATE}&title=${encodeURIComponent(title)}`;
}

/** 每行的次要行文案：`标签 · 门类`。 */
export function schoolSubtitle(school: School): string {
  const parts = [school.tags.join(' / '), school.category ?? ''].filter((part) => part.trim() !== '');
  return parts.join(' · ');
}

// —— 预设上下文：索引 + 快照（适配徽标与作息定位的共同输入）——

/** 当前生效的预设：版本、索引、快照。`index` 为 null 时 `problem` 说明原因。 */
export interface PresetContext {
  version: string;
  kind: 'builtin' | 'cached';
  index: PresetIndex | null;
  /** 索引不可用时的可读原因（界面只用来提示，不弹错） */
  problem: string | null;
  /** 用于在 `sources` 里定位学校作息文件；拿不到时为 null */
  snapshot: PresetSnapshot | null;
}

/** 读当前生效的预设：缓存快照（版本更高且哈希可信）优先，否则内置；解析失败给 `index: null` 与原因。 */
export async function loadPresetContext(storage: Storage): Promise<PresetContext> {
  const source = await resolvePresetSource(storage);
  const snapshot = source.snapshot ?? (BUILTIN_PRESET_SNAPSHOT as unknown as PresetSnapshot);
  let index: PresetIndex | null = null;
  let problem: string | null = null;
  try {
    index = presetIndexFromSnapshot(snapshot);
  } catch (cause: unknown) {
    problem = errorMessage(cause);
  }
  return { version: source.version, kind: source.kind, index, problem, snapshot };
}

/** 索引里一条学校条目的可选字段都是 unknown，这里逐个收敛成字符串。 */
function textOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text === '' ? null : text;
}

function aliasesOf(entry: PresetIndexSchool): string[] {
  const raw = entry['aliases'];
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => textOf(item)).filter((item): item is string => item !== null);
}

/** 通用作息（`generic` / `default`）不是某一所学校，匹配时跳过。 */
function isGenericEntry(entry: PresetIndexSchool): boolean {
  return entry['generic'] === true || entry['default'] === true;
}

/** 在预设索引里找这所学校：先按 id，再按校名，再按简称/别名；两处 id 口径不同，名称匹配是主路径。 */
export function findIndexSchool(index: PresetIndex, school: School): PresetIndexSchool | undefined {
  const wanted = [school.id, school.name, school.shortName]
    .map((value) => textOf(value))
    .filter((value): value is string => value !== null);
  if (wanted.length === 0) return undefined;
  return index.schools.find((entry) => {
    if (isGenericEntry(entry)) return false;
    if (wanted.includes(entry.id) || wanted.includes(entry.name)) return true;
    return aliasesOf(entry).some((alias) => wanted.includes(alias));
  });
}

/** 适配徽标的判定结果。`reason` 为空表示已适配。 */
export interface AdapterInfo {
  adapted: boolean;
  /** 判定用到的教务系统 id（已适配或「系统存在但缺解析脚本」时非空） */
  systemId: string | null;
  systemName: string | null;
  /** 未适配的原因，用于提示与测试断言 */
  reason: string;
}

/** 判定「已适配 / 暂未适配」：系统 id 取目录 `school.system` → 索引条目 `system`，且 `systems` 里能找到它、`parserPath` 非空。 */
export function adapterInfo(context: PresetContext | null, school: School): AdapterInfo {
  const miss = (reason: string, systemId: string | null = null, systemName: string | null = null): AdapterInfo => ({
    adapted: false,
    systemId,
    systemName,
    reason,
  });

  if (context === null) return miss(schoolCopy.presetReading);
  const index = context.index;
  if (index === null) return miss(context.problem ?? schoolCopy.indexUnavailable);

  const entry = findIndexSchool(index, school);
  const entrySystem = entry === undefined ? null : textOf(entry.system);
  const systemId = textOf(school.system) ?? entrySystem;
  if (systemId === null) return miss(schoolCopy.noSystemForSchool);

  const system = index.systems.find((item) => item.id.toLowerCase() === systemId.toLowerCase());
  if (system === undefined) return miss(schoolCopy.systemMissing(systemId), systemId);

  const parserPath = textOf(system.parserPath);
  const systemName = textOf(system.name) ?? systemId;
  if (parserPath === null) return miss(schoolCopy.noParser(systemName), systemId, systemName);
  return { adapted: true, systemId, systemName, reason: '' };
}

/** 适配徽标的文案：已适配时带预设版本，未适配时就是「暂未适配」。 */
export function adapterBadgeText(info: AdapterInfo, presetVersion: string): string {
  return info.adapted ? schoolCopy.adapted(presetVersion) : schoolCopy.notAdapted;
}

// —— 学校作息定位 ——

/** 快照 `sources` 里的一条来源文件（只取定位需要的两个字段）。 */
export interface PresetSourceFile {
  id: string;
  path: string;
}

/** 把快照 `sources.timetables` / `sources.systems` 收敛成 `{ id, path }` 列表。 */
export function readSourceFiles(raw: unknown): PresetSourceFile[] {
  if (!Array.isArray(raw)) return [];
  const files: PresetSourceFile[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const id = textOf(record['id']);
    const path = textOf(record['path']);
    if (id === null || path === null) continue;
    files.push({ id, path });
  }
  return files;
}

/** `presets/schools/usts/school.json` → `presets/schools/usts`（路径的目录部分）。 */
export function schoolDirOf(path: string): string {
  const parts = path.split('/');
  parts.pop();
  return parts.join('/');
}

/** 在快照清单里定位某校作息来源：优先同 id，其次同目录（索引给 `school.json`，清单 `path` 是历史契约 `timetable.json`）。 */
export function locateTimetableSource(context: PresetContext, entry: PresetIndexSchool): PresetSourceFile | null {
  const timetablePath = textOf(entry.timetablePath);
  if (timetablePath === null) return null;
  const files = readSourceFiles(context.snapshot?.sources?.timetables);
  const byId = files.find((file) => file.id.toLowerCase() === entry.id.toLowerCase());
  if (byId !== undefined) return byId;
  const dir = schoolDirOf(timetablePath);
  return files.find((file) => schoolDirOf(file.path) === dir) ?? null;
}

/** 一所学校能套用哪套作息。`found` 为假时调用方应回退内置通用作息。 */
export interface SchoolTimetableResolution {
  found: boolean;
  /** 实际生效的作息 id（找到专属作息时就是预设里该校的 id） */
  timetableId: string | null;
  /** 作息节次（找到时才非空） */
  periods: { periodNo: number; start: string; end: string }[];
  /** 快照里定位到的作息来源路径 */
  sourcePath: string | null;
  reason: string;
}

/** 专属作息判定：索引有 `timetablePath` + 快照清单能定位 + 生效预设含正文；缺一则套内置通用作息。 */
export function resolveSchoolTimetable(context: PresetContext | null, school: School): SchoolTimetableResolution {
  const miss = (reason: string): SchoolTimetableResolution => ({
    found: false,
    timetableId: null,
    periods: [],
    sourcePath: null,
    reason,
  });

  if (context === null) return miss(schoolCopy.presetReading);
  const index = context.index;
  if (index === null) return miss(context.problem ?? schoolCopy.indexUnavailable);

  const entry = findIndexSchool(index, school);
  if (entry === undefined) return miss(schoolCopy.schoolMissing);
  if (textOf(entry.timetablePath) === null) return miss(schoolCopy.noTimetablePath);

  const source = locateTimetableSource(context, entry);
  if (source === null) return miss(schoolCopy.noTimetableInSnapshot);

  const preset = findTimetable(entry.id);
  if (preset === undefined || preset.periods.length === 0) return miss(schoolCopy.timetableMissing(entry.id));
  return {
    found: true,
    timetableId: preset.id,
    periods: preset.periods.map((period) => ({ ...period })),
    sourcePath: source.path,
    reason: '',
  };
}

// —— 按学校套用作息（作息卡片与首次引导共用）——

/** 套用结果：`exclusive` 为假表示该校没有专属作息，套的是内置通用作息。 */
export interface SchoolTimetableApplyResult {
  timetableId: string;
  timetableName: string;
  periods: number;
  exclusive: boolean;
  source: string | null;
  /** 一句可直接显示的结果说明 */
  message: string;
}

/** 按学校套用整张时间表：专属作息优先，否则回退内置通用；只在写库失败时抛出。 */
export async function applySchoolTimetable(
  storage: Storage,
  semesterId: string,
  school: School,
): Promise<SchoolTimetableApplyResult> {
  const context = await loadPresetContext(storage);
  const resolution = resolveSchoolTimetable(context, school);
  const exclusive = resolution.found ? findTimetable(resolution.timetableId ?? '') : undefined;
  const chosen = exclusive ?? findTimetable(DEFAULT_TIMETABLE_ID);
  if (chosen === undefined) throw new Error(schoolCopy.fallbackUnavailable);
  await replaceTimeSlots(storage, semesterId, presetToTimeSlots(chosen));
  const found = exclusive !== undefined;
  return {
    timetableId: chosen.id,
    timetableName: chosen.name,
    periods: chosen.periods.length,
    exclusive: found,
    source: found ? (resolution.sourcePath ?? chosen.source ?? null) : (chosen.source ?? null),
    message: found
      ? schoolCopy.appliedMessageExclusive(school.name, chosen.periods.length)
      : schoolCopy.appliedMessageFallback,
  };
}

/** 预设索引里带教务入口的学校；系统不认识时按「其他」处理。 */
export function presetSchoolEntries(index: PresetIndex): SchoolEntry[] {
  return index.schools.flatMap((entry): SchoolEntry[] => {
    const url = textOf(entry['entryUrl']);
    if (url === null || !/^https?:\/\//i.test(url) || isGenericEntry(entry)) return [];
    const system = index.systems.find((item) => item.id === entry.system)?.id ?? 'other';
    return [{ id: entry.id, name: entry.name, system: system as SchoolSystem, url, source: 'builtin' }];
  });
}

// —— 内置/已保存教务条目 ↔ 目录学校的入口匹配 ——

/** 一条入口匹配：命中的教务条目 + 已构造好的登录地址。 */
export interface EntryMatch {
  entry: SchoolEntry;
  /** 登录地址：条目只有域名时按系统模板补入口路径，已带路径时原样使用 */
  url: string;
}

/**
 * 给一所目录学校找对应的教务条目，并构造可直接打开的登录地址。
 *
 * 只做**入口匹配与 URL 构造**：校名/拼音/标签/省份的检索统一走 `searchSchools`，
 * 这里只回答「这所学校的内置/已保存入口是哪一个、地址是什么」。
 * 匹配顺序先 id、后校名（`mergeSchools` 已保证同 id 时用户条目优先）。
 */
export function matchingEntrySchools(
  entries: readonly SchoolEntry[],
  school: School,
): EntryMatch | undefined {
  const entry =
    entries.find((item) => item.id === school.id) ?? entries.find((item) => item.name === school.name);
  if (entry === undefined) return undefined;
  return { entry, url: entryUrlFor(entry.system, entry.url) };
}
