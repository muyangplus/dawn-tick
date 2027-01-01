#!/usr/bin/env node
/**
 * 界面用语检查：三端文案是否符合 docs/development/ui-terms.md。
 *
 * 扫描范围：
 * - `apps/web/src/copy/**\/*.ts`：叫法、标点与数字格式，末尾句号；
 * - `packages/core/src`、`apps/web/src` 其余源码、`copy.rs` 与 `strings.xml`：叫法与省略号。
 *
 * 不报：注释、日志实参、`keywords` 数组里的搜索词、`ALLOW` 登记的文本。
 *
 * 用法：node tools/verify/check-ui-terms.mjs（仓库根目录，或 verify-all.ps1 调用）。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOG_CALLS, hasCjk, isLogOption, scanSource } from './check-ui-literals.mjs';

const ROOT = join(fileURLToPath(import.meta.url), '../../..');
const COPY = 'apps/web/src/copy/';
const RUST_COPY = 'apps/desktop/src-tauri/src/copy.rs';
const ANDROID_STRINGS = 'apps/mobile/android/app/src/main/res/values/strings.xml';
const SOURCE_DIRS = ['apps/web/src', 'packages/core/src'];

/** 禁用写法：`[匹配, 改为]`。与 ui-terms.md 的表格一起改。 */
export const TERMS = [
  [/安卓/, 'Android'],
  [/桌面端|桌面版/, 'Windows 版'],
  [/浏览器版|浏览器端|Web 版/, '网页版'],
  [/重启应用|重开应用|重新打开应用|升级应用|本应用|重新安装应用/, '晓刻'],
  [/老师/, '教师'],
  [/排课时段|上课时段/, '排课'],
  [/节次表/, '作息'],
  [/教务地址|入口地址/, '教务网址'],
  [/挂件|(?<!悬)浮窗/, '悬浮窗'],
  [/主屏/, '桌面'],
  [/免打扰/, '勿扰'],
  [/备份快照/, '快照'],
  [/应用诊断日志/, '诊断日志'],
  [/下载源|更新源|预设源/, '更新来源、预设来源'],
  [/账号|帐号/, '用户名'],
  [/整包 ?zip/i, 'ZIP 整包'],
  [/新增|增加|追加/, '添加'],
  [/(?<![添增参临])加(?:课程|待办|考试|作业)/, '添加'],
  [/创建(?!目录|数据目录|更新|失败)/, '新建'],
  [/更改/, '修改'],
  [/改名(?!留)/, '重命名'],
  [/再试/, '重试'],
  [/启用/, '开启'],
  [/还原/, '恢复'],
  [/不传了|以后别问|知道了|(?<!排)好的/, '具体动作'],
  [/没能|打不开|读不到|连不上|写不进|没有做成/, '无法、未'],
  [/还没有|尚未(?!完成)/, '暂无、未'],
  [/您/, '你'],
];

/** 标点与数字格式，只查 Web 文案。 */
export const FORMATS = [
  [/：请(?!求)/, '冒号后只写原因，下一步用逗号'],
  [/[一-鿿][,;!?]/, '中文句子用全角标点'],
  [/！/, '不用感叹号'],
  [/\d(?:MB|KB|GB)\b/, '数字与单位之间加空格'],
  [/[一-鿿][A-Za-z0-9]|[A-Za-z0-9][一-鿿]/, '中文与英文、数字之间加空格'],
  [/^(?:例如|如 )/, '示例以「如：」开头'],
  [/\d-\d+ (?:节|周|天|分钟)/, '范围用「–」'],
];

/** 放行清单：`{ file, text, reason }`，`text` 是字面量里的一段。 */
export const ALLOW = [
  ...['张老师', '李老师', '王老师'].map((text) => ({
    file: 'apps/web/src/db/sample.ts',
    text,
    reason: '示例课表里的教师姓名',
  })),
  { file: 'apps/web/src/copy/mcp-access.ts', text: '不是给你的指令', reason: '发给 AI 的说明' },
  { file: 'packages/core/src/ai/prompts.ts', text: '同一门课每个上课时段一项', reason: '发给 AI 的说明' },
  { file: 'packages/core/src/ai/assistant.ts', text: '按说明改正参数再试', reason: '发给 AI 的说明' },
  { file: 'packages/core/src/ai/assistant.ts', text: '缩小查询范围再试', reason: '发给 AI 的说明' },
  { file: 'packages/core/src/import/page-tables.ts', text: 'document.title', reason: '书签脚本里的展开语法' },
];

