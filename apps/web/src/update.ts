/** 更新检查只判断「有没有新版」，下载与安装由界面触发。 */
/** 官网读验过签名的清单；GitHub 读 assets 仓库对应渠道分支的 version.json（v2），另保留旧 Releases 解析作为兼容兜底。 */

import {
  DOWNLOAD_SOURCE_LABEL,
  assetsSignedVersionUrl,
  assetsVersionUrl,
  releaseApiUrl,
  releaseFileUrl,
  sourceForFeed,
  type DownloadSource,
} from './lib/download-source.ts';
import {
  assetsFileUrl,
  manifestFromAssetsVersion,
  parseAssetsVersion,
  type AssetsVersion,
} from './lib/assets-mirror.ts';
import { mirroredUrl } from './lib/github-mirror.ts';
import { UPDATE_PUBLIC_KEYS, openSignedManifest } from './lib/signed-manifest.ts';
import { logWarn } from './log.ts';
import { ensureAndroidAbi } from './lib/android-abi.ts';
import { errorMessage } from './lib/errors.ts';
import { withTimeout } from './lib/timeout.ts';
import {
  compareBuilds,
  compareVersions,
  isPrereleaseOrDraft,
  isUpdateManifest,
  manifestFromRelease,
  pickBetaCandidate,
} from './lib/update-release.ts';
import { updateTaskCopy } from './copy/update-task.ts';
import type { ReleaseHistoryItem } from './lib/update-notes.ts';

/** 发布解析（版本比较、资产挑选、beta 候选）在 `lib/update-release.ts`，这里转出保持调用路径不变。 */
export {
  compareBuilds,
  compareVersions,
  isUpdateManifest,
  manifestFromRelease,
  pickBetaCandidate,
} from './lib/update-release.ts';

export type UpdateChannel = 'dev' | 'beta' | 'release';

/** 下载源：与 `lib/download-source.ts` 同一口径，转出方便调用方只 import 本模块。 */
export type UpdateSource = DownloadSource;

const OWNER = 'muyangplus';
const REPO = 'dawn-tick';

/** beta 渠道查发布列表（旧 Releases 兜底）：取最新 beta 预发布与最新正式版里较高者。 */
export const UPDATE_RELEASES_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases?per_page=30`;

/**
 * 各渠道的 version.json 直连地址（旧 GitHub Releases 兜底，只在 assets 清单不可达时用）。
 * beta 的标签带版本号（vX.Y.Z-beta.N），没有可静态取到的固定地址，因此不做直连兜底。
 */
export const UPDATE_FEEDS: Partial<Record<UpdateChannel, string>> = {
  dev: `https://github.com/${OWNER}/${REPO}/releases/download/dev-latest/version.json`,
  release: `https://github.com/${OWNER}/${REPO}/releases/latest/download/version.json`,
};

/** 各渠道的 GitHub 发布接口（旧 Releases 兜底，仅 GitHub 源使用）。 */
export const UPDATE_API_FEEDS: Record<UpdateChannel, string> = {
  dev: `https://api.github.com/repos/${OWNER}/${REPO}/releases/tags/dev-latest`,
  beta: UPDATE_RELEASES_API,
  release: `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`,
};

/** 从官网或镜像取清单的上限：不可用时尽快换下一条线路。 */
const SIGNED_TIMEOUT_MS = 8_000;

/** 直连 GitHub 取清单的上限；向 GitHub 确认官网是否晚一步时不久等。 */
const DIRECT_TIMEOUT_MS = 15_000;
const CONFIRM_TIMEOUT_MS = 5_000;

/** GitHub 接口的 accept：只读公开仓库，不带任何凭据。 */
const GITHUB_API_ACCEPT = 'application/vnd.github+json';

export interface UpdateAsset {
  url: string;
  /** 同一个文件在官网的地址；开发版没有。从哪边下由线路选择决定 */
  siteUrl?: string;
  /** 发布里的原始文件名：在 `SHA256SUMS.txt` 里按它定位摘要（version.json 直连清单可能没有） */
  name?: string;
  size?: number;
  /** 该平台自带签名的校验值：Windows 为 minisign 签名，Android 为 APK 签名摘要 */
  signature?: string;
  /** 清单里直接给出的摘要（assets version.json / 旧 Releases 清单用） */
  sha256?: string;
}

