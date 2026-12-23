/** 备注的一段：文字，或可以打开的网页地址。 */
export type NotePart = { kind: 'text'; text: string } | { kind: 'link'; text: string; href: string };

/** 地址到空白、中文、中文标点或下一个地址为止；`www.` 开头的按 https 打开 */
const URL_RE = /(?<![\w@.:/-])(?:https?:\/\/|www\.)(?:(?!https?:\/\/)[\w\-.~:/?#@!$&'()*+,;=%[\]])+/gi;

/** 去掉句末的英文标点与没有配对的右括号。 */
function trimTail(url: string): string {
  let end = url.length;
  for (; end > 0; end -= 1) {
    const tail = url[end - 1] as string;
    if (/[.,:;!?'*@+$([]/.test(tail)) continue;
    const open = tail === ')' ? '(' : tail === ']' ? '[' : null;
    if (open === null) break;
    const body = url.slice(0, end);
    if (body.split(open).length >= body.split(tail).length) break;
  }
  return url.slice(0, end);
}

export function noteParts(note: string): NotePart[] {
  const out: NotePart[] = [];
  let last = 0;
  for (const match of note.matchAll(URL_RE)) {
    const text = trimTail(match[0]);
    const href = /^www\./i.test(text) ? `https://${text}` : text;
    if (!URL.canParse(href)) continue;
    if (match.index > last) out.push({ kind: 'text', text: note.slice(last, match.index) });
    out.push({ kind: 'link', text, href });
    last = match.index + text.length;
  }
  if (last < note.length) out.push({ kind: 'text', text: note.slice(last) });
  return out;
}

/** 备注里的地址，去重后按出现先后。 */
export function noteLinks(note: string): string[] {
  return [...new Set(noteParts(note).flatMap((part) => (part.kind === 'link' ? [part.href] : [])))];
}
