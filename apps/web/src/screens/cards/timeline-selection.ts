// 时间线多选：选中项按「条目 + 日期」记，翻到别的日期后仍保留。
import { isRepeating, type EventPick, type EventRow } from '@dawn-tick/core';
import type { TimelineItem } from './timeline.ts';

export type TimelineSelection = ReadonlyMap<string, EventRow>;

/** 重复条目每周各算一项 */
export function pickKey(event: EventRow): string {
  return isRepeating(event) ? `${event.id}@${event.on_date ?? ''}` : event.id;
}

/** 课程与调课记录不能多选 */
export function selectableEvents(items: readonly TimelineItem[]): EventRow[] {
  return items.flatMap((item) => (item.kind === 'lesson' || item.kind === 'adjust' || item.event === undefined ? [] : [item.event]));
}

export function toggleEvent(selection: TimelineSelection, event: EventRow): TimelineSelection {
  const next = new Map(selection);
  if (!next.delete(pickKey(event))) next.set(pickKey(event), event);
  return next;
}

/** 全部选上；已经全选时全部取消。 */
export function toggleAll(selection: TimelineSelection, events: readonly EventRow[]): TimelineSelection {
  const next = new Map(selection);
  const all = events.every((event) => next.has(pickKey(event)));
  for (const event of events) {
    if (all) next.delete(pickKey(event));
    else next.set(pickKey(event), event);
  }
  return next;
}

export interface SelectionSummary {
  picks: EventPick[];
  /** 去重后的条目 id：同一条选了几周只算一次 */
  ids: string[];
  /** 其中每周重复的条目数 */
  repeating: number;
  /** 选中的都已完成 */
  allDone: boolean;
}

export function summarize(selection: TimelineSelection): SelectionSummary {
  const events = [...selection.values()];
  return {
    picks: events.map((event) => ({ id: event.id, date: event.on_date })),
    ids: [...new Set(events.map((event) => event.id))],
    repeating: new Set(events.filter(isRepeating).map((event) => event.id)).size,
    allDone: events.length > 0 && events.every((event) => event.done === 1),
  };
}
