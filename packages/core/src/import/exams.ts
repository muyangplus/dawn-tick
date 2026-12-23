import { addDays, diffDays, isDateText, parseDate, weekStart } from '../time.ts';
import { matchWeekday, parseCsv, periodsBeforeMark } from './csv.ts';
import { attribute, parseHtmlTables, stripTags, type HtmlTable } from './html-grid.ts';
import { stripPageMarkers } from './page-tables.ts';
import { normalizeImportText } from './weeks-text.ts';

/** 一场考试；时刻、地点、座位常在考前才公布，没有就留空。 */
export interface ImportedExam {
  courseName: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM */
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  seatNo: string | null;
  note: string | null;
}

export interface ExamParseContext {
  /** 学期第一天：没写年份的日期与「第 N 周」按它推算 */
  semesterStart: string;
  totalWeeks: number;
  slots: ReadonlyArray<{ period_no: number; start_time: string; end_time: string }>;
}

export interface ExamParseResult {
  exams: ImportedExam[];
  warnings: string[];
}

type ExamField = 'course' | 'date' | 'time' | 'start' | 'end' | 'week' | 'weekday' | 'period' | 'room' | 'seat' | 'kind';

/** 表头用词，按顺序取第一个命中的；上课、选课、报名等时间不是考试时间。 */
const HEADER_PATTERNS: ReadonlyArray<[ExamField, RegExp]> = [
  ['kind', /^(考试|考核)(名称|类型|性质|方式|批次|形式)$/],
  ['seat', /座位|座号|座次/],
  ['week', /^(考试)?周次$/],
  ['weekday', /^(考试)?星期$/],
  ['start', /^(考试)?(开始|开考)(时间|时刻)$/],
  ['end', /^(考试)?结束(时间|时刻)$/],
  ['date', /日期/],
  ['period', /节次|节数/],
  ['time', /时间|时段/],
  ['room', /考场|地点|教室|场地/],
  ['course', /^(考试)?(课程|科目)(名称?|全称)?$|^课程中文名称?$/],
];
const HEADER_IGNORED = /上课|选课|报名|缴费|截止|发布|更新|提交|代码|编号|课程号|校区|序号|人数|容量|数$/;

/** 教务系统接口与 jqGrid 列里的字段名（正方、金智）。 */
const FIELD_CODES: Readonly<Record<string, ExamField>> = {
  kcmc: 'course',
  kcm: 'course',
  kssj: 'time',
  kssjms: 'time',
  ksrq: 'date',
  cdmc: 'room',
  jasmc: 'room',
  zwh: 'seat',
  ksmc: 'kind',
};

function fieldOfHeader(text: string): ExamField | null {
  const label = normalizeImportText(text).replace(/\s|\(.*?\)|:$/g, '');
  if (label === '' || label.length > 12 || HEADER_IGNORED.test(label)) return null;
  return HEADER_PATTERNS.find(([, pattern]) => pattern.test(label))?.[0] ?? null;
}

type RawExam = Partial<Record<ExamField, string>>;

/** 同一字段出现在多列时（如「考场」与「考试地点」）去重后拼在一起。 */
function rawOf(cells: ReadonlyArray<readonly [ExamField, string]>): RawExam {
  const raw: RawExam = {};
  for (const [field, value] of cells) {
    const text = value.replace(/\s+/g, ' ').trim();
    if (text === '' || /^[-—/]+$|^null$/i.test(text)) continue;
    const before = raw[field];
    if (before === undefined) raw[field] = text;
    else if (!before.includes(text)) raw[field] = text.includes(before) ? text : `${before} ${text}`;
  }
  return raw;
}

interface ExamColumns {
  row: number;
  fields: ReadonlyArray<ExamField | null>;
}

/** 表头行：同时有课程列与时间列。 */
function findExamHeader(rows: ReadonlyArray<readonly string[]>): ExamColumns | null {
  for (const [row, cells] of rows.entries()) {
    const fields = cells.map(fieldOfHeader);
    if (!fields.includes('course')) continue;
    if (fields.some((field) => field === 'time' || field === 'date' || field === 'start' || field === 'week')) {
      return { row, fields };
    }
  }
  return null;
}

