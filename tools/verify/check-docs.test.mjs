import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDocs, chineseSourceOf, headingAnchors, listDocs, stripFences } from './check-docs.mjs';

const SCRIPT = fileURLToPath(new URL('./check-docs.mjs', import.meta.url));
const REPO = resolve(dirname(SCRIPT), '../..');

/** 临时仓库，默认带一份空索引，测试结束后删除。 */
function fixtureRepo(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'dt-check-docs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries({ 'docs/README.md': '# 索引\n', ...files })) {
    if (text === null) continue;
    const file = join(root, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

function problemsOf(t, files) {
  return checkDocs(fixtureRepo(t, files)).problems;
}

/** 问题条数、位置与关键词都要对上，不锁死整句文案。 */
function assertProblems(problems, expected) {
  assert.equal(problems.length, expected.length, problems.join('\n'));
  expected.forEach((parts, index) => {
    for (const part of parts) assert.ok(problems[index].includes(part), `「${problems[index]}」应包含「${part}」`);
  });
}

// ---------------------------------------------------------------- 链接目标

test('有效链接通过：同级、上级、目录、带标题、尖括号、图片与百分号编码', (t) => {
  const problems = problemsOf(t, {
    'README.md': [
      '[索引](docs/README.md) [目录](docs/) [当前](./docs/a.md "标题")',
      '[尖括号](<docs/a.md>) ![图](assets/logo.png) [编码](docs/%E4%B8%AD%E6%96%87.md)',
      '[`代码文字`](docs/a.md)',
    ].join('\n'),
    'docs/README.md': '[甲](a.md) [中文](中文.md) [根](../README.md)\n',
    'docs/a.md': '# 甲\n',
    'docs/中文.md': '# 中文\n',
    'assets/logo.png': '',
  });
  assert.deepEqual(problems, []);
});

test('链接目标缺失：报出文件、行号与原链接', (t) => {
  const problems = problemsOf(t, {
    'README.md': '# 标题\n\n[在](docs/README.md) [丢](docs/gone.md)\n![图](assets/gone.png)\n[`代码`](gone.md)\n',
  });
  assertProblems(problems, [
    ['README.md:3 ', '链接目标不存在', 'docs/gone.md'],
    ['README.md:4 ', '链接目标不存在', 'assets/gone.png'],
    ['README.md:5 ', '链接目标不存在', 'gone.md'],
  ]);
});

test('链接按所在文件的目录解析，指到仓库外算缺失', (t) => {
  const problems = problemsOf(t, {
    'README.md': '# 根\n',
    'tools/x/README.md': '[错](README2.md)\n[根](../../README.md)\n[外](../../../outside.md)\n',
  });
  assertProblems(problems, [
    ['tools/x/README.md:1 ', 'README2.md'],
    ['tools/x/README.md:3 ', 'outside.md'],
  ]);
});

test('外部链接忽略：http、https、mailto、自定义协议与 //', (t) => {
  const problems = problemsOf(t, {
    'README.md':
      '[a](http://example.com/a.md) [b](https://example.com/#x) [c](mailto:a@example.com) [d](dawntick://x) [e](//example.com/x)\n<a href="https://example.com/y">y</a>\n',
  });
  assert.deepEqual(problems, []);
});

test('HTML 的 href 与 src 都检查', (t) => {
  const problems = problemsOf(t, {
    'README.md': [
      '<img src="assets/logo.png" alt="图"> <a href="docs/README.md">索引</a>',
      '<img src="assets/gone.png">',
      '<a href="docs/gone.md">丢</a>',
      '<a href="docs/README.md#没有">锚点</a>',
    ].join('\n'),
    'assets/logo.png': '',
  });
  assertProblems(problems, [
    ['README.md:2 ', 'assets/gone.png'],
    ['README.md:3 ', 'docs/gone.md'],
    ['README.md:4 ', '锚点不存在'],
  ]);
});

test('以 / 开头的链接从仓库根算起', (t) => {
  const problems = problemsOf(t, {
    'README.md': '# 根\n',
    'tools/README.md': '[索引](/docs/README.md)\n[丢](/docs/gone.md)\n',
  });
  assertProblems(problems, [['tools/README.md:2 ', '/docs/gone.md']]);
});

test('尖括号里带空格的链接也检查', (t) => {
  const problems = problemsOf(t, {
    'README.md': '[在](<assets/a b.txt>)\n[丢](<assets/no such.txt>)\n',
    'assets/a b.txt': '',
  });
  assertProblems(problems, [['README.md:2 ', 'no such.txt']]);
});

test('单引号标题的链接也检查', (t) => {
  assertProblems(problemsOf(t, { 'README.md': "[丢](gone.md '标题')\n" }), [['README.md:1 ', 'gone.md']]);
});

test('引用式链接的定义也检查', (t) => {
  const problems = problemsOf(t, { 'README.md': '见[索引][i]与[丢][g]。\n\n[i]: docs/README.md\n[g]: docs/gone.md\n' });
  assertProblems(problems, [['README.md:4 ', 'docs/gone.md']]);
});

// ---------------------------------------------------------------- 锚点

test('锚点有效：本文件、跨文件、百分号编码', (t) => {
  const problems = problemsOf(t, {
    'README.md': '# 快速 开始\n\n[本页](#快速-开始) [编码](#%E5%BF%AB%E9%80%9F-%E5%BC%80%E5%A7%8B) [跨](tools/a.md#dev-server)\n',
    'tools/a.md': '## Dev Server\n',
  });
  assert.deepEqual(problems, []);
});

test('锚点无效：本文件与跨文件都报，跨文件不拿本文件标题充数', (t) => {
  const problems = problemsOf(t, {
    'README.md': '# 本页标题\n\n[a](#不存在)\n[b](tools/a.md#本页标题)\n',
    'tools/a.md': '# 别处\n',
  });
  assertProblems(problems, [
    ['README.md:3 ', '锚点不存在', '#不存在'],
    ['README.md:4 ', '锚点不存在', 'tools/a.md#本页标题'],
  ]);
});

test('非 Markdown 目标的行号锚点不检查', (t) => {
  assert.deepEqual(problemsOf(t, { 'README.md': '[源码](tools/a.mjs#L10)\n', 'tools/a.mjs': '' }), []);
});

test('headingAnchors：中文标题去标点、空格换连字符、字母小写', () => {
  const text = [
    '# 数据与存储',
    '## 1. 时间、时区（UTC）',
    '### `pnpm test` 与 snake_case',
    '#### A & B',
    '##### 见 [索引](README.md)',
    '###### 收尾 ######',
    '#不是标题',
  ].join('\n');
  assert.deepEqual([...headingAnchors(text)], [
    '数据与存储',
    '1-时间时区utc',
    'pnpm-test-与-snake_case',
    'a--b',
    '见-索引',
    '收尾',
  ]);
});

test('headingAnchors：重名标题依次加 -1、-2，级别不同也算重名', () => {
  assert.deepEqual([...headingAnchors('# 用法\n## 用法\n正文\n### 用法\n')], ['用法', '用法-1', '用法-2']);
});

test('重名标题的锚点：序号超出实际个数时报错', (t) => {
  const problems = problemsOf(t, { 'README.md': '## 用法\n## 用法\n\n[一](#用法) [二](#用法-1)\n[三](#用法-2)\n' });
  assertProblems(problems, [['README.md:5 ', '锚点不存在', '#用法-2']]);
});

test('headingAnchors：代码块里的 # 不算标题，CRLF 不影响结果', () => {
  assert.deepEqual([...headingAnchors('# 甲\r\n\r\n```sh\r\n# 注释\r\n```\r\n\r\n## 乙\r\n')], ['甲', '乙']);
});

test('HTML 的 id 可作锚点', (t) => {
  assert.deepEqual(problemsOf(t, { 'README.md': '<a id="custom"></a>\n\n[跳](#custom)\n' }), []);
});

// ---------------------------------------------------------------- 代码

test('stripFences：保留行号，短围栏与另一种围栏不提前结束', () => {
  assert.equal(stripFences('a\n```js\nb\n```\nc'), 'a\n\n\n\nc');
  assert.equal(stripFences('````\n```\nb\n```\n````\nc'), '\n\n\n\n\nc');
  assert.equal(stripFences('~~~\n```\n~~~\nc'), '\n\n\nc');
});

test('围栏代码块与行内代码里的链接不检查，之后的行号不变', (t) => {
  const problems = problemsOf(t, {
    'README.md': [
      '```md',
      '[丢](gone-1.md) `tools/gone.mjs`',
      '```',
      '~~~',
      '<img src="gone-2.png">',
      '~~~',
      '写法：`[丢](gone-3.md)`',
      '[丢](gone-4.md)',
    ].join('\n'),
  });
  assertProblems(problems, [['README.md:8 ', 'gone-4.md']]);
});

test('双反引号行内代码里的链接不检查', (t) => {
  assert.deepEqual(problemsOf(t, { 'README.md': '写法：`` [`x`](gone.md) `` 与 ``[y](gone.md)``\n' }), []);
});

test('一行内闭合的三反引号是行内代码，后文照常检查', (t) => {
  const problems = problemsOf(t, { 'README.md': '```pnpm test```\n\n[丢](gone.md)\n' });
  assertProblems(problems, [['README.md:3 ', 'gone.md']]);
});

// ---------------------------------------------------------------- 仓库路径

test('反引号里的仓库路径：存在的文件与目录通过，缺失的报出', (t) => {
  const problems = problemsOf(t, {
    'README.md': '`tools/a.mjs` `tools/` `tools`\n`tools/gone.mjs` 与 `.github/workflows/gone.yml`\n',
    'tools/a.mjs': '',
  });
  assertProblems(problems, [
    ['README.md:2 ', '路径不存在', 'tools/gone.mjs'],
    ['README.md:2 ', '路径不存在', '.github/workflows/gone.yml'],
  ]);
});

test('带行号的路径按文件检查', (t) => {
  const problems = problemsOf(t, {
    'README.md': '`tools/a.mjs:12` `tools/a.mjs:12-20` `tools/a.mjs#L3`\n`tools/gone.mjs:12`\n',
    'tools/a.mjs': '',
  });
  assertProblems(problems, [['README.md:2 ', 'tools/gone.mjs:12']]);
});

test('通配、占位符、带参数的命令与非仓库路径不检查', (t) => {
  const problems = problemsOf(t, {
    'README.md':
      '`tools/*.mjs` `tools/<名称>/x.mjs` `apps/{web,mobile}/gone` `docs/$NAME.md` `docs/…` `tools/gone.mjs --check` `src/gone.ts` `application/json`\n',
  });
  assert.deepEqual(problems, []);
});

test('构建产物不要求存在，名字相近的路径照查', (t) => {
  const problems = problemsOf(t, {
    'README.md': [
      '`apps/web/dist` `apps/web/dist/` `apps/web/dist/index.html` `apps/desktop/src-tauri/target/release`',
      '`apps/mobile/android/app/build/outputs` `apps/mobile/android/keystore.properties`',
      '`apps/web/dist-old`',
    ].join('\n'),
  });
  assertProblems(problems, [['README.md:3 ', 'apps/web/dist-old']]);
});

test('CHANGELOG.md 不查提到的路径，链接照查', (t) => {
  const problems = problemsOf(t, { 'CHANGELOG.md': '- 删除 `tools/gone.mjs`\n- 见[旧文](docs/gone.md)\n' });
  assertProblems(problems, [['CHANGELOG.md:2 ', '链接目标不存在', 'docs/gone.md']]);
});

// ---------------------------------------------------------------- 索引

test('docs/ 下的文档未列入索引时报出，docs/ 外的不要求', (t) => {
  const problems = problemsOf(t, {
    'README.md': '[乙](docs/sub/b.md)\n',
    'docs/README.md': '[甲](a.md#甲)\n\n```md\n[丙](c.md)\n```\n',
    'docs/a.md': '# 甲\n',
    'docs/sub/b.md': '# 乙\n',
    'docs/c.md': '# 丙\n',
    'tools/x/README.md': '# 工具\n',
  });
  assertProblems(problems, [
    ['docs/c.md', 'docs/README.md'],
    ['docs/sub/b.md', 'docs/README.md'],
  ]);
});

test('缺索引时只报一条', (t) => {
  const problems = problemsOf(t, { 'docs/README.md': null, 'docs/a.md': '# 甲\n', 'README.md': '# 根\n' });
  assertProblems(problems, [['缺少文档索引', 'docs/README.md']]);
});

test('listDocs：递归列出 Markdown，跳过依赖与构建目录', (t) => {
  const root = fixtureRepo(t, {
    'README.md': '',
    '.github/pull_request_template.md': '',
    'apps/web/notes.txt': '',
    'node_modules/x/README.md': '[丢](gone.md)',
    'tmp/x/README.md': '[丢](gone.md)',
    'apps/web/dist/README.md': '',
    'apps/desktop/target/a.md': '',
  });
  assert.deepEqual(listDocs(root), ['.github/pull_request_template.md', 'README.md', 'docs/README.md']);
});

// ---------------------------------------------------------------- 英文文档

test('chineseSourceOf：英文文档给出中文路径，其余返回 null', () => {
  assert.equal(chineseSourceOf('docs/en/README.md'), 'docs/README.md');
  assert.equal(chineseSourceOf('docs/en/product/app.md'), 'docs/product/app.md');
  assert.equal(chineseSourceOf('README.en.md'), 'README.md');
  assert.equal(chineseSourceOf('tools/x/README.en.md'), 'tools/x/README.md');
  for (const file of ['README.md', 'docs/README.md', 'docs/english.md', 'tools/en/a.md', 'docs/token.md']) {
    assert.equal(chineseSourceOf(file), null, file);
  }
});

test('中英文对应且各自列入索引时通过，英文文档不必列入中文索引', (t) => {
  const problems = problemsOf(t, {
    'README.md': '[English](README.en.md)\n',
    'README.en.md': '[中文](README.md)\n',
    'docs/README.md': '[English](en/README.md) [甲](product/a.md)\n',
    'docs/product/a.md': '# 甲\n',
    'docs/en/README.md': '[A](product/a.md)\n',
    'docs/en/product/a.md': '# A\n',
  });
  assert.deepEqual(problems, []);
});

test('英文文档缺少对应的中文文档时报出', (t) => {
  const problems = problemsOf(t, {
    'GUIDE.en.md': '# Guide\n',
    'docs/README.md': '[English](en/README.md)\n',
    'docs/en/README.md': '[A](sub/a.md)\n',
    'docs/en/sub/a.md': '# A\n',
  });
  assertProblems(problems, [
    ['GUIDE.en.md 没有对应的中文文档 GUIDE.md'],
    ['docs/en/sub/a.md 没有对应的中文文档 docs/sub/a.md'],
  ]);
});

test('英文文档只列在中文索引里不算已列入', (t) => {
  const problems = problemsOf(t, {
    'docs/README.md': '[English](en/README.md) [甲](a.md) [A](en/a.md)\n',
    'docs/a.md': '# 甲\n',
    'docs/en/README.md': '# Index\n',
    'docs/en/a.md': '# A\n',
  });
  assertProblems(problems, [['docs/en/a.md 没有列入 docs/en/README.md']]);
});

test('中文文档只列在英文索引里不算已列入', (t) => {
  const problems = problemsOf(t, {
    'docs/README.md': '[English](en/README.md)\n',
    'docs/a.md': '# 甲\n',
    'docs/en/README.md': '[甲](../a.md)\n',
  });
  assertProblems(problems, [['docs/a.md 没有列入 docs/README.md']]);
});

test('英文索引要列入中文索引', (t) => {
  assertProblems(problemsOf(t, { 'docs/en/README.md': '# Index\n' }), [['docs/en/README.md 没有列入 docs/README.md']]);
});

test('有 docs/en/ 文档时要求英文索引，只有 .en.md 时不要求', (t) => {
  const missing = problemsOf(t, {
    'docs/README.md': '[甲](a.md)\n',
    'docs/a.md': '# 甲\n',
    'docs/en/a.md': '# A\n',
  });
  assertProblems(missing, [['缺少文档索引 docs/en/README.md']]);
  assert.deepEqual(problemsOf(t, { 'README.md': '# 根\n', 'README.en.md': '# Root\n' }), []);
});

// ---------------------------------------------------------------- 命令行与全仓

function runCli(root) {
  return spawnSync(process.execPath, [SCRIPT, `--root=${root}`], { encoding: 'utf8' });
}

test('命令行：无问题退出 0，有问题退出 1 并列出', (t) => {
  const good = runCli(fixtureRepo(t, {}));
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /\[PASS\]/);

  const bad = runCli(fixtureRepo(t, { 'README.md': '[丢](gone.md)\n`tools/gone.mjs`\n' }));
  assert.equal(bad.status, 1, bad.stderr);
  assert.equal(bad.stdout.match(/\[FAIL\]/g)?.length, 2);
  assert.match(bad.stdout, /README\.md:1 .*gone\.md/);
  assert.doesNotMatch(bad.stdout, /\[PASS\]/);
});

test('仓库内文档的链接、路径与索引没有问题', () => {
  const { docs, problems } = checkDocs(REPO);
  assert.ok(docs.includes('README.md') && docs.includes('docs/README.md'), '应扫描到根目录与 docs/ 的文档');
  assert.deepEqual(problems, []);
});
