import { MAX_WEEKS } from '../weeks.ts';

/** 全角数字、括号、分隔符与各种连接号统一成半角写法。 */
export function normalizeImportText(text: string): string {
  return text
    .replace(/[\uff10-\uff19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/[【［]/g, '[')
    .replace(/[】］]/g, ']')
    .replace(/[｛]/g, '{')
    .replace(/[｝]/g, '}')
    .replace(/[，、；;]/g, ',')
    .replace(/[：]/g, ':')
    .replace(/[｜]/g, '|')
    .replace(/[～~—－–]/g, '-')
    .replace(/(\d)\s*[至到]\s*(?=第?\d)/g, '$1-');
}

/**
 * 从一行文本里取出周次部分，整理成以逗号或空格分隔、单双标记紧跟在所属区间后面的形式。
 * 节次（`[03-04节]`、`第1,2节`）与星期不是周次，先去掉；`{第1-16周|单周}` 只看花括号里面。
 */
function weekPart(text: string): string {
  let source = normalizeImportText(text);
  const braced = /\{([^}]*周[^}]*)\}?/.exec(source);
  if (braced !== null) source = braced[1] as string;
  return source
    .replace(/[([][^)\]]*节[^)\]]*[)\]]/g, ' ')
    .replace(/第?\d+(?:\s*[-,]\s*\d+)*\s*[大小]?节/g, ' ')
    .replace(/(?:周|星期|礼拜)[一二三四五六日天]/g, ' ')
    .replace(/周次\s*:?/g, ' ')
    .replace(/[([]\s*周\s*[)\]]/g, '周')
    .replace(/[([]\s*周\s*[)\]]/g, '周')
    .replace(/\s*([-,])\s*/g, '$1')
    .replace(/\s+周/g, '周')
    .replace(/周-第?(?=\d)/g, '-')
    // 「1-16 周 (单)」「1-16周|单周」：标记贴到前一段上
    .replace(/[\s|]*[([]?\s*([单双])\s*周?\s*[)\]]?/g, '$1')
    .replace(/(^|,)([单双])\s+(?=第?\d)/g, '$1$2')
    // 括号里还有周次的拆开，其余括号是说明文字
    .replace(/[([]([^)\]]*)[)\]]/g, (_match, inner: string) => (/\d\s*周/.test(inner) ? ` ${inner} ` : ' '))
    .replace(/周(?=第?\d)/g, '周,');
}

/**
 * 周次文本 → 1..totalWeeks 内的周次（升序）。
 * 单双标记只管它所在的那一段，单独出现时按全学期算；「单双周」就是每周。
 * 认不出周次返回 null；认得出但都不在学期内返回空数组。
 */
export function weeksFromText(text: string, totalWeeks: number): number[] | null {
  const source = weekPart(text);
  // 写了「周」却不跟在数字后面（如「周学时 4」）时，散落的数字不是周次
  const looseNumbers = !source.includes('周') || /\d[单双]*周/.test(source);
  const strict = /\d[单双]*周/.test(source);
  const weeks = new Set<number>();
  let recognized = false;
  for (const chunk of source.split(/[\s|/]+/)) {
    if (!looseNumbers && !/[单双]/.test(chunk)) continue;
    if (strict && !/[周单双]/.test(chunk)) continue;
    for (const raw of chunk.split(',')) {
      const odd = raw.includes('单');
      const even = raw.includes('双');
      const parity = odd === even ? null : odd ? 1 : 0;
      const part = raw.replace(/[第单双]/g, '');
      const match = /^(\d+)(?:-(\d+))?(?:周.*)?$/.exec(part);
      let from: number;
      let to: number;
      if (match !== null) {
        const left = Number(match[1]);
        const right = Number(match[2] ?? match[1]);
        from = Math.min(left, right);
        to = Math.max(left, right);
        // 「5单」这种单个周次，标记只是注明，不再筛
        if (match[2] === undefined) {
          recognized = true;
          if (from >= 1 && from <= totalWeeks) weeks.add(from);
          continue;
        }
      } else if ((part === '' || part === '周') && (odd || even)) {
        from = 1;
        to = totalWeeks;
      } else continue;
      recognized = true;
      // 先截到学期范围再展开：离谱的大数不至于卡住
      for (let week = Math.max(1, from); week <= Math.min(totalWeeks, to); week += 1) {
        if (parity === null || week % 2 === parity) weeks.add(week);
      }
    }
  }
  return recognized ? [...weeks].sort((left, right) => left - right) : null;
}

/** 解析中文课表常见的周次文本，返回 1..totalWeeks 内的周次集合；无法解析或都不在学期内返回 null。 */
export function parseWeeksText(text: string, totalWeeks: number = MAX_WEEKS): number[] | null {
  const weeks = weeksFromText(text, totalWeeks);
  return weeks === null || weeks.length === 0 ? null : weeks;
}

/** 像周次的一行：能解析出周次，或写了「N周」但解析不了（留给调用方提示）。 */
export function looksLikeWeeks(text: string): boolean {
  if (!/周|单|双/.test(text)) return false;
  return weeksFromText(text, MAX_WEEKS) !== null || /\d\s*[)\]]?\s*[([]?周/.test(text);
}
