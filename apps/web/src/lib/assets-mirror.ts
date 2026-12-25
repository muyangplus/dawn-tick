/**
 * 产物的清单契约与地址拼接：GitHub 的 assets 仓库与官网。
 *
 * 产物放独立仓库 `muyangplus/dawn-tick-assets`，按渠道用三条单提交分支
 * `dev` / `beta` / `release`（每次发布 force-push 覆盖，只留最新一套）。
 * 官网按同样的目录放 beta 与 release，没有 dev。
 *
 * 清单只有一份：GitHub Release 与 assets 仓库里的 `version.json` 是同一个文件，
 * schema=2 —— 旧字段（channel / version / tag / notes / artifacts）之外补上
 * commit / releasedAt / files（各产物的名字、体积、SHA256）/ checksums。
 * Android 两个 ABI 包分别占 `android`（arm64-v8a）与 `android32`（armeabi-v7a）：
 * 旧客户端只认识 `android`，所以它永远拿到 arm64；新客户端按设备 ABI 二选一。
 * 停发 32 位包后的清单没有 `android32`，解析仍要认它：已发布的旧清单不会改。
 * 客户端读的地址：
 *
 *   GitHub: https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/<branch>/version.json
 *   官网  : https://www.muyangplus.top/dl/dawn-tick/<branch>/version.signed.json
 *
 * 本模块只做「地址 + version.json 解析 → UpdateManifest」的纯转换，不发请求。
 */

import { parseReleaseHistory, type ReleaseHistoryItem } from './update-notes.ts';
import type { UpdateAsset, UpdateChannel, UpdateManifest } from '../update.ts';
import type { DownloadSource } from './download-source.ts';
import { preferredAndroidAbi } from './android-abi.ts';
import { appUpdateCopy } from '../copy/app-update.ts';

/** 产物仓库：与主仓库分开，避免产物把主仓库撑大。 */
export const ASSETS_REPO = 'muyangplus/dawn-tick-assets';
/** 官网的下载目录（末尾没有斜杠）；其下有 beta、release、presets。 */
export const SITE_DOWNLOADS = 'https://www.muyangplus.top/dl/dawn-tick';
export const ASSETS_VERSION_FILE = 'version.json';
/** 带签名的 version.json：从官网或经镜像取清单时读它 */
export const SIGNED_VERSION_FILE = 'version.signed.json';
export const CHECKSUMS_FILE = 'SHA256SUMS.txt';
export const ASSETS_VERSION_SCHEMA = 2;

/** 渠道 → assets 仓库分支：三条分支各自只留该渠道最新一套文件。 */
export const ASSETS_BRANCH: Record<UpdateChannel, string> = {
  dev: 'dev',
  beta: 'beta',
  release: 'release',
};

export const VERSION_FILE_KEYS = ['windowsSetup', 'windowsPortable', 'android', 'android32', 'web'] as const;

export type VersionFileKey = (typeof VERSION_FILE_KEYS)[number];

export interface VersionFile {
  name: string;
  size: number;
  sha256: string;
}

export type VersionFiles = Partial<Record<VersionFileKey, VersionFile>>;

/** `version.json` v2 的完整契约：发布脚本 `tools/release/version-json.mjs` 生成。 */
export interface AssetsVersion {
  schema: number;
  channel: UpdateChannel;
  version: string;
  tag?: string;
  commit?: string;
  releasedAt?: number;
  notes?: string;
  history?: ReleaseHistoryItem[];
  files: VersionFiles;
  checksums: string;
}

// —— 地址拼接（纯函数） ——

/** 两个源的基地址（末尾没有斜杠）。 */
export function assetsRawBase(source: DownloadSource): string {
  return source === 'github' ? `https://raw.githubusercontent.com/${ASSETS_REPO}` : SITE_DOWNLOADS;
}

/** 渠道分支的 version.json 地址：没有签名，只用于直连 GitHub。 */
export function assetsVersionUrl(source: DownloadSource, feed: UpdateChannel): string {
  return `${assetsRawBase(source)}/${ASSETS_BRANCH[feed]}/${ASSETS_VERSION_FILE}`;
}

