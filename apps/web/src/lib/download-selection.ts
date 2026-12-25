/**
 * 下载源选择：10 分钟会话缓存、自动选择（官网优先）、手动指定与界面文案。
 *
 * 与探测分离：本模块只消费 `probeAllSources` 的结果，单测可用假探测数组，
 * 不重复实现网络逻辑。
 */

import type { DownloadSourceChoice } from '@dawn-tick/core';
import { DOWNLOAD_SOURCE_LABEL, sourceForFeed, type DownloadSource } from './download-source.ts';
import { probeAllSources, type ProbeOptions, type SourceProbe } from './download-probe.ts';
import { appUpdateCopy } from '../copy/app-update.ts';
import { updateTaskCopy } from '../copy/update-task.ts';

/** 自动探测结果按会话缓存 10 分钟；「重新检测」用 fresh 强制刷新。 */
export const DOWNLOAD_SOURCE_CACHE_TTL_MS = 10 * 60_000;

export type SourceReason = 'manual' | 'preferred' | 'fallback' | 'default-github';

export interface DownloadSourceResolution {
  preference: DownloadSourceChoice;
  source: DownloadSource;
  reason: SourceReason;
  /** 最近一次探测结果；手动指定且未检测时为空数组 */
  probes: SourceProbe[];
  /** 是否命中会话缓存 */
  cached: boolean;
}

interface CacheEntry {
  at: number;
  feed: string;
  mirror: string;
  resolution: DownloadSourceResolution;
}

let cached: CacheEntry | null = null;

/** 清空会话缓存：单测、冒烟与「重新检测」之外的强制刷新用。 */
export function resetDownloadSourceCache(): void {
  cached = null;
}

function pickSource(probes: readonly SourceProbe[]): { source: DownloadSource; reason: SourceReason } {
  const reachable = probes.filter((probe) => probe.ok);
  if (reachable.length === 0) return { source: 'github', reason: 'default-github' };
  // 不比快慢：官网按连接限速，单条测速会把它排到后面，而下载是 4 条并发
  if (reachable.some((probe) => probe.source === 'site')) return { source: 'site', reason: 'preferred' };
  return { source: 'github', reason: 'fallback' };
}

export interface ResolveOptions extends ProbeOptions {
  /** 跳过缓存，重新并发探测 */
  fresh?: boolean;
}

/**
 * 解析本次要用的下载源：
 * - 手动指定直接返回，不探测；开发版只有 GitHub；
 * - `auto` 命中 10 分钟缓存时直接复用，否则并发探测，官网可用就用官网，否则用 GitHub。
 */
export async function resolveDownloadSource(
  preference: DownloadSourceChoice,
  fetchImpl: typeof fetch,
  options: ResolveOptions = {},
): Promise<DownloadSourceResolution> {
  const now = options.now ?? Date.now;
  const feed = options.feed ?? 'release';
  if (preference !== 'auto') {
    return manualResolution(sourceForFeed(preference, feed), [], preference);
  }
  const mirror = options.mirror ?? '';
  if (
    options.fresh !== true &&
    cached !== null &&
    cached.feed === feed &&
    cached.mirror === mirror &&
    now() - cached.at < DOWNLOAD_SOURCE_CACHE_TTL_MS
  ) {
    return { ...cached.resolution, cached: true };
  }
  const probes = await probeAllSources(fetchImpl, options);
  const picked = pickSource(probes);
  const resolution: DownloadSourceResolution = {
    preference,
    source: picked.source,
    reason: picked.reason,
    probes,
    cached: false,
  };
  cached = { at: now(), feed, mirror, resolution };
  return resolution;
}

/** 手动指定时「重新检测」得到的组合：源不变，只补上探测结果供界面显示。 */
export function manualResolution(
  source: DownloadSource,
  probes: SourceProbe[],
  preference: DownloadSource = source,
): DownloadSourceResolution {
  return { preference, source, reason: 'manual', probes, cached: false };
}

// —— 文案（纯函数，界面与冒烟共用） ——

/** 单源探测结果：`官网（120ms / 32KB）` / `GitHub（不可用）`。 */
export function describeProbe(probe: SourceProbe): string {
  const name = DOWNLOAD_SOURCE_LABEL[probe.source];
  const label = probe.mirrored === true ? updateTaskCopy.mirroredSource(name) : name;
  if (!probe.ok) return appUpdateCopy.source.unavailable(label);
  const latency = Math.max(1, Math.round(probe.latencyMs));
  const bytes = probe.kind === 'asset' && probe.bytes !== undefined ? ` / ${Math.round(probe.bytes / 1024)}KB` : '';
  return appUpdateCopy.source.probed(label, latency, bytes, probe.degraded);
}

/** 状态行：自动显示两个源与耗时；手动显示当前源（重新检测后追加探测结果）。 */
export function describeSourceLine(resolution: DownloadSourceResolution | null): string {
  if (resolution === null) return appUpdateCopy.source.probing;
  const label = DOWNLOAD_SOURCE_LABEL[resolution.source];
  if (resolution.preference !== 'auto') {
    if (resolution.probes.length === 0) return appUpdateCopy.source.manual(label);
    return appUpdateCopy.source.manualProbed(label, resolution.probes.map(describeProbe).join(' · '));
  }
  const picked = resolution.probes.find((probe) => probe.source === resolution.source);
  const others = resolution.probes.filter((probe) => probe.source !== resolution.source);
  const parts = [...(picked === undefined ? [] : [picked]), ...others].map(describeProbe);
  return appUpdateCopy.source.auto(parts.join(' · '), picked?.degraded === true);
}
