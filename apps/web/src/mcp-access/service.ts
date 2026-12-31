/** 外部 AI 访问的运行时：按设置开停监听，把请求交给协议层与 `changes.ts`。界面只订阅状态。 */
import { handleMcpRequest, type Storage } from '@dawn-tick/core';
import { appVersion } from '../channel.ts';
import { mcpAccessCopy, mcpAccessModelCopy } from '../copy/mcp-access.ts';
import { errorMessage } from '../lib/errors.ts';
import type { McpAccessListen, McpAccessRequest } from '../lib/native.ts';
import { logInfo, logWarn } from '../log.ts';
import type { AccessBridge } from './bridge.ts';
import { createAccessCalls, type AccessCalls, type AccessCallsDeps, type AccessView } from './changes.ts';
import { MCP_ACCESS_DEFAULTS, accessToken, loadAccessConfig, saveAccessConfig, withNewToken, type McpAccessConfig } from './config.ts';
import { ACCESS_TOOLS } from './tools.ts';

export interface AccessState {
  config: McpAccessConfig;
  /** 正在监听时的地址；没开或开启失败为 null */
  listen: McpAccessListen | null;
  starting: boolean;
  error: string | null;
  view: AccessView;
}

export interface AccessServiceDeps extends Omit<AccessCallsDeps, 'onUpdate'> {
  storage: Storage;
  bridge: AccessBridge;
}

const EMPTY_VIEW: AccessView = { waiting: [], log: [], calls: 0, applying: false };
const INITIAL: AccessState = { config: MCP_ACCESS_DEFAULTS, listen: null, starting: false, error: null, view: EMPTY_VIEW };
const SWEEP_MS = 30_000;

interface Running {
  deps: AccessServiceDeps;
  calls: AccessCalls;
  off: () => void;
  timer: ReturnType<typeof setInterval>;
}

let state = INITIAL;
let running: Running | null = null;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function publish(patch: Partial<AccessState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export const accessState = (): AccessState => state;

export function subscribeAccess(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 开停与改设置逐个进行，避免旧的开启结果盖掉新的。 */
function serial<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.catch(() => undefined);
  return result;
}

async function answer(current: Running, request: McpAccessRequest): Promise<void> {
  const { deps, calls } = current;
  try {
    const reply = await handleMcpRequest(
      { headers: request.headers ?? {}, body: request.body },
      {
        info: { name: 'dawn-tick', title: '晓刻', version: appVersion() },
        instructions: mcpAccessModelCopy.instructions,
        tools: ACCESS_TOOLS,
        call: (call) => {
          // 停用之后才轮到的请求不再执行
          if (running !== current || !state.config.enabled) throw new Error(mcpAccessCopy.serviceStopped);
          return calls.call(call);
        },
      },
    );
    await deps.bridge.respond(request.id, reply.status, reply.body);
  } catch (error) {
    logWarn('app', '外部 AI 请求未能答复', { message: errorMessage(error) });
  }
}

function createDrain(current: () => Running | null): () => Promise<void> {
  let busy = false;
  let again = false;
  return async () => {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      do {
        again = false;
        for (;;) {
          const now = current();
          const request = now === null ? null : await now.deps.bridge.poll();
          if (now === null || request === null) break;
          // 不等它答完：等用户确认的请求不能挡住后面的
          void answer(now, request);
        }
      } while (again);
    } catch (error) {
      logWarn('app', '外部 AI 请求读取失败', { message: errorMessage(error) });
    } finally {
      busy = false;
    }
  };
}

/** 让监听与 `config` 一致；失败写进状态，不抛出。 */
async function applyConfig(deps: AccessServiceDeps, config: McpAccessConfig): Promise<void> {
  if (!config.enabled) {
    running?.calls.cancelAll();
    publish({ listen: null, starting: false, error: null });
    await deps.bridge.stop();
    return;
  }
  publish({ listen: null, starting: true, error: null });
  try {
    const listen = await deps.bridge.start({ port: config.port, lan: config.lan, token: await accessToken(config) });
    publish({ listen, starting: false });
    logInfo('app', '外部 AI 访问已开启', { port: listen.port, lan: config.lan });
  } catch (error) {
    // 换端口失败时，旧的监听可能还开着
    await deps.bridge.stop().catch(() => undefined);
    publish({ starting: false, error: errorMessage(error) });
    logWarn('app', '外部 AI 访问开启失败', { message: errorMessage(error) });
  }
}

/** 应用就绪后接上；返回断开函数。 */
export function connectAccess(deps: AccessServiceDeps): () => void {
  let closed = false;
  void serial(async () => {
    if (closed) return;
    const calls = createAccessCalls({ ...deps, onUpdate: (view) => publish({ view }) });
    const drain = createDrain(() => running);
    const off = await deps.bridge.onRequest(() => void drain());
    running = { deps, calls, off, timer: setInterval(() => calls.sweep(), SWEEP_MS) };
    const config = await loadAccessConfig(deps.storage);
    publish({ config, view: calls.view() });
    if (config.enabled) await applyConfig(deps, config);
  }).catch((error: unknown) => logWarn('app', '外部 AI 访问未能接上', { message: errorMessage(error) }));
  return () => {
    closed = true;
    void serial(async () => {
      if (running?.deps !== deps) return;
      const current = running;
      running = null;
      clearInterval(current.timer);
      current.off();
      current.calls.cancelAll();
      await deps.bridge.stop().catch(() => undefined);
      publish(INITIAL);
    });
  };
}

function change(update: (config: McpAccessConfig) => McpAccessConfig | Promise<McpAccessConfig>): Promise<void> {
  return serial(async () => {
    if (running === null) throw new Error(mcpAccessCopy.unsupported);
    const { deps } = running;
    let next = await update(state.config);
    if (next.enabled && next.secret === '') next = await withNewToken(next);
    await saveAccessConfig(deps.storage, next);
    publish({ config: next });
    await applyConfig(deps, next);
  });
}

export const updateAccess = (patch: Partial<Pick<McpAccessConfig, 'enabled' | 'lan' | 'port'>>): Promise<void> =>
  change((config) => ({ ...config, ...patch }));

/** 换令牌：旧令牌立即失效，用它提交的改动一并作废。 */
export const rotateAccessToken = (): Promise<void> =>
  change((config) => {
    running?.calls.cancelAll();
    return withNewToken(config);
  });

export function decideChanges(shown: readonly string[], allowed: readonly string[]): Promise<void> {
  return running?.calls.decide(shown, allowed) ?? Promise.resolve();
}
