/**
 * 适配包里的文字：课程、教师、教室换成编号，只照留星期、节次、周次与时间。
 * 收集接口按 `isMaskedText` 同样的规则复查（见 docs/design/adapt.contract.md），改这里要先改契约。
 */

export type PlaceholderKind = '课程' | '教师' | '教室' | '文字';

/** 占位词；识别课表时不把里面的数字当成节次、房间号。 */
export const PLACEHOLDER_SOURCE = '(?:课程|教师|教室|文字)\\d{1,3}(?!\\d)';

/** 每类最多编到三位数。 */
const MAX_PLACEHOLDER = 999;

const NUMERAL = '[一二三四五六七八九十]{1,3}';
const HAN_RUN = /\p{Script=Han}+/gu;
/** 能照留的一整串汉字；「周一帆」「周大一」不在里面。 */
const ALLOWED_RUN = new RegExp(
  `^(?:(?:(?:星期|周)[一二三四五六日天])?(?:上午|下午|晚上)?(?:第|第?${NUMERAL}[大小]?节|[大小]?节|[单双]?周)?` +
    `|${NUMERAL}|单|双|星期|节次|时间)$`,
);
/** 两位一组连写的节次：0102节、[0102]节 */
const PACKED_PERIOD = /(?<!\d)(?:\d{2}){2,4}(?=\s*[)）\]】]?\s*[大小]?节)/g;
/**
 * 照留的标点与符号，逐个列出。不按 \p{P}、\p{S} 判断：部首字「⼤」、圈号「①」也算符号，能拼出姓名、学号。
 */
const KEPT_SYMBOLS =
  '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~' +
  '！＂＃＄％＆＇（）＊＋，－．／：；＜＝＞？＠［＼］＾＿｀｛｜｝～￥' +
  '、。〈〉《》「」『』【】〔〕〖〗〜·・•…‘’“”' +
  '\u2010\u2011\u2012\u2013\u2014\u2015\u2212' +
  '×∶※→←↑↓√●○◎◆◇■□▲△▼▽★☆';
const SYMBOL_CLASS = escapeRegExp(KEPT_SYMBOLS).replace(/-/g, '\\-');
const SPACE_CLASS = ' \\t\\n\\r\\u00a0\\u3000';
const KEPT_CHARS = new RegExp(`^[\\d\\p{Script=Han}${SPACE_CLASS}${SYMBOL_CLASS}]*$`, 'u');
/** 零宽空格、软连字符等看不见的字符 */
const INVISIBLE = /(?!\s)[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]|\ufeff/gu;