export interface UpdateManifest {
  channel: UpdateChannel;
  version: string;
  releasedAt?: number;
  commit?: string;
  notes?: string;
  /** 往期版本说明，新的在前；旧清单没有 */
  history?: ReleaseHistoryItem[];
  /**
   * 各平台产物。`windows` 是当前安装方式的首选产物（有安装包时优先安装包），
   * `windowsPortable` 单独保留便携 zip：便携版自动更新要用 zip 覆盖 exe，不能被安装包挤掉。
   */
  assets?: Partial<Record<'windows' | 'windowsPortable' | 'android' | 'web', UpdateAsset>>;
  /** 发布里 `SHA256SUMS.txt` 的地址（`sha256sum` 文本，一行一个产物） */
  checksumsUrl?: string;
}

export interface UpdateStatus {
  /** 是否有可用更新（含渠道允许的最新版） */
  available: boolean;
  /** 拉取失败时的原因，成功时为 null */
  error: string | null;
  /** 实际查询的渠道 */
  feed: UpdateChannel;
  current: string;
  latest: string | null;
  manifest: UpdateManifest | null;
  /** 实际取到清单的下载源：跨源回退后是回退源 */
  source: UpdateSource;
  /** 从首选源回退到另一个源时，记下首选源 */
  fallbackFrom?: UpdateSource;
  /** 清单经 GitHub 镜像取得并通过验签 */
  mirrored?: boolean;
}

/**
 * 提示里展示的渠道 = 这版发布本身的渠道：beta 预发布显示测试版，正式版显示正式版。
 * 不能拿「接收测试版」开关或查询源推断——开关打开后查到更高的正式版时，仍应显示正式版。
 */
export function releaseChannelOf(status: Pick<UpdateStatus, 'feed' | 'manifest'>): UpdateChannel {
  return status.manifest?.channel ?? status.feed;
}

/** 指定渠道下用户应该查询哪个源。 */
export function resolveFeed(channel: UpdateChannel, receiveBeta: boolean): UpdateChannel {
  if (channel === 'dev') return 'dev';
  if (channel === 'beta') return receiveBeta ? 'beta' : 'release';
  return receiveBeta ? 'beta' : 'release';
}

/** 未显式设置时，「接收测试版更新」的默认值：beta 渠道默认开，其余默认关。 */
export function defaultReceiveBeta(channel: UpdateChannel): boolean {
  return channel === 'beta';
}

export function resolveReceiveBeta(stored: boolean | null, channel: UpdateChannel): boolean {
  return stored === null ? defaultReceiveBeta(channel) : stored;
}

export interface CheckUpdateOptions {
  channel: UpdateChannel;
  receiveBeta: boolean;
  currentVersion: string;
  fetchImpl?: typeof fetch;
  /** 首选来源；缺省 GitHub */
  source?: UpdateSource;
  /** 首选来源失败后换另一个：来源为自动时传 true */
  fallback?: boolean;
  /** 选定的 GitHub 镜像：地址，或带 `{url}` 的写法；空串或缺省为直连 */
  mirror?: string;
  /** 镜像为自动时的各镜像写法：直连取不到清单才用 */
  backupMirrors?: readonly string[];
  /** 清单验签用的公钥；缺省用内置的 */
  publicKeys?: readonly string[];
}

/** GitHub 镜像与验签公钥。 */
interface MirrorOptions {
  mirror: string;
  backupMirrors: readonly string[];
  publicKeys: readonly string[];
  /** 只向 GitHub 确认有没有更新的清单：缩短等待，也不查旧 Releases */
  confirm?: boolean;
}

/** HTTP 状态 → 可读文案。 */
function describeApiStatus(status: number): string {
  if (status === 404) return updateTaskCopy.feedEmpty;
  if (status === 403 || status === 429) return updateTaskCopy.rateLimited(DOWNLOAD_SOURCE_LABEL.github);
  return updateTaskCopy.httpStatus(status);
}

function emptyStatus(feed: UpdateChannel, current: string, source: UpdateSource): UpdateStatus {
  return { available: false, error: null, feed, current, latest: null, manifest: null, source };
}

