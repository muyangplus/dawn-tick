import test from 'node:test';
import assert from 'node:assert/strict';
import { TextMasker, isMaskedText, type MaskNames } from '../src/import/adapt-text.ts';

function maskerOf(names: Partial<MaskNames> = {}): TextMasker {
  return new TextMasker({ courses: [], teachers: [], rooms: [], ...names });
}

/** 含两端的码位区间 */
function range(from: number, to: number): string[] {
  return Array.from({ length: to - from + 1 }, (_, index) => String.fromCodePoint(from + index));
}

/** 契约里的空白 */
const KEPT_SPACES = [' ', '\t', '\n', '\r', '\u00a0', '\u3000'];
/** 契约「换成编号」表里的符号，按码位另列一份，不从实现导入 */
const KEPT_SYMBOLS = [
  // 半角
  ...range(0x21, 0x2f), ...range(0x3a, 0x40), ...range(0x5b, 0x60), ...range(0x7b, 0x7e),
  // 全角
  ...range(0xff01, 0xff0f), ...range(0xff1a, 0xff20), ...range(0xff3b, 0xff40), ...range(0xff5b, 0xff5e), '\uffe5',
  // 、。〈〉《》「」『』【】〔〕〖〗〜
  '\u3001', '\u3002', ...range(0x3008, 0x3011), '\u3014', '\u3015', '\u3016', '\u3017', '\u301c',
  // ·・•…‘’“”
  '\u00b7', '\u30fb', '\u2022', '\u2026', '\u2018', '\u2019', '\u201c', '\u201d',
  // 连字符、破折号与减号
  ...range(0x2010, 0x2015), '\u2212',
  // ×∶※→←↑↓√
  '\u00d7', '\u2236', '\u203b', '\u2192', '\u2190', '\u2191', '\u2193', '\u221a',
  // ●○◎◆◇■□▲△▼▽★☆
  '\u25cf', '\u25cb', '\u25ce', '\u25c6', '\u25c7', '\u25a0', '\u25a1', '\u25b2', '\u25b3', '\u25bc', '\u25bd',
  '\u2605', '\u2606',
];

