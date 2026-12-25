/**
 * 下载线路：解析线路清单、列出一个文件能走的线路、按设置筛选、按测速排先后。纯函数。
 *
 * 清单在官网维护，应用内置一份（`config/download-lines.json`）。它不签名，只决定从哪里下载：
 * 安装包的 SHA-256 与更新清单的签名照常核对，校验值不从线路清单读取。
 * 规则见 `docs/release/distribution.md` 的「选择线路」。
 */

import { GITHUB_MIRROR_AUTO, GITHUB_MIRROR_DIRECT, isCustomGithubMirror, type DownloadSourceChoice } from '@dawn-tick/core';
import builtInLines from '../config/download-lines.json' with { type: 'json' };
import type { DownloadSource } from './download-source.ts';
import { updateTaskCopy } from '../copy/update-task.ts';

export const LINE_LIST_MAX_BYTES = 64 * 1024;
const MAX_MIRRORS = 20;
const MAX_NAME_LENGTH = 40;

export interface LineMirror {
  id: string;
  name: string;
  /** 地址类型 → 写法，`{url}` 换成整个原地址，`{path}` 换成去掉来源开头后的部分 */
  urls: Record<string, string>;
}

export interface LineSource {
  id: string;
  name: string;
  /** 地址类型 → 原地址的开头 */
  bases: Record<string, string>;
  mirrors: LineMirror[];
}

/** 测速与换线的参数。 */
export interface LineProbe {
  bytes: number;
  timeoutMs: number;
  ttlHours: number;
  minBytesPerSecond: number;
  slowSeconds: number;
  restMinutes: number;
}

export interface LineList {
  version: number;
  sources: LineSource[];
  probe: LineProbe;
}

/** 一条下载线路；`id` 为 `site`、`github` 或 `github/<镜像代号>`。 */
export interface DownloadLine {
  id: string;
  name: string;
  url: string;
}

/** 「来源」与「镜像」两项设置。 */
export interface DownloadChoice {
  source: DownloadSourceChoice;
  /** auto、direct、镜像代号，或自定义的镜像地址 */
  mirror: string;
}

export const AUTO_CHOICE: DownloadChoice = { source: 'auto', mirror: GITHUB_MIRROR_AUTO };

/** 自定义镜像地址的线路代号。 */
const CUSTOM_LINE_ID = 'github/custom';

// —— 解析 ——

