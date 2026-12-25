import { GITHUB_MIRROR_AUTO } from '@dawn-tick/core';
import { DEFAULT_CHUNK_CONCURRENCY, DownloadCancelledError, type DownloadProgress } from './chunked-download.ts';
import { LinesFailedError, downloadFromLines } from './line-download.ts';
import { chooseLines, linesFor, needsLineList, type DownloadChoice, type DownloadLine, type LineList } from './download-lines.ts';
import { downloadChoice, lineListSnapshot, loadLineList } from './download-line-store.ts';
import { rankLines, restLine } from './line-speed.ts';
import { errorMessage } from './errors.ts';
import { logInfo, logWarn } from '../log.ts';
import {
  digestMatches,
  parseChecksums,
  parseSha256,
  sha256Hex,
  type UpdateDownloadTarget,
  type UpdatePlan,
} from './update-download-plan.ts';
import {
  INITIAL_UPDATE_STATE,
  reduceUpdateState,
  type UpdateDownloadState,
  type UpdateEvent,
} from './update-download-state.ts';
import { appUpdateCopy } from '../copy/app-update.ts';
import { updateTaskCopy } from '../copy/update-task.ts';

/**
 * 自动更新（I-03）的下载、校验与安装流程；状态机在 `update-download-state.ts`，
 * 资产挑选与校验在 `update-download-plan.ts`，这里统一转出。
 *
 * 边界：
 * - 渠道 → 资产、SHA-256、状态机都是纯函数，单测不碰网络与原生；
 * - 线路的列出与测速在 `download-lines.ts` / `line-speed.ts`，换线与续传在 `line-download.ts`；
 * - 平台出口 `UpdateDownloadHost` 只定义契约，具体实现（Tauri 写盘 / Capacitor）在 `update-install.ts`；
 * - 界面只消费 `UpdateDownloadState`，失败原因原样交给界面用 `fail()` 拼句。
 */

/** 进度与取消错误定义在下载引擎里，这里原样转出，调用方不必换导入路径。 */
export { DownloadCancelledError, type DownloadProgress } from './chunked-download.ts';

export * from './update-download-state.ts';
export * from './update-download-plan.ts';