function rawFromRows(rows: ReadonlyArray<readonly string[]>): RawExam[] | null {
  const header = findExamHeader(rows);
  if (header === null) return null;
  const course = header.fields.indexOf('course');
  const others = header.fields.flatMap((field, column) => (field === null || field === 'course' ? [] : [column]));
  return rows
    .slice(header.row + 1)
    // 分页脚、打印日期这类跨列的整行，各列内容相同
    .filter((cells) => !others.some((column) => (cells[column] ?? '') !== '' && cells[column] === cells[course]))
    .map((cells) =>
      rawOf(
        header.fields.flatMap((field, column) => (field === null ? [] : [[field, cells[column] ?? ''] as const])),
      ),
    );
}

function fieldOfCode(code: string): ExamField | null {
  const key = code.toLowerCase();
  return Object.hasOwn(FIELD_CODES, key) ? (FIELD_CODES[key] as ExamField) : null;
}

/** jqGrid 把表头和正文放在两个表格里，正文的列名写在 aria-describedby 上。 */
function rawFromGridColumns(table: HtmlTable): RawExam[] | null {
  const raws = table.rows.map((row) =>
    rawOf(
      row.cells.flatMap((cell) => {
        const code = /_([a-z]+)$/i.exec(attribute(cell.openTag, 'aria-describedby') ?? '')?.[1];
        const field = code === undefined ? null : fieldOfCode(code);
        return field === null ? [] : [[field, stripTags(cell.html)] as const];
      }),
    ),
  );
  return raws.some((raw) => raw.course !== undefined && (raw.time ?? raw.date) !== undefined) ? raws : null;
}

function rawFromHtml(html: string): RawExam[] | null {
  const found: RawExam[] = [];
  let matched = false;
  // 考试表格常嵌在布局表格里：只看最里层
  const tables = html.replace(/<!--[\s\S]*?-->/g, '').match(/<table\b(?:(?!<table\b)[\s\S])*?<\/table>/gi) ?? [];
  for (const table of tables.flatMap(parseHtmlTables)) {
    const raws =
      rawFromGridColumns(table) ??
      rawFromRows(table.grid.map((row) => Array.from(row, (slot) => (slot === undefined ? '' : stripTags(slot.cell.html)))));
    if (raws === null) continue;
    matched = true;
    found.push(...raws);
  }
  return matched ? found : null;
}

/** 接口返回的 JSON：找到第一组带课程与时间字段的对象。 */
function rawFromJson(text: string): RawExam[] | null {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return null;
  }
  const queue: unknown[] = [root];
  for (let index = 0; index < queue.length && index < 10_000; index += 1) {
    const value = queue[index];
    if (value === null || typeof value !== 'object') continue;
    if (Array.isArray(value)) {
      const raws = value.map((item) =>
        item === null || typeof item !== 'object' || Array.isArray(item)
          ? {}
          : rawOf(
              Object.entries(item).flatMap(([code, cell]) => {
                const field = fieldOfCode(code);
                return field === null || (typeof cell !== 'string' && typeof cell !== 'number')
                  ? []
                  : [[field, String(cell)] as const];
              }),
            ),
      );
      if (raws.some((raw) => raw.course !== undefined && (raw.time ?? raw.date) !== undefined)) return raws;
    }
    queue.push(...Object.values(value));
  }
  return null;
}

const pad = (value: string | number): string => String(value).padStart(2, '0');

/** 没写年份：取离学期中点最近的那一年。 */
function inferYear(month: number, day: number, context: ExamParseContext): string | null {
  const middle = addDays(context.semesterStart, Math.floor((context.totalWeeks * 7) / 2));
  const base = parseDate(middle).year;
  const candidates = [base - 1, base, base + 1].map((year) => `${year}-${pad(month)}-${pad(day)}`).filter(isDateText);
  candidates.sort((left, right) => Math.abs(diffDays(left, middle)) - Math.abs(diffDays(right, middle)));
  return candidates[0] ?? null;
}