/** 日期不加空格：6月1日。 */
const DATE = /(?:\d{4}年)?\d{1,2}月(?:\d{1,2}日)?/g;

/** 一段文字的问题：`[{ found, hint }]`。 */
export function checkText(text, { formats = false } = {}) {
  const problems = [];
  for (const [pattern, hint] of formats ? [...TERMS, ...FORMATS] : TERMS) {
    const match = pattern.exec(text.replace(DATE, ''));
    if (match !== null) problems.push({ found: match[0], hint });
  }
  if (hasCjk(text) && text.includes('...')) problems.push({ found: '...', hint: '省略号用「…」' });
  return problems;
}

/** 字面量是否在 `keywords: [...]` 里。 */
function isKeyword(source, start) {
  const open = source.lastIndexOf('keywords: [', start);
  return open >= 0 && source.indexOf(']', open) > start;
}

/** 字面量是否在一行语句的结尾：后面不再拼接文本。 */
function endsLine(source, end) {
  return /^['"`][\s)]*[,;]?[ \t]*(?:\r?\n|$)/.test(source.slice(end, end + 40));
}

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

/** 检查一份 TypeScript 源码。`copy` 为真时加查标点格式与末尾句号。 */
export function checkTypeScript(source, { jsx = false, copy = false, sentences = false } = {}) {
  const hits = [];
  for (const literal of scanSource(source, { jsx }).literals) {
    if (!hasCjk(literal.text)) continue;
    if (literal.calls.some((name) => LOG_CALLS.has(name)) || isLogOption(source, literal.start)) continue;
    if (isKeyword(source, literal.start)) continue;
    // 引号字符串的 text 与 end 含引号，模板的不含
    const quoted = literal.kind === 'string' || literal.kind === 'jsx-attr';
    const text = quoted ? literal.text.slice(1, -1) : literal.text;
    const problems = checkText(text, { formats: copy });
    if (copy && !sentences && text.endsWith('。') && endsLine(source, quoted ? literal.end - 1 : literal.end)) {
      problems.push({ found: '。', hint: '末尾不加句号' });
    }
    for (const problem of problems) hits.push({ line: lineOf(source, literal.start), text, ...problem });
  }
  return hits;
}

/** 检查 Rust 或 XML：跳过整行注释与 XML 注释后查叫法。 */
export function checkLines(source) {
  const hits = [];
  const text = source.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '));
  text.split('\n').forEach((line, index) => {
    if (/^\s*\/\//.test(line)) return;
    for (const problem of checkText(line)) hits.push({ line: index + 1, text: line.trim(), ...problem });
  });
  return hits;
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

/** 全量检查：`{ files, hits, staleAllow }`。 */
export function checkUiTerms({ root = ROOT, allow = ALLOW } = {}) {
  const used = new Set();
  const hits = [];
  const sources = SOURCE_DIRS.flatMap((dir) => walk(join(root, dir)))
    .map((file) => relative(root, file).replace(/\\/g, '/'))
    .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.d.ts'));
  const files = [...sources, RUST_COPY, ANDROID_STRINGS];
  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
    const found = /\.tsx?$/.test(file)
      ? checkTypeScript(source, { jsx: file.endsWith('.tsx'), copy: file.startsWith(COPY), sentences: file === `${COPY}help.ts` })
      : checkLines(source);
    for (const hit of found) {
      const entry = allow.find((item) => item.file === file && hit.text.includes(item.text));
      if (entry === undefined) hits.push({ file, ...hit });
      else used.add(entry);
    }
  }
  return { files, hits, staleAllow: allow.filter((entry) => !used.has(entry)) };
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('tools/verify/check-ui-terms.mjs');
if (invokedDirectly) {
  const { files, hits, staleAllow } = checkUiTerms();
  for (const { file, line, text, found, hint } of hits) {
    const preview = text.length > 40 ? `${text.slice(0, 40)}…` : text;
    console.log(`[FAIL] ${file}:${line}: 「${found}」→ ${hint}：${preview}`);
  }
  for (const entry of staleAllow) console.log(`[FAIL] 放行条目已无对应文本：${entry.file} ${entry.text}`);
  if (hits.length + staleAllow.length > 0) {
    console.log(`界面用语检查未通过（${hits.length + staleAllow.length} 处），规则见 docs/development/ui-terms.md`);
    process.exit(1);
  }
  console.log(`界面用语一致：${files.length} 个文件`);
}
