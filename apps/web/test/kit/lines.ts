import assert from 'node:assert/strict';
import { CHUNK_RETRY_DELAYS_MS } from '../../src/lib/chunked-download.ts';
import { parseLineList, type DownloadLine, type LineList } from '../../src/lib/download-lines.ts';

/** 线路测试用的清单、线路与按 Range 应答的服务器桩。 */

export const LINES_JSON = {
  schema: 1,
  version: 5,
  sources: [
    { id: 'site', name: '官网', bases: { file: 'https://www.muyangplus.top/dl/' }, mirrors: [] },
    {
      id: 'github',
      name: 'GitHub',
      bases: { release: 'https://github.com/', raw: 'https://raw.githubusercontent.com/' },
      mirrors: [
        { id: 'one.example.com', name: '一号', urls: { release: 'https://one.example.com/{url}', raw: 'https://one.example.com/{url}' } },
        { id: 'two.example.com', name: '二号', urls: { release: 'https://two.example.com/gh/{path}' } },
      ],
    },
  ],
};

export function lineListOf(value: unknown = LINES_JSON): LineList {
  const list = parseLineList(value);
  assert.ok(list !== null);
  return list;
}

export function lineOf(id: string): DownloadLine {
  return { id, name: id.toUpperCase(), url: `https://${id}.example.com/pkg` };
}

export function sampleBytes(size: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(size).map((_byte, index) => index % 251);
}

export interface LineRequest {
  url: string;
  /** 没带 Range 时为 null */
  start: number | null;
  end: number | null;
  /** 这个地址的第几次请求，从 0 起 */
  nth: number;
}

export type Responder = (request: LineRequest) => Response | Promise<Response>;

/** 按地址应答并记录请求；没登记的地址直接报错。 */
export function lineServer(routes: Record<string, Responder>): { fetchImpl: typeof fetch; requests: LineRequest[] } {
  const requests: LineRequest[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '');
    const request: LineRequest = {
      url,
      start: match === null ? null : Number(match[1]),
      end: match === null ? null : Number(match[2]),
      nth: requests.filter((item) => item.url === url).length,
    };
    requests.push(request);
    const respond = routes[url];
    if (respond === undefined) throw new Error(`没有登记的地址 ${url}`);
    return respond(request);
  }) as unknown as typeof fetch;
  return { fetchImpl, requests };
}

export interface PartialOptions {
  /** 只给这么多字节，之后按 `then` 断开或一直不来 */
  only?: number;
  then?: 'drop' | 'stall';
  /** Content-Range 里的总长；null 为不给这个头 */
  total?: number | null;
}

/** 206：按 Range 给出内容。 */
export function partial(content: Uint8Array<ArrayBuffer>, options: PartialOptions = {}): Responder {
  return ({ start, end }) => {
    assert.ok(start !== null && end !== null, '应当带 Range');
    const total = options.total === undefined ? content.length : options.total;
    const headers = new Headers(total === null ? {} : { 'content-range': `bytes ${start}-${end}/${total}` });
    const part = content.slice(start, end + 1);
    if (options.only === undefined) return new Response(part, { status: 206, headers });
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        if (options.only! > 0) controller.enqueue(part.slice(0, options.only));
      },
      // 已给出的读走之后才断
      pull: (controller) => {
        if (options.then === 'drop') controller.error(new Error('connection reset'));
      },
    });
    return new Response(body, { status: 206, headers });
  };
}

/** 200：不理会 Range，给出整个文件。 */
export function whole(content: Uint8Array<ArrayBuffer>): Responder {
  return () => new Response(content, { status: 200, headers: { 'content-length': String(content.length) } });
}

export function status(code: number): Responder {
  return () => new Response(null, { status: code });
}

export function offline(): Response {
  throw new Error('offline');
}

/** 让已排队的回调跑完；setImmediate 不受模拟定时器影响。 */
export async function settle(rounds = 10): Promise<void> {
  for (let round = 0; round < rounds; round += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** 重试前的等待改为立即执行，其余定时器不变。 */
export function skipRetryWaits(t: { mock: { method: (...args: never[]) => unknown } }): void {
  const original = globalThis.setTimeout;
  const instant = ((callback: () => void, ms?: number) =>
    original(callback, CHUNK_RETRY_DELAYS_MS.includes(ms ?? 0) ? 0 : ms)) as typeof setTimeout;
  (t.mock.method as (target: object, name: string, value: unknown) => unknown)(globalThis, 'setTimeout', instant);
}
