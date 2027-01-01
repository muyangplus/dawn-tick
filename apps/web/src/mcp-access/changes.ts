/**
 * 外部 AI 的调用：查询直接回答，纯新增先做快照再写，其余写入排队等用户确认。
 * 不依赖界面与原生层，时钟、快照与通知由调用方给出。
 */
import {
  executePlan,
  findAction,
  semesterOf,
  type AiAction,
  type AiArgs,
  type AiPlanStep,
  type McpServerCall,
  type SemesterRow,
} from '@dawn-tick/core';
import type { AssistantContext } from '../assistant/host.ts';
import { mcpAccessCopy, mcpAccessModelCopy as copy } from '../copy/mcp-access.ts';
import { errorMessage } from '../lib/errors.ts';
import { ACCESS_ACTIONS, CHANGE_STATUS_TOOL, changeIdOf, isDirectWrite } from './tools.ts';

/** 没有处理的改动多久作废 */
export const CHANGE_TTL_MS = 10 * 60_000;
/** 连续新增共用一份快照：一条一份会把用户自己的快照挤掉 */
export const SNAPSHOT_REUSE_MS = 10 * 60_000;
export const WAITING_LIMIT = 50;
export const WRITE_WINDOW_MS = 10 * 60_000;
export const WRITE_LIMIT = 200;
/** 已有结果的改动保留多少条供查询 */
const SETTLED_KEEP = 100;
const LOG_KEEP = 50;

export type ChangeState = 'waiting' | 'running' | 'done' | 'failed' | 'denied' | 'expired';

export interface AccessChange {
  id: string;
  step: AiPlanStep;
  client: string | null;
  createdAt: number;
  state: ChangeState;
  message: string | null;
}

export type AccessLogKind = 'read' | 'added' | 'changed' | 'waiting' | 'denied' | 'failed';

export interface AccessLogEntry {
  id: number;
  at: number;
  kind: AccessLogKind;
  text: string;
}

export interface AccessView {
  waiting: readonly AccessChange[];
  log: readonly AccessLogEntry[];
  /** 本次运行处理的调用数 */
  calls: number;
  applying: boolean;
}

export interface AccessCallsDeps {
  context(): AssistantContext;
  canWrite(): boolean;
  /** 写入前做快照；做不成返回 false */
  snapshot(): Promise<boolean>;
  onDataChanged(): void;
  /** 有改动等用户确认 */
  onWaiting(change: AccessChange): void;
  /** 等用户多久再先行答复；窗口不可见时为 0 */
  waitMs(): number;
  onUpdate(view: AccessView): void;
  now?(): number;
}

export interface AccessCalls {
  view(): AccessView;
  call(call: McpServerCall): Promise<unknown>;
  /** 允许 `allowed`，拒绝 `shown` 里其余的；两者都只认仍在等待的 */
  decide(shown: readonly string[], allowed: readonly string[]): Promise<void>;
  /** 清掉过期的改动 */
  sweep(): void;
  /** 停用时作废全部等待中的改动 */
  cancelAll(): void;
}

/**
 * 按学期写入的动作写进哪个学期；不按学期的为 null。
 * 没写学期的定在提交时的当前学期：排队和等确认期间当前学期可能换掉，写入会落到另一个学期。
 */
async function targetSemester(action: AiAction<AssistantContext>, args: AiArgs, context: AssistantContext): Promise<SemesterRow | null> {
  const fields = action.parameters['properties'] as Record<string, unknown> | undefined;
  return fields?.['semesterId'] === undefined ? null : semesterOf(context, args);
}

