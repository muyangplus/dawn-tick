/**
 * 线路测速：按真实下载的方式取目标文件开头的一小段，得到每秒字节数。
 * 结果在本次运行中按清单给的时长复用；换了网络、或某条线路下载失败后重测。
 */

import { Attempt, RangeUnsupportedError, defaultNow, discardResponse } from './chunked-download.ts';
import { orderLines, type DownloadLine, type LineProbe } from './download-lines.ts';

/** 同时测几条线路。 */
const MEASURE_CONCURRENCY = 4;

interface Measured {
  speed: number;
  at: number;
}

const measured = new Map<string, Measured>();
/** 线路 → 歇到什么时候：下载出错或太慢的先排到后面 */
const resting = new Map<string, number>();

export function resetLineSpeeds(): void {
  measured.clear();
  resting.clear();
}

/** 换了网络：之前的快慢不作数。 */
globalThis.addEventListener?.('online', resetLineSpeeds);

/** 206 响应里 `Content-Range` 给出的文件总长；没有时为 null。 */
export function rangeTotal(response: Response): number | null {
  const total = response.headers.get('content-range')?.split('/')[1];
  return total === undefined || !/^\d+$/.test(total) ? null : Number(total);
}

/** 检查分片响应：要是 206，且总长与清单一致（镜像的报错页常以 200 返回）。 */
export function requireRange(response: Response, size: number, onStatus: (status: number) => Error, onSize: (total: number) => Error): void {
  if (response.status === 200) throw new RangeUnsupportedError();
  if (response.status !== 206) throw onStatus(response.status);
  const total = rangeTotal(response);
  if (total !== null && total !== size) throw onSize(total);
}

/** 取一段并计字节；到点了没下完按已下到的算，出错或中途断开为 0。 */
async function measurePart(
  url: string,
  start: number,
  end: number,
  size: number,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<number> {
  const attempt = new Attempt(undefined);
  const wanted = end - start + 1;
  let bytes = 0;
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'expired'>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve('expired');
      attempt.abort();
    }, timeoutMs);
  });
  const read = async (): Promise<void> => {
    const response = await fetchImpl(url, { headers: { range: `bytes=${start}-${end}` }, signal: attempt.signal });
    try {
      requireRange(
        response,
        size,
        (status) => new Error(`HTTP ${status}`),
        () => new Error('size'),
      );
    } catch (cause: unknown) {
      discardResponse(response);
      throw cause;
    }
    const reader = response.body?.getReader();
    if (reader === undefined) {
      bytes = (await response.arrayBuffer()).byteLength;
    } else {
      while (bytes < wanted && !expired) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
      }
      void reader.cancel().catch(() => undefined);
    }
    if (bytes < wanted && !expired) throw new Error('short');
  };
  try {
    const task = read();
    // 到点后请求仍会因中止而失败，结果已经不需要
    task.catch(() => undefined);
    await Promise.race([task, deadline]);
    return bytes;
  } catch {
    return expired ? bytes : 0;
  } finally {
    clearTimeout(timer);
    attempt.release();
  }
}

export interface MeasureOptions {
  size: number;
  probe: LineProbe;
  /** 真实下载时开几条连接，测速也开几条；官网按连接限速，只开一条会测慢 */
  connections: number;
  fetchImpl: typeof fetch;
  now?: () => number;
}

/** 一条线路的每秒字节数；不通为 0。 */
export async function measureLine(line: DownloadLine, options: MeasureOptions): Promise<number> {
  const now = options.now ?? defaultNow;
  const wanted = Math.min(options.probe.bytes, options.size);
  const connections = Math.max(1, Math.min(options.connections, wanted));
  const cut = (index: number): number => Math.floor((wanted * index) / connections);
  const started = now();
  const parts = await Promise.all(
    Array.from({ length: connections }, (_, index) =>
      measurePart(line.url, cut(index), cut(index + 1) - 1, options.size, options.probe.timeoutMs, options.fetchImpl),
    ),
  );
  if (parts.some((bytes) => bytes <= 0)) return 0;
  const seconds = Math.max(1, now() - started) / 1000;
  return parts.reduce((sum, bytes) => sum + bytes, 0) / seconds;
}

export interface RankOptions extends MeasureOptions {
  /** 不用之前的结果，重新测 */
  fresh?: boolean;
  /** 墙上时间：复用与歇息按它算 */
  wallClock?: () => number;
}

/** 测速并按快慢排好；只有一条线路或文件太小时不测。歇着的线路排在最后。 */
export async function rankLines(lines: readonly DownloadLine[], options: RankOptions): Promise<DownloadLine[]> {
  const wallClock = options.wallClock ?? Date.now;
  let ordered = [...lines];
  if (lines.length > 1 && options.size > options.probe.bytes) {
    await measureLines(lines, options);
    ordered = orderLines(lines, new Map(lines.map((line) => [line.id, measured.get(line.id)?.speed ?? 0])));
  }
  const at = wallClock();
  const rests = (line: DownloadLine): boolean => (resting.get(line.id) ?? 0) > at;
  return [...ordered.filter((line) => !rests(line)), ...ordered.filter(rests)];
}

/** 给每条线路测速并记下；已有未过期的结果时跳过。单条线路也测，供界面显示。 */
export async function measureLines(lines: readonly DownloadLine[], options: RankOptions): Promise<ReadonlyMap<string, number>> {
  const wallClock = options.wallClock ?? Date.now;
  const ttlMs = options.probe.ttlHours * 60 * 60_000;
  const isKnown = (line: DownloadLine): boolean => {
    const last = measured.get(line.id);
    const age = last === undefined ? -1 : wallClock() - last.at;
    return age >= 0 && age < ttlMs;
  };
  // 要在同样的条件下比较，缺一条就全部重测
  if (options.fresh === true || !lines.every(isKnown)) {
    const queue = [...lines];
    const worker = async (): Promise<void> => {
      for (let line = queue.shift(); line !== undefined; line = queue.shift()) {
        const speed = await measureLine(line, options);
        measured.set(line.id, { speed, at: wallClock() });
      }
    };
    await Promise.all(Array.from({ length: Math.min(MEASURE_CONCURRENCY, lines.length) }, worker));
  }
  return new Map(lines.map((line) => [line.id, measured.get(line.id)?.speed ?? 0]));
}

/** 最近一次测到的速度，供界面显示；没测过为 undefined。 */
export function lastLineSpeed(id: string): number | undefined {
  return measured.get(id)?.speed;
}

/** 这条线路下载出错或太慢：先歇一阵，下次下载前重测。 */
export function restLine(id: string, restMinutes: number, wallClock: () => number = Date.now): void {
  resting.set(id, wallClock() + restMinutes * 60_000);
  measured.delete(id);
}
