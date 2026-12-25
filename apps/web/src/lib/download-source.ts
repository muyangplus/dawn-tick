/** 下载源：官网与 GitHub 的地址。 */
/**
 * 边界：
 * - 应用更新、预设更新、可达性探测都从这里拼 URL；安装包与清单的地址口径见 `assets-mirror.ts`；
 * - 探测在 `download-probe.ts`，选择与缓存文案在 `download-selection.ts`（本模块只留地址表）；
 * - 官网只有测试版、正式版与预设，没有开发版，也没有发布接口。
 */

import type { UpdateChannel } from '../update.ts';
import { SITE_DOWNLOADS } from './assets-mirror.ts';

export {
  ASSETS_BRANCH,
  ASSETS_REPO,
  ASSETS_VERSION_FILE,
  CHECKSUMS_FILE,
  SITE_DOWNLOADS,
  assetsFileUrl,
  assetsSignedVersionUrl,
  assetsVersionUrl,
} from './assets-mirror.ts';

/** 具体的一次下载（应用更新与预设更新共用）：不含 auto。 */
export type DownloadSource = 'site' | 'github';

export const DOWNLOAD_SOURCES: readonly DownloadSource[] = ['site', 'github'];

export const DOWNLOAD_SOURCE_LABEL: Record<DownloadSource, string> = {
  site: '官网',
  github: 'GitHub',
};

/** 官网没有开发版，开发版一律用 GitHub。 */
export function sourceForFeed(source: DownloadSource, feed: UpdateChannel): DownloadSource {
  return feed === 'dev' ? 'github' : source;
}

/** GitHub 上的仓库与地址口径。 */
export const GITHUB = {
  /** 应用更新仓库（owner/repo） */
  repo: 'muyangplus/dawn-tick',
  /** 预设仓库（owner/repo） */
  presets: 'muyangplus/dawn-tick-presets',
  /** 默认分支：预设 raw 与可达性探测用 */
  branch: 'main',
  /** 发布 API 根（不含 owner/repo） */
  api: 'https://api.github.com/repos',
  /** 站点根：发布页与 release 下载地址 */
  site: 'https://github.com',
  raw: (repo: string, branch: string, path: string): string =>
    `https://raw.githubusercontent.com/${repo}/${branch}/${path}`,
} as const;

// —— 地址拼接（纯函数） ——

/** 发布列表：beta 渠道取候选时用（`?per_page=30`）。 */
export function releasesApiUrl(perPage = 30): string {
  return `${GITHUB.api}/${GITHUB.repo}/releases?per_page=${perPage}`;
}

/** 各渠道的发布 API：dev 用滚动标签、beta 查列表、release 查 latest。 */
export function releaseApiUrl(feed: UpdateChannel): string {
  const base = `${GITHUB.api}/${GITHUB.repo}/releases`;
  if (feed === 'dev') return `${base}/tags/dev-latest`;
  if (feed === 'release') return `${base}/latest`;
  return releasesApiUrl();
}

/** 某个标签的发布附件。产物仓库只留最新一版，官网晚一步时仍要能按标签取到旧文件。 */
export function releaseFileUrl(tag: string, name: string): string {
  return `${GITHUB.site}/${GITHUB.repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

/** 预设仓库的 version.json。 */
export function presetVersionUrl(source: DownloadSource): string {
  return presetFileUrl(source, 'version.json');
}

/** 指定版本的预设快照。 */
export function presetSnapshotUrl(source: DownloadSource, version: string): string {
  return presetFileUrl(source, `snapshot/presets-${version}.json`);
}

function presetFileUrl(source: DownloadSource, path: string): string {
  return source === 'site' ? `${SITE_DOWNLOADS}/presets/${path}` : GITHUB.raw(GITHUB.presets, GITHUB.branch, path);
}

/** 预设仓库的 contents 接口（raw 失败时的回退；正文是 base64）。 */
export function presetContentsUrl(path: string): string {
  return `${GITHUB.api}/${GITHUB.presets}/contents/${path}`;
}
