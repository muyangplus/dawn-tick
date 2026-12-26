/** 只为裁剪与脱敏用的宽松 HTML 树：不校验嵌套，节点带着在原文里的起止位置。 */

export interface HtmlElement {
  type: 'element';
  tag: string;
  openTag: string;
  start: number;
  end: number;
  children: HtmlNode[];
}

export interface HtmlText {
  type: 'text';
  text: string;
}

export type HtmlNode = HtmlElement | HtmlText;

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
/** 内容不是标签的元素：跳到结束标签 */
const RAW_TAGS = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'xmp']);
/** 结束标签可以省略的元素：同类再次出现时先收尾 */
const IMPLIED_END: Record<string, readonly string[]> = {
  td: ['td', 'th'],
  th: ['td', 'th'],
  tr: ['td', 'th', 'tr'],
  li: ['li'],
};
const MAX_DEPTH = 400;

const TAG = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\?[^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;

export function parseHtmlTree(html: string): HtmlElement {
  const root: HtmlElement = { type: 'element', tag: '#root', openTag: '', start: 0, end: html.length, children: [] };
  const stack: HtmlElement[] = [root];
  const top = (): HtmlElement => stack.at(-1) as HtmlElement;
  const addText = (from: number, to: number): void => {
    if (to > from) top().children.push({ type: 'text', text: html.slice(from, to) });
  };
  const closeTo = (depth: number, end: number): void => {
    while (stack.length > depth) (stack.pop() as HtmlElement).end = end;
  };

  let cursor = 0;
  const pattern = new RegExp(TAG);
  for (let match = pattern.exec(html); match !== null; match = pattern.exec(html)) {
    addText(cursor, match.index);
    cursor = pattern.lastIndex;
    const tag = match[2]?.toLowerCase();
    if (tag === undefined) continue;

    if (match[1] === '/') {
      let depth = stack.length - 1;
      while (depth > 0 && stack[depth]?.tag !== tag) depth -= 1;
      if (depth > 0) {
        closeTo(depth + 1, match.index);
        closeTo(depth, cursor);
      }
      continue;
    }

    const implied = IMPLIED_END[tag];
    while (implied !== undefined && stack.length > 1 && implied.includes(top().tag)) closeTo(stack.length - 1, match.index);

    const element: HtmlElement = { type: 'element', tag, openTag: match[0], start: match.index, end: cursor, children: [] };
    top().children.push(element);
    if (VOID_TAGS.has(tag) || match[0].endsWith('/>')) continue;
    if (RAW_TAGS.has(tag)) {
      const close = new RegExp(`</${tag}\\s*>`, 'gi');
      close.lastIndex = cursor;
      const found = close.exec(html);
      cursor = found === null ? html.length : close.lastIndex;
      element.end = cursor;
      pattern.lastIndex = cursor;
      continue;
    }
    if (stack.length < MAX_DEPTH) stack.push(element);
  }
  addText(cursor, html.length);
  closeTo(1, html.length);
  return root;
}

export function elementChildren(element: HtmlElement): HtmlElement[] {
  return element.children.filter((node): node is HtmlElement => node.type === 'element');
}
