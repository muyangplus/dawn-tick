import type { ImportedSchedule } from '../import/apply.ts';
import type { ImportedExam } from '../import/exams.ts';
import { weeksFromText } from '../import/weeks-text.ts';
import { isDateText } from '../time.ts';

/**
 * AI 输出的格式与校验：模型只能给草稿，逐条校验后才进预览，非法条目丢弃并记一条说明。
 * 课表草稿直接是 `ImportedSchedule`，走导入的预览与写入；日程草稿由界面映射成条目。
 */

export type AiEventKind = 'todo' | 'homework' | 'exam';

export interface AiEventDraft {
  kind: AiEventKind;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM；没有具体时刻为 null */
  startTime: string | null;
  /** HH:MM；只有开始时刻时为 null */
  endTime: string | null;
  location: string | null;
  note: string | null;
}

export interface AiDraftResult<T> {
  items: T[];
  warnings: string[];
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const EVENT_KINDS: readonly AiEventKind[] = ['todo', 'homework', 'exam'];

/** 从 start 处的括号起找配对的收尾括号，跳过字符串里的括号；找不到返回 -1。 */
function matchingClose(body: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let index = start; index < body.length; index += 1) {
    const char = body[index];
    if (inString) {
      if (char === '\\') index += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '[' || char === '{') depth += 1;
    else if (char === ']' || char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** 结构化的结果：对象，或含对象/数组的数组；`[1]` 这类多半是说明文字里的引用标号。 */
function structured(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0 || value.some((item) => item !== null && typeof item === 'object');
  return value !== null && typeof value === 'object';
}

/**
 * 取出模型输出里的 JSON：容忍 ``` 代码块和前后的说明文字（说明里带括号也行）。
 * 从左到右逐段试解析（段内的括号不单独试），优先取结构化的结果，都不是时取第一个能解析的。
 */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  let first: { value: unknown } | null = null;
  let incomplete = false;
  let sawOpen = false;
  for (let start = 0; start < body.length; start += 1) {
    const char = body[start];
    if (char !== '[' && char !== '{') continue;
    sawOpen = true;
    const end = matchingClose(body, start);
    // 没收尾的括号之后都在它里面，不再往下找
    if (end < 0) {
      incomplete = true;
      break;
    }
    // 下一轮从这一段之后开始：不进到段内找括号
    const segment = body.slice(start, end + 1);
    start = end;
    let value: unknown;
    try {
      value = JSON.parse(segment);
    } catch {
      continue;
    }
    if (structured(value)) return value;
    first ??= { value };
  }
  if (first !== null) return first.value;
  if (!sawOpen) throw new Error('AI 输出里没有 JSON');
  if (incomplete) throw new Error('AI 输出的 JSON 不完整');
  throw new Error('AI 输出的 JSON 无法解析');
}

/** 顶层可以是数组，也可以是 `{ items: [...] }`。 */
function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value !== null && typeof value === 'object') {
    const items = (value as { items?: unknown }).items;
    if (Array.isArray(items)) return items;
  }
  throw new Error('AI 输出不是条目列表');
}

function textOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function intOf(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isInteger(number) ? number : null;
}

/**
 * 周次：数组 `[1,2,3]`、单个数字，或文本 `1-16`、`第1-8周,10周`、`1-16单周`、`1-16(双)`、`单周`；
 * 超出学期的周次去掉。单双标记只管它所在的那一段，单独出现时按全学期算。
 */
function weeksOf(value: unknown, totalWeeks: number): number[] | null {
  const result = new Set<number>();
  const add = (week: number): void => {
    if (Number.isInteger(week) && week >= 1 && week <= totalWeeks) result.add(week);
  };
  if (Array.isArray(value)) {
    for (const item of value) {
      const week = intOf(item);
      if (week !== null) add(week);
    }
  } else if (typeof value === 'number') {
    add(value);
  } else if (typeof value === 'string') {
    return weeksFromText(value, totalWeeks) ?? [];
  } else if (value === undefined || value === null) {
    return null;
  }
  return [...result].sort((left, right) => left - right);
}

export interface ScheduleDraftContext {
  totalWeeks: number;
  /** 当前作息的节数；超出的节次判为非法 */
  periodCount: number;
}

