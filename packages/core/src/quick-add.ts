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
  if (!source.includes('十')) return source.length === 1 ? DIGITS.indexOf(source) : -1;
  const [tens = '', ones = ''] = source.split('十');
  return (tens === '' ? 1 : DIGITS.indexOf(tens)) * 10 + (ones === '' ? 0 : DIGITS.indexOf(ones));
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** 取走的文字换成占位符：前后剩下的字不会连成新词。 */
const GAP = '\u0001';

/** 保护起来的文字从这个码位起编号，识别完再放回标题。 */
const KEPT_BASE = 0xe000;

class Scanner {
  rest: string;
  private readonly kept: string[] = [];
  constructor(text: string) {
    this.rest = text;
  }

  /** 像日期、时刻但其实不是的文字先换成占位符。 */
  protect(pattern: RegExp, applies: (match: string) => boolean = () => true): void {
    this.rest = this.rest.replace(pattern, (match) => {
      if (!applies(match)) return match;
      this.kept.push(match);
      return String.fromCharCode(KEPT_BASE + this.kept.length - 1);
    });
  }

  /** 剩下的文字，保护过的已放回。 */
  restored(): string {
    return this.rest.replace(/[\ue000-\uf8ff]/g, (char) => this.kept[char.charCodeAt(0) - KEPT_BASE] ?? char);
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

/** 看着像日期或时刻、实际不是的写法 */
const NOT_MOMENTS: readonly RegExp[] = [
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  // 过去的日子不能当成以后的；重复的不替用户定成某一天
  new RegExp(`去年(?:\\s*${NUM}\\s*月(?:\\s*${NUM}\\s*[日号])?)?|上+个?月(?:底|\\s*${NUM}\\s*[日号])?|(?:上+|每)个?(?:周|星期|礼拜)[一二三四五六日天末]`, 'g'),
  /[早晚快慢多少有差大小高低]一点|一点(?=[也都点儿不没])/g,
  /明日方舟|今日头条|一日三餐|周日记(?![账得录住])/g,
  new RegExp(`${NUM}\\s*[号日](?:会议|电池|公寓|宿舍|教室|教学|实验|机房|考场|楼|线|机|教|门|馆|店|院|厅|桌|柜|选手|文件)`, 'g'),
  /(?:完成|[做看读写]完?)\s*\d+\/\d+|\d+\/\d+(?=\s*[的集章节页题道课卷])/g,
  new RegExp(`\\d+\\.\\d+\\s*节|[有补缺逃差剩]\\s*${NUM}\\s*节|第?\\s*${NUM}\\s*节课?(?:[前后]?[作习]?[题业]|内容|笔记|课件|知识)`, 'g'),
];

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

const monthEnd = (year: number, month: number): string =>
  `${year}-${pad(month)}-${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;

/** 从今天所在的月份起往后数几个月 */
function monthAfter(today: string, months: number): [number, number] {
  const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 + months;
  return [Math.floor(index / 12), (index % 12) + 1];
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
    scan.take(new RegExp(`(今年|明年)?\\s*(${NUM})\\s*月\\s*(${NUM})\\s*[日号]?`), (match) => {
      const [month, day] = [numberOf(match[2] as string), numberOf(match[3] as string)];
      if (match[1] === undefined) return fixed(upcoming(month, day, today));
      const date = `${Number(today.slice(0, 4)) + (match[1] === '明年' ? 1 : 0)}-${pad(month)}-${pad(day)}`;
      return fixed(isDateText(date) ? date : null);
    }) ??
    scan.take(new RegExp(`(下+|[本这])个?月\\s*(${NUM})\\s*[号日]`), (match) => {
      const [year, month] = monthAfter(today, (match[1] as string).startsWith('下') ? (match[1] as string).length : 0);
      const date = `${year}-${pad(month)}-${pad(numberOf(match[2] as string))}`;
      return fixed(isDateText(date) ? date : null);
    }) ??
    scan.take(new RegExp(`(${NUM})\\s*月底|(下+)?(?:[本这]?个?)月底`), (match) => {
      if (match[1] === undefined) return fixed(monthEnd(...monthAfter(today, match[2]?.length ?? 0)));
      const month = numberOf(match[1]);
      if (month < 1 || month > 12) return null;
      const year = Number(today.slice(0, 4)) + (month < Number(today.slice(5, 7)) ? 1 : 0);
      return fixed(monthEnd(year, month));
    }) ??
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
    scan.take(/(?:周|星期|礼拜)([一二三四五六日天末])/, (match) => ({
      date: addDays(today, ((WEEKDAYS[match[1] as string] as number) - dayOfWeek(today) + 7) % 7),
      floating: true,
    })) ??
    scan.take(new RegExp(`(${NUM})\\s*(天|周|个?星期|个?礼拜)(?:之|以)?后`), (match) =>
      fixed(addDays(today, numberOf(match[1] as string) * (match[2] === '天' ? 1 : 7))),
    ) ??
    scan.take(/大后天|后天|[今明][天日]|[今明](?=[早晚])/, (match) => fixed(addDays(today, DAY_OFFSETS[match[0]] as number))) ??
    scan.take(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/, (match) =>
      fixed(upcoming(Number(match[1]), Number(match[2]), today)),
    ) ??
    scan.take(new RegExp(`(?<![\\d第])(${NUM})\\s*[号日]`), (match) =>
      fixed(upcomingDay(numberOf(match[1] as string), today)),
    )
  );
}

/** 只写了时段、没写几点时填的时刻，与这一段结束的时刻。 */
const PART_CLOCK: Readonly<Record<string, readonly [string, string]>> = {
  凌晨: ['00:00', '05:00'],
  早上: ['08:00', '10:00'],
  早晨: ['08:00', '10:00'],
  早: ['08:00', '10:00'],
  上午: ['09:00', '12:00'],
  中午: ['12:00', '14:00'],
  下午: ['14:00', '18:00'],
  傍晚: ['18:00', '20:00'],
  晚上: ['19:00', '23:00'],
  晚: ['19:00', '23:00'],
};
const PART = '凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|早|晚';
/** 单独的「早」「晚」要紧跟日期，且不是「晚饭」「早读」这类词。 */
const PART_ONLY = new RegExp(`凌晨|早上|早晨|上午|中午|下午(?!茶)|傍晚|晚上|(?<=${GAP})[早晚](?![会饭餐自读操课安起])`);
/** 「提三点建议」不是时刻 */
const COUNTED = '\\s*[人个位名元块件份页题]';
const CLOCK = `(${PART})?\\s*(?:(\\d{1,2})\\s*[:：]\\s*(\\d{2})|(${NUM})\\s*点(?!建议|意见|要求|内容|原因|心得|体会)(?:钟|整|(半)|([一三])刻|\\s*(${NUM})\\s*分|\\s*([0-5]\\d|[二三四五]?十[一二三四五六七八九]?)(?![\\d一二三四五六七八九]|${COUNTED}))?)`;
/** CLOCK 的捕获组数 */
const CLOCK_GROUPS = 8;

interface FoundClock {
  minutes: number;
  part: string | undefined;
  /** 「今晚 1 点」是第二天凌晨 */
  nextDay: boolean;
}

function clockOf(groups: ReadonlyArray<string | undefined>, inherited?: string): FoundClock | null {
  const [part = inherited, digitalHour, digitalMinute, hourText, half, quarter, minuteUnit, minuteBare] = groups;
  const minuteText = minuteUnit ?? minuteBare;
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
  if (hour === 24 || (evening && hour === 12)) return { minutes: 23 * 60 + 59, part, nextDay: false };
  if (evening && hour <= 3) return { minutes: hour * 60 + minute, part, nextDay: true };
  const afternoon = evening || part === '下午' || part === '傍晚' || (part === '中午' && hour < 11);
  if (afternoon && hour < 12) hour += 12;
  if (part === '凌晨' && hour === 12) hour = 0;
  // 没写上下午的 1–6 点按下午；「03:30」补了零，按写的算
  if (part === undefined && digitalHour?.startsWith('0') !== true && hour >= 1 && hour <= 6) hour += 12;
  return { minutes: hour * 60 + minute, part, nextDay: false };
}

const clockText = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

interface FoundTime {
  start: string;
  end: string | null;
  periods: [number, number] | null;
  nextDay: boolean;
  /** 只写了时段：这一段结束的时刻 */
  partEnd: string | null;
}

/** 起止两个时刻 → 时间段；结束不晚于开始时，「9 点到 1 点」跨过中午，其余只留开始。 */
function rangeOf(start: FoundClock | null, end: FoundClock | null): FoundTime | null {
  if (start === null || end === null) return null;
  const shifted = end.minutes <= start.minutes && end.minutes + 720 < 1440 ? end.minutes + 720 : end.minutes;
  const crosses = end.nextDay !== start.nextDay || shifted <= start.minutes;
  return {
    start: clockText(start.minutes),
    end: crosses ? null : clockText(shifted),
    periods: null,
    nextDay: start.nextDay,
    partEnd: null,
  };
}

const SPAN = '\\s*[-~—–～到至]+\\s*';

/** 「第 3-4 节」「第三四节」「3、4 节」的起止节次 */
function periodsOf(first: string, last: string | undefined): [number, number] {
  if (last !== undefined) return [numberOf(first), numberOf(last)];
  if (/^[一二三四五六七八九]{2}$/.test(first)) return [numberOf(first[0] as string), numberOf(first[1] as string)];
  return [numberOf(first), numberOf(first)];
}

function takeTime(scan: Scanner, context: QuickAddContext): FoundTime | null {
  return (
    scan.take(new RegExp(`${CLOCK}${SPAN}${CLOCK}`), (match) => {
      const start = clockOf(match.slice(1, 1 + CLOCK_GROUPS));
      return rangeOf(start, clockOf(match.slice(1 + CLOCK_GROUPS, 1 + 2 * CLOCK_GROUPS), start?.part));
    }) ??
    // 「下午 2-4 点」
    scan.take(new RegExp(`(?<!\\d)(${PART})?\\s*(${NUM})${SPAN}${CLOCK}`), (match) => {
      const start = clockOf([match[1], undefined, undefined, match[2]]);
      return match[6] === undefined ? null : rangeOf(start, clockOf(match.slice(3, 3 + CLOCK_GROUPS), start?.part));
    }) ??
    scan.take(new RegExp(CLOCK), (match) => {
      const [, part, , , hourText = '', ...tail] = match;
      // 「买一点水果」「讲两点」：汉字数字单独加「点」时，前面要有分隔才算时刻
      const bare = part === undefined && /^\D+$/.test(hourText) && tail.every((item) => item === undefined);
      if (bare && !new RegExp(`(?:^|[${GAP}\\s,，。在到于])$`).test(scan.rest.slice(0, match.index))) return null;
      const start = clockOf(match.slice(1, 1 + CLOCK_GROUPS));
      return start === null
        ? null
        : { start: clockText(start.minutes), end: null, periods: null, nextDay: start.nextDay, partEnd: null };
    }) ??
    scan.take(new RegExp(`(?:${PART})?\\s*第?\\s*(${NUM})(?:\\s*[-~—–～到至、,，]\\s*第?\\s*(${NUM}))?\\s*节课?`), (match) => {
      const [first, last] = periodsOf(match[1] as string, match[2]);
      const start = context.slots?.find((slot) => slot.period_no === first);
      const end = context.slots?.find((slot) => slot.period_no === last);
      if (start === undefined || end === undefined || last < first) return null;
      return { start: start.start_time, end: end.end_time, periods: [first, last], nextDay: false, partEnd: null };
    }) ??
    scan.take(PART_ONLY, (match) => {
      const [start, partEnd] = PART_CLOCK[match[0]] as readonly [string, string];
      return { start, end: null, periods: null, nextDay: false, partEnd };
    })
  );
}

const UNIT_MINUTES: Readonly<Record<string, number>> = { 分钟: 1, 分: 1, 小时: 60, 天: 1440, 周: 7 * 1440 };

function takeAdvance(scan: Scanner): number | null {
  return scan.take(new RegExp(`提前\\s*(半|${NUM})\\s*个?(分钟|分|小时|天|周)\\s*(?:(?:提醒|通知)我?|(?=$|[\\s,，。]))`), (match) => {
    const unit = UNIT_MINUTES[match[2] as string] as number;
    const minutes = match[1] === '半' ? unit / 2 : numberOf(match[1] as string) * unit;
    return Number.isInteger(minutes) && minutes >= 0 && minutes <= 7 * 1440 ? minutes : null;
  });
}

/** 「2 小时后」「半小时后」：从现在起算。 */
function takeDelay(scan: Scanner, context: QuickAddContext): { date: string; start: string } | null {
  return scan.take(new RegExp(`(半|${NUM})\\s*个?(半)?\\s*(分钟|小时)(半)?(?:之|以)?后`), (match) => {
    const unit = UNIT_MINUTES[match[3] as string] as number;
    const minutes =
      (match[1] === '半' ? unit / 2 : numberOf(match[1] as string) * unit) + ((match[2] ?? match[4]) === undefined ? 0 : unit / 2);
    const [hour, minute] = context.clock.split(':').map(Number) as [number, number];
    const total = hour * 60 + minute + Math.round(minutes);
    return { date: addDays(context.today, Math.floor(total / 1440)), start: clockText(total % 1440) };
  });
}

function kindOf(text: string): QuickAddResult['kind'] {
  // 「复习期末考试」是要做的事，不是考试本身
  if (/复习|预习|准备|备考|报名/.test(text)) return 'todo';
  if (/作业|习题|论文|实验报告|课程报告|大报告|ddl|deadline|截止|提交|(?<![社外])交(?![流通友换接往谈际警易])/i.test(text)) return 'homework';
  if (/考试|期[中末](?!聚|总结|班会)|测验|小测|随堂测|补考|缓考|机考|笔试|[四六]级/.test(text)) return 'exam';
  if (/实验课|做实验|上实验|实验$/.test(text)) return 'lab';
  return null;
}

/** 课程名里常见、单独出现时不代表某门课的词。 */
const COMMON_WORDS = new Set(['实验', '作业', '考试', '设计', '课程', '学习', '基础', '报告', '大学', '复习', '导论', '概论', '应用', '技术', '实践', '项目', '论文', '基本', '原理', '政策', '程序', '分析', '方法', '理论', '管理', '系统', '工程', '科学']);

function isAbbreviation(word: string, name: string): boolean {
  if (name.startsWith(word) || name.endsWith(word)) return true;
  // 「大学语文」不是「大学英语」的简称
  if (word[0] !== name[0] || word.startsWith('大学')) return false;
  let at = 0;
  for (const char of name) if (char === word[at]) at += 1;
  return at === word.length;
}

/** 句子里提到的课程：先找全名，再找「高数」「大物」这类简称；对得上多门时不猜。 */
function courseIn(text: string, courses: ReadonlyArray<{ id: string; name: string }>): string | null {
  // 四六级、计算机等级考试不属于哪门课
  if (/[一二三四六]级/.test(text)) return null;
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
    .replace(new RegExp(`(?:^|${GAP}|\\s)(?:记得|提醒我|别忘了?|我?要在|于|在|从)(?=${GAP}|\\s)`, 'g'), GAP)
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
  const source = text
    .replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/(\d)\s*：\s*(?=\d)/g, '$1:')
    .replace(/\s+/g, ' ')
    .trim();
  const scan = new Scanner(source);
  for (const pattern of NOT_MOMENTS) scan.protect(pattern);
  // 「2 月 30 日」不存在，也不能退成 30 日
  scan.protect(new RegExp(`${NUM}\\s*月\\s*${NUM}\\s*[日号]`, 'g'), (match) => {
    const [month = 0, day = 0] = (match.match(new RegExp(NUM, 'g')) ?? []).map(numberOf);
    return !isDateText(`2028-${pad(month)}-${pad(day)}`);
  });
  const advance = takeAdvance(scan);
  const location =
    scan.take(/(?:地点|考场|教室)\s*[:：]\s*([^\s,，。;；]+)/, (match) => match[1] as string) ??
    scan.take(/@\s*([^\s,，。;；]+)/, (match) => match[1] as string);
  const delay = takeDelay(scan, context);
  const found = delay === null ? takeDate(scan, context) : null;
  const time: FoundTime | null =
    delay === null ? takeTime(scan, context) : { start: delay.start, end: null, periods: null, nextDay: false, partEnd: null };

  const { today, clock } = context;
  let start = time?.start ?? null;
  let date = delay?.date ?? found?.date ?? null;
  const passed = delay === null && time !== null && !time.nextDay && (time.partEnd ?? time.start) < clock;
  if (date === today && found?.floating === true && passed) date = addDays(date, 7);
  // 只写了时刻：今天已过就算明天
  if (date === null && time !== null) date = passed ? addDays(today, 1) : today;
  // 「下午开会」写在下午：从下一个整点起
  if (date === today && time !== null && time.partEnd !== null && !passed && time.start < clock) {
    start = `${pad(Math.min(23, Number(clock.slice(0, 2)) + 1))}:00`;
  }
  if (date !== null && time?.nextDay === true) date = addDays(date, 1);

  scan.rest = titleOf(scan.rest);
  const title = scan.restored();
  return {
    title: title === '' ? source : title,
    kind: kindOf(title),
    date,
    startTime: start,
    endTime: time?.end ?? null,
    periodStart: time?.periods?.[0] ?? null,
    periodEnd: time?.periods?.[1] ?? null,
    courseId: courseIn(title, context.courses ?? []),
    location,
    advance,
  };
}