const HOST = /^(?=.{4,100}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
const BASE_URL = /^https:\/\/([^/?#@:]+)\/([A-Za-z0-9._~%/-]{0,200}\/)?$/;
const MIRROR_URL = /^https:\/\/([^/?#@:]+)\/([A-Za-z0-9._~%/-]{0,200}\/)?(\{url\}|\{path\})$/;
const ID = /^[a-z0-9][a-z0-9.-]{0,79}$/;

/** 参数的默认值与允许范围，超出范围用默认值。 */
const PROBE_LIMITS: Record<keyof LineProbe, { key: string; usual: number; min: number; max: number }> = {
  bytes: { key: 'bytes', usual: 256 * 1024, min: 64 * 1024, max: 1024 * 1024 },
  timeoutMs: { key: 'timeout_ms', usual: 5_000, min: 1_000, max: 20_000 },
  ttlHours: { key: 'ttl_hours', usual: 24, min: 1, max: 168 },
  minBytesPerSecond: { key: 'min_bytes_per_second', usual: 20 * 1024, min: 1024, max: 1024 * 1024 },
  slowSeconds: { key: 'slow_seconds', usual: 15, min: 5, max: 60 },
  restMinutes: { key: 'rest_minutes', usual: 60, min: 5, max: 1440 },
};

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** 只留 https、正经域名、不带账号端口参数的地址。 */
function addressesOf(value: unknown, shape: RegExp): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [kind, url] of Object.entries(recordOf(value) ?? {})) {
    if (typeof url !== 'string') continue;
    const host = shape.exec(url)?.[1];
    if (host !== undefined && HOST.test(host)) out[kind] = url;
  }
  return out;
}

function nameOf(value: unknown, id: string): string {
  return (typeof value === 'string' && value !== '' ? value : id).slice(0, MAX_NAME_LENGTH);
}

function isFreeId(value: unknown, taken: ReadonlySet<string>): value is string {
  return typeof value === 'string' && ID.test(value) && !taken.has(value);
}

function parseMirrors(value: unknown, bases: Record<string, string>): LineMirror[] {
  const taken = new Set<string>([GITHUB_MIRROR_AUTO, GITHUB_MIRROR_DIRECT]);
  const mirrors: LineMirror[] = [];
  for (const item of Array.isArray(value) ? value : []) {
    const record = recordOf(item);
    if (record === null || !isFreeId(record.id, taken)) continue;
    const urls = Object.fromEntries(
      Object.entries(addressesOf(record.urls, MIRROR_URL)).filter(([kind]) => Object.hasOwn(bases, kind)),
    );
    if (Object.keys(urls).length === 0) continue;
    taken.add(record.id);
    mirrors.push({ id: record.id, name: nameOf(record.name, record.id), urls });
  }
  return mirrors.slice(0, MAX_MIRRORS);
}

function parseProbe(value: unknown): LineProbe {
  const record = recordOf(value) ?? {};
  const read = (name: keyof LineProbe): number => {
    const { key, usual, min, max } = PROBE_LIMITS[name];
    const told = record[key];
    return typeof told === 'number' && Number.isInteger(told) && told >= min && told <= max ? told : usual;
  };
  return {
    bytes: read('bytes'),
    timeoutMs: read('timeoutMs'),
    ttlHours: read('ttlHours'),
    minBytesPerSecond: read('minBytesPerSecond'),
    slowSeconds: read('slowSeconds'),
    restMinutes: read('restMinutes'),
  };
}

/** 整份不认识时返回 null；写坏的来源和镜像只跳过它自己，多出来的键不管。 */
export function parseLineList(value: unknown): LineList | null {
  const raw = recordOf(value);
  if (raw === null || raw.schema !== 1 || !Number.isInteger(raw.version) || !Array.isArray(raw.sources)) return null;
  const taken = new Set<string>([GITHUB_MIRROR_AUTO]);
  const sources: LineSource[] = [];
  for (const item of raw.sources) {
    const record = recordOf(item);
    if (record === null || !isFreeId(record.id, taken)) continue;
    const bases = addressesOf(record.bases, BASE_URL);
    if (Object.keys(bases).length === 0) continue;
    taken.add(record.id);
    sources.push({ id: record.id, name: nameOf(record.name, record.id), bases, mirrors: parseMirrors(record.mirrors, bases) });
  }
  return { version: raw.version as number, sources, probe: parseProbe(raw.probe) };
}

export function parseLineListText(text: string): LineList | null {
  if (text.length > LINE_LIST_MAX_BYTES) return null;
  try {
    return parseLineList(JSON.parse(text));
  } catch {
    return null;
  }
}

function requireBuiltIn(): LineList {
  const list = parseLineList(builtInLines);
  if (list === null) throw new Error('内置线路清单格式不对');
  return list;
}

export const BUILT_IN_LINES: LineList = requireBuiltIn();

/** 刚取到的优先；没有时在上次存的与内置的里用版本大的。 */
export function pickLineList(fetched: LineList | null, saved: LineList | null, builtIn: LineList = BUILT_IN_LINES): LineList {
  if (fetched !== null) return fetched;
  return saved !== null && saved.version >= builtIn.version ? saved : builtIn;
}

// —— 列出与筛选 ——

/** 原地址对得上的类型；对上多种时取开头最长的。 */
function kindOf(source: LineSource, url: string): string | null {
  let best: string | null = null;
  for (const [kind, base] of Object.entries(source.bases)) {
    if (url.startsWith(base) && (best === null || base.length > source.bases[best]!.length)) best = kind;
  }
  return best;
}

function mirrorAddress(template: string, base: string, url: string): string {
  // 用函数作替换值：地址里的 `$` 不能被当成替换记号
  return template.replace('{path}', () => url.slice(base.length)).replace('{url}', () => url);
}

/** 同一个文件在各来源的原地址 → 能走的线路，先后与清单一致。清单里没有的来源只有它自己。 */
export function linesFor(list: LineList, urls: Partial<Record<string, string>>): DownloadLine[] {
  const known = list.sources.filter((source) => urls[source.id] !== undefined);
  const unknown = Object.keys(urls)
    .filter((id) => urls[id] !== undefined && !known.some((source) => source.id === id))
    .map((id): LineSource => ({ id, name: id, bases: {}, mirrors: [] }));
  return [...known, ...unknown].flatMap((source) => {
    const url = urls[source.id]!;
    const kind = kindOf(source, url);
    const mirrors = kind === null ? [] : source.mirrors.filter((mirror) => mirror.urls[kind] !== undefined);
    return [
      { id: source.id, name: source.name, url },
      ...mirrors.map((mirror) => ({
        id: `${source.id}/${mirror.id}`,
        name: updateTaskCopy.mirrorLine(source.name, mirror.name),
        url: mirrorAddress(mirror.urls[kind!]!, source.bases[kind!]!, url),
      })),
    ];
  });
}

/**
 * 按两项设置留下能走的线路。来源为自动或官网时不看镜像；选定一条时只留它，不在清单里则为空。
 * 自定义镜像地址不经过清单。
 */
export function chooseLines(lines: readonly DownloadLine[], choice: DownloadChoice): DownloadLine[] {
  const { source, mirror } = choice;
  if (source === 'auto') return [...lines];
  const mine = lines.filter((line) => sourceOfLine(line.id) === source);
  if (source !== 'github' || mirror === GITHUB_MIRROR_AUTO) return mine;
  if (isCustomGithubMirror(mirror)) {
    const direct = mine.find((line) => line.id === 'github');
    if (direct === undefined) return [];
    const name = updateTaskCopy.mirrorLine(direct.name, new URL(mirror).host);
    return [{ id: CUSTOM_LINE_ID, name, url: `${mirror}/${direct.url}` }];
  }
  const id = mirror === GITHUB_MIRROR_DIRECT ? 'github' : `github/${mirror}`;
  return mine.filter((line) => line.id === id);
}

export function sourceOfLine(id: string): string {
  return id.split('/')[0]!;
}

/** 要不要线路清单：只用官网、直连，或自己填了镜像地址时不用。 */
export function needsLineList({ source, mirror }: DownloadChoice): boolean {
  return source === 'auto' || (source === 'github' && mirror !== GITHUB_MIRROR_DIRECT && !isCustomGithubMirror(mirror));
}

/** GitHub 镜像的可选项。 */
export function githubMirrorsOf(list: LineList): LineMirror[] {
  return list.sources.find((source) => source.id === 'github')?.mirrors ?? [];
}

/** 开发版只发布在 GitHub：来源选了官网时按 GitHub 自动处理。 */
export function choiceForFeed(choice: DownloadChoice, feed: 'dev' | 'beta' | 'release'): DownloadChoice {
  return feed === 'dev' && choice.source === 'site' ? { source: 'github', mirror: GITHUB_MIRROR_AUTO } : choice;
}

/** 检查更新时读 GitHub 上清单的安排。 */
export interface ManifestRoute {
  source: DownloadSource;
  /** 来源为自动：选中的来源失败时换另一个 */
  fallback: boolean;
  /** 选定的镜像写法；空串为直连 */
  mirror: string;
  /** 镜像为自动：直连失败时依次可用的镜像写法 */
  backupMirrors: string[];
}

export function manifestRouteOf(choice: DownloadChoice, list: LineList): ManifestRoute {
  const templates = githubMirrorsOf(list).flatMap((mirror) =>
    mirror.urls.raw === undefined ? [] : [{ id: mirror.id, url: mirror.urls.raw }],
  );
  const automatic = choice.source === 'auto' || choice.mirror === GITHUB_MIRROR_AUTO;
  const chosen = isCustomGithubMirror(choice.mirror)
    ? choice.mirror
    : (templates.find((mirror) => mirror.id === choice.mirror)?.url ?? '');
  return {
    source: choice.source === 'github' ? 'github' : 'site',
    fallback: choice.source === 'auto',
    mirror: automatic ? '' : chosen,
    backupMirrors: automatic ? templates.map((mirror) => mirror.url) : [],
  };
}

// —— 排先后 ——

/** 差距在两成以内算一样快。 */
const SAME_SPEED_RATIO = 0.8;

/** 由快到慢；速度相近的照清单先后，没测通的（0 或缺失）排在最后。 */
export function orderLines(lines: readonly DownloadLine[], speeds: ReadonlyMap<string, number>): DownloadLine[] {
  const speedOf = (line: DownloadLine): number => speeds.get(line.id) ?? 0;
  const left = lines.filter((line) => speedOf(line) > 0);
  const ordered: DownloadLine[] = [];
  while (left.length > 0) {
    const top = Math.max(...left.map(speedOf));
    const index = left.findIndex((line) => speedOf(line) >= top * SAME_SPEED_RATIO);
    ordered.push(...left.splice(index, 1));
  }
  return [...ordered, ...lines.filter((line) => speedOf(line) <= 0)];
}
