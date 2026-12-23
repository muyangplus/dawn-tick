// 一句话快速添加：在本机识别日期、时刻、类型与课程，结果用来填表单，不直接写库。
import { addDays, dayOfWeek, isDateText, weekStart } from './time.ts';

export interface QuickAddContext {
  /** 今天，YYYY-MM-DD */
  today: string;
  /** 现在几点，HH:MM：「周五」正好是今天且时刻已过时算下一周 */
  clock: string;
  courses?: ReadonlyArray<{ id: string; name: string }>;
  /** 学期第一天：识别「第 18 周周五」 */
  semesterStart?: string | null;
  slots?: ReadonlyArray<{ period_no: number; start_time: string; end_time: string }>;
}

export interface QuickAddResult {
  title: string;
  /** 没写明类型为 null */
  kind: 'todo' | 'homework' | 'exam' | 'lab' | null;
  date: string | null;
  /** HH:MM */
  startTime: string | null;
  endTime: string | null;
  periodStart: number | null;
  periodEnd: number | null;
  courseId: string | null;
  location: string | null;
  /** 提前提醒的分钟数；没写为 null */
  advance: number | null;
}

const DIGITS = '零一二三四五六七八九';
const NUM = '(?:\\d{1,3}|[一二两三四五六七八九十]{1,3})';

/** 「十二」「二十五」「两」或数字 → 数值 */
function numberOf(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const source = text.replaceAll('两', '二');
  if (!source.includes('十')) return DIGITS.indexOf(source);
  const [tens = '', ones = ''] = source.split('十');
  return (tens === '' ? 1 : DIGITS.indexOf(tens)) * 10 + (ones === '' ? 0 : DIGITS.indexOf(ones));
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** 取走的文字换成占位符：前后剩下的字不会连成新词。 */
const GAP = '\u0001';

class Scanner {
  rest: string;
  constructor(text: string) {
    this.rest = text;
  }

  /** 取走第一处匹配；`read` 返回 null 表示不采用，留在原文里。 */
  take<T>(pattern: RegExp, read: (match: RegExpExecArray) => T | null): T | null {
    const match = pattern.exec(this.rest);
    if (match === null) return null;
    const value = read(match);
    if (value !== null) this.rest = this.rest.slice(0, match.index) + GAP + this.rest.slice(match.index + match[0].length);
    return value;
  }
}

const WEEKDAYS: Readonly<Record<string, number>> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7, 末: 6 };
const DAY_OFFSETS: Readonly<Record<string, number>> = { 今天: 0, 今日: 0, 今: 0, 明天: 1, 明日: 1, 明: 1, 后天: 2, 大后天: 3 };

/** 没写年份的日期取今天或以后最近的一次。 */
function upcoming(month: number, day: number, today: string): string | null {
  const year = Number(today.slice(0, 4));
  for (const candidate of [year, year + 1]) {
    const date = `${candidate}-${pad(month)}-${pad(day)}`;
    if (isDateText(date) && date >= today) return date;
  }
  return null;
}

