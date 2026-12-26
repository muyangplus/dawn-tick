import type { ImportedSchedule } from './apply.ts';
import { TextMasker, type MaskNames } from './adapt-text.ts';
import { attribute, decodeEntities, stripTags } from './html-grid.ts';
import { elementChildren, parseHtmlTree, type HtmlElement, type HtmlNode } from './html-tree.ts';
import { extractTimetableFromHtml, type PageMapping } from './page-tables.ts';

/** 收集接口接受的标签；其余标签去掉外壳，留下里面的文字。 */
const KEPT_TAGS = new Set([
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'div', 'span', 'p', 'br', 'hr', 'ul', 'li',
]);
/** 连内容一起去掉的元素。 */
const DROPPED_TAGS = new Set([
  'script', 'style', 'noscript', 'template', 'textarea', 'select', 'button', 'option', 'title', 'svg', 'math',
  'iframe', 'object', 'canvas', 'video', 'audio', 'xmp', 'datalist',
]);
const VOID_KEPT = new Set(['br', 'hr']);

/** 遮好后的课表上限，与收集接口一致。 */
export const ADAPT_PAGE_MAX_BYTES = 48 * 1024;

export interface AdaptPageSource {
  /** 去掉书签标记之后的页面内容 */
  html: string;
  totalWeeks: number;
  /** 手动指定的对应关系 */
  mapping?: PageMapping | undefined;
  /** 识别结果；失败时为空 */
  schedules: readonly ImportedSchedule[];
}

export interface AdaptPage {
  page: string;
  bytes: number;
  /** 遮好后再识别一次，排课的星期、节次与周次与原页面一致 */
  consistent: boolean;
}

/** 排课的结构：不含名称，用来比较遮字前后。 */
function shapeOf(schedules: readonly ImportedSchedule[]): string {
  return schedules
    .map((item) => `${item.dayOfWeek}|${item.periodStart}-${item.periodEnd}|${item.weeks.join(',')}`)
    .sort()
    .join('\n');
}

function readShape(html: string, source: AdaptPageSource): string {
  const { totalWeeks, mapping } = source;
  return shapeOf(
    extractTimetableFromHtml(html, { totalWeeks, ...(mapping === undefined ? {} : { mapping }) }).schedules,
  );
}

/** 逐层往里走，直到再往里就识别不出同样的课表。 */
function narrowByShape(root: HtmlElement, html: string, source: AdaptPageSource): HtmlElement {
  const wanted = readShape(html, source);
  let current = root;
  for (;;) {
    const next = elementChildren(current)
      .filter((child) => !DROPPED_TAGS.has(child.tag))
      .sort((left, right) => right.end - right.start - (left.end - left.start))
      .slice(0, 8)
      .find((child) => readShape(html.slice(child.start, child.end), source) === wanted);
    // 表格里面的行单独拿出来不成表
    if (next === undefined || ['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'].includes(next.tag)) return current;
    current = next;
  }
}

const WEEKDAY_WORD = /(?:星期|礼拜|周)([一二三四五六日天])/g;

function weekdayCount(text: string): number {
  return new Set([...text.matchAll(WEEKDAY_WORD)].map((match) => match[1])).size;
}

/**
 * 没识别出课表时，取同时有星期表头与周次的最小一层；表头和课表分开放的页面要往外多取一层。
 * 页面里没有星期表头时返回 null。
 */
function narrowByText(root: HtmlElement, html: string): HtmlElement | null {
  const textOf = (element: HtmlElement): string => stripTags(html.slice(element.start, element.end));
  const path: HtmlElement[] = [];
  let current: HtmlElement | undefined = weekdayCount(textOf(root)) >= 3 ? root : undefined;
  while (current !== undefined) {
    path.push(current);
    current = elementChildren(current).find((child) => !DROPPED_TAGS.has(child.tag) && weekdayCount(textOf(child)) >= 3);
  }
  if (path.length === 0) return null;
  const withWeeks = path.findLast((element) => /\d\s*[)\]]?\s*[([]?周/.test(textOf(element)));
  const chosen = withWeeks ?? path.findLast((element) => element.tag === 'table' || element.tag === 'div') ?? null;
  if (chosen === null) return null;
  if (!['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'].includes(chosen.tag)) return chosen;
  return path.slice(0, path.indexOf(chosen)).findLast((element) => element.tag === 'table') ?? chosen;
}

/** id 与 class 只留字母、数字和连接符；五位以上的数字可能是学号。 */
function cleanName(value: string): string {
  return decodeEntities(value)
    .replace(/[^\w\s:.-]/g, '')
    .replace(/\d{5,}/g, '0')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function openTagOf(element: HtmlElement): string {
  let attributes = '';
  for (const name of ['id', 'class']) {
    const value = cleanName(attribute(element.openTag, name) ?? '');
    if (value !== '') attributes += ` ${name}="${value}"`;
  }
  if (element.tag === 'td' || element.tag === 'th') {
    for (const name of ['rowspan', 'colspan']) {
      const value = Number(attribute(element.openTag, name));
      if (Number.isInteger(value) && value > 1 && value < 100) attributes += ` ${name}="${value}"`;
    }
  }
  return `<${element.tag}${attributes}>`;
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function render(nodes: readonly HtmlNode[], masker: TextMasker): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') {
      const lines = decodeEntities(node.text)
        .split(/\n/)
        .map((line) => masker.line(line))
        .filter((line) => line !== '');
      if (lines.length === 0) continue;
      const text = lines.map((line) => (line === null ? '<hr>' : escapeText(line))).join('\n');
      // 去掉外壳的标签（font、a）原来把两段文字隔开，补一个空格
      out += /[^>\s]$/.test(out) ? ` ${text}` : text;
      continue;
    }
    if (DROPPED_TAGS.has(node.tag)) continue;
    if (VOID_KEPT.has(node.tag)) {
      out += `<${node.tag}>`;
      continue;
    }
    const inner = render(node.children, masker);
    if (!KEPT_TAGS.has(node.tag)) {
      out += /[^>\s]$/.test(out) && /^[^<\s]/.test(inner) ? ` ${inner}` : inner;
      continue;
    }
    // 空的 div、span 只占体积，空单元格决定列的位置，要留
    if (inner === '' && ['div', 'span', 'p', 'ul', 'li'].includes(node.tag)) continue;
    out += `${openTagOf(node)}${inner}</${node.tag}>`;
  }
  return out;
}

function namesOf(schedules: readonly ImportedSchedule[]): MaskNames {
  return {
    courses: schedules.map((item) => item.courseName),
    teachers: schedules.flatMap((item) => (item.teacher === null ? [] : [item.teacher])),
    rooms: schedules.flatMap((item) => (item.room === null ? [] : [item.room])),
  };
}

/** 从页面里取出课表并遮字；找不到课表时返回 null。 */
export function maskTimetablePage(source: AdaptPageSource): AdaptPage | null {
  const { html } = source;
  const root = parseHtmlTree(html);
  // AI 识别成功的页面，规则可能仍认不出来
  const recognized = readShape(html, source) !== '';
  const target = recognized ? narrowByShape(root, html, source) : narrowByText(root, html);
  if (target === null) return null;
  const masker = new TextMasker(namesOf(source.schedules));
  const page = render(target === root ? root.children : [target], masker);
  if (page === '') return null;
  return {
    page,
    bytes: new TextEncoder().encode(page).length,
    consistent: readShape(page, source) === readShape(html, source),
  };
}
