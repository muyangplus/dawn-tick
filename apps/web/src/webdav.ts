import {
  BACKUP_MODULES,
  exportBackup,
  type AppSettings,
  type BackupModule,
  type BackupPayload,
  type ImportMode,
  type ImportResult,
  type Storage,
} from '@dawn-tick/core';
import { supportsNativeHttp } from './lib/capabilities.ts';
import { readWebdavPassword, revealSecret } from './lib/credentials.ts';
import { errorMessage } from './lib/errors.ts';
import { withDeadline } from './lib/timeout.ts';
import { readMetaNumber } from './lib/meta.ts';
import { WEBDAV_LAST_SYNC_META_KEY, WEBDAV_LAST_UPLOAD_META_KEY } from './lib/meta-keys.ts';
import { logDebug, logError, logInfo } from './log.ts';
import { textForLog } from './lib/log-redact.ts';
import {
  applyBackupPackage,
  buildPackageBytes,
  readPackageEntries,
  readPresetExtras,
} from './package.ts';
import { webdavCopy } from './copy/sync-webdav.ts';

/** WebDAV 同步：整库快照 + 设置与预设打成一个 zip 传到远端目录。 */
/** Windows 走 Tauri 官方 http 插件，Android 由 Capacitor 接管 fetch，Web 用浏览器 fetch。 */

const FIXED_NAME = 'DawnTick-backup.zip';
/** 上次上传时间：判断远端是不是更新的依据（裸数字串，不改成 JSON 以免旧版本读不懂） */
const LAST_UPLOAD_KEY = WEBDAV_LAST_UPLOAD_META_KEY;
/** 上次自动同步日期，用于「每天一次」 */
const LAST_SYNC_KEY = WEBDAV_LAST_SYNC_META_KEY;

export interface DavSettings {
  webdavUrl: string;
  webdavUser: string;
  webdavPassword: string;
  webdavHistory: boolean;
}

export function normalizeDavUrl(raw: string): string {
  const text = raw.trim();
  if (text === '') return '';
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  return withScheme.replace(/\/+$/, '');
}

export function davConfigured(settings: Pick<AppSettings, 'webdavUrl'>): boolean {
  return normalizeDavUrl(settings.webdavUrl).length > 0;
}