/** 「25 号」：本月还没过就是本月，否则下个有这一天的月份。 */
function upcomingDay(day: number, today: string): string | null {
  let month = Number(today.slice(5, 7));
  let year = Number(today.slice(0, 4));
  for (let step = 0; step < 3; step += 1) {
    const date = `${year}-${pad(month)}-${pad(day)}`;
    if (isDateText(date) && date >= today) return date;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return null;
}

interface FoundDate {
  date: string;
  /** 只写「周五」：今天的时刻已过时顺延一周 */
  floating: boolean;
}

function takeDate(scan: Scanner, context: QuickAddContext): FoundDate | null {
  const { today } = context;
  const fixed = (date: string | null): FoundDate | null => (date === null ? null : { date, floating: false });
  const monday = weekStart(today);
  return (
    scan.take(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/, (match) => {
      const date = `${match[1]}-${pad(Number(match[2]))}-${pad(Number(match[3]))}`;
      return fixed(isDateText(date) ? date : null);
    }) ??
    scan.take(new RegExp(`(${NUM})\\s*月\\s*(${NUM})\\s*[日号]?`), (match) =>
      fixed(upcoming(numberOf(match[1] as string), numberOf(match[2] as string), today)),
    ) ??
    scan.take(new RegExp(`第?\\s*(${NUM})\\s*周\\s*(?:的)?\\s*(?:周|星期|礼拜)([一二三四五六日天])`), (match) => {
      const week = numberOf(match[1] as string);
      if (context.semesterStart === undefined || context.semesterStart === null || week < 1 || week > 40) return null;
      return fixed(addDays(weekStart(context.semesterStart), (week - 1) * 7 + (WEEKDAYS[match[2] as string] as number) - 1));
    }) ??
    scan.take(/(下+)个?(?:周|星期|礼拜)([一二三四五六日天末])/, (match) =>
      fixed(addDays(monday, (match[1] as string).length * 7 + (WEEKDAYS[match[2] as string] as number) - 1)),
    ) ??
    scan.take(/[本这]个?(?:周|星期|礼拜)([一二三四五六日天末])/, (match) =>
      fixed(addDays(monday, (WEEKDAYS[match[1] as string] as number) - 1)),
    ) ??
    scan.take(/(?:周|星期|礼拜)([一二三四五六日天末])(?!记(?![账得录住]))/, (match) => ({
      date: addDays(today, ((WEEKDAYS[match[1] as string] as number) - dayOfWeek(today) + 7) % 7),
      floating: true,
    })) ??
    scan.take(new RegExp(`(${NUM})\\s*(天|周|个?星期|个?礼拜)(?:之|以)?后`), (match) =>
      fixed(addDays(today, numberOf(match[1] as string) * (match[2] === '天' ? 1 : 7))),
    ) ??
    scan.take(/大后天|后天|[今明][天日]|[今明](?=[早晚])/, (match) => fixed(addDays(today, DAY_OFFSETS[match[0]] as number))) ??
    scan.take(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/]|\s*[章节页题道])/, (match) =>
      fixed(upcoming(Number(match[1]), Number(match[2]), today)),
    ) ??
    scan.take(new RegExp(`(?<![\\d第])(${NUM})\\s*[号日](?![楼线机教门馆店])`), (match) =>
      fixed(upcomingDay(numberOf(match[1] as string), today)),
    ) ??
    scan.take(/(?:本|这个)?月底/, () => {
      const [year, month] = today.split('-').map(Number) as [number, number];
      return fixed(`${today.slice(0, 8)}${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}`);
    })
  );
}

/** 只写了时段、没写几点时填的时刻。 */
const PART_CLOCK: Readonly<Record<string, string>> = {
  凌晨: '00:00',
  早上: '08:00',
  早晨: '08:00',
  早: '08:00',
  上午: '09:00',
  中午: '12:00',
  下午: '14:00',
  傍晚: '18:00',
  晚上: '19:00',
  晚: '19:00',
};
const PART = '凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|早|晚';
/** 单独的「早」「晚」要紧跟日期，且不是「晚饭」「早读」这类词。 */
const PART_ONLY = new RegExp(`凌晨|早上|早晨|上午|中午|下午(?!茶)|傍晚|晚上|(?<=${GAP})[早晚](?![会饭餐自读操课安])`);
/** 「提三点建议」不是时刻 */
const CLOCK = `(${PART})?\\s*(?:(\\d{1,2})\\s*[:：]\\s*(\\d{2})|(${NUM})\\s*点(?!建议|意见|要求|内容|原因|心得|体会)(?:钟|整|(半)|([一三])刻|\\s*(${NUM})\\s*分?)?)`;

interface FoundClock {
  minutes: number;
  part: string | undefined;
  /** 用的是「3 点」这种没有上下午的写法 */
  vague: boolean;
}

function clockOf(groups: ReadonlyArray<string | undefined>, inherited?: string): FoundClock | null {
  const [part = inherited, digitalHour, digitalMinute, hourText, half, quarter, minuteText] = groups;
  let hour = Number(digitalHour ?? numberOf(hourText as string));
  const minute =
    digitalMinute !== undefined
      ? Number(digitalMinute)
      : half !== undefined
        ? 30
        : quarter !== undefined
          ? numberOf(quarter) * 15
          : minuteText === undefined
            ? 0
            : numberOf(minuteText);
  if (hour > 24 || minute > 59 || hour < 0 || minute < 0) return null;
  const evening = part === '晚上' || part === '晚';
  // 「今晚 12 点」「24:00」指这一天结束
  if (hour === 24 || (evening && hour === 12)) return { minutes: 23 * 60 + 59, part, vague: false };
  const afternoon = evening || part === '下午' || part === '傍晚' || (part === '中午' && hour < 11);
  if (afternoon && hour < 12) hour += 12;
  if (part === '凌晨' && hour === 12) hour = 0;
  const vague = part === undefined && digitalHour === undefined;
  // 没写上下午的 1–6 点按下午
  if (vague && hour >= 1 && hour <= 6) hour += 12;
  return { minutes: hour * 60 + minute, part, vague };
}

