import { MAX_PERIODS } from '../timetable.ts';
import { splitCourseCell, cellWarning } from './course-cell.ts';
import { PLACEHOLDER_SOURCE } from './adapt-text.ts';
import { normalizeImportText } from './weeks-text.ts';

export interface ParsedSlot {
  dayOfWeek: number;
  periodStart: number;
  periodEnd: number;
  name: string;
  teacher: string | null;
  room: string | null;
  weeks: number[] | null;
  weeksText: string | null;
  raw: string;
}

export interface ParsedTimeSlot {
  periodNo: number;
  startTime: string;
  endTime: string;
}

export interface ParsedTimetable {
  slots: ParsedSlot[];
  timeSlots: ParsedTimeSlot[];
  warnings: string[];
}

const WEEKDAY_PATTERNS: Array<[RegExp, number]> = [
  [/周一|星期一|礼拜一|Monday|^Mon/i, 1],
  [/周二|星期二|礼拜二|Tuesday|^Tue/i, 2],
  [/周三|星期三|礼拜三|Wednesday|^Wed/i, 3],
  [/周四|星期四|礼拜四|Thursday|^Thu/i, 4],
  [/周五|星期五|礼拜五|Friday|^Fri/i, 5],
  [/周六|星期六|礼拜六|Saturday|^Sat/i, 6],
  [/周日|周天|星期日|星期天|礼拜日|礼拜天|Sunday|^Sun/i, 7],
];

export function matchWeekday(text: string): number | null {
  for (const [pattern, day] of WEEKDAY_PATTERNS) {
    if (pattern.test(text)) return day;
  }
  return null;
}

/** 解析 CSV 文本为二维数组，支持引号包裹与字段内换行；制表符分列时引号只在格首有特殊含义。 */
export function parseCsv(text: string, delimiter: ',' | '\t' = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && (delimiter === ',' || field === '')) {
      quoted = true;
      continue;
    }
    if (char === delimiter) {
      row.push(field);
      field = '';
      continue;
    }
    if (char === '\r') continue;
    if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += char;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

interface PeriodLabel {
  periodStart: number;
  periodEnd: number;
  timeSlot: ParsedTimeSlot | null;
}

/** 适配包里的编号（如「教师1」）：里面的数字不是节次，也不是房间号。 */
const PLACEHOLDER = new RegExp(PLACEHOLDER_SOURCE, 'g');

const CHINESE_DIGITS = '一二三四五六七八九';

/** 「十一」→ 11；「一二」是连写的两节，返回 "1,2"。 */
function chineseNumbers(text: string): string {
  return (text.match(/二?十[一二三四五六七八九]?|[一二三四五六七八九]/g) ?? [])
    .map((token) => {
      if (!token.includes('十')) return CHINESE_DIGITS.indexOf(token) + 1;
      const [tens, ones] = token.split('十');
      return (tens === '' ? 10 : 20) + (ones === undefined || ones === '' ? 0 : CHINESE_DIGITS.indexOf(ones) + 1);
    })
    .join(',');
}

/** 若干节次数字覆盖的范围；为空或超出上限返回 null。 */
function periodRange(numbers: readonly number[]): { periodStart: number; periodEnd: number } | null {
  if (numbers.length === 0 || numbers.some((value) => value < 1 || value > MAX_PERIODS)) return null;
  return { periodStart: Math.min(...numbers), periodEnd: Math.max(...numbers) };
}

/**
 * 紧跟在「节」前面的节次，如 `第3-4节`、`[03-04节]`、`1,2小节`；周次等其他数字不算。
 * 同时写了大节与小节时以小节为准；「节能」「节气」不是节次。
 */
export function periodsBeforeMark(text: string): { periodStart: number; periodEnd: number } | null {
  const source = normalizeImportText(text).replace(/节\s*-\s*第?(?=\d)/g, '-');
  const matches = [...source.matchAll(/(\d{1,2}(?:\s*[-,]\s*第?\d{1,2})*)\s*([大小]?)节(?![能气奏日目点约])/g)];
  const match = matches.find((item) => item[2] !== '大') ?? matches[0];
  if (match === undefined) return null;
  return periodRange((match[1] as string).match(/\d+/g)?.map(Number) ?? []);
}

/** 解析左侧节次标签，支持「第1节」「第一节」「1」「1-2」「1-2节(08:00-09:40)」以及分行写的起止时间。 */
export function parsePeriodLabel(text: string): PeriodLabel | null {
  const source = normalizeImportText(text).replace(PLACEHOLDER, ' ');
  const clocks = [...source.matchAll(/(\d{1,2}):(\d{2})(?::\d{2})?/g)].map(
    (match) => `${(match[1] as string).padStart(2, '0')}:${match[2] as string}`,
  );
  const withoutTime = source
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
    .replace(/[一二三四五六七八九十]+(?=\s*(?:[-,]\s*第?[一二三四五六七八九十]+\s*)*[大小]?节)/g, chineseNumbers)
    .replace(/^\s*[一二三四五六七八九十]+\s*$/, chineseNumbers);
  const range =
    periodsBeforeMark(withoutTime) ?? periodRange((withoutTime.match(/\d+/g) ?? []).slice(0, 2).map(Number));
  if (range === null) return null;
  const [startTime, endTime] = clocks;
  return {
    ...range,
    timeSlot:
      startTime === undefined || endTime === undefined ? null : { periodNo: range.periodStart, startTime, endTime },
  };
}