function basicAuth(user: string, password: string): string {
  const bytes = new TextEncoder().encode(`${user}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

/**
 * 请求头的鉴权值：`webdavPassword` 可能已经是 `enc:v1:` 信封（设置页读出来的原值），
 * 这里在内存里透明解密；旧版明文原样使用。解密失败抛出可读错误，由各动作归一成状态。
 */
async function davAuthorization(settings: DavSettings): Promise<string> {
  const password = await revealSecret(settings.webdavPassword);
  return basicAuth(settings.webdavUser, password);
}

/** 开启「保留历史多份」时按时间戳命名，否则固定名覆盖。 */
export function remoteName(now: number, history: boolean): string {
  if (!history) return FIXED_NAME;
  const date = new Date(now);
  const pad = (value: number): string => `${value}`.padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `DawnTick-backup-${stamp}.zip`;
}

export function remoteUrl(settings: Pick<AppSettings, 'webdavUrl'>, name: string): string {
  return `${normalizeDavUrl(settings.webdavUrl)}/${name}`;
}

/** 探测类请求的超时；上传按包体积另算。 */
const DAV_PROBE_TIMEOUT_MS = 15_000;
const DAV_DOWNLOAD_TIMEOUT_MS = 120_000;

/** 上传超时：基础 60 秒，再按约 50 KB/s 的最低速度给足传输时间。 */
export function davUploadTimeoutMs(bytes: number): number {
  return 60_000 + Math.ceil(bytes / 50_000) * 1000;
}

/** 限时请求：`read` 读完需要的内容才算完成，正文传到一半断流同样按超时处理。 */
async function davRequest<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  read: (response: Response) => T | Promise<T>,
): Promise<T> {
  return withDeadline(timeoutMs, webdavCopy.serverTimeout(Math.round(timeoutMs / 1000)), async (signal) => {
    const request = { ...init, signal };
    if (supportsNativeHttp()) {
      const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');
      return read(await tauriFetch(url, request));
    }
    return read(await globalThis.fetch(url, request));
  });
}

/** 只要响应头：服务器可能不理会 Range 而返回整份文件，正文不接收。 */
function headersOnly(response: Response): Response {
  response.body?.cancel().catch(() => undefined);
  return response;
}

export interface DavStatus {
  ok: boolean;
  /** 远端是否存在固定名备份 */
  exists: boolean;
  status: number;
  lastModified: number | null;
  size: number | null;
  error: string | null;
}

function statusOf(response: Response): DavStatus {
  const length = response.headers.get('content-length');
  return {
    ok: response.status < 400 || response.status === 404,
    exists: response.ok,
    status: response.status,
    lastModified: modifiedAtOf(response),
    size: length === null ? null : Number(length),
    error: statusError(response.status),
  };
}

/** 只有 404 表示「远端还没有备份」；其它 4xx / 5xx 都说明不了远端有没有文件，按错误处理。 */
function statusError(status: number): string | null {
  if (status < 400 || status === 404) return null;
  return status === 401 || status === 403 ? webdavCopy.authFailed : webdavCopy.serverStatus(status);
}

/** 响应头里的修改时间；没有或解析不了返回 null。 */
function modifiedAtOf(response: Response): number | null {
  const raw = response.headers.get('last-modified');
  if (raw === null) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/** 探测远端固定名备份：先 HEAD，服务器不支持就退回带 Range 的 GET。 */
export async function remoteStatus(settings: DavSettings): Promise<DavStatus> {
  const url = remoteUrl(settings, FIXED_NAME);
  try {
    const headers = { Authorization: await davAuthorization(settings) };
    const head = await davRequest(url, { method: 'HEAD', headers }, DAV_PROBE_TIMEOUT_MS, headersOnly);
    if (head.status !== 405 && head.status !== 501) return statusOf(head);
    const ranged = await davRequest(
      url,
      { method: 'GET', headers: { ...headers, Range: 'bytes=0-0' } },
      DAV_PROBE_TIMEOUT_MS,
      headersOnly,
    );
    return statusOf(ranged);
  } catch (cause: unknown) {
    return {
      ok: false,
      exists: false,
      status: 0,
      lastModified: null,
      size: null,
      error: errorMessage(cause),
    };
  }
}

/** 测试连接：能读到远端详情即通过；401/403 给出鉴权提示。 */
export async function testConnection(settings: DavSettings): Promise<DavStatus> {
  if (!davConfigured(settings)) {
    return { ok: false, exists: false, status: 0, lastModified: null, size: null, error: webdavCopy.urlRequired };
  }
  return remoteStatus(settings);
}

export interface PackageResult {
  ok: boolean;
  name: string;
  bytes: number;
  error: string | null;
}

/** 打整包：backup.json + 预设快照与正文。 */
export async function buildPackage(
  storage: Storage,
  now = Date.now(),
): Promise<{ bytes: Uint8Array; payload: BackupPayload }> {
  const payload = await exportBackup(storage, { now, modules: BACKUP_MODULES });
  const presets = await readPresetExtras(storage);
  const bytes = buildPackageBytes({
    backupJson: JSON.stringify(payload, null, 2),
    presets,
    now,
  });
  return { bytes, payload };
}

/** 刚上传文件在服务器上的修改时间：优先取 PUT 响应头，没有就 HEAD 一次；都拿不到时返回 null。 */
async function uploadedModifiedAt(settings: DavSettings, put: Response): Promise<number | null> {
  const fromPut = modifiedAtOf(put);
  if (fromPut !== null) return fromPut;
  const status = await remoteStatus(settings);
  return status.exists ? status.lastModified : null;
}

/** 上传整包：固定名始终更新，恢复与「远端更新」判断都读它；保留历史时另存一份带时间戳的。 */
export async function uploadPackage(
  storage: Storage,
  settings: DavSettings,
  now = Date.now(),
): Promise<PackageResult> {
  const name = remoteName(now, settings.webdavHistory);
  if (!davConfigured(settings)) {
    return { ok: false, name, bytes: 0, error: webdavCopy.urlRequired };
  }
  try {
    const { bytes } = await buildPackage(storage, now);
    const authorization = await davAuthorization(settings);
    const put = (target: string): Promise<Response> =>
      davRequest(
        remoteUrl(settings, target),
        {
          method: 'PUT',
          headers: { Authorization: authorization, 'Content-Type': 'application/zip' },
          body: new Uint8Array(bytes) as unknown as BodyInit,
        },
        davUploadTimeoutMs(bytes.length),
        headersOnly,
      );
    // 先存历史份：固定名最后更新，历史份失败时远端的固定名仍是上一版
    let response = await put(name);
    if (response.ok && name !== FIXED_NAME) response = await put(FIXED_NAME);
    if (!response.ok) {
      return { ok: false, name, bytes: bytes.length, error: webdavCopy.serverStatus(response.status) };
    }
    // 记服务器上的修改时间而非本机时刻：上传耗时与两端时钟偏差都会让本机时刻早于服务器记录，
    // 之后自己的上传会被误判为「远端更新」并从此不再上传
    const serverModified = await uploadedModifiedAt(settings, response);
    await storage.writeMeta(LAST_UPLOAD_KEY, String(serverModified ?? Date.now()));
    logInfo('sync', '同步包已上传', { name, bytes: bytes.length, serverModified });
    return { ok: true, name, bytes: bytes.length, error: null };
  } catch (cause: unknown) {
    const error = errorMessage(cause);
    logError('sync', '同步包上传失败', { name, error: textForLog(error) });
    return { ok: false, name, bytes: 0, error };
  }
}

export interface DownloadResult {
  ok: boolean;
  name: string;
  bytes: Uint8Array | null;
  /** 服务器上的修改时间；响应头没给时为 null */
  lastModified: number | null;
  error: string | null;
}

/** 下载固定名同步包（历史多份时也要手动指定名字）。 */
export async function downloadPackage(
  settings: DavSettings,
  name = FIXED_NAME,
): Promise<DownloadResult> {
  if (!davConfigured(settings)) {
    return { ok: false, name, bytes: null, lastModified: null, error: webdavCopy.urlRequired };
  }
  try {
    const { response, buffer } = await davRequest(
      remoteUrl(settings, name),
      { method: 'GET', headers: { Authorization: await davAuthorization(settings) } },
      DAV_DOWNLOAD_TIMEOUT_MS,
      async (reply) => ({ response: reply, buffer: reply.ok ? await reply.arrayBuffer() : null }),
    );
    if (buffer === null) {
      return { ok: false, name, bytes: null, lastModified: null, error: webdavCopy.serverStatus(response.status) };
    }
    logDebug('sync', '同步包已下载', { name, bytes: buffer.byteLength });
    return { ok: true, name, bytes: new Uint8Array(buffer), lastModified: modifiedAtOf(response), error: null };
  } catch (cause: unknown) {
    const error = errorMessage(cause);
    logError('sync', '同步包下载失败', { name, error: textForLog(error) });
    return { ok: false, name, bytes: null, lastModified: null, error };
  }
}

/** 合并时处理的模块：设置没有逐项修改时间，分不出先后，不参与合并。 */
const MERGE_MODULES: readonly BackupModule[] = BACKUP_MODULES.filter((module) => module !== 'settings');

const APPLY_OPTIONS = {
  merge: { mode: 'merge', modules: MERGE_MODULES },
  all: { mode: 'clear', modules: BACKUP_MODULES },
  settings: { mode: 'overwrite', modules: ['settings'] },
} as const satisfies Record<string, { mode: ImportMode; modules: readonly BackupModule[] }>;

export type ApplyMode = keyof typeof APPLY_OPTIONS;

export interface ApplyOutcome {
  ok: boolean;
  error: string | null;
  /** 恢复全部时的结果 */
  full: ImportResult | null;
  /** 合并时的结果 */
  merged: ImportResult | null;
  /** 只应用设置与预设时的结果 */
  settings: ImportResult | null;
  /** 整包里带上了预设正文或清单 */
  presets: boolean;
}

/**
 * 应用同步包：merge 同一条取修改时间较晚的一份（删除也按时间比较），all 覆盖整库，
 * settings 只写设置与预设。merge 与 settings 可热加载。
 */
export async function applyPackage(
  storage: Storage,
  bytes: Uint8Array,
  mode: ApplyMode,
): Promise<ApplyOutcome> {
  try {
    const { payload, extras } = await readPackageEntries(bytes);
    const result = await applyBackupPackage(storage, payload, { ...APPLY_OPTIONS[mode], extras });
    const presets = result.presets;
    logInfo('sync', '同步包已应用', {
      mode,
      imported: result.imported,
      removed: result.removed,
      presets,
    });
    return {
      ok: true,
      error: null,
      full: mode === 'all' ? result : null,
      merged: mode === 'merge' ? result : null,
      settings: mode === 'settings' ? result : null,
      presets,
    };
  } catch (cause: unknown) {
    const error = errorMessage(cause);
    logError('sync', '同步包应用失败', { mode, error: textForLog(error) });
    return { ok: false, error, full: null, merged: null, settings: null, presets: false };
  }
}

export interface AutoSyncOutcome {
  action: 'skipped' | 'uploaded' | 'remote-newer' | 'error';
  name: string;
  detail: string | null;
}

export interface SyncApplyResult {
  ok: boolean;
  error: string | null;
  outcome: ApplyOutcome | null;
}

/** 下载同步包并应用：下载失败时不碰本机数据。 */
export async function downloadAndApply(
  storage: Storage,
  settings: DavSettings,
  mode: ApplyMode,
  name = FIXED_NAME,
): Promise<SyncApplyResult> {
  const download = await downloadPackage(settings, name);
  if (!download.ok || download.bytes === null) {
    return { ok: false, error: download.error ?? webdavCopy.downloadFailed, outcome: null };
  }
  const outcome = await applyPackage(storage, download.bytes, mode);
  // 整库恢复或合并后本机已含远端这一版：记下它的时间，否则每次启动都还提示「远端更新」且不再上传
  if (outcome.ok && mode !== 'settings' && name === FIXED_NAME && download.lastModified !== null) {
    await storage.writeMeta(LAST_UPLOAD_KEY, String(download.lastModified));
  }
  return { ok: outcome.ok, error: outcome.error, outcome };
}

/** 自动同步：远端更新则提示下载，否则把本机状态传上去；只上传、不自动下载。 */
export async function maybeAutoSync(
  storage: Storage,
  settings: AppSettings,
  options: { startup: boolean; now?: number },
): Promise<AutoSyncOutcome> {
  if (!settings.webdavAuto || !davConfigured(settings)) {
    return { action: 'skipped', name: FIXED_NAME, detail: null };
  }
  const now = options.now ?? Date.now();
  if (!options.startup && !settings.webdavDaily) {
    return { action: 'skipped', name: FIXED_NAME, detail: null };
  }
  const today = new Date(now).toDateString();
  const lastSync = await storage.readMeta(LAST_SYNC_KEY);
  if (!options.startup && lastSync === today) {
    return { action: 'skipped', name: FIXED_NAME, detail: null };
  }
  if (options.startup && !settings.webdavOnStart && lastSync === today) {
    return { action: 'skipped', name: FIXED_NAME, detail: null };
  }
  // 密码从存储现读：设置页改过密码后，内存里的 settings 可能还带着旧信封
  const stored = await readWebdavPassword(storage);
  if (stored.state === 'error') {
    return { action: 'error', name: FIXED_NAME, detail: stored.message ?? webdavCopy.storedPasswordUnreadable };
  }
  const dav: DavSettings = {
    webdavUrl: settings.webdavUrl,
    webdavUser: settings.webdavUser,
    webdavPassword: stored.password,
    webdavHistory: settings.webdavHistory,
  };
  const status = await remoteStatus(dav);
  if (status.error !== null) {
    return { action: 'error', name: FIXED_NAME, detail: status.error };
  }
  const lastUpload = await readMetaNumber(storage, LAST_UPLOAD_KEY, 0, { scope: 'sync' });
  if (status.exists && status.lastModified !== null && status.lastModified > lastUpload + 1000) {
    await storage.writeMeta(LAST_SYNC_KEY, today);
    return { action: 'remote-newer', name: FIXED_NAME, detail: webdavCopy.remoteNewer };
  }
  const uploaded = await uploadPackage(storage, dav, now);
  // 失败不算当天已同步：下次检查再试
  if (!uploaded.ok) return { action: 'error', name: uploaded.name, detail: uploaded.error };
  await storage.writeMeta(LAST_SYNC_KEY, today);
  return { action: 'uploaded', name: uploaded.name, detail: null };
}
