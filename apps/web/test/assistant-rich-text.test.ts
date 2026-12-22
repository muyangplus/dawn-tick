import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInlines, parseRichText, type RichBlock } from '../src/assistant/rich-text.ts';

const text = (value: string) => ({ kind: 'text' as const, text: value });
const bold = (value: string) => ({ kind: 'bold' as const, text: value });
const code = (value: string) => ({ kind: 'code' as const, text: value });
const link = (value: string, href = value) => ({ kind: 'link' as const, text: value, href });

// ---- 行内 ----

test('行内：粗体与代码拆成片段，前后文字保留', () => {
  assert.deepEqual(parseInlines('周一有**高等数学**，在 `A101` 上'), [
    text('周一有'),
    bold('高等数学'),
    text('，在 '),
    code('A101'),
    text(' 上'),
  ]);
  assert.deepEqual(parseInlines('**开头**与`结尾`'), [bold('开头'), text('与'), code('结尾')]);
});

test('行内：没有标记时整段是文字，空串没有片段', () => {
  assert.deepEqual(parseInlines('普通的一句话'), [text('普通的一句话')]);
  assert.deepEqual(parseInlines(''), []);
});

test('行内：没配对的标记按原文保留', () => {
  assert.deepEqual(parseInlines('3 * 4 = 12'), [text('3 * 4 = 12')]);
  assert.deepEqual(parseInlines('**没收尾'), [text('**没收尾')]);
  assert.deepEqual(parseInlines('一个 ` 反引号'), [text('一个 ` 反引号')]);
  assert.deepEqual(parseInlines('****'), [text('****')]);
});

test('行内：标记不跨行', () => {
  assert.deepEqual(parseInlines('**上\n下**'), [text('**上\n下**')]);
  assert.deepEqual(parseInlines('`上\n下`'), [text('`上\n下`')]);
});

test('行内：[文字](地址) 与裸地址成链接', () => {
  assert.deepEqual(parseInlines('见[教务处](https://jw.example.com/a?b=1#c)的通知'), [
    text('见'),
    link('教务处', 'https://jw.example.com/a?b=1#c'),
    text('的通知'),
  ]);
  assert.deepEqual(parseInlines('http://a.com/x/'), [link('http://a.com/x/')]);
  assert.deepEqual(parseInlines('打开 https://a.com 或 https://b.com/y'), [text('打开 '), link('https://a.com'), text(' 或 '), link('https://b.com/y')]);
});

test('行内：裸地址不含句末标点、括号与中文', () => {
  const cases: Array<[string, string, string]> = [
    ['https://a.com/x.', 'https://a.com/x', '.'],
    ['https://a.com/x, 然后', 'https://a.com/x', ', 然后'],
    ['https://a.com/x?!', 'https://a.com/x', '?!'],
    ['https://a.com/x。下一句', 'https://a.com/x', '。下一句'],
    ['https://a.com/x查看', 'https://a.com/x', '查看'],
    ['https://a.com/x)', 'https://a.com/x', ')'],
    ['https://a.com/x）', 'https://a.com/x', '）'],
  ];
  for (const [source, href, rest] of cases) assert.deepEqual(parseInlines(source), [link(href), text(rest)], source);
  assert.deepEqual(parseInlines('https://a.com/v1.2/x'), [link('https://a.com/v1.2/x')], '地址中间的点保留');
});

