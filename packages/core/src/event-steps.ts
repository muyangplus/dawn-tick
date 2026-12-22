import type { EventRow } from './types.ts';

/** 条目的一个小步骤：挂在父条目下的待办行，不单独出现在日程、搜索与导出里。 */
export function isStepRow(row: Pick<EventRow, 'type' | 'parent_id'>): boolean {
  return row.type === 'todo' && row.parent_id !== null && row.parent_id !== undefined;
}

/** 按父条目归组未删除的步骤，组内按添加先后。 */
export function groupSteps(rows: readonly EventRow[]): Map<string, EventRow[]> {
  const out = new Map<string, EventRow[]>();
  for (const row of rows) {
    if (row.deleted_at !== null || !isStepRow(row)) continue;
    const parent = row.parent_id as string;
    const list = out.get(parent);
    if (list === undefined) out.set(parent, [row]);
    else list.push(row);
  }
  for (const list of out.values()) {
    list.sort((left, right) => left.created_at - right.created_at || left.id.localeCompare(right.id));
  }
  return out;
}