const FULL_DATE = /(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/g;
const COMPACT_DATE = /(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/g;
const SHORT_DATE = /(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*日?/g;

function datesIn(text: string, context: ExamParseContext): { dates: string[]; rest: string } {
  const dates: string[] = [];
  const full = (_match: string, year: string, month: string, day: string): string => {
    dates.push(`${year}-${pad(month)}-${pad(day)}`);
    return ' ';
  };
  const rest = text
    .replace(FULL_DATE, full)
    .replace(COMPACT_DATE, full)
    .replace(SHORT_DATE, (_match, month: string, day: string) => {
      const date = inferYear(Number(month), Number(day), context);
      if (date !== null) dates.push(date);
      return ' ';
    });
  // 「01-05 14:00」：只认开头且带时刻的，免得把节次、周次当成日期
  const numeric = dates.length === 0 && !/\d\s*周|节/.test(rest) ? /^\s*(\d{1,2})[-/](\d{1,2})(?=[\s(])/.exec(rest) : null;
  if (numeric !== null && /\d:\d{2}/.test(rest)) {
    const date = inferYear(Number(numeric[1]), Number(numeric[2]), context);
    if (date !== null) return { dates: [date], rest: rest.slice(numeric[0].length) };
  }
  return { dates: dates.filter(isDateText), rest };
}

/** 文本里的时刻，HH:MM；「下午 2:30」按 14:30，「14时」按 14:00。 */
function clocksIn(text: string): string[] {
  const clocks: string[] = [];
  let afternoon = false;
  const pattern = /(上午|早上|中午|下午|晚上|晚)?\s*(?<!\d)(\d{1,2})\s*(?::\s*(\d{2})(?::\d{2})?|[时点](?!段)\s*(?:(\d{1,2})\s*分|(半))?)/g;
  for (const match of text.matchAll(pattern)) {
    if (match[1] !== undefined) afternoon = /下午|晚|中午/.test(match[1]);
    let hour = Number(match[2]);
    const minute = match[5] === undefined ? Number(match[3] ?? match[4] ?? 0) : 30;
    if (afternoon && hour < 12 && !(match[1] === '中午' && hour === 11)) hour += 12;
    if (hour <= 23 && minute <= 59) clocks.push(`${pad(hour)}:${pad(minute)}`);
  }
  return clocks;
}

interface ExamMoment {
  date: string;
  startTime: string | null;
  endTime: string | null;
}

/** 从日期、时间、周次、星期与节次各列拼出考试时刻；没有日期时按「第 N 周 星期 X」换算。 */
function momentOf(raw: RawExam, context: ExamParseContext): ExamMoment | null {
  const joined = [
    // 接口里的日期常带 00:00:00
    raw.date?.replace(/\b0?0:00(:00(\.0+)?)?\s*$/, ''),
    raw.week === undefined ? undefined : `第${raw.week.replace(/[第周]/g, '')}周`, raw.weekday,
    raw.period === undefined || raw.period.includes('节') ? raw.period : `第${raw.period}节`,
    raw.time,
    raw.start,
    raw.end,
  ]
    .filter((item) => item !== undefined)
    .join(' ');
  const { dates, rest } = datesIn(normalizeImportText(joined), context);
  let date = dates[0] ?? null;
  if (date === null) {
    const week = Number(/第?\s*(\d{1,2})\s*周/.exec(rest)?.[1] ?? 0);
    // 「星期」列可能只写「六」或「6」
    const short = raw.weekday?.length === 1 ? '一二三四五六日'.indexOf(raw.weekday.replace('天', '日')) + 1 || Number(raw.weekday) : 0;
    const weekday = matchWeekday(rest) ?? short;
    if (week < 1 || week > context.totalWeeks + 4 || !(weekday >= 1 && weekday <= 7)) return null;
    date = addDays(weekStart(context.semesterStart), (week - 1) * 7 + weekday - 1);
  }
  let [startTime = null, endTime = null]: Array<string | null> = clocksIn(rest);
  if (startTime === null) {
    const periods = periodsBeforeMark(rest.replace(/第?\s*\d[\d,-]*\s*大节/g, ' '));
    const first = context.slots.find((slot) => slot.period_no === periods?.periodStart);
    const last = context.slots.find((slot) => slot.period_no === periods?.periodEnd);
    if (first !== undefined && last !== undefined) {
      startTime = first.start_time;
      endTime = last.end_time;
    }
  }
  // 跨天或写反的结束时间不采用
  if (endTime !== null && (startTime === null || endTime <= startTime || (dates[1] ?? date) !== date)) endTime = null;
  return { date, startTime, endTime };
}

/** 《高等数学》、[0701]高等数学 → 高等数学 */
function cleanCourseName(text: string): string {
  return text
    .replace(/^[[(（【][A-Za-z0-9.-]+[\])）】]\s*/, '')
    .replace(/^《(.+)》$/, '$1')
    .trim();
}

function examsOf(raws: readonly RawExam[], context: ExamParseContext): ExamParseResult {
  const exams: ImportedExam[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const raw of raws) {
    const courseName = cleanCourseName(raw.course ?? '');
    // 分页脚、空行与重复的表头行
    if (courseName === '' || fieldOfHeader(courseName) === 'course') continue;
    if ((raw.date ?? raw.time ?? raw.start ?? raw.week ?? raw.period) === undefined) {
      warnings.push(`「${courseName}」还没有考试时间，已跳过`);
      continue;
    }
    // 「1-16周 星期一」是上课时间，来自同页的课程清单
    if (raw.date === undefined && /\d\s*-\s*\d+\s*周/.test(normalizeImportText(raw.time ?? ''))) continue;
    const moment = momentOf(raw, context);
    if (moment === null) {
      warnings.push(`「${courseName}」的考试时间「${raw.time ?? raw.date ?? ''}」无法识别，已跳过`);
      continue;
    }
    const exam: ImportedExam = {
      courseName,
      ...moment,
      location: raw.room ?? null,
      seatNo: raw.seat ?? null,
      note: raw.kind ?? null,
    };
    const key = JSON.stringify(exam);
    if (seen.has(key)) continue;
    seen.add(key);
    exams.push(exam);
  }
  exams.sort((left, right) => `${left.date} ${left.startTime ?? ''}`.localeCompare(`${right.date} ${right.startTime ?? ''}`));
  return { exams, warnings };
}

const NOT_FOUND = '没有找到同时包含课程与考试时间的表格';

/** 识别二维表格（CSV、Excel）里的考试安排。 */
export function parseExamRows(rows: ReadonlyArray<readonly string[]>, context: ExamParseContext): ExamParseResult {
  const raws = rawFromRows(rows);
  return raws === null ? { exams: [], warnings: [NOT_FOUND] } : examsOf(raws, context);
}

/** 识别粘贴的考试安排：教务页面的 HTML、接口 JSON，或从网页、Excel 复制的表格文字。 */
export function parseExams(text: string, context: ExamParseContext): ExamParseResult {
  const page = stripPageMarkers(text).replace(/^\ufeff/, '');
  const body = page.trim();
  const raws = /<t[dh]\b/i.test(body)
    ? rawFromHtml(body)
    : /^[[{]/.test(body)
      ? rawFromJson(body)
      : rawFromRows(splitTable(page));
  return raws === null ? { exams: [], warnings: [NOT_FOUND] } : examsOf(raws, context);
}

/** 从网页或 Excel 复制的表格以制表符分列；否则按 CSV，再退到连续空格与竖线。 */
function splitTable(text: string): string[][] {
  if (text.includes('\t')) return parseCsv(text, '\t');
  const csv = parseCsv(text);
  return findExamHeader(csv) !== null ? csv : text.split(/\r?\n/).map((line) => line.trim().split(/ {2,}|\s*\|\s*/));
}
