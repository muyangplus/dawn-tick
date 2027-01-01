/**
 * 通用文案：跨页面复用的量词、句式与枚举。各页面文案在 `copy/<页面>.ts`。
 * 破坏性操作句式固定为 docs/development/writing.md 的「将删除「X」及 …，不可撤销」。
 */

/**
 * 量词表：同一实体全仓只在这里定量词，调用点只传类别与数量。
 * 课程=门、排课=条、上课次数=节、节次=个、待办/日程/提醒=条、安排=项、考试=场、时长=分钟。
 */
export const UNIT_LABEL = {
  course: '门',
  schedule: '条',
  lesson: '节',
  period: '个',
  event: '条',
  todo: '条',
  reminder: '条',
  plan: '项',
  exam: '场',
  semester: '个',
  minute: '分钟',
} as const;

export type CountType = keyof typeof UNIT_LABEL;

/** 计数句：COUNT('course', 3) → `3 门`；名词由调用点写在数字前（`课程 3 门`）。 */
export function COUNT(type: CountType, count: number): string {
  return `${count} ${UNIT_LABEL[type]}`;
}

/** 删除句：DELETE('数据结构', ['排课 3 条', '提醒 1 条']) → 将删除「数据结构」及排课 3 条、提醒 1 条，不可撤销 */
export function DELETE(object: string, parts: readonly string[] = []): string {
  const tail = parts.length > 0 ? `及${parts.join('、')}，不可撤销` : '，不可撤销';
  return `将删除「${object}」${tail}`;
}

/** 可撤销的删除句：删完的提示里有「撤销」按钮。 */
export function DELETE_UNDOABLE(object: string, parts: readonly string[] = []): string {
  const tail = parts.length > 0 ? `及${parts.join('、')}` : '';
  return `将删除「${object}」${tail}，删除后 8 秒内可撤销`;
}

/** 覆盖句：用于快照恢复、整库恢复这类不删除但会覆盖本机数据的动作。 */
export function OVERWRITE(object: string, detail: string): string {
  return `将用${object}覆盖本机数据${detail}，不可撤销`;
}

/**
 * 失败句式（P1-05）：`xx失败：原因。下一步`。
 * 没有原因时用逗号接下一步，例如 `重启失败，请手动重启晓刻`；末尾不加句号。
 */
export function fail(what: string, reason?: string | null, next?: string): string {
  const detail = reason === undefined || reason === null || reason.trim() === '' ? '' : `：${reason.trim()}`;
  const step = next === undefined || next.trim() === '' ? '' : next.trim();
  if (detail === '') return step === '' ? `${what}失败` : `${what}失败，${step}`;
  return step === '' ? `${what}失败${detail}` : `${what}失败${detail}。${step}`;
}

/** 重试无效时的退路：`请重试；仍失败请重启晓刻`。 */
export function retryThen(next: string, retry = '请重试'): string {
  return `${retry}；仍失败请${next}`;
}

/**
 * 同 `fail`，但原因里已经写明下一步时不再追加 `next`。
 * 用于协议层与对端返回的错误：它们有的自带「请…」，有的只有原因。
 */
export function failOnce(what: string, reason: string | null | undefined, next: string): string {
  const guided = /(^|[：，。；])请(?!求)/u.test(reason ?? '');
  return fail(what, reason, guided ? '' : next);
}

/** 新课与已有课时间重叠、两门都保留时的提示。 */
export function overlapKept(name: string, range: string): string {
  return `与「${name}」${range}重叠，两门课都已保留`;
}
