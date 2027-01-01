import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ALLOW, checkLines, checkText, checkTypeScript, checkUiTerms } from './check-ui-terms.mjs';

const found = (text, options) => checkText(text, options).map((problem) => problem.found);
const inCopy = (source, options) =>
  checkTypeScript(source, { copy: true, ...options }).map((hit) => [hit.line, hit.found]);

// ---------------------------------------------------------------- 叫法

test('禁用写法逐条报出', () => {
  for (const [text, expected] of [
    ['安卓版', '安卓'],
    ['桌面端', '桌面端'],
    ['请重启应用', '重启应用'],
    ['任课老师', '老师'],
    ['置顶浮窗', '浮窗'],
    ['加课程', '加课程'],
    ['新增课程', '新增'],
    ['创建学期', '创建'],
    ['好的', '好的'],
    ['请稍后再试', '再试'],
    ['尚未保存', '尚未'],
    ['整包 zip', '整包 zip'],
  ]) {
    assert.deepEqual(found(text), [expected], text);
  }
});

test('规范写法与例外不报', () => {
  for (const text of [
    'Android 版',
    '添加课程',
    '参加考试',
    '悬浮窗',
    '排好的课',
    '创建目录失败',
    '尚未完成',
    '请稍后重试',
    'ZIP 整包',
  ]) {
    assert.deepEqual(found(text), [], text);
  }
});

test('省略号写成三个点时报出，纯英文不报', () => {
  assert.deepEqual(found('正在保存...'), ['...']);
  assert.deepEqual(found('正在保存…'), []);
  assert.deepEqual(found('loading...'), []);
});

// ---------------------------------------------------------------- 标点与数字

test('标点与数字格式：只在 formats 下检查', () => {
  for (const [text, expected] of [
    ['保存失败：请重试', '：请'],
    ['周一,周二', '一,'],
    ['导入完成！', '！'],
    ['上限 5MB', '5MB'],
    ['共3 条', '共3'],
    ['3条', '3条'],
    ['例如：高数', '例如'],
    ['提前 1-7 天', '1-7 天'],
  ]) {
    assert.deepEqual(found(text, { formats: true }), [expected], text);
    assert.deepEqual(found(text), [], text);
  }
});

test('标点与数字格式：规范写法不报', () => {
  for (const text of ['同步失败：请求超时', '周一，周二', '上限 5 MB', '共 3 条', '如：高数', '提前 1–7 天']) {
    assert.deepEqual(found(text, { formats: true }), [], text);
  }
});

test('日期不要求空格', () => {
  assert.deepEqual(found('6月1日', { formats: true }), []);
});

// ---------------------------------------------------------------- TypeScript

test('末尾句号：只在文案模块里报，sentences 为真时不报', () => {
  const source = 'const a = `已保存 ${n} 条。`;\n';
  assert.deepEqual(inCopy(source), [[1, '。']]);
  assert.deepEqual(inCopy(source, { sentences: true }), []);
  assert.deepEqual(checkTypeScript(source), []);
});

test('末尾句号：引号字符串与模板一样报', () => {
  assert.deepEqual(inCopy("const a = '已保存。';\n"), [[1, '。']]);
  assert.deepEqual(inCopy("const copy = {\n  saved: '已保存。',\n};\n"), [[2, '。']]);
});

test('末尾句号：下一行继续拼接时不报，最后一段照报', () => {
  assert.deepEqual(inCopy('const a = `第一句。` +\n  `第二句`;\n'), []);
  assert.deepEqual(inCopy('const a = `第一句。` +\n  `第二句。`;\n'), [[2, '。']]);
  assert.deepEqual(inCopy("const a = '第一句。' +\n  '第二句';\n"), []);
});

test('示例开头：引号字符串与模板一样报', () => {
  assert.deepEqual(inCopy('const a = `例如：高数`;'), [[1, '例如']]);
  assert.deepEqual(inCopy("const a = '例如：高数';"), [[1, '例如']]);
});

test('注释、日志与 keywords 数组不报，数组之后的文本照报', () => {
  const source = `// 老师
/* 账号 */
logWarn('sync', '账号无效');
run({ log: '没能保存' });
const entry = {
  keywords: ['老师', '账号'],
  title: '老师',
};`;
  assert.deepEqual(inCopy(source), [[7, '老师']]);
});

test('JSX 文本也查叫法', () => {
  const hits = checkTypeScript('const A = () => <p>任课老师</p>;', { jsx: true });
  assert.deepEqual(hits.map((hit) => hit.found), ['老师']);
});

// ---------------------------------------------------------------- Rust 与 XML

test('checkLines：跳过 Rust 行注释与 XML 注释，行号不变', () => {
  const rust = '// 老师\n    /// 账号\npub const A: &str = "老师";\n';
  assert.deepEqual(checkLines(rust).map((hit) => [hit.line, hit.found]), [[3, '老师']]);
  const xml = '<!-- 老师\n  账号 -->\n<string name="a">安卓</string>\n<string name="b">教师</string>\n';
  assert.deepEqual(checkLines(xml).map((hit) => [hit.line, hit.found]), [[3, '安卓']]);
});

// ---------------------------------------------------------------- 全仓

test('checkUiTerms：按文件套用规则，放行清单生效并报出失效条目', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dt-ui-terms-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries({
    'apps/web/src/copy/home.ts': 'export const a = `共3 条。`;\n',
    'apps/web/src/copy/help.ts': 'export const a = `打开设置。`;\n',
    'apps/web/src/sample.ts': "export const a = '张老师';\nexport const b = '李老师';\n",
    'apps/web/src/types.d.ts': "type A = '老师';\n",
    'packages/core/src/a.ts': "export const a = '共3 条';\nexport const b = '账号';\n",
    'apps/desktop/src-tauri/src/copy.rs': 'const A: &str = "浮窗";\n',
    'apps/mobile/android/app/src/main/res/values/strings.xml': '<string name="a">主屏</string>\n',
  })) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  const allow = [
    { file: 'apps/web/src/sample.ts', text: '张老师', reason: '示例' },
    { file: 'packages/core/src/a.ts', text: '张老师', reason: '文件不符' },
  ];
  const { files, hits, staleAllow } = checkUiTerms({ root, allow });
  assert.equal(files.length, 6);
  assert.deepEqual(hits.map((hit) => `${hit.file}:${hit.line} ${hit.found}`).sort(), [
    'apps/desktop/src-tauri/src/copy.rs:1 浮窗',
    'apps/mobile/android/app/src/main/res/values/strings.xml:1 主屏',
    'apps/web/src/copy/home.ts:1 。',
    'apps/web/src/copy/home.ts:1 共3',
    'apps/web/src/sample.ts:2 老师',
    'packages/core/src/a.ts:2 账号',
  ]);
  assert.deepEqual(staleAllow, [allow[1]]);
});

test('仓库内三端文案没有禁用写法，放行条目都有原因且仍在用', () => {
  const { files, hits, staleAllow } = checkUiTerms();
  assert.ok(files.some((file) => file.startsWith('apps/web/src/copy/')), '应扫描到文案模块');
  assert.deepEqual(
    hits.map((hit) => `${hit.file}:${hit.line} ${hit.found} ${hit.text}`),
    [],
  );
  assert.deepEqual(staleAllow, []);
  assert.ok(ALLOW.every((entry) => typeof entry.reason === 'string' && entry.reason.length > 0));
});