function manifestStatus(status: UpdateStatus, manifest: UpdateManifest, currentVersion: string): UpdateStatus {
  return {
    ...status,
    available: compareBuilds(manifest.version, currentVersion) > 0,
    latest: manifest.version,
    manifest,
  };
}

/** 首选：assets 仓库对应渠道分支的 version.json（v2）。 */
interface ManifestAttempt {
  manifest: UpdateManifest | null;
  error: string | null;
  /** 网络/HTTP 失败或正文读不出 JSON 时可退回旧 Releases；清单结构或渠道不对属于配置问题，不兜底 */
  canFallback: boolean;
}

async function queryAssetsVersion(
  feed: UpdateChannel,
  doFetch: typeof fetch,
  timeoutMs: number,
): Promise<ManifestAttempt> {
  const url = assetsVersionUrl('github', feed);
  let response: Response;
  try {
    response = await withTimeout(
      doFetch(url, { headers: { accept: 'application/json' } }),
      timeoutMs,
      updateTaskCopy.manifestTimeout,
    );
  } catch (cause: unknown) {
    return { manifest: null, error: errorMessage(cause), canFallback: true };
  }
  if (!response.ok) return { manifest: null, error: describeApiStatus(response.status), canFallback: true };
  let parsed: unknown;
  try {
    parsed = await withTimeout(response.json() as Promise<unknown>, timeoutMs, updateTaskCopy.manifestTimeout);
  } catch {
    // 正文传到一半断开、超时，或被网关换成网页：不是清单本身的问题
    return { manifest: null, error: updateTaskCopy.manifestUnreadable, canFallback: true };
  }
  return manifestAttempt(parsed, feed, githubManifest);
}

function githubManifest(version: AssetsVersion): UpdateManifest {
  return manifestFromAssetsVersion(version, 'github');
}

/**
 * 官网的清单：GitHub 地址用同一标签的发布附件。
 * 不用产物仓库：它只留最新一版，官网晚一步时旧文件已经不在了。
 */
function siteManifest(version: AssetsVersion): UpdateManifest {
  const { tag } = version;
  return tag === undefined ? githubManifest(version) : manifestFromAssetsVersion(version, 'github', (name) => releaseFileUrl(tag, name));
}

/** 给产物补上官网地址。官网还没有这一版时，测速不通，自然排到后面。 */
export function withSiteUrls(manifest: UpdateManifest): UpdateManifest {
  const { channel } = manifest;
  if (channel === 'dev' || manifest.assets === undefined) return manifest;
  const assets: NonNullable<UpdateManifest['assets']> = {};
  for (const key of Object.keys(manifest.assets) as Array<keyof typeof assets>) {
    const asset = manifest.assets[key];
    if (asset === undefined) continue;
    assets[key] = asset.name === undefined ? asset : { ...asset, siteUrl: assetsFileUrl('site', channel, asset.name) };
  }
  return { ...manifest, assets };
}

function manifestAttempt(
  parsed: unknown,
  feed: UpdateChannel,
  toManifest: (version: AssetsVersion) => UpdateManifest,
): ManifestAttempt {
  const result = parseAssetsVersion(parsed);
  if (!result.ok) return { manifest: null, error: updateTaskCopy.manifestInvalidDetail(result.error), canFallback: false };
  if (result.manifest.channel !== feed) {
    return {
      manifest: null,
      error: updateTaskCopy.channelMismatch(result.manifest.channel, feed),
      canFallback: false,
    };
  }
  return { manifest: toManifest(result.manifest), error: null, canFallback: false };
}

/** 取已签名的清单并验签；取不到、验签不过或渠道不符都算失败。 */
async function querySignedVersion(
  url: string,
  feed: UpdateChannel,
  publicKeys: readonly string[],
  doFetch: typeof fetch,
  toManifest: (version: AssetsVersion) => UpdateManifest,
  timeoutMs = SIGNED_TIMEOUT_MS,
): Promise<{ manifest: UpdateManifest; error: null } | { manifest: null; error: string }> {
  try {
    const response = await withTimeout(
      doFetch(url, { headers: { accept: 'application/json' } }),
      timeoutMs,
      updateTaskCopy.manifestTimeout,
    );
    if (!response.ok) throw new Error(response.status === 404 ? updateTaskCopy.feedEmpty : updateTaskCopy.httpStatus(response.status));
    const envelope = await withTimeout(
      response.json() as Promise<unknown>,
      timeoutMs,
      updateTaskCopy.manifestTimeout,
    );
    const opened = await openSignedManifest(envelope, publicKeys);
    if (!opened.ok) throw new Error(opened.error);
    const attempt = manifestAttempt(opened.value, feed, toManifest);
    if (attempt.manifest !== null) return { manifest: attempt.manifest, error: null };
    throw new Error(attempt.error ?? updateTaskCopy.manifestInvalid);
  } catch (cause: unknown) {
    return { manifest: null, error: errorMessage(cause) };
  }
}