/** 渠道分支的已签名清单地址。 */
export function assetsSignedVersionUrl(source: DownloadSource, feed: UpdateChannel): string {
  return `${assetsRawBase(source)}/${ASSETS_BRANCH[feed]}/${SIGNED_VERSION_FILE}`;
}

/** 渠道分支下某个文件的绝对地址：下载、校验文件都用它拼。 */
export function assetsFileUrl(source: DownloadSource, feed: UpdateChannel, name: string): string {
  const file = name.trim();
  if (file === '') throw new Error(appUpdateCopy.manifest.emptyFileName);
  return `${assetsRawBase(source)}/${ASSETS_BRANCH[feed]}/${encodeURIComponent(file)}`;
}

// —— version.json v2 解析 ——

export type VersionParseResult =
  | { ok: true; manifest: AssetsVersion }
  | { ok: false; error: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function isChannel(value: unknown): value is UpdateChannel {
  return value === 'dev' || value === 'beta' || value === 'release';
}

const SHA256_HEX = /^[0-9a-f]{64}$/i;

/** 单个文件项：名字非空、体积为非负整数、摘要为 64 位十六进制。 */
function parseFile(value: unknown, key: string): { ok: true; file: VersionFile } | { ok: false; error: string } {
  const record = asRecord(value);
  if (record === null) return { ok: false, error: appUpdateCopy.manifest.fileNotObject(key) };
  const name = record['name'];
  if (typeof name !== 'string' || name.trim() === '') return { ok: false, error: appUpdateCopy.manifest.fileMissingName(key) };
  const size = record['size'];
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
    return { ok: false, error: appUpdateCopy.manifest.fileBadSize(key) };
  }
  const sha256 = record['sha256'];
  if (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) {
    return { ok: false, error: appUpdateCopy.manifest.fileBadSha256(key) };
  }
  return { ok: true, file: { name: name.trim(), size, sha256: sha256.toLowerCase() } };
}

/**
 * 解析并校验 assets 仓库的 version.json（v2）。
 *
 * 只要求「schema=2 + 渠道 + 版本 + 至少一个平台文件」成立：某个平台产物缺失时，
 * 客户端对那个平台提示「这次发布没有提供」，而不是整条更新链路失败。
 */
export function parseAssetsVersion(value: unknown): VersionParseResult {
  const record = asRecord(value);
  if (record === null) return { ok: false, error: appUpdateCopy.manifest.notObject };
  if (record['schema'] !== ASSETS_VERSION_SCHEMA) {
    return { ok: false, error: appUpdateCopy.manifest.badSchema(ASSETS_VERSION_SCHEMA) };
  }
  const channel = record['channel'];
  if (!isChannel(channel)) return { ok: false, error: appUpdateCopy.manifest.badChannel };
  const version = record['version'];
  if (typeof version !== 'string' || version.trim() === '') return { ok: false, error: appUpdateCopy.manifest.missingVersion };
  const releasedAt = record['releasedAt'];
  if (releasedAt !== undefined && (typeof releasedAt !== 'number' || !Number.isFinite(releasedAt))) {
    return { ok: false, error: appUpdateCopy.manifest.badReleasedAt };
  }
  const commit = record['commit'];
  if (commit !== undefined && typeof commit !== 'string') return { ok: false, error: appUpdateCopy.manifest.badCommit };
  const notes = record['notes'];
  if (notes !== undefined && typeof notes !== 'string') return { ok: false, error: appUpdateCopy.manifest.badNotes };
  const history = parseReleaseHistory(record['history']);
  const tag = record['tag'];
  if (tag !== undefined && (typeof tag !== 'string' || tag.trim() === '')) {
    return { ok: false, error: appUpdateCopy.manifest.badTag };
  }
  const checksums = record['checksums'];
  if (checksums !== undefined && (typeof checksums !== 'string' || checksums.trim() === '')) {
    return { ok: false, error: appUpdateCopy.manifest.badChecksums };
  }
  const filesRecord = asRecord(record['files']);
  if (filesRecord === null) return { ok: false, error: appUpdateCopy.manifest.missingFiles };
  const files: VersionFiles = {};
  for (const key of VERSION_FILE_KEYS) {
    const raw = filesRecord[key];
    if (raw === undefined) continue;
    const parsed = parseFile(raw, key);
    if (!parsed.ok) return parsed;
    files[key] = parsed.file;
  }
  if (Object.keys(files).length === 0) {
    return { ok: false, error: appUpdateCopy.manifest.noPlatformFile(VERSION_FILE_KEYS.join(' / ')) };
  }
  const manifest: AssetsVersion = {
    schema: ASSETS_VERSION_SCHEMA,
    channel,
    version: version.trim(),
    ...(tag === undefined ? {} : { tag: tag.trim() }),
    ...(commit === undefined || commit === '' ? {} : { commit }),
    ...(releasedAt === undefined ? {} : { releasedAt }),
    ...(notes === undefined ? {} : { notes }),
    ...(history.length === 0 ? {} : { history }),
    files,
    checksums: checksums === undefined ? CHECKSUMS_FILE : checksums.trim(),
  };
  return { ok: true, manifest };
}