test('行内：不是 http(s) 的地址不成链接', () => {
  for (const source of ['[点我](javascript:alert(1))', '[点我](data:text/html,x)', '[点我](/local)', '[点我]()', 'javascript:alert(1)', 'ftp://a.com/x', 'www.a.com']) {
    assert.deepEqual(parseInlines(source), [text(source)], source);
  }
  for (const inline of parseInlines('[点我](javascript:location="https://evil.example/x")')) {
    if (inline.kind === 'link') assert.match(inline.href, /^https?:\/\//);
  }
});

// ---- 块 ----

test('块：空行分段，段内换行保留', () => {
  assert.deepEqual(parseRichText('第一行\n第二行\n\n第二段'), [
    { kind: 'paragraph', inlines: [text('第一行\n第二行')] },
    { kind: 'paragraph', inlines: [text('第二段')] },
  ]);
});

test('块：多个空行与首尾空行不产生空段，CRLF 按换行处理', () => {
  assert.deepEqual(parseRichText('\n\n甲\r\n\r\n\r\n乙\n\n'), [
    { kind: 'paragraph', inlines: [text('甲')] },
    { kind: 'paragraph', inlines: [text('乙')] },
  ]);
  assert.deepEqual(parseRichText(''), []);
  assert.deepEqual(parseRichText('  \n \n'), []);
});

test('块：- * • 开头的行合成无序列表，项内认行内标记', () => {
  const blocks = parseRichText('今天的课：\n- **高数** 8:00\n* 英语\n• 体育 `操场`');
  assert.deepEqual(blocks, [
    { kind: 'paragraph', inlines: [text('今天的课：')] },
    {
      kind: 'list',
      ordered: false,
      items: [[bold('高数'), text(' 8:00')], [text('英语')], [text('体育 '), code('操场')]],
    },
  ] satisfies RichBlock[]);
});

test('块：1. 1、 1) 开头的行合成有序列表', () => {
  assert.deepEqual(parseRichText('1. 新建课程\n2、 设为假日\n10) 调课'), [
    { kind: 'list', ordered: true, items: [[text('新建课程')], [text('设为假日')], [text('调课')]] },
  ]);
});

test('块：有序与无序相邻时分成两个列表；列表后的文字另起一段', () => {
  assert.deepEqual(parseRichText('- 甲\n- 乙\n1. 一\n2. 二\n结尾'), [
    { kind: 'list', ordered: false, items: [[text('甲')], [text('乙')]] },
    { kind: 'list', ordered: true, items: [[text('一')], [text('二')]] },
    { kind: 'paragraph', inlines: [text('结尾')] },
  ]);
});

test('块：空行隔开的同类列表分成两个', () => {
  assert.deepEqual(parseRichText('- 甲\n\n- 乙'), [
    { kind: 'list', ordered: false, items: [[text('甲')]] },
    { kind: 'list', ordered: false, items: [[text('乙')]] },
  ]);
});

test('块：缩进的列表项照样识别', () => {
  assert.deepEqual(parseRichText('  - 缩进\n    2. 也缩进'), [
    { kind: 'list', ordered: false, items: [[text('缩进')]] },
    { kind: 'list', ordered: true, items: [[text('也缩进')]] },
  ]);
});

test('块：标题变成单独一段粗体，前后段落断开', () => {
  assert.deepEqual(parseRichText('前言\n## 本周安排\n周一上课'), [
    { kind: 'paragraph', inlines: [text('前言')] },
    { kind: 'paragraph', inlines: [bold('本周安排')] },
    { kind: 'paragraph', inlines: [text('周一上课')] },
  ]);
  assert.deepEqual(parseRichText('# 一级'), [{ kind: 'paragraph', inlines: [bold('一级')] }]);
});

test('块：不像标记的行按原文显示', () => {
  // 没有空格的 # / - / 数字点 不是标题或列表
  assert.deepEqual(parseRichText('#话题\n-5 度\n3.5 分\n####### 七个井号'), [
    { kind: 'paragraph', inlines: [text('#话题\n-5 度\n3.5 分\n####### 七个井号')] },
  ]);
  assert.deepEqual(parseRichText('**没配对\n- 项 **也没配对'), [
    { kind: 'paragraph', inlines: [text('**没配对')] },
    { kind: 'list', ordered: false, items: [[text('项 **也没配对')]] },
  ]);
});

test('块：「1、」后不带空格也是有序列表项；「1.」「1)」后仍要空格', () => {
  assert.deepEqual(parseRichText('1、新建课程\n2、设为假日'), [
    { kind: 'list', ordered: true, items: [[text('新建课程')], [text('设为假日')]] },
  ]);
  assert.deepEqual(parseRichText('1.没空格\n2)也没空格'), [{ kind: 'paragraph', inlines: [text('1.没空格\n2)也没空格')] }]);
});

test('块：小数开头的行不是列表', () => {
  assert.deepEqual(parseRichText('2.5 小时'), [{ kind: 'paragraph', inlines: [text('2.5 小时')] }]);
});

// ---- 代码块与表格 ----

test('块：代码块里的标记原样保留，围栏与语言名去掉', () => {
  assert.deepEqual(parseRichText('如下\n```json\n{"a": "**b**"}\n\n- 项\n```\n完'), [
    { kind: 'paragraph', inlines: [text('如下')] },
    { kind: 'code', text: '{"a": "**b**"}\n\n- 项' },
    { kind: 'paragraph', inlines: [text('完')] },
  ]);
  assert.deepEqual(parseRichText('~~~\n```\n~~~'), [{ kind: 'code', text: '```' }], '里面的另一种围栏不结束代码块');
});

test('块：没收尾的代码块到末尾都算代码（流式回复）', () => {
  assert.deepEqual(parseRichText('```\n第一行\n| a | b |'), [{ kind: 'code', text: '第一行\n| a | b |' }]);
  assert.deepEqual(parseRichText('```'), [{ kind: 'code', text: '' }]);
});

test('块：表格拆成表头与行，单元格认行内标记，前后段落断开', () => {
  assert.deepEqual(parseRichText('课表：\n| 课程 | 地点 |\n| :--- | ---: |\n| **高数** | `A101` |\n| 英语 | |\n以上'), [
    { kind: 'paragraph', inlines: [text('课表：')] },
    {
      kind: 'table',
      header: [[text('课程')], [text('地点')]],
      rows: [
        [[bold('高数')], [code('A101')]],
        [[text('英语')], []],
      ],
    },
    { kind: 'paragraph', inlines: [text('以上')] },
  ] satisfies RichBlock[]);
});

test('块：表格不写首尾竖线也认，行的列数按表头补齐或截断，转义的竖线留在单元格里', () => {
  assert.deepEqual(parseRichText('a | b\n--|--\n1\\|2 | 3 | 多余\n只有一列 |'), [
    { kind: 'table', header: [[text('a')], [text('b')]], rows: [[[text('1|2')], [text('3')]], [[text('只有一列')], []]] },
  ]);
});

test('块：没有分隔行或列数对不上时不是表格', () => {
  for (const source of ['| a | b |\n| 1 | 2 |', '| a | b |\n| --- |', '甲 | 乙']) {
    assert.deepEqual(parseRichText(source).map((block) => block.kind), ['paragraph'], source);
  }
  assert.deepEqual(parseRichText('| a | b |\n| - | - |'), [{ kind: 'table', header: [[text('a')], [text('b')]], rows: [] }], '流式回复刚收到表头');
});
