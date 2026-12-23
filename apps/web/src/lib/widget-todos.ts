import { setEventDone, type EventRow, type Storage } from '@dawn-tick/core';
import { logInfo, logWarn } from '../log.ts';
import { errorMessage } from './errors.ts';
import { PLUGIN_NAMES, loadPlugin, type WidgetRefreshPlugin, type WidgetTodoMark } from './plugins.ts';

/**
 * 待办小组件里勾选的条目写回数据库。
 *
 * 原生侧先把勾选存下来，应用关闭时也不丢；这里在启动、回到前台和收到事件时取来写入，
 * 写完才让原生侧清掉，中途退出下次会重来（重复写入结果相同）。
 */

/** 写入一条；返回 false 表示这条已无法处理（条目不在了或日期不对），不再重试。读不到库时抛出。 */
async function applyMark(storage: Storage, mark: WidgetTodoMark): Promise<boolean> {
  const row = await storage.collection<EventRow>('events').get(mark.id);
  if (row === undefined || row.deleted_at !== null) return false;
  try {
    await setEventDone(storage, mark.id, true, mark.date === '' ? null : mark.date);
    return true;
  } catch (cause: unknown) {
    logWarn('widget', '小组件勾选写入失败', { eventId: mark.id, message: errorMessage(cause) });
    return false;
  }
}

/** 取来写入并清掉，返回处理的条数（含已无法写入的）。 */
export async function drainWidgetTodos(storage: Storage, plugin: WidgetRefreshPlugin): Promise<number> {
  const marks = (await plugin.pendingTodos()).todos ?? [];
  if (marks.length === 0) return 0;
  let applied = 0;
  for (const mark of marks) if (await applyMark(storage, mark)) applied += 1;
  await plugin.clearTodos({ todos: marks });
  logInfo('widget', '小组件勾选已写入', { applied, total: marks.length });
  return marks.length;
}

/** 开始接收小组件的勾选；`onApplied` 在处理完一批后调用。返回停止函数。 */
export function connectWidgetTodos(
  storage: Storage,
  onApplied: () => void,
  load: () => Promise<WidgetRefreshPlugin | null> = () => loadPlugin<WidgetRefreshPlugin>(PLUGIN_NAMES.widgetRefresh),
): () => void {
  let stopped = false;
  let plugin: WidgetRefreshPlugin | null = null;
  let listener: { remove: () => Promise<void> } | null = null;
  /** 依次执行：连点几条时不会同时写同一份 */
  let queue: Promise<void> = Promise.resolve();

  const fail = (cause: unknown): void => {
    logWarn('widget', '小组件勾选读取失败', { message: errorMessage(cause) });
  };
  const drain = (): void => {
    queue = queue
      .then(async () => {
        if (stopped || plugin === null) return;
        if ((await drainWidgetTodos(storage, plugin)) > 0) onApplied();
      })
      .catch(fail);
  };
  const onVisible = (): void => {
    if (globalThis.document?.visibilityState !== 'hidden') drain();
  };

  void (async () => {
    const loaded = await load();
    if (loaded === null || stopped) return;
    const handle = await loaded.addListener('todoMarked', drain);
    if (stopped) {
      await handle.remove();
      return;
    }
    plugin = loaded;
    listener = handle;
    globalThis.document?.addEventListener('visibilitychange', onVisible);
    drain();
  })().catch(fail);

  return () => {
    stopped = true;
    globalThis.document?.removeEventListener('visibilitychange', onVisible);
    void listener?.remove().catch(fail);
    listener = null;
  };
}