/** 斜杠只在单行单元格里当分隔符，且不拆「C/C++」这类两侧都是字母的写法。 */
function splitCellLines(cell: string): string[] {
  const [first = '', ...rest] = cell.trim().split(/\r?\n/);
  const slash = /(?<![A-Za-z])\/|\/(?![A-Za-z])/;
  const lines = rest.length === 0 ? first.split(slash) : [first, ...rest.flatMap((line) => line.split(slash))];
  return lines
    .flatMap((line) => line.split(/[@;]/))
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function looksLikeRoom(text: string): boolean {
  if (/^教师\d{1,3}$/.test(text)) return false;
  if (/楼|教室|教|室|号|馆|场|区|栋/.test(text)) return true;
  if (/[A-Za-z]{1,4}-?\d{2,4}/.test(text)) return true;
  // 校园或楼名 + 房间号，如「石C6-403」「石7-201」「A区-302」
  return /[\u4e00-\u9fa5][A-Za-z]{0,2}\d{1,2}[-_]\d{2,4}/.test(text);
}

/** 地点的几档写法，越靠前越明确；「计科-2101」这类班级也符合最后一档，只在没有更明确的地点时采用。 */
const ROOM_RULES: ReadonlyArray<(text: string) => boolean> = [
  looksLikeRoom,
  (text) => /机房|中心|(?:厅|基地|工坊)$/.test(text),
  (text) => /(?:[\u4e00-\u9fa5][A-Za-z]{0,2}[-_]\d{2,4}|^\d{1,2}[-_]\d{3,4})[A-Za-z]?$/.test(normalizeImportText(text)),
];

/** 从课程格的其余文本里选出地点，认不出时返回 null。 */
export function pickRoom(details: readonly string[]): string | null {
  for (const rule of ROOM_RULES) {
    const room = details.find((line) => rule(line));
    if (room !== undefined) return room;
  }
  return null;
}

/** 解析「星期 × 节次」二维矩阵，单元格内可含课程名、教师、地点与周次文本。 */
export function parseTimetableMatrix(
  rows: readonly (readonly string[])[],
  totalWeeks: number = 20,
): ParsedTimetable {
  const warnings: string[] = [];
  const slots: ParsedSlot[] = [];
  const timeSlots = new Map<number, ParsedTimeSlot>();

  let headerIndex = -1;
  let headerDays: Array<number | null> = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] ?? [];
    const days = row.map((cell) => matchWeekday(String(cell ?? '')));
    if (days.filter((day) => day !== null).length >= 3) {
      headerIndex = index;
      headerDays = days;
      break;
    }
  }
  if (headerIndex === -1) {
    warnings.push('未找到星期表头');
    return { slots, timeSlots: [], warnings };
  }

  const firstDayColumn = Math.max(1, headerDays.findIndex((day) => day !== null));
  for (let rowIndex = headerIndex + 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex] ?? [];
    if (row.length === 0) continue;
    // 星期列左侧由近到远找节次：首列常是「上午 / 下午」
    const labels = row.slice(0, firstDayColumn).map((cell) => String(cell ?? '').trim());
    const period = labels.reduceRight<PeriodLabel | null>((found, label) => found ?? parsePeriodLabel(label), null);
    if (period === null) {
      if (row.some((cell, column) => (headerDays[column] ?? null) !== null && String(cell ?? '').trim() !== '')) {
        const label = labels.filter((item) => item !== '').join(' ');
        warnings.push(`第 ${rowIndex + 1} 行的节次「${label}」无法识别，已跳过`);
      }
      continue;
    }
    if (period.timeSlot !== null && !timeSlots.has(period.timeSlot.periodNo)) {
      timeSlots.set(period.timeSlot.periodNo, period.timeSlot);
    }

    for (let column = 1; column < row.length; column += 1) {
      const raw = String(row[column] ?? '').trim();
      if (raw.length === 0) continue;
      const dayOfWeek = headerDays[column] ?? null;
      if (dayOfWeek === null) continue;

      const parts = splitCourseCell(splitCellLines(raw), totalWeeks);
      for (const part of parts) {
        // 一格多门课时，写明在别的节次上课的那门按自己写的节次，其余以行标签为准
        const written = parts.length > 1 ? periodsBeforeMark(part.weeksText ?? '') : null;
        const own = written !== null && (written.periodEnd < period.periodStart || written.periodStart > period.periodEnd) ? written : period;
        const others = part.details.filter((line) => !/^\d+(\.\d+)?$/.test(line));
        const room = pickRoom(others);
        const teacher = others.find((line) => line !== room) ?? null;
        const unread = cellWarning(part);
        if (unread !== null) warnings.push(unread);
        // 有地点时，多出来的文本多半是班级、第二位教师等，不提示
        const unused = room === null ? part.details.filter((line) => line !== teacher && !/^\d{1,2}(\.\d+)?$/.test(line)) : [];
        if (unused.length > 0) warnings.push(`${part.name} 的「${unused.join('、')}」未导入，请核对地点`);
        slots.push({
          dayOfWeek,
          periodStart: own.periodStart,
          periodEnd: own.periodEnd,
          name: part.name,
          teacher,
          room,
          weeks: part.weeks,
          weeksText: part.weeksText,
          raw,
        });
      }
    }
  }

  if (slots.length === 0) warnings.push('未解析出课程');
  return { slots, timeSlots: [...timeSlots.values()].sort((a, b) => a.periodNo - b.periodNo), warnings };
}