/** 去掉看不见的字符，各种空白并成一个普通空格。 */
function tidy(text: string): string {
  return text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 契约里的复查规则：编号之外只剩单子里的符号、最多两位的数字，以及整串认得的汉字。 */
export function isMaskedText(text: string): boolean {
  const rest = text.replace(new RegExp(PLACEHOLDER_SOURCE, 'g'), ' ');
  return (
    KEPT_CHARS.test(rest) &&
    !/\d{3}/.test(rest.replace(PACKED_PERIOD, '00')) &&
    (rest.match(HAN_RUN) ?? []).every((run) => ALLOWED_RUN.test(run))
  );
}

const DIVIDER = /^[-—=_*]{3,}$/;
/** 连着的字与数字算一个词，一个词要么整个照留，要么整个换掉 */
const WORD = new RegExp(`[^\\s${SYMBOL_CLASS}]+`, 'gu');
const ENDS_WITH_WORD = new RegExp(`[^\\s${SYMBOL_CLASS}]$`, 'u');
const STARTS_WITH_WORD = new RegExp(`^[^\\s${SYMBOL_CLASS}]`, 'u');
/** 连写的节次后面紧跟着别的字：[0102]节王某 */
const PACKED_THEN_WORD = new RegExp(`(${PACKED_PERIOD.source}\\s*[)）\\]】]?\\s*[大小]?节)(?=[^\\s${SYMBOL_CLASS}])`, 'gu');
/** 带单位的节次、周次 */
const COUNTED = /第?(?<!\d)\d{1,2}(?:\s*[-~～—–－,，、]\s*第?\d{1,2})*\s*(?:[大小]?节|周)/gu;
const CHINESE_LIST = new RegExp(`第${NUMERAL}(?:\\s*[-~～—–－至到、,，]\\s*第?${NUMERAL})+(?=\\s*[大小]?节)`, 'g');

const DIGITS = '零一二三四五六七八九';

function numeralValue(text: string): number {
  if (!text.includes('十')) return DIGITS.indexOf(text.slice(-1));
  const [tens = '', ones = ''] = text.split('十');
  return (tens === '' ? 1 : DIGITS.indexOf(tens)) * 10 + (ones === '' ? 0 : DIGITS.indexOf(ones));
}

/** 换成接口认得的写法，意思不变。 */
function normalize(text: string): string {
  return text
    .replace(/礼拜(?=[一二三四五六日天])/g, '星期')
    .replace(PACKED_THEN_WORD, '$1 ')
    .replace(CHINESE_LIST, (list) => list.replace(new RegExp(NUMERAL, 'g'), (item) => String(numeralValue(item))))
    .replace(/(\d\s*周?\s*)[至到](?=\s*第?\s*\d)/g, '$1-')
    .replace(COUNTED, (found, offset: number, whole: string) => {
      // 前后紧挨着别的字时隔开，免得整个词被换掉
      const before = /\p{Script=Han}+$/u.exec(whole.slice(0, offset))?.[0] ?? '';
      const after = /^\p{Script=Han}+/u.exec(whole.slice(offset + found.length))?.[0] ?? '';
      const lead = /^第/.test(found) ? '第' : '';
      const unit = /\p{Script=Han}+$/u.exec(found)?.[0] ?? '';
      return (
        (before !== '' && !ALLOWED_RUN.test(before + lead) ? ' ' : '') +
        found +
        (after !== '' && !ALLOWED_RUN.test(unit + after) ? ' ' : '')
      );
    });
}

export interface MaskNames {
  courses: readonly string[];
  teachers: readonly string[];
  rooms: readonly string[];
}

/** 一份适配包内的编号：同样的原文同一个号，对照只在本次调用里。 */
export class TextMasker {
  readonly #kinds = new Map<string, PlaceholderKind>();
  readonly #ids = new Map<string, string>();
  readonly #counts: Record<PlaceholderKind, number> = { 课程: 0, 教师: 0, 教室: 0, 文字: 0 };
  readonly #names: RegExp | null;

  constructor(names: MaskNames) {
    for (const [kind, list] of [
      ['课程', names.courses],
      ['教室', names.rooms],
      ['教师', names.teachers],
    ] as const) {
      for (const raw of list) {
        const name = tidy(raw);
        if (name !== '' && !this.#kinds.has(name)) this.#kinds.set(name, kind);
      }
    }
    // 长的先匹配：「体育馆-101」不能被「体育」截断；单个字的名字只在整段相等时替换
    const known = [...this.#kinds.keys()]
      .filter((name) => name.length > 1)
      .sort((left, right) => right.length - left.length)
      .map(escapeRegExp);
    this.#names = known.length === 0 ? null : new RegExp(known.join('|'), 'g');
  }

  #idFor(text: string): string {
    const found = this.#ids.get(text);
    if (found !== undefined) return found;
    const kind = this.#kinds.get(text) ?? '文字';
    this.#counts[kind] = Math.min(MAX_PLACEHOLDER, this.#counts[kind] + 1);
    const id = `${kind}${this.#counts[kind]}`;
    this.#ids.set(text, id);
    return id;
  }

  /** 名字已经换掉之后剩下的一段：认得的词照留，其余编号。 */
  #segment(raw: string): string {
    const text = normalize(raw);
    let out = '';
    let cursor = 0;
    for (const match of text.matchAll(WORD)) {
      const word = match[0];
      // 连写的节次要看后面有没有「节」
      const packed = /^\d+\s*[)）\]】]?\s*[大小]?节/.exec(text.slice(match.index))?.[0];
      // 原文里的「教室101」与编号同形，不能当成编号留下
      const lookalike = /课程|教师|教室|文字/.test(word);
      const packedKept = !lookalike && packed !== undefined && isMaskedText(packed);
      out += text.slice(cursor, match.index);
      if ((!lookalike && isMaskedText(word)) || (packedKept && packed.length >= word.length)) out += word;
      // 「节」后面紧跟着别的字：只留节次，其余另行编号
      else if (packedKept) out += `${packed} ${this.#segment(word.slice(packed.length))}`;
      else out += this.#idFor(word);
      cursor = match.index + word.length;
    }
    return out + text.slice(cursor);
  }

  /** 一行文字；整行的横线返回 null，由调用方换成 `<hr>`。 */
  line(raw: string): string | null {
    const text = tidy(raw);
    if (text === '') return '';
    if (DIVIDER.test(text)) return null;
    if (this.#kinds.has(text)) return this.#idFor(text);

    // 先换名字，不管像不像节次：叫「周一」的人只有这一步能认出来
    let out = '';
    let cursor = 0;
    // 编号紧跟数字会连成另一个号，与左右的字隔开
    const join = (part: string): void => {
      out += ENDS_WITH_WORD.test(out) && STARTS_WITH_WORD.test(part) ? ` ${part}` : part;
    };
    for (const match of this.#names === null ? [] : text.matchAll(this.#names)) {
      join(this.#segment(text.slice(cursor, match.index)));
      join(this.#idFor(match[0]));
      cursor = match.index + match[0].length;
    }
    join(this.#segment(text.slice(cursor)));
    return out.replace(/\s+/g, ' ').trim();
  }
}
