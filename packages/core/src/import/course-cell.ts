/** 课表单元格 → 一门或多门课的文本块：CSV / Excel、正方网格与通用网页表格共用。 */

import { periodsBeforeMark } from './csv.ts';
import { looksLikeWeeks, parseWeeksText } from './weeks-text.ts';

/** 块与块之间的分隔行：三个以上的连字符、等号等。 */
const DIVIDER = /^[-—=_*]{3,}$/;

/** 房间写法：带数字或以场所词结尾；课程名（如「教育学」）不会命中。 */
const ROOM_LINE = /^教室\d|^(?!课程\d{1,3}$).*\d{2,}|(?:[室楼馆场]|机房|中心)$/;

export interface CourseCellPart {
  name: string;
  /** 除课程名与周次行以外的文本，保持原顺序 */
  details: string[];
  weeksText: string | null;
  /** 没写周次或无法识别时为 null */
  weeks: number[] | null;
  /** 一格多门课但行数对不上，课程名是沿用上一门的：提示用户核对 */
  guessed?: boolean;
}

/** 写在课程名同一行的周次，如「高等数学(1-8周)」；周次后面还有别的文字（「30周年」「第3周测验」）就是课程名。 */
const NAME_WITH_WEEKS =
  /^(.*?\S)\s*[(（[【{｛]?\s*(第?\d[\d,，、\-~～—–第]*\s*[)）\]】]?\s*[(（[【]?周[\d\s,，、\-~～—–|单双周节第()（）[\]【】{}｛｝]*)$/;

/** 课程名不会更长，过长的行不拿来匹配。 */
const MAX_NAME_LINE = 80;

/** 网页单元格里用分隔行标出各课程块：正方每门课一个 `timetable_con`，强智用 `<hr>`。 */
export function markCourseBlocks(html: string): string {
  let seen = 0;
  return html
    .replace(/<hr\b[^>]*>/gi, '\n-----\n')
    .replace(/<\w+\b[^>]*\bclass\s*=\s*["'][^"']*\btimetable_con\b[^>]*>/gi, (tag) => {
      seen += 1;
      return seen === 1 ? tag : `<br>-----<br>${tag}`;
    });
}

/** 同一门课各周次行的节次不同（如 1-8周 3-4 节、9-16周 5-6 节）时，每种节次各成一块。 */
function partsOf(name: string, rest: readonly string[], totalWeeks: number): CourseCellPart[] {
  const weekLines = rest.filter((line) => looksLikeWeeks(line));
  if (weekLines.length === 0) {
    const inline = name.length > MAX_NAME_LINE ? null : NAME_WITH_WEEKS.exec(name);
    if (inline !== null && parseWeeksText(inline[2] as string) !== null) {
      return [partOf((inline[1] as string).replace(/\s*[(（[【][^)）\]】]*节[)）\]】]$/, ''), rest, [inline[2] as string], totalWeeks)];
    }
  }
  const details = rest.filter((line) => !weekLines.includes(line));
  const byPeriods = new Map<string, string[]>();
  for (const line of weekLines) {
    const periods = periodsBeforeMark(line);
    const key = periods === null ? '' : `${periods.periodStart}-${periods.periodEnd}`;
    byPeriods.set(key, [...(byPeriods.get(key) ?? []), line]);
  }
  if (byPeriods.size < 2) return [partOf(name, details, weekLines, totalWeeks)];
  return [...byPeriods.values()].map((lines) => partOf(name, details, lines, totalWeeks));
}

function partOf(name: string, details: readonly string[], weekLines: readonly string[], totalWeeks: number): CourseCellPart {
  const weeks = new Set<number>();
  for (const line of weekLines) for (const week of parseWeeksText(line, totalWeeks) ?? []) weeks.add(week);
  return {
    name,
    details: [...details],
    weeksText: weekLines.length === 0 ? null : weekLines.join(','),
    weeks: weeks.size === 0 ? null : [...weeks].sort((left, right) => left - right),
  };
}

/** 没有分隔行时按周次行拆：每门课一条周次行，课程名与周次行的间隔和第一门相同。 */
function splitByWeekLines(lines: readonly string[], totalWeeks: number): CourseCellPart[] {
  const name = lines[0] as string;
  // 首行是课程名（如「单片机原理」「周易」），不当周次行
  const groups: number[] = [];
  for (let index = 1; index < lines.length; index += 1) {
    if (!looksLikeWeeks(lines[index] as string)) continue;
    // 紧挨着的几行周次属于同一门课
    if (index > 1 && groups.length > 0 && looksLikeWeeks(lines[index - 1] as string)) continue;
    groups.push(index);
  }
  if (groups.length < 2) return partsOf(name, lines.slice(1), totalWeeks);

  // head 是块的首行，body 是课程名之后的第一行
  const offset = groups[0] as number;
  const blocks = [{ name, head: 0, body: 1, guessed: false }];
  for (const [index, weekLine] of groups.entries()) {
    if (index === 0) continue;
    const head = weekLine - offset;
    const candidate = lines[head] as string;
    const fresh = head > (groups[index - 1] as number) && !ROOM_LINE.test(candidate) && !looksLikeWeeks(candidate);
    // 间隔对不上：是同一门课的另一段周次（换了教师或教室），沿用上一门的课程名
    blocks.push(
      fresh
        ? { name: candidate, head, body: head + 1, guessed: false }
        : {
            name: (blocks.at(-1) as { name: string }).name,
            head: weekLine,
            body: weekLine,
            guessed: weekLine - (groups[index - 1] as number) > offset,
          },
    );
  }
  return blocks.flatMap((block, index) =>
    partsOf(block.name, lines.slice(block.body, blocks[index + 1]?.head), totalWeeks).map((part) =>
      block.guessed ? { ...part, guessed: true } : part,
    ),
  );
}

/** 一个单元格里的各门课；空单元格返回空数组。 */
export function splitCourseCell(lines: readonly string[], totalWeeks: number): CourseCellPart[] {
  const blocks: string[][] = [[]];
  for (const line of lines) {
    if (DIVIDER.test(line)) blocks.push([]);
    else (blocks.at(-1) as string[]).push(line);
  }
  return blocks.filter((block) => block.length > 0).flatMap((block) => splitByWeekLines(block, totalWeeks));
}

/** 一块里需要用户核对的地方：课程名是推断的，或周次写了却认不出、按全周导入。 */
export function cellWarning(part: Pick<CourseCellPart, 'name' | 'weeks' | 'weeksText' | 'guessed'>): string | null {
  if (part.guessed === true) return `${part.name} 所在的格子里有多段周次，请核对课程名与周次「${part.weeksText ?? ''}」`;
  if (part.weeks !== null || part.weeksText === null) return null;
  return `${part.name} 的周次「${part.weeksText}」无法识别，按全周导入`;
}