/** 经镜像取清单；不可用时返回 null，由调用方直连。 */
async function queryMirroredVersion(
  feed: UpdateChannel,
  { mirror, publicKeys, confirm }: MirrorOptions,
  doFetch: typeof fetch,
): Promise<UpdateManifest | null> {
  const url = mirroredUrl(mirror, assetsSignedVersionUrl('github', feed));
  if (url === null || publicKeys.length === 0) return null;
  const { manifest, error } = await querySignedVersion(
    url,
    feed,
    publicKeys,
    doFetch,
    githubManifest,
    confirm === true ? CONFIRM_TIMEOUT_MS : SIGNED_TIMEOUT_MS,
  );
  if (manifest === null) logWarn('update', '镜像清单不可用，改为直连', { feed, error });
  return manifest;
}

/** 直连失败时，同时向各镜像要签名清单，用版本最高的一份。 */
async function queryBackupMirrors(
  feed: UpdateChannel,
  { backupMirrors, publicKeys }: MirrorOptions,
  doFetch: typeof fetch,
): Promise<UpdateManifest | null> {
  const found = await Promise.all(
    backupMirrors.map((mirror) => queryMirroredVersion(feed, { mirror, backupMirrors: [], publicKeys }, doFetch)),
  );
  return found.reduce(
    (best, next) => (next !== null && (best === null || compareBuilds(next.version, best.version) > 0) ? next : best),
    null,
  );
}

interface SourceAttempt {
  /** 查询成功（包含「无可用更新」）时的状态 */
  status: UpdateStatus | null;
  /** 失败原因 */
  error: string | null;
}

/**
 * 发布附件里的 version.json → 清单。v2 只有 `files`（名字 + 摘要），下载地址按标签拼成同一发布的附件；
 * 没有标签时用清单所在目录。老格式（自带 `assets`）原样接受。
 */
export function manifestFromReleaseVersionJson(value: unknown, versionUrl: string): UpdateManifest | null {
  const v2 = parseAssetsVersion(value);
  if (v2.ok) {
    const tag = v2.manifest.tag;
    const dir = versionUrl.slice(0, versionUrl.lastIndexOf('/'));
    return manifestFromAssetsVersion(v2.manifest, 'github', (name) =>
      tag !== undefined && tag !== '' ? releaseFileUrl(tag, name) : `${dir}/${encodeURIComponent(name)}`,
    );
  }
  return isUpdateManifest(value) ? value : null;
}

