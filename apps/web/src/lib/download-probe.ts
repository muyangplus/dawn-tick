/**
 * 下载源探测：先读清单，再读一小段安装包，与真实下载走同一条链路。
 *
 * 边界：
 * - 纯逻辑 + 注入 fetch 与时钟，单测不碰真实网络；
 * - 官网读已签名的清单并验签，GitHub 读渠道分支的 version.json；
 * - GitHub 的清单取不到时退化成「仓库可达」并标记 degraded。
 */

import type { VersionFile, VersionFiles } from './assets-mirror.ts';
import { assetsFileUrl, assetsSignedVersionUrl, assetsVersionUrl, parseAssetsVersion } from './assets-mirror.ts';
import { mirroredUrl } from './github-mirror.ts';
import { DOWNLOAD_SOURCES, GITHUB, sourceForFeed, type DownloadSource } from './download-source.ts';
import { UPDATE_PUBLIC_KEYS, openSignedManifest } from './signed-manifest.ts';
import { errorMessage } from './errors.ts';
import { appUpdateCopy } from '../copy/app-update.ts';

/** 单次探测的超时：两个源并发，界面最多等这么久。 */
export const PROBE_TIMEOUT_MS = 2500;

/** 资产探测读取的字节数：version.json 太小，改成从真实安装包读取 256KB 再计时。 */
export const PROBE_ASSET_BYTES = 256 * 1024;

/** 官网每条连接限 128KB/s，只确认能下载，读多了会超时。 */
export const SITE_PROBE_BYTES = 32 * 1024;

/** 探测默认用哪个渠道分支（调用方应按当前更新渠道传入，避免正式版分支未生成时全判降级）。 */
export const PROBE_FEED = 'release' as const;

export interface ProbeOptions {
  timeoutMs?: number;
  /** 当前更新渠道：决定读 assets 仓库的 dev/beta/release 哪个分支 */
  feed?: 'dev' | 'beta' | 'release';
  /** GitHub 镜像地址；空串或缺省时只探测直连 */
  mirror?: string;
  /** 官网清单验签用的公钥；缺省用内置的 */
  publicKeys?: readonly string[];
  /** 时钟注入：单测用它构造确定性的耗时 */
  now?: () => number;
}

export interface SourceProbe {
  source: DownloadSource;
  /** 是否完成探测（超时、网络错误、HTTP 错误都算失败） */
  ok: boolean;
  /** 完成耗时（毫秒）：失败时也记录，便于界面显示「不可用」 */
  latencyMs: number;
  /** 只确认了仓库可达、没有取到该渠道的 version.json（该渠道未发版） */
  degraded: boolean;
  error: string | null;
  /** 探测用到的最后一个地址（排障用） */
  url: string | null;
  /** 探测方式：真实资产分块下载 > 仓库可达性（旧版还有 version.json） */
  kind?: 'asset' | 'version' | 'reachability';
  /** 结果来自 GitHub 镜像 */
  mirrored?: boolean;
  /** 资产探测实际读到的字节数（界面显示用） */
  bytes?: number;
}

export interface AssetProbeResult {
  ok: boolean;
  latencyMs: number;
  bytes: number;
  error: string | null;
}

/** 从 version.json 的文件表里挑探测包：便携 zip > apk > web > 安装程序。 */
export function pickProbeFile(files: VersionFiles): VersionFile | null {
  return files.windowsPortable ?? files.android ?? files.web ?? files.windowsSetup ?? null;
}

/**
 * 从真实资产地址读一小段（默认 256KB）并计时：比 JSON 探测更能反映下载速度。
 *
 * - 用 Range 只要前 N 字节；服务端忽略 Range（200 全量）时读到 N 字节就主动取消；
 * - 时钟与 fetch 可注入，单测用假流构造确定性结果。
 */