/** 校验课表草稿；周次缺省按全学期。 */
export function parseScheduleDrafts(output: string, context: ScheduleDraftContext): AiDraftResult<ImportedSchedule> {
  const list = listOf(extractJson(output));
  const items: ImportedSchedule[] = [];
  const warnings: string[] = [];
  const maxPeriod = Math.max(1, context.periodCount);
  list.forEach((raw, index) => {
    const label = `第 ${index + 1} 条`;
    if (raw === null || typeof raw !== 'object') {
      warnings.push(`${label}不是对象，已跳过`);
      return;
    }
    const row = raw as Record<string, unknown>;
    const courseName = textOf(row['courseName']);
    const dayOfWeek = intOf(row['dayOfWeek']);
    const periodStart = intOf(row['periodStart']);
    const periodEnd = intOf(row['periodEnd']) ?? periodStart;
    if (courseName === null) {
      warnings.push(`${label}缺少课程名，已跳过`);
      return;
    }
    if (dayOfWeek === null || dayOfWeek < 1 || dayOfWeek > 7) {
      warnings.push(`「${courseName}」星期不在 1–7，已跳过`);
      return;
    }
    if (periodStart === null || periodEnd === null || periodStart < 1 || periodEnd < periodStart || periodEnd > maxPeriod) {
      warnings.push(`「${courseName}」节次不在 1–${maxPeriod}，已跳过`);
      return;
    }
    const weeks = weeksOf(row['weeks'], context.totalWeeks);
    const allWeeks = Array.from({ length: context.totalWeeks }, (_, week) => week + 1);
    if (weeks !== null && weeks.length === 0) {
      warnings.push(`「${courseName}」周次不在本学期内，已跳过`);
      return;
    }
    items.push({
      courseName,
      dayOfWeek,
      periodStart,
      periodEnd,
      weeks: weeks ?? allWeeks,
      room: textOf(row['room']),
      teacher: textOf(row['teacher']),
    });
  });
  return { items, warnings };
}

/** 起止时刻：格式不对或结束不晚于开始的去掉，并记一条说明。 */
function clockRangeOf(
  row: Record<string, unknown>,
  title: string,
  warnings: string[],
): { startTime: string | null; endTime: string | null } {
  let startTime = textOf(row['startTime']);
  let endTime = textOf(row['endTime']);
  if (startTime !== null && !TIME_RE.test(startTime)) {
    warnings.push(`「${title}」开始时刻无法识别，按无时刻处理`);
    startTime = null;
  }
  if (endTime !== null && (startTime === null || !TIME_RE.test(endTime) || endTime <= startTime)) {
    warnings.push(`「${title}」结束时刻无法识别，已去掉`);
    endTime = null;
  }
  return { startTime, endTime };
}

/** 校验日程草稿；类型认不出按普通日程。 */
export function parseEventDrafts(output: string): AiDraftResult<AiEventDraft> {
  const list = listOf(extractJson(output));
  const items: AiEventDraft[] = [];
  const warnings: string[] = [];
  list.forEach((raw, index) => {
    const label = `第 ${index + 1} 条`;
    if (raw === null || typeof raw !== 'object') {
      warnings.push(`${label}不是对象，已跳过`);
      return;
    }
    const row = raw as Record<string, unknown>;
    const title = textOf(row['title']);
    if (title === null) {
      warnings.push(`${label}缺少标题，已跳过`);
      return;
    }
    const date = textOf(row['date']);
    if (date === null || !isDateText(date)) {
      warnings.push(`「${title}」日期不是 YYYY-MM-DD，已跳过`);
      return;
    }
    const kindText = textOf(row['kind']);
    const kind = EVENT_KINDS.includes(kindText as AiEventKind) ? (kindText as AiEventKind) : 'todo';
    const { startTime, endTime } = clockRangeOf(row, title, warnings);
    items.push({ kind, title, date, startTime, endTime, location: textOf(row['location']), note: textOf(row['note']) });
  });
  return { items, warnings };
}

/** 校验考试草稿，结果与表格识别共用同一个预览。 */
export function parseExamDrafts(output: string): AiDraftResult<ImportedExam> {
  const items: ImportedExam[] = [];
  const warnings: string[] = [];
  listOf(extractJson(output)).forEach((raw, index) => {
    const row = (raw !== null && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const courseName = textOf(row['courseName']);
    if (courseName === null) {
      warnings.push(`第 ${index + 1} 条缺少课程名，已跳过`);
      return;
    }
    const date = textOf(row['date']);
    if (date === null || !isDateText(date)) {
      warnings.push(`「${courseName}」日期不是 YYYY-MM-DD，已跳过`);
      return;
    }
    const seat = row['seatNo'];
    items.push({
      courseName,
      date,
      ...clockRangeOf(row, courseName, warnings),
      location: textOf(row['location']),
      seatNo: typeof seat === 'number' ? String(seat) : textOf(seat),
      note: textOf(row['note']),
    });
  });
  return { items, warnings };
}