// —— version.json v2 → UpdateManifest ——

/** 文件名 → 下载地址：默认是 assets 仓库同源 raw，GitHub Release 兜底时换成发布附件地址。 */
export type FileUrlOf = (name: string) => string;

function assetFor(file: VersionFile, fileUrl: FileUrlOf): UpdateAsset {
  return {
    url: fileUrl(file.name),
    name: file.name,
    size: file.size,
    sha256: file.sha256,
  };
}

/**
 * 按设备首选 ABI 选 Android 包：
 * - arm64-v8a → `android`（arm64 包；缺失时退回 `android32`，至少还有包可下）；
 * - armeabi-v7a → 只用 `android32`；停发 32 位包后的清单没有它，返回 undefined，
 *   不退回 arm64 包（32 位设备装不上）。
 */
function pickAndroidFile(files: VersionFiles): VersionFile | undefined {
  const arm64 = files.android;
  const v7 = files.android32;
  return preferredAndroidAbi() === 'armeabi-v7a' ? v7 : (arm64 ?? v7);
}

/**
 * 转成客户端既有的取源清单：
 * - `windows` = 安装包（没有安装包时退回便携 zip，向后兼容老清单）；
 * - `windowsPortable` 单独保留便携 zip：便携版自动更新要它，不能被安装包挤掉；
 * - `android` 按设备首选 ABI 选包：arm64 用 `android`，armeabi-v7a 用 `android32`；
 *   `android32` 只用于挑选，不进入最终清单（旧逻辑只看 `assets.android`）；
 * - 所有 URL 默认是同源 raw 的绝对地址，`checksumsUrl` 指向同一分支的 `SHA256SUMS.txt`；
 *   `fileUrl` 可换成 GitHub Release 附件地址（同一份 version.json 也挂在发布上）。
 */
export function manifestFromAssetsVersion(
  manifest: AssetsVersion,
  source: DownloadSource,
  fileUrl: FileUrlOf = (name) => assetsFileUrl(source, manifest.channel, name),
): UpdateManifest {
  const assetOf = (file: VersionFile): UpdateAsset => assetFor(file, fileUrl);
  const assets: NonNullable<UpdateManifest['assets']> = {};
  const portable = manifest.files.windowsPortable;
  const windows = manifest.files.windowsSetup ?? portable;
  if (windows !== undefined) assets.windows = assetOf(windows);
  if (portable !== undefined) assets.windowsPortable = assetOf(portable);
  const android = pickAndroidFile(manifest.files);
  if (android !== undefined) assets.android = assetOf(android);
  if (manifest.files.web !== undefined) assets.web = assetOf(manifest.files.web);
  return {
    channel: manifest.channel,
    version: manifest.version,
    ...(manifest.releasedAt === undefined ? {} : { releasedAt: manifest.releasedAt }),
    ...(manifest.commit === undefined ? {} : { commit: manifest.commit }),
    ...(manifest.notes === undefined ? {} : { notes: manifest.notes }),
    ...(manifest.history === undefined ? {} : { history: manifest.history }),
    ...(Object.keys(assets).length === 0 ? {} : { assets }),
    checksumsUrl: fileUrl(manifest.checksums),
  };
}