const clockText = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

interface FoundTime {
  start: string;
  end: string | null;
  periods: [number, number] | null;
}

function takeTime(scan: Scanner, context: QuickAddContext): FoundTime | null {
  return (
    scan.take(new RegExp(`${CLOCK}\\s*(?:[-~—–～到至]+)\\s*${CLOCK}`), (match) => {
      const start = clockOf(match.slice(1, 8));
      if (start === null) return null;
      const end = clockOf(match.slice(8, 15), start.part);
      if (end === null) return null;
      // 「9 点到 1 点」跨过中午
      const endMinutes = end.minutes <= start.minutes && end.minutes + 720 < 1440 ? end.minutes + 720 : end.minutes;
      return { start: clockText(start.minutes), end: endMinutes > start.minutes ? clockText(endMinutes) : null, periods: null };
    }) ??
    scan.take(new RegExp(CLOCK), (match) => {
      const [, part, , , hourText = '', half, quarter, minuteText] = match;
      // 「买一点水果」「讲两点」：汉字数字单独加「点」时，前面要有分隔才算时刻
      const bare = part === undefined && /^\D+$/.test(hourText) && (half ?? quarter ?? minuteText) === undefined;
      if (bare && !new RegExp(`(?:^|[${GAP}\\s,，。在到于])$`).test(scan.rest.slice(0, match.index))) return null;
      const start = clockOf(match.slice(1, 8));
      return start === null ? null : { start: clockText(start.minutes), end: null, periods: null };
    }) ??
    scan.take(new RegExp(`第?\\s*(${NUM})(?:\\s*[-~—–～到至、,，]\\s*第?\\s*(${NUM}))?\\s*节(?!课?[作内])课?`), (match) => {
      const first = numberOf(match[1] as string);
      const last = match[2] === undefined ? first : numberOf(match[2]);
      const start = context.slots?.find((slot) => slot.period_no === first);
      const end = context.slots?.find((slot) => slot.period_no === last);
      if (start === undefined || end === undefined || last < first) return null;
      return { start: start.start_time, end: end.end_time, periods: [first, last] as [number, number] };
    }) ??
    scan.take(PART_ONLY, (match) => ({ start: PART_CLOCK[match[0]] as string, end: null, periods: null }))
  );
}

const UNIT_MINUTES: Readonly<Record<string, number>> = { 分钟: 1, 分: 1, 小时: 60, 天: 1440, 周: 7 * 1440 };

function takeAdvance(scan: Scanner): number | null {
  return scan.take(new RegExp(`提前\\s*(半|${NUM})\\s*个?(分钟|分|小时|天|周)\\s*(?:提醒我?|通知我?)?`), (match) => {
    const unit = UNIT_MINUTES[match[2] as string] as number;
    const minutes = match[1] === '半' ? unit / 2 : numberOf(match[1] as string) * unit;
    return Number.isInteger(minutes) && minutes >= 0 && minutes <= 7 * 1440 ? minutes : null;
  });
}

/** 「2 小时后」「半小时后」：从现在起算。 */
function takeDelay(scan: Scanner, context: QuickAddContext): { date: string; start: string } | null {
  return scan.take(new RegExp(`(半|${NUM})\\s*个?(分钟|小时)(半)?(?:之|以)?后`), (match) => {
    const unit = UNIT_MINUTES[match[2] as string] as number;
    const minutes = (match[1] === '半' ? unit / 2 : numberOf(match[1] as string) * unit) + (match[3] === undefined ? 0 : unit / 2);
    const [hour, minute] = context.clock.split(':').map(Number) as [number, number];
    const total = hour * 60 + minute + Math.round(minutes);
    return { date: addDays(context.today, Math.floor(total / 1440)), start: clockText(total % 1440) };
  });
}

function kindOf(text: string): QuickAddResult['kind'] {
  // 「复习期末考试」是要做的事，不是考试本身
  if (/复习|预习|准备|备考|报名/.test(text)) return 'todo';
  if (/作业|习题|论文|实验报告|课程报告|大报告|ddl|deadline|截止|提交|交(?![流通友换接往谈际警易])/i.test(text)) return 'homework';
  if (/考试|期中|期末|测验|小测|随堂测|补考|缓考|机考|笔试|[四六]级/.test(text)) return 'exam';
  if (/实验课|做实验|上实验|实验$/.test(text)) return 'lab';
  return null;
}