function codeOf(char: string): string {
  return `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

test('复查规则：星期、节次、周次与编号能留', () => {
  const kept = [
    '',
    '星期一',
    '周一',
    '周日',
    '星期天',
    '周一上午',
    '星期三下午',
    '周五晚上',
    '周一第',
    '周一第一节',
    '星期二一大节',
    '周二小节',
    '周三周',
    '周三单周',
    '周三双周',
    '第十一节',
    '一',
    '十二',
    '单',
    '双',
    '星期',
    '节次',
    '时间',
    '星期一(09-01)',
    '周二第1,2节{第1-16周}',
    '1-8周(单)',
    '08:00～08:45',
    '0102节',
    '[0102]节',
    '01020304节',
    '课程1 | 教师12｜教室999~文字3',
  ];
  for (const text of kept) assert.equal(isMaskedText(text), true, `应能留下：${text}`);
});

test('复查规则：名字、年份、楼名与字母不能留', () => {
  const refused = [
    '周小双',
    '周大一',
    '周一帆',
    '2026',
    '教三',
    'A',
    '李示例',
    '高等数学',
    '三单元',
    '周一李示例',
    '123',
    '20260001',
    '0102',
    '01020节',
    '0102030405节',
    '课程',
    '课程1班',
    '１２３',
    '<b>',
    '1±1',
    '①',
  ];
  for (const text of refused) assert.equal(isMaskedText(text), false, `不能留下：${text}`);
});

test('同样的原文同一个号，不同类别分开计数', () => {
  const masker = maskerOf({ courses: ['示例数学', '示例物理'], teachers: ['李示例'], rooms: ['示例楼-101'] });
  assert.equal(masker.line('示例数学'), '课程1');
  assert.equal(masker.line('示例物理'), '课程2');
  assert.equal(masker.line('示例数学'), '课程1');
  assert.equal(masker.line('李示例'), '教师1');
  assert.equal(masker.line('示例楼-101'), '教室1');
  assert.equal(masker.line('王样本'), '文字1');
  assert.equal(masker.line('  王样本\n'), '文字1');
});

test('识别出的名字先换掉，像星期、节次也不例外', () => {
  const masker = maskerOf({ teachers: ['周一'], courses: ['单', '第一节'] });
  assert.equal(masker.line('周一'), '教师1');
  assert.equal(masker.line('单'), '课程1');
  assert.equal(masker.line('第一节'), '课程2');
  assert.equal(masker.line('星期一'), '星期一');
  assert.equal(masker.line('教师：周一 1-8周'), '文字1：教师1 1-8周');
});

test('名字夹在一行里也换掉，长名字优先', () => {
  const masker = maskerOf({ courses: ['体育'], rooms: ['体育馆-101'], teachers: ['李示例'] });
  const line = masker.line('体育馆-101李示例(体育)');
  assert.equal(line, '教室1 教师1(课程1)');
  assert.ok(isMaskedText(line ?? ''));
  // 名字里的正则符号按原文匹配
  const symbols = maskerOf({ courses: ['C++(上)[A]'] });
  assert.equal(symbols.line('C++(上)[A] 1-8周'), '课程1 1-8周');
});

test('不认识的字、字母与长数字都换掉，输出总能通过复查', () => {
  const masker = maskerOf();
  const lines = [
    '姓名：李示例 学号：20260001',
    '手机 13800000000',
    '计科23-1班',
    'Li Shili ★ li@example.edu.cn',
    '2026-2027学年第1学期',
    '30周年庆',
    '周一帆 周小双 周大一',
    '１２３４ ②',
    '张三第1-2节李四',
    'https://jw.example.edu.cn/x?id=1',
  ];
  for (const raw of lines) {
    const masked = masker.line(raw) ?? '';
    assert.ok(isMaskedText(masked), `${raw} → ${masked}`);
    assert.doesNotMatch(masked, /[A-Za-z]|李|张|计科|周一帆|周小双|周大一|\d{4}|学年/, `${raw} → ${masked}`);
  }
});

test('节次与周次换成接口认得的写法，意思不变', () => {
  const masker = maskerOf();
  assert.equal(masker.line('礼拜一'), '星期一');
  assert.equal(masker.line('1至8周'), '1-8周');
  assert.equal(masker.line('第一、二节'), '第1、2节');
  assert.equal(masker.line('第十一至十二节'), '第11-12节');
  assert.equal(masker.line('(0102节)'), '(0102节)');
  assert.equal(masker.line('1-8周(单)'), '1-8周(单)');
});

test('整行横线返回 null，空行返回空串', () => {
  const masker = maskerOf();
  assert.equal(masker.line('-----'), null);
  assert.equal(masker.line(' ————— '), null);
  assert.equal(masker.line(' \n\t '), '');
});

test('编号最多三位：「教室」后面跟更长的数字不是编号', () => {
  for (const text of ['教室1234', '教室12345', '课程1234']) {
    assert.equal(isMaskedText(text), false, `不能留下：${text}`);
    assert.doesNotMatch(maskerOf().line(text) ?? '', /\d{4}/);
  }
});

test('常见的标点与符号照留', () => {
  for (const text of ['★ 周一 ※', '第1～8周', '（单）', '星期一(09-01)', '1&2']) {
    assert.equal(isMaskedText(text), true, `应能留下：${text}`);
    assert.equal(maskerOf().line(text), text);
  }
});

test('单子里的空白与符号逐个能留', () => {
  assert.equal(KEPT_SYMBOLS.length, new Set(KEPT_SYMBOLS).size);
  for (const char of KEPT_SPACES) {
    assert.equal(isMaskedText(`周一${char}周二`), true, codeOf(char));
    assert.equal(maskerOf().line(`周一${char}周二`), '周一 周二', codeOf(char));
  }
  for (const char of KEPT_SYMBOLS) {
    assert.equal(isMaskedText(char), true, codeOf(char));
    assert.equal(maskerOf().line(char), char, codeOf(char));
    assert.equal(maskerOf().line(`周一${char}周二`), `周一${char}周二`, codeOf(char));
  }
});

test('单子以外的标点与符号都编号', () => {
  const kept = new Set(KEPT_SYMBOLS);
  const others = range(0x21, 0xffff).filter((char) => /[\p{P}\p{S}]/u.test(char) && !kept.has(char));
  assert.ok(others.length > 1000);
  for (const char of others) {
    assert.equal(isMaskedText(char), false, codeOf(char));
    assert.equal(maskerOf().line(char), '文字1', codeOf(char));
  }
});

test('部首字、圈号与表情不能留，换成编号', () => {
  // 部首字与常用字同形，用转义写
  for (const text of ['\u2f45\u2f42', '\u2ee9', 'ⓏⓌ', '🅰', '㈱', '①', '〇', '😀']) {
    assert.equal(isMaskedText(text), false, `不能留下：${text}`);
    assert.equal(maskerOf().line(text), '文字1', text);
    const mixed = maskerOf().line(`周一 ${text} 1-8周`);
    assert.equal(mixed, '周一 文字1 1-8周');
  }
});

test('名字里夹着看不见的字符，仍是同一个编号', () => {
  for (const char of ['\u200b', '\u00ad', '\ufeff', '\u3164']) {
    const dirty = `李${char}示例`;
    assert.equal(isMaskedText(`周一${char}`), false, codeOf(char));
    // 识别结果与页面文字哪一边带着都要对上
    for (const teacher of ['李示例', dirty]) {
      const masker = maskerOf({ teachers: [teacher] });
      assert.equal(masker.line('李示例'), '教师1', codeOf(char));
      assert.equal(masker.line(dirty), '教师1', codeOf(char));
      assert.equal(masker.line(`${char}周一${char} ${dirty}(1-8周)`), '周一 教师1(1-8周)', codeOf(char));
    }
    assert.equal(maskerOf().line(char), '', codeOf(char));
  }
});

test('少见的空格换成普通空格', () => {
  for (const char of ['\u2003', '\u2028']) {
    assert.equal(isMaskedText(`周一${char}周二`), false, codeOf(char));
    assert.equal(maskerOf().line(`周一${char}周二`), '周一 周二', codeOf(char));
    assert.equal(maskerOf({ teachers: ['李 示例'] }).line(`李${char}示例`), '教师1', codeOf(char));
  }
});

test('节次后面紧跟的字母、学号与单子以外的符号也换掉', () => {
  for (const [raw, secret] of [
    ['1节A李四', '李四'], ['第1-2节Zhang', 'Zhang'], ['2节20260001', '20260001'], ['01节ⓏⓌ', 'ⓏⓌ'], ['1节①', '①'],
    ['0102节王五', '王五'], ['[0102]节王五', '王五'], ['0102 节2026', '2026'],
  ] as const) {
    const masked = maskerOf().line(raw) ?? '';
    assert.ok(!masked.includes(secret) && isMaskedText(masked), `${raw} → ${masked}`);
  }
});