export function createAccessCalls(deps: AccessCallsDeps): AccessCalls {
  const now = deps.now ?? Date.now;
  let changes: AccessChange[] = [];
  let log: AccessLogEntry[] = [];
  let calls = 0;
  let applying = false;
  // 带上随机前缀：重新打开后，旧编号不会指到别的改动
  const prefix = Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0');
  let sequence = 0;
  let snapshotAt: number | null = null;
  let writes: number[] = [];
  /** 每次停用加一：停用前排队的新增据此放弃 */
  let generation = 0;
  const waiters = new Map<string, () => void>();
  let queue: Promise<unknown> = Promise.resolve();

  const view = (): AccessView => ({ waiting: changes.filter((item) => item.state === 'waiting'), log, calls, applying });
  const update = (): void => deps.onUpdate(view());

  /** 写入逐个进行，快照与数据不会交错。 */
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task, task);
    queue = result.catch(() => undefined);
    return result;
  }

  function record(kind: AccessLogKind, text: string): void {
    log = [{ id: (log[0]?.id ?? 0) + 1, at: now(), kind, text }, ...log].slice(0, LOG_KEEP);
    update();
  }

  function settle(id: string, state: ChangeState, message: string | null = null): void {
    changes = changes.map((item) => (item.id === id ? { ...item, state, message } : item));
    if (state !== 'running') {
      const settled = changes.filter((item) => item.state !== 'waiting' && item.state !== 'running');
      const dropped = new Set(settled.slice(0, Math.max(0, settled.length - SETTLED_KEEP)).map((item) => item.id));
      changes = changes.filter((item) => !dropped.has(item.id));
      waiters.get(id)?.();
      waiters.delete(id);
    }
    update();
  }

  function sweep(): void {
    for (const item of changes) {
      if (item.state === 'waiting' && now() - item.createdAt >= CHANGE_TTL_MS) settle(item.id, 'expired');
    }
  }

  function describe(id: string): string {
    const change = changes.find((item) => item.id === id);
    if (change === undefined) throw new Error(copy.unknownChange(id));
    switch (change.state) {
      case 'waiting':
        return copy.waiting(id, change.step.preview);
      case 'running':
        return copy.running(id);
      case 'done':
        return change.message ?? change.step.preview;
      case 'denied':
        return copy.denied;
      case 'expired':
        return copy.expired;
      case 'failed':
        return copy.failed(change.message ?? '');
    }
  }

  async function apply(step: AiPlanStep): Promise<string> {
    const result = await executePlan([step], ACCESS_ACTIONS, deps.context());
    if (result.failed !== null) throw new Error(result.failed.message);
    return result.done[0]?.summary ?? step.preview;
  }

  async function addNow(step: AiPlanStep): Promise<string> {
    const started = generation;
    const ensureOpen = (): void => {
      if (generation !== started) throw new Error(mcpAccessCopy.serviceStopped);
    };
    return serial(async () => {
      ensureOpen();
      if (!deps.canWrite()) throw new Error(mcpAccessCopy.readOnly);
      const at = now();
      writes = writes.filter((time) => at - time < WRITE_WINDOW_MS);
      if (writes.length >= WRITE_LIMIT) throw new Error(mcpAccessCopy.tooManyWrites);
      if (snapshotAt === null || at - snapshotAt >= SNAPSHOT_REUSE_MS) {
        if (!(await deps.snapshot())) throw new Error(mcpAccessCopy.snapshotFailed);
        snapshotAt = at;
        ensureOpen();
      }
      writes.push(at);
      try {
        return await apply(step);
      } finally {
        // 中途失败也可能已写入一部分
        deps.onDataChanged();
      }
    });
  }

  async function askUser(step: AiPlanStep, client: string | null): Promise<string> {
    sweep();
    if (!deps.canWrite()) throw new Error(mcpAccessCopy.readOnly);
    if (view().waiting.length >= WAITING_LIMIT) throw new Error(mcpAccessCopy.tooManyWaiting);
    const change: AccessChange = { id: step.id, step, client, createdAt: now(), state: 'waiting', message: null };
    const wait = deps.waitMs();
    changes = [...changes, change];
    record('waiting', step.preview);
    deps.onWaiting(change);
    if (wait > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((resolve) => {
        waiters.set(change.id, resolve);
        timer = setTimeout(resolve, wait);
      });
      clearTimeout(timer);
      waiters.delete(change.id);
    }
    const state = changes.find((item) => item.id === change.id)?.state;
    if (state === 'failed') throw new Error(describe(change.id));
    return describe(change.id);
  }

  return {
    view,

    async call({ name, args, client }) {
      calls += 1;
      if (name === CHANGE_STATUS_TOOL) {
        sweep();
        update();
        return describe(changeIdOf(args));
      }
      const action = findAction(ACCESS_ACTIONS, name);
      if (action === undefined) throw new Error(`Unknown tool: ${name}`);
      const label = action.description.split(/[，：；（。]/)[0] ?? name;
      let step: AiPlanStep;
      try {
        const context = deps.context();
        if (action.risk === 'query') {
          const result = await action.run(await action.parse(args, context), context);
          record('read', label);
          return result;
        }
        sequence += 1;
        const id = `${prefix}${sequence}`;
        const semester = await targetSemester(action, args, context);
        const fixed = semester === null ? args : { ...args, semesterId: semester.id };
        const preview = await action.preview(await action.parse(fixed, context), context);
        step = {
          id,
          action: name,
          args: fixed,
          params: null,
          // 一直写明学期：确认时的当前学期可能已不是提交时的那个
          preview: semester === null ? preview : mcpAccessCopy.inSemester(semester.name, preview),
          risk: 'write',
        };
        if (isDirectWrite(name, args)) {
          const summary = await addNow(step);
          record('added', summary);
          return summary;
        }
      } catch (error) {
        const message = errorMessage(error);
        record('failed', `${label}：${message}`);
        throw new Error(message);
      }
      return askUser(step, client);
    },

    decide(shown, allowed) {
      const picked = new Set(allowed);
      sweep();
      const waiting = changes.filter((item) => item.state === 'waiting' && shown.includes(item.id));
      for (const item of waiting) {
        if (picked.has(item.id)) {
          settle(item.id, 'running');
        } else {
          settle(item.id, 'denied');
          record('denied', item.step.preview);
        }
      }
      const running = waiting.filter((item) => picked.has(item.id));
      if (running.length === 0) return Promise.resolve();
      applying = true;
      update();
      return serial(async () => {
        try {
          const problem = !deps.canWrite() ? mcpAccessCopy.readOnly : (await deps.snapshot()) ? null : mcpAccessCopy.snapshotFailed;
          for (const item of running) {
            try {
              if (problem !== null) throw new Error(problem);
              const summary = await apply(item.step);
              settle(item.id, 'done', summary);
              record('changed', summary);
            } catch (error) {
              settle(item.id, 'failed', errorMessage(error));
              record('failed', `${item.step.preview}：${errorMessage(error)}`);
            }
          }
          // 中途失败也可能已写入一部分
          if (problem === null) deps.onDataChanged();
        } finally {
          applying = false;
          update();
        }
      });
    },

    sweep,

    cancelAll() {
      generation += 1;
      for (const item of changes) if (item.state === 'waiting') settle(item.id, 'denied');
    },
  };
}
