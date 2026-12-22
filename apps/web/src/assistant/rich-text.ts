/**
 * 助手回复的简单排版：列表、表格、代码块、粗体、行内代码与链接，其余按原文显示。
 * 产出结构化的块，由界面逐个渲染成元素，不拼 HTML。
 */

export type RichInline = { kind: 'text' | 'bold' | 'code'; text: string } | { kind: 'link'; text: string; href: string };

export type RichBlock =
  | { kind: 'paragraph'; inlines: RichInline[] }
  | { kind: 'list'; ordered: boolean; items: RichInline[][] }
  | { kind: 'code'; text: string }
  | { kind: 'table'; header: RichInline[][]; rows: RichInline[][][] };

const BULLET_RE = /^\s*[-*•]\s+(.*)$/;
/** 「1. 」「1) 」要带空格（免得把「2.5 小时」当列表）；中文「1、」后面常不带空格 */
const ORDERED_RE = /^\s*\d+(?:[.)]\s+|、\s*)(.*)$/;
const HEADING_RE = /^\s*#{1,6}\s+(.*)$/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const TABLE_RULE_RE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
/** 裸地址到空白、中文或中文标点为止，句末的英文标点不算在内 */
const INLINE_RE =
  /\*\*([^*\n]+?)\*\*|`([^`\n]+?)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[\w\-.~:/?#@!$&'*+,;=%]*[\w\-~/#=%&])/g;

/** 行内：`**粗体**`、`` `代码` ``、`[文字](地址)` 与裸地址；没配对的标记按原文保留，只认 http(s) 链接。 */
export function parseInlines(text: string): RichInline[] {
  const out: RichInline[] = [];
  const pattern = new RegExp(INLINE_RE);
  let last = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    if (match.index > last) out.push({ kind: 'text', text: text.slice(last, match.index) });
    if (match[1] !== undefined) out.push({ kind: 'bold', text: match[1] });
    else if (match[2] !== undefined) out.push({ kind: 'code', text: match[2] });
    else if (match[4] !== undefined) out.push({ kind: 'link', text: match[3] ?? match[4], href: match[4] });
    else out.push({ kind: 'link', text: match[0], href: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

/** 表格的一行拆成单元格；`\\|` 是单元格里的竖线。 */
function cellsOf(line: string): RichInline[][] {
  const inner = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return inner.split(/(?<!\\)\|/).map((cell) => parseInlines(cell.trim().replace(/\\\|/g, '|')));
}

/** 按行切块：连续的列表行合成一个列表，其余连续行合成一个段落，空行分段。 */
export function parseRichText(text: string): RichBlock[] {
  const blocks: RichBlock[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: RichInline[][] } | null = null;
  const flushParagraph = (): void => {
    if (paragraph.length > 0) blocks.push({ kind: 'paragraph', inlines: parseInlines(paragraph.join('\n')) });
    paragraph = [];
  };
  const flushList = (): void => {
    if (list !== null) blocks.push({ kind: 'list', ...list });
    list = null;
  };
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const fence = FENCE_RE.exec(line)?.[1];
    if (fence !== undefined) {
      flushParagraph();
      flushList();
      const body: string[] = [];
      // 没有结束标记（流式回复还没收完）时到末尾都算代码
      for (index += 1; index < lines.length && !lines[index]!.trim().startsWith(fence); index += 1) body.push(lines[index]!);
      blocks.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    const rule = lines[index + 1];
    if (line.includes('|') && rule !== undefined && rule.includes('-') && TABLE_RULE_RE.test(rule) && cellsOf(line).length === cellsOf(rule).length) {
      flushParagraph();
      flushList();
      const header = cellsOf(line);
      const rows: RichInline[][][] = [];
      for (index += 2; index < lines.length && lines[index]!.includes('|'); index += 1) {
        const cells = cellsOf(lines[index]!);
        rows.push(header.map((_, column) => cells[column] ?? []));
      }
      index -= 1;
      blocks.push({ kind: 'table', header, rows });
      continue;
    }
    const bullet = BULLET_RE.exec(line);
    const ordered = bullet === null ? ORDERED_RE.exec(line) : null;
    const item = bullet ?? ordered;
    if (item !== null) {
      flushParagraph();
      const isOrdered = ordered !== null;
      if (list !== null && list.ordered !== isOrdered) flushList();
      list ??= { ordered: isOrdered, items: [] };
      list.items.push(parseInlines(item[1] ?? ''));
      continue;
    }
    flushList();
    if (line.trim() === '') {
      flushParagraph();
      continue;
    }
    const heading = HEADING_RE.exec(line);
    if (heading !== null) {
      flushParagraph();
      blocks.push({ kind: 'paragraph', inlines: [{ kind: 'bold', text: heading[1] ?? '' }] });
      continue;
    }
    paragraph.push(line);
  }
  flushList();
  flushParagraph();
  return blocks;
}