/** 单独取出取消状态：直接比较 `signal.aborted` 会被 TS 当成不会变化的属性，后续判断被判成死代码。 */
function isCancelled(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** 平台出口：写安装包、启动安装器、读发布里的 `SHA256SUMS.txt`。全部可注入，便于单测。 */
export interface UpdateDownloadHost {
  fetchImpl?: typeof fetch;
  /** 写入安装包，返回原生可用的路径（桌面绝对路径 / Android `file://` URI） */
  write: (fileName: string, bytes: Uint8Array) => Promise<string>;
  /** 交给系统安装器；`needsPermission` 表示已跳系统设置、授权后重试 */
  install: (path: string) => Promise<{ needsPermission: boolean }>;
  /**
   * 便携版：解压 zip 并准备「退出后覆盖 exe」的脚本，返回脚本路径。
   * 只有 Windows 桌面提供；Android/Web 不实现。
   */
  installPortable?: (zipPath: string) => Promise<string>;
  /** Windows：退出应用，让安装程序或便携替换脚本接手。 */
  exitForUpdate?: () => Promise<void>;
  /** 核对上次留下的安装包；文件不在或内容变了返回 false */
  checkStaged?: (path: string, sha256: string) => Promise<boolean>;
  /** 删除留下的安装包；没有文件时什么都不做 */
  clearStaged?: () => Promise<void>;
  /** 读发布里的 `SHA256SUMS.txt`；没有该资产时返回 null */
  readChecksum: (url: string, signal?: AbortSignal) => Promise<string | null>;
}

export interface RunUpdateDownloadOptions {
  plan: UpdatePlan;
  host: UpdateDownloadHost;
  signal?: AbortSignal;
  /** 覆盖下载用的 fetch（测试桩与原生 HTTP 都从这里注入） */
  fetchImpl?: typeof fetch;
  onState?: (state: UpdateDownloadState) => void;
  /** 引擎粒度的进度（含速度与剩余时间）：后台任务与进度区消费，状态机只保留字节数 */
  onProgress?: (progress: DownloadProgress) => void;
  /** 「来源」与「镜像」设置；缺省读应用当前的设置 */
  choice?: DownloadChoice;
  /** 线路清单；缺省从官网取，取不到用内置的 */
  lineList?: LineList;
}

async function expectedDigest(
  target: UpdateDownloadTarget,
  host: UpdateDownloadHost,
  signal: AbortSignal | undefined,
): Promise<string | null> {
  if (target.sha256 !== null) {
    const parsed = parseSha256(target.sha256);
    if (parsed !== null) return parsed;
  }
  if (target.checksumsUrl === null) return null;
  const text = await host.readChecksum(target.checksumsUrl, signal);
  if (text === null) return null;
  const table = parseChecksums(text);
  // 合并校验文件里按发布时的原始文件名登记；落盘名（固定名）兜底，方便直连清单只给摘要的场景
  return (
    table[target.assetName.toLowerCase()] ??
    table[target.fileName.toLowerCase()] ??
    null
  );
}

function shortened(digest: string): string {
  return `${digest.slice(0, 12)}…`;
}

interface VerifiedDownload {
  target: UpdateDownloadTarget;
  expected: string;
  choice: DownloadChoice;
  lineList: LineList;
  fetchImpl: typeof fetch;
  signal: AbortSignal | undefined;
  onProgress: (progress: DownloadProgress) => void;
  onVerify: () => void;
  onRestart: () => void;
}

/**
 * 挑线路、下载并核对整包的 SHA-256。
 * 内容不符时整包重下：先换没用过的线路；内容由几条线路拼成时分不清是哪条的问题，最后一条还可以单独再试一次。
 */
async function downloadVerified(input: VerifiedDownload): Promise<Uint8Array> {
  const { target, expected, choice, lineList, fetchImpl, signal } = input;
  const found = linesFor(lineList, { site: target.siteUrl, github: target.url });
  let lines = chooseLines(found, choice);
  if (lines.length === 0) throw new Error(updateTaskCopy.lineMissing);
  if (target.size !== null) {
    lines = await rankLines(lines, {
      size: target.size,
      probe: lineList.probe,
      connections: DEFAULT_CHUNK_CONCURRENCY,
      fetchImpl,
    });
    if (isCancelled(signal)) throw new DownloadCancelledError();
  }
  for (;;) {
    logInfo('update', '开始下载安装包', { lines: lines.map((line) => line.id) });
    const { bytes, used } = await downloadFromLines({
      lines,
      totalBytes: target.size,
      probe: lineList.probe,
      fetchImpl,
      onProgress: input.onProgress,
      ...(signal === undefined ? {} : { signal }),
    });
    input.onVerify();
    const actual = await sha256Hex(bytes);
    if (digestMatches(expected, actual)) return bytes;
    const mismatch = new Error(updateTaskCopy.checksumMismatch(shortened(expected), shortened(actual)));
    logWarn('update', '安装包校验不符', { lines: used.map((line) => line.id) });
    for (const line of used) restLine(line.id, lineList.probe.restMinutes);
    const last: DownloadLine | undefined = used.length > 1 ? used.at(-1) : undefined;
    lines = [...lines.filter((line) => !used.includes(line)), ...(last === undefined ? [] : [last])];
    if (lines.length === 0) throw mismatch;
    input.onRestart();
  }
}

/** 只下载+校验+写盘：后台任务走到这里，装不装由用户点「安装」决定。 */
export async function prepareUpdateDownload(options: RunUpdateDownloadOptions): Promise<UpdateDownloadState> {
  return runUpdateFlow(options, 'prepare');
}

/** 下载 → 校验 → 写盘 → 交给系统安装器（既有行为，签名不变；取消回 idle）。 */
export async function runUpdateDownload(options: RunUpdateDownloadOptions): Promise<UpdateDownloadState> {
  return runUpdateFlow(options, 'install');
}

/** 两个入口共用一条流程，只在「写盘后是否立刻安装」上分叉。 */
async function runUpdateFlow(
  options: RunUpdateDownloadOptions,
  mode: 'prepare' | 'install',
): Promise<UpdateDownloadState> {
  let state = INITIAL_UPDATE_STATE;
  const emit = (event: UpdateEvent): UpdateDownloadState => {
    state = reduceUpdateState(state, event);
    options.onState?.(state);
    return state;
  };

  const { plan, host, signal } = options;
  if (plan.kind === 'refresh') return emit({ type: 'done', message: updateTaskCopy.refreshToApply });
  if (plan.kind === 'unavailable') return emit({ type: 'fail', error: plan.reason });

  emit({ type: 'start' });
  // 资产探测与下载都走注入的 fetch（桌面为 Tauri plugin-http、Android 为 CapacitorHttp）：
  // GitHub 发布附件不带 CORS 头，WebView 的 fetch 会被浏览器拦掉
  const fetchImpl = options.fetchImpl ?? host.fetchImpl ?? globalThis.fetch;
  const chosen = options.choice ?? downloadChoice();
  // 官网没有这个文件（开发版）时，来源选了官网也从 GitHub 下
  const choice: DownloadChoice =
    chosen.source === 'site' && plan.target.siteUrl === undefined ? { source: 'github', mirror: GITHUB_MIRROR_AUTO } : chosen;
  try {
    if (typeof fetchImpl !== 'function') throw new Error(appUpdateCopy.download.offline);
    const expected = await expectedDigest(plan.target, host, signal);
    if (expected === null) throw new Error(updateTaskCopy.noChecksum);
    const lineList = options.lineList ?? (needsLineList(choice) ? await loadLineList(fetchImpl) : lineListSnapshot());
    if (isCancelled(signal)) return emit({ type: 'cancel' });
    const bytes = await downloadVerified({
      target: plan.target,
      expected,
      choice,
      lineList,
      fetchImpl,
      signal,
      onProgress: (progress) => {
        options.onProgress?.(progress);
        emit({ type: 'progress', received: progress.received, total: progress.total ?? plan.target.size });
      },
      onVerify: () => emit({ type: 'verify' }),
      onRestart: () => emit({ type: 'restart' }),
    });
    emit({ type: 'install' });
    const path = await host.write(plan.target.fileName, bytes);
    // 写盘不可中断：期间取消的，写完也不算就绪
    if (isCancelled(signal)) return emit({ type: 'cancel' });
    if (mode === 'prepare') {
      return emit({
        type: 'done',
        path,
        digest: expected,
        message:
          plan.target.kind === 'portable' ? updateTaskCopy.portableReady : updateTaskCopy.installerReady,
      });
    }
    if (plan.target.kind === 'portable') {
      if (host.installPortable === undefined) {
        throw new Error(updateTaskCopy.portableUnsupported);
      }
      await host.installPortable(path);
      return emit({
        type: 'done',
        path,
        message: updateTaskCopy.portableApplying,
      });
    }
    const outcome = await host.install(path);
    if (outcome.needsPermission) {
      return emit({
        type: 'fail',
        error: updateTaskCopy.needsInstallPermission,
        needsPermission: true,
        path,
      });
    }
    return emit({ type: 'done', path, message: updateTaskCopy.installerLaunched });
  } catch (cause: unknown) {
    if (isCancelled(signal)) return emit({ type: 'cancel' });
    const reason = errorMessage(cause, updateTaskCopy.downloadFailed);
    // 选定了线路时不替用户换，只提示怎么改
    const pinned = cause instanceof LinesFailedError && choice.source !== 'auto';
    return emit({ type: 'fail', error: pinned ? updateTaskCopy.tryAuto(reason) : reason });
  }
}

/** 进度文案：`已下载 12.3 MB / 45.0 MB（27%）`；总长未知时省略总量与百分比。 */
export function formatByteProgress(received: number, total: number | null, percent: number | null): string {
  return updateTaskCopy.byteProgress(
    formatBytes(received),
    total === null ? null : formatBytes(total),
    percent === null ? null : Math.round(percent * 100),
  );
}

export function formatDownloadProgress(state: UpdateDownloadState): string {
  if (state.phase !== 'downloading') return state.message ?? '';
  return formatByteProgress(state.received, state.total, state.progress);
}

/** 进度明细：`速度 4.2 MB/s · 剩余 12 秒`；速度/剩余都算不出来时返回空串。 */
export function formatDownloadDetail(progress: DownloadProgress): string {
  return updateTaskCopy.downloadDetail(
    progress.speedBytesPerSec === null ? null : formatBytes(progress.speedBytesPerSec),
    progress.etaSeconds === null ? null : formatEta(progress.etaSeconds),
  );
}

/** 剩余时间按人读的粒度取整：不到 1 分钟说秒，超过 1 小时说小时+分钟。 */
export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return updateTaskCopy.etaUnderSecond;
  if (seconds < 60) return updateTaskCopy.etaSeconds(Math.ceil(seconds));
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return updateTaskCopy.etaMinutes(minutes, Math.round(seconds % 60));
  return updateTaskCopy.etaHours(Math.floor(minutes / 60), minutes % 60);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'] as const;
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(1)} ${units[index] ?? 'KB'}`;
}