/** 课程名里常见、单独出现时不代表某门课的词。 */
const COMMON_WORDS = new Set(['实验', '作业', '考试', '设计', '课程', '学习', '基础', '报告', '大学', '复习', '导论', '概论', '应用', '技术', '实践', '项目', '论文']);

function isAbbreviation(word: string, name: string): boolean {
  if (name.includes(word)) return true;
  if (word[0] !== name[0]) return false;
  let at = 0;
  for (const char of name) if (char === word[at]) at += 1;
  return at === word.length;
}

/** 句子里提到的课程：先找全名，再找「高数」「大物」这类简称；对得上多门时不猜。 */
function courseIn(text: string, courses: ReadonlyArray<{ id: string; name: string }>): string | null {
  const named = courses
    .map((course) => ({ id: course.id, name: course.name.replace(/[(（【[].*$/, '').replace(/\s+/g, '') }))
    .filter((course) => course.name !== '');
  const compact = text.replace(/\s+/g, '');
  const full = named.filter((course) => compact.includes(course.name)).sort((left, right) => right.name.length - left.name.length);
  const [longest, second] = full;
  if (longest !== undefined) return second !== undefined && second.name === longest.name ? null : longest.id;
  for (const length of [4, 3, 2]) {
    const matched = new Set<string>();
    for (let index = 0; index + length <= compact.length; index += 1) {
      const word = compact.slice(index, index + length);
      if (word.includes(GAP) || COMMON_WORDS.has(word) || !/^[\u4e00-\u9fa5A-Za-z]+$/.test(word)) continue;
      for (const course of named) if (isAbbreviation(word, course.name)) matched.add(course.id);
    }
    if (matched.size === 1) return [...matched][0] as string;
    if (matched.size > 1) return null;
  }
  return null;
}

/** 去掉取走日期、时刻后剩下的连接词与标点。 */
function titleOf(rest: string): string {
  return rest
    .replace(new RegExp(`${GAP}\\s*(?:之前|以前|前|截止|的时候|的(?!确))`, 'g'), GAP)
    .replace(new RegExp(`(?:^|${GAP}|\\s)(?:记得|提醒我|别忘了?|我?要在|于|在)(?=${GAP}|\\s)`, 'g'), GAP)
    .replaceAll(GAP, ' ')
    .replace(/^[\s,，。;；、:：-]+|[\s,，。;；、:：-]+$/g, '')
    .replace(/^(?:记得|提醒我|别忘了?|我要)\s*/, '')
    .replace(/\s*[,，;；]\s*(?=[,，;；]|$)/g, '')
    .replace(/([\u4e00-\u9fa5]) +(?=[\u4e00-\u9fa5])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 识别一句话；认不出的部分留在标题里。 */
export function parseQuickAdd(text: string, context: QuickAddContext): QuickAddResult {
  const source = text.replace(/\s+/g, ' ').trim();
  const scan = new Scanner(source);
  const advance = takeAdvance(scan);
  const location =
    scan.take(/(?:地点|考场|教室)\s*[:：]\s*([^\s,，。;；]+)/, (match) => match[1] as string) ??
    scan.take(/@\s*([^\s,，。;；]+)/, (match) => match[1] as string);
  const delay = takeDelay(scan, context);
  const found = delay === null ? takeDate(scan, context) : null;
  const time = delay === null ? takeTime(scan, context) : { start: delay.start, end: null, periods: null };

  let date = delay?.date ?? found?.date ?? null;
  const passed = time !== null && time.start < context.clock;
  if (date === context.today && found?.floating === true && passed) date = addDays(date, 7);
  // 只写了时刻：今天已过就算明天
  if (date === null && time !== null) date = passed ? addDays(context.today, 1) : context.today;

  const title = titleOf(scan.rest);
  return {
    title: title === '' ? source : title,
    kind: kindOf(title),
    date,
    startTime: time?.start ?? null,
    endTime: time?.end ?? null,
    periodStart: time?.periods?.[0] ?? null,
    periodEnd: time?.periods?.[1] ?? null,
    courseId: courseIn(title, context.courses ?? []),
    location,
    advance,
  };
}
