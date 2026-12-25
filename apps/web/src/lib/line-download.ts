/**
 * 沿多条线路下载同一个文件：出错或太慢时换下一条，从断开的地方接着下。
 *
 * 边界：
 * - 传入的线路已按先后排好，每条试一次；因为太慢换掉的留作最后的退路；
 * - 换过线路的文件由几边的内容拼成，调用方必须核对整个文件的 SHA-256；
 * - 总长未知、或只剩不支持 Range 的线路时，整包单流下载，不接续。
 */

import {
  Attempt,
  CHUNK_RETRY_DELAYS_MS,
  DownloadCancelledError,
  RangeUnsupportedError,
  defaultNow,
  discardResponse,
  downloadChunked,
  openResponse,
  planChunks,
  progressOf,
  readChunks,
  type ChunkRange,
  type DownloadProgress,
} from './chunked-download.ts';
import type { DownloadLine, LineProbe } from './download-lines.ts';
import { requireRange, restLine } from './line-speed.ts';
import { errorMessage } from './errors.ts';
import { logInfo, logWarn } from '../log.ts';
import { appUpdateCopy } from '../copy/app-update.ts';

/** 多久看一次速度。 */
const SPEED_TICK_MS = 1_000;

/** 比清单给的下限还慢，且还有别的线路可用。 */
class SlowLineError extends Error {
  readonly bytesPerSecond: number;
  constructor(bytesPerSecond: number) {
    super(appUpdateCopy.download.tooSlow);
    this.bytesPerSecond = bytesPerSecond;
  }
}

/** 重试也不会变的响应：限流、没有这个文件等。 */
class HttpStatusError extends Error {
  constructor(status: number) {
    super(appUpdateCopy.download.httpStatus(status));
  }
}

export interface LineFailure {
  line: DownloadLine;
  cause: unknown;
}

/** 每条线路都失败了。 */
export class LinesFailedError extends Error {
  readonly failures: readonly LineFailure[];
  constructor(failures: readonly LineFailure[]) {
    super(
      failures.length === 1
        ? errorMessage(failures[0]!.cause)
        : appUpdateCopy.download.linesFailed(failures.map(({ line, cause }) => `${line.name}：${errorMessage(cause)}`)),
    );
    this.failures = failures;
  }
}

export interface LineDownloadRequest {
  lines: readonly DownloadLine[];
  totalBytes: number | null;
  probe: LineProbe;
  signal?: AbortSignal;
  fetchImpl: typeof fetch;
  onProgress?: (progress: DownloadProgress) => void;
  /** 测试注入 */
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

export interface LineDownloadResult {
  bytes: Uint8Array;
  /** 提供过内容的线路，按使用先后；多于一条时内容是拼起来的 */
  used: DownloadLine[];
}

interface Piece extends ChunkRange {
  /** 已写入的字节数：换线路后从这里接着下 */
  done: number;
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export async function downloadFromLines(request: LineDownloadRequest): Promise<LineDownloadResult> {
  const { totalBytes, signal } = request;
  if (isAborted(signal)) throw new DownloadCancelledError();
  return totalBytes === null || totalBytes <= 0 ? downloadWhole(request, request.lines, []) : resumable(request, totalBytes);
}

async function resumable(request: LineDownloadRequest, total: number): Promise<LineDownloadResult> {
  const { lines, probe, signal } = request;
  const now = request.now ?? defaultNow;
  const wait = request.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const plan = planChunks(total);
  const chunks = plan.kind === 'ranged' ? plan.chunks : [{ index: 0, start: 0, end: total - 1 }];
  const pieces = chunks.map((chunk): Piece => ({ ...chunk, done: 0 }));
  const buffer = new Uint8Array(total);
  const startedAt = now();
  let received = 0;
  const used: DownloadLine[] = [];
  const failures: LineFailure[] = [];
  const slow: Array<{ line: DownloadLine; bytesPerSecond: number }> = [];
  const rangeless: DownloadLine[] = [];

  const run = async (line: DownloadLine, allowSlow: boolean): Promise<void> => {
    let contributed = false;
    await runLine({
      line,
      pieces,
      buffer,
      total,
      probe,
      allowSlow,
      signal,
      fetchImpl: request.fetchImpl,
      now,
      onBytes: (size) => {
        if (!contributed) {
          contributed = true;
          if (!used.includes(line)) used.push(line);
        }
        received += size;
        request.onProgress?.(progressOf(received, total, Math.max(0, now() - startedAt)));
      },
    });
  };
  /** 最后一条线路多给几次机会；限流或没有这个文件时不重试 */
  const runLast = async (line: DownloadLine): Promise<void> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await run(line, true);
      } catch (cause: unknown) {
        const delay = CHUNK_RETRY_DELAYS_MS[attempt];
        if (delay === undefined || !isTransient(cause) || isAborted(signal)) throw cause;
        await wait(delay);
        if (isAborted(signal)) throw new DownloadCancelledError();
      }
    }
  };

  for (const [index, line] of lines.entries()) {
    const isLast = index === lines.length - 1;
    try {
      await (isLast && slow.length === 0 ? runLast(line) : run(line, isLast));
      return { bytes: buffer, used };
    } catch (cause: unknown) {
      if (isAborted(signal)) throw new DownloadCancelledError();
      if (cause instanceof SlowLineError) slow.push({ line, bytesPerSecond: cause.bytesPerSecond });
      else if (cause instanceof RangeUnsupportedError) rangeless.push(line);
      if (!(cause instanceof SlowLineError)) failures.push({ line, cause });
      restLine(line.id, probe.restMinutes);
      logWarn('update', '下载线路不可用', { line: line.id, message: errorMessage(cause), received });
    }
  }

  // 太慢的不算不通：别的都不行时回到其中最快的那条下完
  const fallback = slow.sort((a, b) => b.bytesPerSecond - a.bytesPerSecond)[0];
  if (fallback !== undefined) {
    try {
      logInfo('update', '回到较慢的线路继续下载', { line: fallback.line.id });
      await runLast(fallback.line);
      return { bytes: buffer, used };
    } catch (cause: unknown) {
      if (isAborted(signal)) throw new DownloadCancelledError();
      failures.push({ line: fallback.line, cause });
    }
  }
  if (rangeless.length > 0) return downloadWhole(request, rangeless, failures.filter(({ line }) => !rangeless.includes(line)));
  throw new LinesFailedError(failures);
}

