import {
  hasWeek,
  isDateRepeat,
  isRepeating,
  loadSemester,
  ruleDates,
  setEventDone,
  weekOfDate,
  type EventRow,
  type Storage,
} from '@dawn-tick/core';
import { logInfo, logWarn } from '../log.ts';
import { errorMessage } from './errors.ts';
import { PLUGIN_NAMES, loadPlugin, type WidgetRefreshPlugin, type WidgetTodoMark } from './plugins.ts';

/**
 * 待办小组件里勾选的条目写回数据库。
 *
 * 原生侧先把勾选存下来，应用关闭时也不丢；这里在启动、回到前台和收到事件时取来写入，
 * 写完才让原生侧清掉，中途退出下次会重来（重复写入结果相同）。
 */

/** 勾选还对得上条目：没删除，重复条目的日期仍在重复日期或重复周次内。 */
async function isValid(storage: Storage, row: EventRow | undefined, date: string): Promise<boolean> {
  if (row === undefined || row.deleted_at !== null) return false;
  if (isDateRepeat(row)) return (ruleDates(row) ?? []).includes(date);
  if (!isRepeating(row) || row.semester_id === null) return true;
  if (date === '') return false;
  const semester = await loadSemester(storage, row.semester_id);
  return semester === undefined || hasWeek(row.weeks_mask ?? 0, weekOfDate(date, semester.start_date));
}

/** 写入一条；返回 false 表示写入失败，留到下次。对不上条目的直接丢弃。 */
async function applyMark(storage: Storage, mark: WidgetTodoMark): Promise<boolean> {
  try {
    const row = await storage.collection<EventRow>('events').get(mark.id);
    if (await isValid(storage, row, mark.date)) {
      await setEventDone(storage, mark.id, true, mark.date === '' ? null : mark.date);
    } else {
      logWarn('widget', '小组件勾选对不上条目，已丢弃', { eventId: mark.id, date: mark.date });
    }
    return true;
  } catch (cause: unknown) {
    logWarn('widget', '小组件勾选写入失败，下次重试', { eventId: mark.id, message: errorMessage(cause) });
    return false;
  }
}

/** 取来写入并清掉，返回处理完的条数；写入失败的留着。 */
export async function drainWidgetTodos(storage: Storage, plugin: WidgetRefreshPlugin): Promise<number> {
  const marks = (await plugin.pendingTodos()).todos ?? [];
  const handled: WidgetTodoMark[] = [];
  for (const mark of marks) if (await applyMark(storage, mark)) handled.push(mark);
  if (handled.length === 0) return 0;
  await plugin.clearTodos({ todos: handled });
  logInfo('widget', '小组件勾选已写入', { handled: handled.length, total: marks.length });
  return handled.length;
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