export async function probeAssetChunk(
  url: string,
  fetchImpl: typeof fetch,
  options: ProbeOptions & { maxBytes?: number } = {},
): Promise<AssetProbeResult> {
  const now = options.now ?? Date.now;
  const maxBytes = options.maxBytes ?? PROBE_ASSET_BYTES;
  const started = now();
  const timerMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(appUpdateCopy.probe.timeout));
    }, Math.max(1, timerMs));
  });
  try {
    const response = await Promise.race([
      fetchImpl(url, {
        headers: { range: `bytes=0-${Math.max(0, maxBytes - 1)}` },
        signal: controller.signal,
      }),
      timeout,
    ]);
    if (!response.ok) throw new Error(appUpdateCopy.probe.httpStatus(response.status));
    let bytes = 0;
    const reader = response.body?.getReader();
    if (reader === undefined) {
      const buffer = await Promise.race([response.arrayBuffer(), timeout]);
      bytes = Math.min(buffer.byteLength, maxBytes);
    } else {
      while (bytes < maxBytes) {
        const { done, value } = await Promise.race([reader.read(), timeout]);
        if (done) break;
        bytes += value.byteLength;
        if (bytes >= maxBytes) {
          void reader.cancel().catch(() => {});
          break;
        }
      }
    }
    if (bytes <= 0) throw new Error(appUpdateCopy.probe.noData);
    return { ok: true, latencyMs: Math.max(1, now() - started), bytes, error: null };
  } catch (cause: unknown) {
    const message = errorMessage(cause);
    return {
      ok: false,
      latencyMs: Math.max(0, now() - started),
      bytes: 0,
      error: /abort|timeout|超时/i.test(message) ? appUpdateCopy.probe.timeout : describeProbeError(cause),
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 一次带超时的 JSON 请求：HTTP 非 2xx、解析失败、超时都抛可读错误。 */
async function requestJson(fetchImpl: typeof fetch, url: string, timeoutMs: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(appUpdateCopy.probe.timeout)), Math.max(1, timeoutMs));
  });
  try {
    const response = await Promise.race([
      fetchImpl(url, { headers: { accept: 'application/json' } }),
      timeout,
    ]);
    if (!response.ok) throw new Error(appUpdateCopy.probe.httpStatus(response.status));
    return await Promise.race([response.json() as Promise<unknown>, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function describeProbeError(cause: unknown): string {
  const message = errorMessage(cause);
  if (/timeout|超时/i.test(message)) return appUpdateCopy.probe.timeout;
  if (/返回 \d+/.test(message)) return message;
  return appUpdateCopy.probe.unreachable(message);
}

function remainingOf(deadline: number, now: () => number): number {
  return Math.max(1, deadline - now());
}

/** 可达性探测：raw 优先（快），失败再用 contents API。 */
const REACHABILITY_URLS = [
  GITHUB.raw(GITHUB.repo, GITHUB.branch, 'package.json'),
  `${GITHUB.api}/${GITHUB.repo}/contents/package.json`,
];

/**
 * 配置了镜像时，GitHub 的直连与镜像并发探测：镜像能取到产物就用镜像的结果，与下载时先走镜像一致。
 * 测速数据不会被安装，这里不验签。
 */
export async function probeSource(
  source: DownloadSource,
  fetchImpl: typeof fetch,
  options: ProbeOptions = {},
): Promise<SourceProbe> {
  if (source !== 'github' || options.mirror === undefined || options.mirror === '') {
    return probeRoute(source, fetchImpl, options, null);
  }
  const [mirrored, direct] = await Promise.all([
    probeRoute(source, fetchImpl, options, options.mirror),
    probeRoute(source, fetchImpl, options, null),
  ]);
  return mirrored.ok ? mirrored : direct;
}

/**
 * 探测一条线路：读清单，再读其中便携包的一小段。
 * GitHub 直连取不到清单时退化成「仓库可达」并标记 degraded。
 */
async function probeRoute(
  source: DownloadSource,
  fetchImpl: typeof fetch,
  options: ProbeOptions,
  mirror: string | null,
): Promise<SourceProbe> {
  const route = (url: string): string => (mirror === null ? url : (mirroredUrl(mirror, url) ?? url));
  const now = options.now ?? Date.now;
  const started = now();
  const deadline = started + (options.timeoutMs ?? PROBE_TIMEOUT_MS);
  let lastUrl: string | null = null;
  let lastError: string = appUpdateCopy.probe.failed;
  const fail = (url: string, cause: unknown): void => {
    lastUrl = url;
    lastError = describeProbeError(cause);
  };
  const done = (
    ok: boolean,
    degraded: boolean,
    url: string | null,
    extra: { kind?: SourceProbe['kind']; bytes?: number } = {},
  ): SourceProbe => ({
    source,
    ok,
    degraded,
    latencyMs: Math.max(0, now() - started),
    error: ok ? null : lastError,
    url,
    ...(mirror === null ? {} : { mirrored: true }),
    ...(extra.kind === undefined ? {} : { kind: extra.kind }),
    ...(extra.bytes === undefined ? {} : { bytes: extra.bytes }),
  });

  // ① 清单 + 一小段便携包：与真实下载同一条链路
  const feed = options.feed ?? PROBE_FEED;
  const versionUrl = source === 'site' ? assetsSignedVersionUrl('site', feed) : route(assetsVersionUrl('github', feed));
  try {
    let value = await requestJson(fetchImpl, versionUrl, remainingOf(deadline, now));
    if (source === 'site') {
      const opened = await openSignedManifest(value, options.publicKeys ?? UPDATE_PUBLIC_KEYS);
      if (!opened.ok) throw new Error(opened.error);
      value = opened.value;
    }
    const parsed = parseAssetsVersion(value);
    if (!parsed.ok) {
      fail(versionUrl, new Error(parsed.error));
    } else {
      const file = pickProbeFile(parsed.manifest.files);
      if (file === null) {
        fail(versionUrl, new Error(appUpdateCopy.probe.noProbeFile));
      } else {
        const assetUrl = route(assetsFileUrl(source, feed, file.name));
        const chunk = await probeAssetChunk(assetUrl, fetchImpl, {
          timeoutMs: remainingOf(deadline, now),
          now,
          ...(source === 'site' ? { maxBytes: SITE_PROBE_BYTES } : {}),
        });
        if (chunk.ok) return done(true, false, assetUrl, { kind: 'asset', bytes: chunk.bytes });
        fail(assetUrl, new Error(chunk.error ?? appUpdateCopy.probe.assetFailed));
      }
    }
  } catch (cause: unknown) {
    fail(versionUrl, cause);
  }

  // 官网和镜像只看能否取到产物，仓库可达性由直连 GitHub 那一路判断
  if (source === 'site' || mirror !== null) return done(false, false, lastUrl);

  // ② 退化：仓库可达即视为可尝试
  for (const url of REACHABILITY_URLS) {
    try {
      await requestJson(fetchImpl, url, remainingOf(deadline, now));
      return done(true, true, url, { kind: 'reachability' });
    } catch (cause: unknown) {
      fail(url, cause);
    }
  }
  return done(false, false, lastUrl);
}

/** 并发探测该渠道可用的源；返回顺序固定为官网、GitHub（界面按它展示），开发版只有 GitHub。 */
export async function probeAllSources(
  fetchImpl: typeof fetch,
  options: ProbeOptions = {},
): Promise<SourceProbe[]> {
  const feed = options.feed ?? PROBE_FEED;
  const sources = DOWNLOAD_SOURCES.filter((source) => sourceForFeed(source, feed) === source);
  return Promise.all(sources.map((source) => probeSource(source, fetchImpl, options)));
}