/** 旧 GitHub Releases 兼容兜底：发布接口 → 同源 version.json。 */
async function queryLegacyGitHub(
  feed: UpdateChannel,
  currentVersion: string,
  doFetch: typeof fetch,
): Promise<SourceAttempt> {
  const base = emptyStatus(feed, currentVersion, 'github');
  let networkError: string | null = null;
  try {
    const response = await withTimeout(
      doFetch(releaseApiUrl(feed), { headers: { accept: GITHUB_API_ACCEPT } }),
      15_000,
      updateTaskCopy.releaseTimeout,
    );
    if (!response.ok) return { status: null, error: describeApiStatus(response.status) };
    const parsed: unknown = await withTimeout(
      response.json() as Promise<unknown>,
      15_000,
      updateTaskCopy.releaseTimeout,
    ).catch(() => {
      throw new Error(updateTaskCopy.manifestUnreadable);
    });
    if (feed === 'beta') {
      const candidate = pickBetaCandidate(parsed);
      if (candidate === null) return { status: null, error: updateTaskCopy.feedEmpty };
      const manifest = manifestFromRelease(candidate.channel, candidate.record);
      if (manifest === null) return { status: null, error: updateTaskCopy.manifestInvalid };
      return { status: manifestStatus(base, manifest, currentVersion), error: null };
    }
    if (feed === 'release' && isPrereleaseOrDraft(parsed)) return { status: base, error: null };
    const manifest = manifestFromRelease(feed, parsed);
    if (manifest === null) return { status: null, error: updateTaskCopy.manifestInvalid };
    return { status: manifestStatus(base, manifest, currentVersion), error: null };
  } catch (cause: unknown) {
    // 网络异常或正文不完整：记住原始原因，下面回退；回退也失败时把它交出去（不吞掉真实原因）
    networkError = errorMessage(cause);
  }

  const fallbackUrl = UPDATE_FEEDS[feed];
  if (fallbackUrl === undefined) return { status: null, error: networkError };
  try {
    const response = await withTimeout(
      doFetch(fallbackUrl, { headers: { accept: 'application/json' } }),
      15_000,
      updateTaskCopy.manifestTimeout,
    );
    if (!response.ok) return { status: null, error: networkError };
    const parsed = await withTimeout(response.json() as Promise<unknown>, 15_000, updateTaskCopy.manifestTimeout);
    const manifest = manifestFromReleaseVersionJson(parsed, fallbackUrl);
    if (manifest === null) return { status: null, error: networkError };
    if (manifest.channel !== feed) {
      return { status: null, error: updateTaskCopy.channelMismatch(manifest.channel, feed) };
    }
    return { status: manifestStatus(base, manifest, currentVersion), error: null };
  } catch {
    return { status: null, error: networkError };
  }
}

/** 只查一个源；跨源回退由 `checkForUpdate` 负责。 */
async function querySource(
  feed: UpdateChannel,
  source: UpdateSource,
  currentVersion: string,
  doFetch: typeof fetch,
  mirrorOptions: MirrorOptions,
): Promise<SourceAttempt> {
  const base = emptyStatus(feed, currentVersion, source);
  if (source === 'site') {
    const url = assetsSignedVersionUrl('site', feed);
    const { manifest, error } = await querySignedVersion(url, feed, mirrorOptions.publicKeys, doFetch, siteManifest);
    return manifest === null
      ? { status: null, error }
      : { status: manifestStatus(base, manifest, currentVersion), error: null };
  }
  const mirrored = await queryMirroredVersion(feed, mirrorOptions, doFetch);
  // 镜像可能停在旧清单上：只有它给出更新时才采用，否则再直连确认
  if (mirrored !== null && compareBuilds(mirrored.version, currentVersion) > 0) {
    return { status: { ...manifestStatus(base, mirrored, currentVersion), mirrored: true }, error: null };
  }
  const direct = await queryAssetsVersion(feed, doFetch, mirrorOptions.confirm === true ? CONFIRM_TIMEOUT_MS : DIRECT_TIMEOUT_MS);
  if (direct.manifest !== null) return { status: manifestStatus(base, direct.manifest, currentVersion), error: null };
  if (mirrored !== null) {
    return { status: { ...manifestStatus(base, mirrored, currentVersion), mirrored: true }, error: null };
  }
  if (!direct.canFallback || mirrorOptions.confirm === true) return { status: null, error: direct.error };
  const backup = await queryBackupMirrors(feed, mirrorOptions, doFetch);
  if (backup !== null) {
    return { status: { ...manifestStatus(base, backup, currentVersion), mirrored: true }, error: null };
  }
  return queryLegacyGitHub(feed, currentVersion, doFetch);
}

/** 同一源上比较 beta 与 release 两个渠道，取版本更高的一份（beta 用户也要能升到更新的正式版）。 */
function bestAttempt(primary: SourceAttempt, stable: SourceAttempt): SourceAttempt {
  if (primary.status === null) return stable.status === null ? primary : stable;
  if (stable.status === null) return primary;
  const betaLatest = primary.status.latest;
  const stableLatest = stable.status.latest;
  if (betaLatest === null) return stable;
  if (stableLatest === null) return primary;
  return compareVersions(stableLatest, betaLatest) > 0 ? stable : primary;
}

/**
 * beta 渠道同时查 beta 与 release：正式版版本更高时提示正式版，
 * 否则用测试版候选；release 分支不存在/404 时自然回退到 beta。
 */
