import test from 'node:test';
import assert from 'node:assert/strict';
import { isMaskedText } from '../src/import/adapt-text.ts';
import { maskTimetablePage, type AdaptPage } from '../src/import/adapt-page.ts';
import { PAGE_FRAME_SEPARATOR, extractTimetableFromHtml, type PageMapping } from '../src/import/page-tables.ts';
import type { ImportedSchedule } from '../src/import/apply.ts';

const TOTAL_WEEKS = 20;
/** 样例里全部不该传出去的内容 */
const SECRETS = [
  '李示例', '20260001', '周样本', '王样本', '示例数学', '示例物理', '示例英语', '示例楼', '样本馆', '示例大学',
  '个人课表', 'secretToken', 'hiddenValue', '计科', 'onclick', 'style', 'href', 'data-',
];

const KEPT_TAGS = ['table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'div', 'span', 'p', 'br', 'hr', 'ul', 'li'];

function read(html: string, mapping?: PageMapping): ImportedSchedule[] {
  return extractTimetableFromHtml(html, { totalWeeks: TOTAL_WEEKS, ...(mapping === undefined ? {} : { mapping }) }).schedules;
}

function mask(html: string, mapping?: PageMapping): AdaptPage {
  const page = maskTimetablePage({ html, totalWeeks: TOTAL_WEEKS, mapping, schedules: read(html, mapping) });
  assert.ok(page !== null, '应取出课表');
  return page;
}

/** 标签、属性、文字逐项按约定检查。 */
function assertClean(page: string): void {
  for (const secret of SECRETS) assert.ok(!page.includes(secret), `不该出现「${secret}」：${page}`);
  for (const [, tag = '', attributes = ''] of page.matchAll(/<\/?([^\s>]+)([^>]*)>/g)) {
    assert.ok(KEPT_TAGS.includes(tag), `标签不在约定里：${tag}`);
    assert.equal(attributes.replace(/ (?:id|class|rowspan|colspan)="[\w :.-]{1,200}"/g, ''), '', `属性不在约定里：${attributes}`);
    assert.doesNotMatch(attributes, /\d{5}/);
  }
  const texts = page.replace(/<[^>]+>/g, '\n').replace(/&lt;|&gt;/g, ' ').replace(/&amp;/g, '&');
  for (const line of texts.split('\n')) assert.ok(isMaskedText(line), `文字没有换成编号：${line}`);
}

/** 排课结构，不含名称。 */
function shape(schedules: readonly ImportedSchedule[]): string[] {
  return schedules
    .map((item) => `${item.dayOfWeek} ${item.periodStart}-${item.periodEnd} ${item.weeks.join(',')}`)
    .toSorted();
}

function wrap(body: string): string {
  return `<!doctype html><html><head><title>李示例的个人课表</title>
<script>var token = "secretToken"; var name = '李示例';</script><style>.kb{color:red}</style></head>
<body onload="init('20260001')"><h1>示例大学</h1><div class="user">李示例 20260001</div>
<form><input name="xh" value="hiddenValue"><textarea>李示例</textarea><select><option>计科1班</option></select><button>导出</button></form>
<div id="content" style="width:1px">${body}</div><!-- 李示例 20260001 --><div>周样本</div></body></html>`;
}

const GRID = `<table id="kbtable" class="kbgrid_table 20260001">
  <tr><td id="1-1" onclick="show('20260001')"><div class="timetable_con"><span class="title">示例数学</span><p>周样本</p><p>示例楼-101</p><p>1-16周</p></div></td>
  <td id="3-1"><div class="timetable_con"><span class="title">示例物理</span><p>王样本</p><p>样本馆-205</p><p>2-16周(双)</p></div></td></tr>
  <tr><td id="1-2"><div class="timetable_con"><span class="title">示例数学</span><p>周样本</p><p>示例楼-101</p><p>1-16周</p></div></td>
  <td id="5-3"><div class="timetable_con"><span class="title">示例英语</span><p>1-15周(单)</p></div></td></tr>
</table>`;

const OLD_KBTABLE = `<table id="kbtable">
  <tr><td>节次</td><td>星期一</td><td>星期二</td><td>星期三</td><td>星期四</td><td>星期五</td></tr>
  <tr><td>第1节</td><td rowspan="2">示例数学<br>周一第1,2节{第1-16周}<br>周样本<br>示例楼-101</td><td>&nbsp;</td><td></td><td></td><td></td></tr>
  <tr><td>第2节</td><td></td><td></td><td></td><td>示例物理<br>周五第2节{第2-16周|双周}<br>王样本<br>样本馆-205</td></tr>
</table>`;

const QIANGZHI = `<table id="timetable" class="Nsb_r_list">
  <tr><th>&nbsp;</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th></tr>
  <tr><th>第一大节<br>(01,02小节)</th>
  <td><input type="hidden" value="hiddenValue"><div class="kbcontent" id="A1B2-1-2">示例数学<br><font title="老师">周样本</font><br><font title="周次(节次)">1-8(周)[01-02节]</font><br><font title="教室">示例楼101</font><br>---------------------<br>示例英语<br><font title="老师">王样本</font><br><font title="周次(节次)">9-16(周)[01-02节]</font><br><font title="教室">样本馆205</font><br></div></td>
  <td></td><td></td><td></td></tr>
  <tr><th>第二大节<br>(03,04小节)</th><td></td>
  <td><div class="kbcontent">示例物理<br><font title="老师">王样本</font><br><font title="周次(节次)">1-15(单周)[03-04节]</font><br><font title="教室">样本馆205</font></div></td><td></td><td></td></tr>
</table>`;

for (const [name, body] of [['正方网格', GRID], ['老版正方', OLD_KBTABLE], ['强智，一格两门课', QIANGZHI]] as const) {
  test(`${name}：名字与页面其他内容不外传，换成编号后识别结果一致`, () => {
    const html = wrap(body);
    const before = read(html);
    assert.ok(before.length >= 2, '样例应能识别');
    const result = mask(html);
    assertClean(result.page);
    assert.equal(result.chars, result.page.length);
    assert.equal(result.consistent, true);
    assert.deepEqual(shape(read(result.page)), shape(before));
    assert.ok(result.page.includes('课程1') && result.page.includes('教师1') && result.page.includes('教室1'), result.page);
  });
}

test('强智分隔线换成 hr，两门课不并成一门', () => {
  const { page } = mask(wrap(QIANGZHI));
  assert.match(page, /<hr>/);
  assert.equal(read(page).filter((item) => item.dayOfWeek === 1).length, 2);
});

test('单双周照留', () => {
  const weeks = read(mask(wrap(GRID)).page).map((item) => item.weeks.join());
  assert.ok(weeks.includes('2,4,6,8,10,12,14,16') && weeks.includes('1,3,5,7,9,11,13,15'), weeks.join(' / '));
});

test('只取课表所在的最小一层，旁边的内容不带', () => {
  const { page } = mask(wrap(GRID));
  assert.ok(page.startsWith('<table id="kbtable" class="kbgrid_table 0">'), page.slice(0, 80));
  assert.ok(page.endsWith('</table>'));
});

test('多段页面拼在一起时取有课表的那段', () => {
  const result = mask([wrap('<p>李示例</p>'), wrap(OLD_KBTABLE)].join(PAGE_FRAME_SEPARATOR));
  assertClean(result.page);
  assert.equal(result.consistent, true);
});

test('教师正好叫「周一」', () => {
  const html = wrap(GRID.replaceAll('周样本', '周一'));
  const result = mask(html);
  assert.ok(!result.page.includes('周一'), result.page);
  assert.equal(result.consistent, true);
});

test('手动指定的表格：按同一份对应关系复查', () => {
  const mapping: PageMapping = { headerRow: 0, dayStartColumn: 1, dayCount: 3, periodColumn: 0 };
  const html = wrap(`<table class="plain"><tr><th>示例大学</th><th>甲</th><th>乙</th><th>丙</th></tr>
<tr><td>第1节</td><td>示例数学<br>周样本<br>示例楼-101<br>1-8周</td><td></td><td></td></tr>
<tr><td>第3节</td><td></td><td></td><td>示例物理<br>王样本<br>样本馆-205<br>2-8周(双)</td></tr></table>`);
  assert.equal(read(html).length, 0, '没有星期表头，自动识别不出');
  const before = read(html, mapping);
  assert.equal(before.length, 2);
  const result = mask(html, mapping);
  assertClean(result.page);
  assert.equal(result.consistent, true);
  assert.deepEqual(shape(read(result.page, mapping)), shape(before));
});

test('div 排版没认出来：取有星期与周次的一层，同样换成编号', () => {
  const html = wrap(`<div class="board"><div class="head"><div>星期一</div><div>星期二</div><div>星期三</div></div>
<div class="cell" id="stu-20260001">示例数学 <b>周样本</b> 示例楼-101 1-8周 第1-2节</div></div>`);
  assert.equal(read(html).length, 0);
  const { page } = mask(html);
  assertClean(page);
  assert.ok(page.includes('星期一') && page.includes('1-8周') && page.includes('第1-2节'), page);
  assert.match(page, /id="stu-0"/);
});

test('AI 认出的课：规则认不出的页面也按给出的名称换', () => {
  const html = '<div>星期一 星期二 星期三<div>示例数学 周一 A1 1-8周</div></div>';
  const schedules: ImportedSchedule[] = [
    { courseName: '示例数学', teacher: '周一', room: 'A1', dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: [1] },
  ];
  const page = maskTimetablePage({ html, totalWeeks: TOTAL_WEEKS, schedules })?.page ?? '';
  assert.match(page, /课程1 教师1 教室1 1-8周/);
});

test('没有课表的页面返回 null', () => {
  assert.equal(maskTimetablePage({ html: wrap('<p>请先登录</p>'), totalWeeks: TOTAL_WEEKS, schedules: [] }), null);
  assert.equal(maskTimetablePage({ html: '', totalWeeks: TOTAL_WEEKS, schedules: [] }), null);
});

test('实体写法的名字也换掉，文字里的尖括号不成标签', () => {
  const { page } = mask(wrap(OLD_KBTABLE.replace('<td>第1节</td>', '<td>第1节 &#26446;&#x793A;例 &lt;script&gt;secretToken&lt;/script&gt;</td>')));
  assertClean(page);
});

test('五位以上数字：属性与文字里都不留', () => {
  const { page } = mask(
    wrap(GRID.replace('class="title"', 'class="title s20260001 n12345 n1234"').replace('1-16周</p>', '1-16周</p><p>20260001</p>')),
  );
  assert.doesNotMatch(page, /\d{5}/);
  assert.match(page, /class="title s0 n0 n1234"/);
});

test('data-id 等属性不当成 id、class', () => {
  const html = wrap(
    GRID.replace('<td id="1-1"', '<td data-id="lishili" data-class="stu-lishili" id="1-1"'),
  );
  const { page, consistent } = mask(html);
  assert.ok(!page.includes('lishili'), page);
  assert.match(page, /<td id="1-1">/);
  assert.equal(consistent, true);
});

/** 在节次一格里添一段原始 HTML */
function withCell(extra: string): string {
  return wrap(OLD_KBTABLE.replace('<td>第1节</td>', `<td>第1节<br>${extra}</td>`));
}

/** 去掉约定里的四种实体后不应再有 & */
function assertEntities(page: string): void {
  assert.doesNotMatch(page.replace(/&(?:amp|lt|gt|nbsp);/g, ''), /&/, page);
}

test('照留的符号写进页面，& 写成实体', () => {
  const { page, consistent } = mask(withCell('★ 周一 ※<br>第1～8周<br>（单）<br>星期一(09-01)<br>1&2'));
  assertClean(page);
  assertEntities(page);
  for (const text of ['★ 周一 ※', '第1～8周', '（单）', '星期一(09-01)', '1&amp;2']) {
    assert.ok(page.includes(text), `应能留下：${text}：${page}`);
  }
  assert.equal(consistent, true);
});

test('输出只有约定里的实体，没有单独的 &', () => {
  const samples = [
    '&#20240101123456;', '&#42;', '&copy;', '1 & 2', '&', '&#x674E;', '&amp;#20240101123456;', '&amp;copy;',
    '&lt;1&gt;', '&nbsp;1&nbsp;',
  ];
  for (const sample of [...samples, samples.join(' ')]) {
    const { page, consistent } = mask(withCell(sample));
    assertClean(page);
    assertEntities(page);
    assert.ok(!page.includes('20240101123456'), `${sample} → ${page}`);
    assert.ok(!page.includes('李') && !page.includes('©'), `${sample} → ${page}`);
    assert.equal(consistent, true, sample);
  }
});

test('页面里的名字夹着看不见的字符，仍是同一个教师编号', () => {
  for (const [char, written] of [
    ['\u200b', '&#8203;'], ['\u00ad', '&#173;'], ['\ufeff', '&#xFEFF;'], ['\u3164', '&#12644;'],
  ] as const) {
    for (const inserted of [char, written]) {
      const html = withCell(`周${inserted}样本`);
      const { page } = mask(html);
      assertClean(page);
      assert.ok(!page.includes(char), page);
      const ids = page.match(/教师\d+/g) ?? [];
      // 节次一格与课程一格是同一位教师，另一位教师是王样本
      assert.equal(ids.length, 3, page);
      assert.equal(ids[0], ids[1], page);
      assert.notEqual(ids[0], ids[2], page);
    }
  }
});
