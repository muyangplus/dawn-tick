#!/usr/bin/env node
/**
 * 文档检查：站内链接与锚点有效、反引号里的仓库路径存在、docs/ 下的文档都列入索引，
 * 英文文档都有对应的中文文档。
 *
 * 用法：node tools/verify/check-docs.mjs [--root=<仓库根>]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const INDEX = 'docs/README.md';
const EN_DIR = 'docs/en/';
/** 英文文档只需列入英文索引。 */
const EN_INDEX = `${EN_DIR}README.md`;
/** 历史记录与生成物：只查链接，不查提到的路径。 */
const HISTORY = new Set(['CHANGELOG.md', 'THIRD-PARTY-LICENSES.md']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'out-local', 'local-notes', 'smoke-dist', 'tmp']);
/** 行内代码：开头与结尾的反引号数量相同。 */
const INLINE_CODE = /(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g;
const PATH_PREFIX = /^(?:apps|packages|tools|docs|assets|\.github)\//;
/** 构建产物与本机文件：文档会提到，但不在仓库里。 */
const GENERATED = [
  'apps/web/dist',
  'apps/desktop/src-tauri/target',
  'apps/mobile/android/app/build',
  'apps/mobile/android/keystore.properties',
];

export function listDocs(root, dir = '') {
  const out = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...listDocs(root, path));
    } else if (entry.name.endsWith('.md')) {
      out.push(path);
    }
  }
  return out.sort();
}

/** 围栏代码块换成空行，保留行号。 */
export function stripFences(text) {
  let fence = null;
  return text
    .split(/\r?\n/)
    .map((line) => {
      const [, mark, info = ''] = /^\s*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
      if (fence === null) {
        // 反引号围栏的说明里不能再有反引号，否则是写在一行里的行内代码
        if (mark === undefined || (mark[0] === '`' && info.includes('`'))) return line;
        fence = mark;
        return '';
      }
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
      return '';
    })
    .join('\n');
}

/** GitHub 的标题锚点：小写、去标点、空格换连字符，重名依次加 -1、-2。 */
export function headingAnchors(text) {
  const seen = new Map();
  const anchors = new Set();
  for (const match of stripFences(text).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const base = match[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
      .replace(/ /g, '-');
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  for (const [, id] of stripFences(text).replace(INLINE_CODE, '').matchAll(/<[a-z][^>]*\s(?:id|name)="([^"]+)"/gi)) {
    anchors.add(id.toLowerCase());
  }
  return anchors;
}

function linksOf(line) {
  const plain = line.replace(INLINE_CODE, '');
  const found = [
    ...plain.matchAll(/\]\(\s*(?:<([^<>]*)>|([^)\s<>]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g),
    ...plain.matchAll(/^ {0,3}\[[^\]^][^\]]*\]:\s*(?:<([^<>]*)>|(\S+))/g),
    ...plain.matchAll(/\b(?:href|src)="([^"]+)"/g),
  ];
  return found.map((match) => match[1] ?? match[2]);
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 英文文档对应的中文路径：`docs/en/x.md` 对 `docs/x.md`，`x.en.md` 对 `x.md`；不是英文文档时返回 null。 */
export function chineseSourceOf(file) {
  if (file.startsWith(EN_DIR)) return `docs/${file.slice(EN_DIR.length)}`;
  return file.endsWith('.en.md') ? file.replace(/\.en\.md$/, '.md') : null;
}

function isGenerated(path) {
  return GENERATED.some((item) => path === item || path.startsWith(`${item}/`));
}

export function checkDocs(root) {
  const problems = [];
  const docs = listDocs(root);
  const indexed = new Map([INDEX, EN_INDEX].map((index) => [index, new Set()]));
  const anchorCache = new Map();
  const anchorsOf = (file) => {
    if (!anchorCache.has(file)) anchorCache.set(file, headingAnchors(readFileSync(join(root, file), 'utf8')));
    return anchorCache.get(file);
  };

  for (const file of docs) {
    const lines = stripFences(readFileSync(join(root, file), 'utf8')).split('\n');
    lines.forEach((line, index) => {
      const where = `${file}:${index + 1}`;
      for (const link of linksOf(line)) {
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) continue;
        const [rawPath, rawAnchor = ''] = link.split('#', 2);
        const target =
          rawPath === ''
            ? file
            : relative(root, rawPath.startsWith('/') ? join(root, decode(rawPath)) : resolve(root, dirname(file), decode(rawPath)))
                .split(sep)
                .join('/');
        if (target.startsWith('..') || !existsSync(join(root, target))) {
          problems.push(`${where} 链接目标不存在：${link}`);
          continue;
        }
        indexed.get(file)?.add(target);
        if (rawAnchor !== '' && target.endsWith('.md') && !anchorsOf(target).has(decode(rawAnchor).toLowerCase())) {
          problems.push(`${where} 锚点不存在：${link}`);
        }
      }
      if (HISTORY.has(file)) return;
      for (const [, , code] of line.matchAll(INLINE_CODE)) {
        if (!PATH_PREFIX.test(code) || /[\s*<>{}$…]/.test(code)) continue;
        const path = code.replace(/(?::\d+(?:-\d+)?|#.*)$/, '').replace(/\/$/, '');
        if (!isGenerated(path) && !existsSync(join(root, path))) problems.push(`${where} 路径不存在：${code}`);
      }
    });
  }

  for (const file of docs) {
    const source = chineseSourceOf(file);
    if (source !== null && !docs.includes(source)) problems.push(`${file} 没有对应的中文文档 ${source}`);
  }

  const hasEnglish = docs.some((file) => file.startsWith(EN_DIR));
  for (const index of hasEnglish ? [INDEX, EN_INDEX] : [INDEX]) {
    if (!docs.includes(index)) {
      problems.push(`缺少文档索引 ${index}`);
      continue;
    }
    for (const file of docs) {
      if (!file.startsWith('docs/') || file === index) continue;
      const expected = file.startsWith(EN_DIR) && file !== EN_INDEX ? EN_INDEX : INDEX;
      if (expected === index && !indexed.get(index).has(file)) problems.push(`${file} 没有列入 ${index}`);
    }
  }
  return { docs, problems };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rootArg = process.argv.slice(2).find((arg) => arg.startsWith('--root='))?.slice('--root='.length);
  const { docs, problems } = checkDocs(resolve(rootArg ?? join(dirname(fileURLToPath(import.meta.url)), '../..')));
  for (const problem of problems) process.stdout.write(`[FAIL] ${problem}\n`);
  if (problems.length > 0) process.exitCode = 1;
  else process.stdout.write(`[PASS] ${docs.length} 份文档的链接、路径、索引与中英文对应正常\n`);
}