async function queryBestForFeed(
  feed: UpdateChannel,
  source: UpdateSource,
  currentVersion: string,
  doFetch: typeof fetch,
  mirrorOptions: MirrorOptions,
): Promise<SourceAttempt> {
  const query = (channel: UpdateChannel): Promise<SourceAttempt> =>
    querySource(channel, source, currentVersion, doFetch, mirrorOptions);
  if (feed !== 'beta') return query(feed);
  if (mirrorOptions.confirm === true) {
    const [beta, release] = await Promise.all([query('beta'), query('release')]);
    return bestAttempt(beta, release);
  }
  return bestAttempt(await query('beta'), await query('release'));
}

/** 两个源都失败时把两边原因都交出去，用户能看出是哪一侧不可用。 */
function summarizeFailure(
  requested: UpdateSource,
  firstError: string | null,
  other: UpdateSource,
  secondError: string | null,
): string {
  return updateTaskCopy.bothSourcesFailed(
    DOWNLOAD_SOURCE_LABEL[requested],
    firstError ?? updateTaskCopy.queryFailed,
    DOWNLOAD_SOURCE_LABEL[other],
    secondError ?? updateTaskCopy.queryFailed,
  );
}

/**
 * 检查更新：按选中的下载源查清单，失败时（`fallback`）自动回退另一个源，并在结果里标明实际源。
 * 跨渠道或降级的清单一律视为无更新（防串版）；两个源都失败时给出两侧原因。
 */
export async function checkForUpdate(options: CheckUpdateOptions): Promise<UpdateStatus> {
  const feed = resolveFeed(options.channel, options.receiveBeta);
  const requested = sourceForFeed(options.source ?? 'github', feed);
  const base = emptyStatus(feed, options.currentVersion, requested);
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== 'function') return { ...base, error: updateTaskCopy.offline };
  // Android 按设备 ABI 选包：拉清单之前先探测一次（3 秒超时，失败默认 arm64，不阻塞更新）
  await ensureAndroidAbi();

  const mirrorOptions: MirrorOptions = {
    mirror: options.mirror ?? '',
    backupMirrors: options.backupMirrors ?? [],
    publicKeys: options.publicKeys ?? UPDATE_PUBLIC_KEYS,
  };
  const finish = (status: UpdateStatus): UpdateStatus =>
    status.manifest === null ? status : { ...status, manifest: withSiteUrls(status.manifest) };

  const first = await queryBestForFeed(feed, requested, options.currentVersion, doFetch, mirrorOptions);
  // 官网在发版的最后一步才更新，也可能没推成：它说没有更新时，再向 GitHub 确认一次
  if (requested === 'site' && first.status?.available === false && options.fallback === true) {
    const confirmed = await queryBestForFeed(feed, 'github', options.currentVersion, doFetch, { ...mirrorOptions, confirm: true });
    return finish(confirmed.status?.available === true ? confirmed.status : first.status);
  }
  // 镜像说没有更新、直连又没能确认：可能是旧清单，允许时再问另一个源
  const unconfirmed = first.status !== null && first.status.mirrored === true && !first.status.available;
  if (first.status !== null && !(unconfirmed && options.fallback === true)) return finish(first.status);
  if (options.fallback !== true) return { ...base, error: first.error };

  // 开发版只有 GitHub 一个源
  if (feed === 'dev') return first.status === null ? { ...base, error: first.error } : finish(first.status);
  const other: UpdateSource = requested === 'github' ? 'site' : 'github';
  const second = await queryBestForFeed(feed, other, options.currentVersion, doFetch, mirrorOptions);
  if (first.status !== null && second.status?.available !== true) return finish(first.status);
  if (second.status !== null) return finish({ ...second.status, fallbackFrom: requested });
  return { ...base, error: summarizeFailure(requested, first.error, other, second.error) };
}

/** 各平台自带的合法性验证命令，展示给用户核对。 */
export function verifyHint(channel: UpdateChannel, asset: 'windows' | 'android' | 'web'): string {
  if (asset === 'android') return updateTaskCopy.verifyAndroid;
  if (asset === 'windows') return updateTaskCopy.verifyWindows;
  return updateTaskCopy.verifyWeb(channel);
}