function isTransient(cause: unknown): boolean {
  return !(cause instanceof HttpStatusError || cause instanceof RangeUnsupportedError || cause instanceof DownloadCancelledError);
}

/** 整包单流，逐条线路从头下。 */
async function downloadWhole(
  request: LineDownloadRequest,
  lines: readonly DownloadLine[],
  failures: LineFailure[],
): Promise<LineDownloadResult> {
  const { signal } = request;
  for (const line of lines) {
    try {
      const bytes = await downloadChunked({
        url: line.url,
        fetchImpl: request.fetchImpl,
        ...(signal === undefined ? {} : { signal }),
        ...(request.onProgress === undefined ? {} : { onProgress: request.onProgress }),
        ...(request.now === undefined ? {} : { now: request.now }),
      });
      if (request.totalBytes !== null && request.totalBytes > 0 && bytes.length !== request.totalBytes) {
        throw new Error(appUpdateCopy.download.sizeMismatch(request.totalBytes, bytes.length));
      }
      return { bytes, used: [line] };
    } catch (cause: unknown) {
      if (isAborted(signal)) throw new DownloadCancelledError();
      failures.push({ line, cause });
      restLine(line.id, request.probe.restMinutes);
    }
  }
  throw new LinesFailedError(failures);
}

interface LineRun {
  line: DownloadLine;
  pieces: readonly Piece[];
  buffer: Uint8Array;
  total: number;
  probe: LineProbe;
  /** 没有别的线路可换：再慢也接着下 */
  allowSlow: boolean;
  signal: AbortSignal | undefined;
  fetchImpl: typeof fetch;
  now: () => number;
  onBytes: (size: number) => void;
}

/** 用一条线路把没下完的片补齐；任何一片出错就停下其余的，已写入的保留。 */
async function runLine(run: LineRun): Promise<void> {
  const group = new AbortController();
  const onOuterAbort = (): void => group.abort();
  if (isAborted(run.signal)) group.abort();
  else run.signal?.addEventListener('abort', onOuterAbort, { once: true });
  let failure: { cause: unknown } | null = null;
  const stop = (cause: unknown): void => {
    failure ??= { cause };
    group.abort();
  };
  let lineBytes = 0;
  const watch = run.allowSlow ? null : watchSpeed(run, () => lineBytes, stop);
  try {
    await Promise.allSettled(
      run.pieces
        .filter((piece) => piece.start + piece.done <= piece.end)
        .map(async (piece) => {
          try {
            await fillPiece(run, piece, group.signal, (size) => {
              lineBytes += size;
              run.onBytes(size);
            });
          } catch (cause: unknown) {
            stop(cause);
          }
        }),
    );
  } finally {
    if (watch !== null) clearInterval(watch);
    run.signal?.removeEventListener('abort', onOuterAbort);
  }
  const failed = failure as { cause: unknown } | null;
  if (failed !== null) throw failed.cause;
}

/** 最近 `slowSeconds` 的平均速度低于下限时换线路。 */
function watchSpeed(run: LineRun, bytes: () => number, stop: (cause: unknown) => void): ReturnType<typeof setInterval> {
  const windowMs = run.probe.slowSeconds * 1000;
  const samples = [{ at: run.now(), bytes: 0 }];
  return setInterval(() => {
    const at = run.now();
    samples.push({ at, bytes: bytes() });
    while (samples.length > 2 && at - samples[1]!.at >= windowMs) samples.shift();
    const first = samples[0]!;
    if (at - first.at < windowMs) return;
    const bytesPerSecond = ((bytes() - first.bytes) * 1000) / (at - first.at);
    if (bytesPerSecond < run.probe.minBytesPerSecond) stop(new SlowLineError(bytesPerSecond));
  }, SPEED_TICK_MS);
}

async function fillPiece(run: LineRun, piece: Piece, signal: AbortSignal, onBytes: (size: number) => void): Promise<void> {
  const attempt = new Attempt(signal);
  try {
    const headers = new Headers({ range: `bytes=${piece.start + piece.done}-${piece.end}` });
    const response = await openResponse(run.fetchImpl, run.line.url, { headers }, attempt, appUpdateCopy.download.chunkTimeout);
    try {
      requireRange(
        response,
        run.total,
        (status) => new HttpStatusError(status),
        (actual) => new Error(appUpdateCopy.download.sizeMismatch(run.total, actual)),
      );
    } catch (cause: unknown) {
      discardResponse(response);
      throw cause;
    }
    await readChunks(
      response,
      attempt,
      (value) => {
        const offset = piece.start + piece.done;
        if (offset + value.length > piece.end + 1) {
          throw new Error(appUpdateCopy.download.sizeMismatch(run.total, offset + value.length));
        }
        // 已经换到别的线路：晚到的内容不再写入
        if (isAborted(signal)) throw new DownloadCancelledError();
        run.buffer.set(value, offset);
        piece.done += value.length;
        onBytes(value.length);
      },
    );
    if (piece.start + piece.done <= piece.end) throw new Error(appUpdateCopy.download.incomplete);
  } finally {
    attempt.abort();
    attempt.release();
  }
}
