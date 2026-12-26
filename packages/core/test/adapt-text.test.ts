import test from 'node:test';
import assert from 'node:assert/strict';
import { TextMasker, isMaskedText, type MaskNames } from '../src/import/adapt-text.ts';

function maskerOf(names: Partial<MaskNames> = {}): TextMasker {
  return new TextMasker({ courses: [], teachers: [], rooms: [], ...names });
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
    '1+1',
    '★',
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
