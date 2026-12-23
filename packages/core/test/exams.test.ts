import test from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_FRAME_SEPARATOR, parseExamRows, parseExams, type ExamParseContext, type ImportedExam } from '../src/index.ts';

const SLOTS: ExamParseContext['slots'] = [
  { period_no: 1, start_time: '08:00', end_time: '08:45' },
  { period_no: 2, start_time: '08:55', end_time: '09:40' },
  { period_no: 3, start_time: '10:00', end_time: '10:45' },
  { period_no: 4, start_time: '10:55', end_time: '11:40' },
  { period_no: 5, start_time: '14:00', end_time: '14:45' },
  { period_no: 6, start_time: '14:55', end_time: '15:40' },
];
/** 2026-09-07 是周一，第 18 周从 2027-01-04 起 */
const AUTUMN: ExamParseContext = { semesterStart: '2026-09-07', totalWeeks: 20, slots: SLOTS };
const NOT_FOUND = '没有找到同时包含课程与考试时间的表格';

function exam(courseName: string, date: string, overrides: Partial<ImportedExam> = {}): ImportedExam {
  return { courseName, date, startTime: null, endTime: null, location: null, seatNo: null, note: null, ...overrides };
}

const tr = (tag: 'th' | 'td', cells: readonly string[]): string =>
  `<tr>${cells.map((cell) => `<${tag}>${cell}</${tag}>`).join('')}</tr>`;
const table = (header: readonly string[], ...rows: ReadonlyArray<readonly string[]>): string =>
  `<table>${tr('th', header)}${rows.map((row) => tr('td', row)).join('')}</table>`;
const tsv = (...rows: ReadonlyArray<readonly string[]>): string => rows.map((row) => row.join('\t')).join('\n');

/** 只看「考试时间」一格的识别结果；认不出为 null。 */
function moment(text: string, context = AUTUMN): [string, string | null, string | null] | null {
  const { exams } = parseExams(tsv(['课程名称', '考试时间'], ['高等数学', text]), context);
  const [first] = exams;
  return first === undefined ? null : [first.date, first.startTime, first.endTime];
}

test('正方新版：表头与正文分在两个表格，按列名取值', () => {
  const cell = (code: string, value: string): string =>
    `<td role="gridcell" title="${value}" aria-describedby="tabGrid_${code}">${value}</td>`;
  const html = `
    <table class="ui-jqgrid-htable"><thead><tr><th>学年</th><th>课程名称</th><th>考试时间</th></tr></thead></table>
    <table id="tabGrid" class="ui-jqgrid-btable"><tbody>
      <tr class="jqgfirstrow"><td style="height:0px"></td><td></td></tr>
      <tr>${cell('rn', '1')}${cell('xnmc', '2026-2027')}${cell('kcmc', '高等数学')}${cell('ksmc', '期末考试')}${cell('kssj', '2027-01-05(14:00-16:00)')}${cell('cdmc', '教一-101')}${cell('cdxqmc', '东校区')}${cell('zwh', '12')}</tr>
      <tr>${cell('rn', '2')}${cell('xnmc', '2026-2027')}${cell('kcmc', '大学英语')}${cell('ksmc', '期末考试')}${cell('kssj', '2027-01-04(08:00-10:00)')}${cell('cdmc', '教二-202')}${cell('cdxqmc', '东校区')}${cell('zwh', '&nbsp;')}</tr>
    </tbody></table>
    <table class="ui-pg-table"><tr><td>共 2 条</td></tr><tr><td>第 1 页</td></tr></table>`;
  assert.deepEqual(parseExams(html, AUTUMN), {
    exams: [
      exam('大学英语', '2027-01-04', { startTime: '08:00', endTime: '10:00', location: '教二-202', note: '期末考试' }),
      exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一-101', seatNo: '12', note: '期末考试' }),
    ],
    warnings: [],
  });
});

test('正方接口 JSON：取 items，没排时间的说明后跳过', () => {
  const body = JSON.stringify({
    currentPage: 1,
    items: [
      { kcmc: '高等数学', kssj: '2027-01-05(14:00-16:00)', cdmc: '教一-101', cdxqmc: '东校区', zwh: 12, ksmc: '期末考试', row_id: '1' },
      { kcmc: '体育', kssj: null, cdmc: null, zwh: null, ksmc: '期末考试' },
    ],
    totalCount: 2,
  });
  assert.deepEqual(parseExams(body, AUTUMN), {
    exams: [exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一-101', seatNo: '12', note: '期末考试' })],
    warnings: ['「体育」还没有考试时间，已跳过'],
  });
});

test('金智接口 JSON：大写字段名、嵌套较深也能取到', () => {
  const body = JSON.stringify({
    code: '0',
    datas: { wdksap: { rows: [{ KCM: '线性代数', KSSJMS: '2027-01-06 09:00-11:00(星期三)', JASMC: '西教 305', ZWH: '7', KSMC: '期末' }] } },
  });
  assert.deepEqual(parseExams(body, AUTUMN).exams, [
    exam('线性代数', '2027-01-06', { startTime: '09:00', endTime: '11:00', location: '西教 305', seatNo: '7', note: '期末' }),
  ]);
});

test('强智：时间与波浪号连写，校区与编号列不取', () => {
  const html = table(
    ['序号', '校区', '考试校区', '考试场次', '课程编号', '课程名称', '授课教师', '考试时间', '考场', '座位号', '准考证号', '备注', '操作'],
    ['1', '本部', '本部', '期末第一场', 'B0701', '数据结构', '张三', '2027-01-07 14:30~16:30', '逸夫楼 201', '33', '', '', ''],
  );
  assert.deepEqual(parseExams(html, AUTUMN).exams, [
    exam('数据结构', '2027-01-07', { startTime: '14:30', endTime: '16:30', location: '逸夫楼 201', seatNo: '33' }),
  ]);
});

test('URP：周次、星期、日期、时间与考场分列', () => {
  const html = table(
    ['考试名称', '校区', '教学楼', '考场', '课程', '考试周次', '考试星期', '考试日期', '考试时间', '座位号'],
    ['期末考试', '本部', '一教', '一教 101', '操作系统', '18', '1', '2027-01-04', '08:30-10:30', '05'],
    ['期末考试', '本部', '一教', '一教 102', '编译原理', '18', '7', '', '第3-4节', ''],
    ['期末考试', '本部', '一教', '一教 103', '计算机网络', '第18周', '六', '', '10:00-12:00', ''],
  );
  assert.deepEqual(parseExams(html, AUTUMN), {
    exams: [
      exam('操作系统', '2027-01-04', { startTime: '08:30', endTime: '10:30', location: '一教 101', seatNo: '05', note: '期末考试' }),
      exam('计算机网络', '2027-01-09', { startTime: '10:00', endTime: '12:00', location: '一教 103', note: '期末考试' }),
      exam('编译原理', '2027-01-10', { startTime: '10:00', endTime: '11:40', location: '一教 102', note: '期末考试' }),
    ],
    warnings: [],
  });
});

test('青果：课程带编号，时间里夹着周次与星期', () => {
  const html = table(
    ['序号', '课程', '学分', '类别', '考核方式', '考试时间', '考试地点', '座位号'],
    ['1', '[0701001]概率论', '3.0', '必修课', '考试', '2027-01-05(18周 星期二)09:00-11:00', '主楼 A301', '21'],
  );
  assert.deepEqual(parseExams(html, AUTUMN).exams, [
    exam('概率论', '2027-01-05', { startTime: '09:00', endTime: '11:00', location: '主楼 A301', seatNo: '21', note: '考试' }),
  ]);
});

test('Excel 复制的制表符文字：标题行跳过，日期与起止时间分列', () => {
  const text = tsv(
    ['2026-2027 学年第一学期期末考试安排', '', '', '', '', ''],
    ['课程名称', '考试日期', '开始时间', '结束时间', '考场', '座位号'],
    ['高等数学', '2027/1/5', '14:00', '16:00', '教一101', '12'],
  ).replaceAll('\n', '\r\n');
  assert.deepEqual(parseExams(text, AUTUMN).exams, [
    exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一101', seatNo: '12' }),
  ]);
});

test('CSV：带 BOM 与引号，课程名里的逗号不分列', () => {
  const text = '\ufeff课程,考试时间,考场\r\n"数学,上",2027-01-05 14:00-16:00,教一101\r\n';
  assert.deepEqual(parseExams(text, AUTUMN).exams, [
    exam('数学,上', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一101' }),
  ]);
});

test('连续空格与竖线分列的文字', () => {
  const expected = [exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一101' })];
  assert.deepEqual(parseExams('课程名称  考试时间  考场\n高等数学  2027-01-05 14:00-16:00  教一101', AUTUMN).exams, expected);
  assert.deepEqual(parseExams('| 课程名称 | 考试时间 | 考场 |\n| 高等数学 | 2027-01-05 14:00-16:00 | 教一101 |', AUTUMN).exams, expected);
});

test('二维表格：表头前有说明行，行尾缺格不报错', () => {
  const rows = [['考试安排'], [], ['课程', '考试时间', '考场', '座位'], ['高等数学', '2027-01-05 14:00-16:00'], ['']];
  assert.deepEqual(parseExamRows(rows, AUTUMN), {
    exams: [exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00' })],
    warnings: [],
  });
});

test('教务窗口带回的多段页面：从含考试的一段取', () => {
  const page = `<html><body>${table(['课程', '考试时间'], ['高等数学', '2027-01-05 14:00-16:00'])}</body></html>`;
  const payload = `<<<DAWNTICK>>>{"url":"https://jw.example.edu.cn"}${PAGE_FRAME_SEPARATOR}<html><body>菜单</body></html>${PAGE_FRAME_SEPARATOR}${page}<<<END>>>`;
  assert.deepEqual(parseExams(payload, AUTUMN).exams.map((item) => item.date), ['2027-01-05']);
});

test('没写年份：秋季学期的一月算到下一年，十二月仍是当年', () => {
  assert.deepEqual(moment('1月5日 14:00-16:00'), ['2027-01-05', '14:00', '16:00']);
  assert.deepEqual(moment('12月28日 14:00-16:00'), ['2026-12-28', '14:00', '16:00']);
  const spring = { ...AUTUMN, semesterStart: '2027-03-01' };
  assert.deepEqual(moment('6月28日 14:00-16:00', spring), ['2027-06-28', '14:00', '16:00']);
});

test('只有周次、星期与节次：按学期与作息换算', () => {
  assert.deepEqual(moment('第18周 星期一 第3-4节'), ['2027-01-04', '10:00', '11:40']);
  assert.deepEqual(moment('18周周日 5,6节'), ['2027-01-10', '14:00', '15:40']);
  assert.deepEqual(moment('第18周 星期一 第11-12节'), ['2027-01-04', null, null], '作息里没有的节次不编时刻');
  // 学期从周三开始时，第 1 周仍从周一算
  assert.deepEqual(moment('第1周 星期一 第1节', { ...AUTUMN, semesterStart: '2026-09-09' }), ['2026-09-07', '08:00', '08:45']);
});

test('时刻写法：上下午、时分、全角与带秒', () => {
  assert.deepEqual(moment('2027-01-05 下午 2:30-4:30'), ['2027-01-05', '14:30', '16:30']);
  assert.deepEqual(moment('2027年1月5日上午10:30至12:30'), ['2027-01-05', '10:30', '12:30']);
  assert.deepEqual(moment('2027-01-05 晚7点-8点半'), ['2027-01-05', '19:00', '20:30']);
  assert.deepEqual(moment('2027-01-05 中午 11:30-1:30'), ['2027-01-05', '11:30', '13:30']);
  assert.deepEqual(moment('2027-01-05 14时30分-16时'), ['2027-01-05', '14:30', '16:00']);
  assert.deepEqual(moment('２０２７－０１－０５　１４：００～１６：００'), ['2027-01-05', '14:00', '16:00']);
  assert.deepEqual(moment('2027-01-05 14:00:00 - 2027-01-05 16:00:00'), ['2027-01-05', '14:00', '16:00']);
});

test('日期写法：星期括号、斜杠、点与连写', () => {
  assert.deepEqual(moment('2027年01月05日（星期二）14:00—16:00'), ['2027-01-05', '14:00', '16:00']);
  assert.deepEqual(moment('2027/1/5(周二) 14:00-16:00'), ['2027-01-05', '14:00', '16:00']);
  assert.deepEqual(moment('2027.1.5 14:00-16:00'), ['2027-01-05', '14:00', '16:00']);
  assert.deepEqual(moment('20270105 14:00-16:00'), ['2027-01-05', '14:00', '16:00']);
  assert.deepEqual(moment('2027-01-05'), ['2027-01-05', null, null]);
  assert.equal(moment('2027-02-30 14:00-16:00'), null, '不存在的日期不采用');
});

test('结束早于或等于开始、跨天的结束时间不采用', () => {
  assert.deepEqual(moment('2027-01-05 16:00-14:00'), ['2027-01-05', '16:00', null]);
  assert.deepEqual(moment('2027-01-05 14:00-14:00'), ['2027-01-05', '14:00', null]);
  assert.deepEqual(moment('2027-01-05 14:00 至 2027-01-06 16:00'), ['2027-01-05', '14:00', null]);
});

test('没排时间或时间认不出：逐门说明', () => {
  const text = tsv(['课程', '考试时间', '考场'], ['体育', '', ''], ['军事理论', '--', ''], ['形势与政策', '待定', '']);
  assert.deepEqual(parseExams(text, AUTUMN), {
    exams: [],
    warnings: ['「体育」还没有考试时间，已跳过', '「军事理论」还没有考试时间，已跳过', '「形势与政策」的考试时间「待定」无法识别，已跳过'],
  });
});

test('重复行只留一条，重复表头不当考试', () => {
  const header = ['课程', '考试时间', '考场'];
  const row = ['高等数学', '2027-01-05 14:00-16:00', '教一101'];
  const { exams, warnings } = parseExams(tsv(header, row, row, header, ['大学英语', '2027-01-06 14:00-16:00', '教一102']), AUTUMN);
  assert.deepEqual(exams.map((item) => item.courseName), ['高等数学', '大学英语']);
  assert.deepEqual(warnings, []);
});

test('rowspan：同一门课分两场，合并的课程名各取一次', () => {
  const html = `<table>${tr('th', ['课程', '考试时间', '考场'])}
    <tr><td rowspan="2">大学物理</td><td>2027-01-05 14:00-16:00</td><td>教一101</td></tr>
    <tr><td>2027-01-06 09:00-10:00</td><td>实验楼 3</td></tr></table>`;
  assert.deepEqual(parseExams(html, AUTUMN).exams, [
    exam('大学物理', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一101' }),
    exam('大学物理', '2027-01-06', { startTime: '09:00', endTime: '10:00', location: '实验楼 3' }),
  ]);
});

test('同页的课表、选课清单与通知不算考试', () => {
  const html = [
    '<table><tr><td>节次</td><td>星期一</td><td>星期二</td><td>星期三</td></tr><tr><td>1-2节</td><td>高等数学</td><td></td><td></td></tr></table>',
    table(['课程名称', '上课时间', '上课地点'], ['高等数学', '1-16周 星期一 1-2节', '教一101']),
    table(['标题', '发布时间'], ['期末考试通知', '2026-12-20 10:00']),
    table(['课程名称', '考试时间', '考场'], ['高等数学', '2027-01-05 14:00-16:00', '教一101']),
  ].join('');
  assert.deepEqual(parseExams(html, AUTUMN), {
    exams: [exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一101' })],
    warnings: [],
  });
});

test('没有考试表格：空内容、普通文字、无关 JSON 都给说明', () => {
  for (const text of ['', '今天天气不错', '{"code":0,"items":[]}', '[1,2', '<table><tr><td>a</td></tr><tr><td>b</td></tr></table>']) {
    assert.deepEqual(parseExams(text, AUTUMN), { exams: [], warnings: [NOT_FOUND] }, text);
  }
  assert.deepEqual(parseExamRows([], AUTUMN), { exams: [], warnings: [NOT_FOUND] });
});

test('课程名去掉编号与书名号', () => {
  const names = ['[0701]高等数学', '【B07-1】线性代数', '《概率论》', 'C++程序设计', '大学英语(3)'];
  const rows = names.map((name, index) => [name, `2027-01-0${index + 1}`]);
  assert.deepEqual(
    parseExams(tsv(['课程', '考试日期'], ...rows), AUTUMN).exams.map((item) => item.courseName),
    ['高等数学', '线性代数', '概率论', 'C++程序设计', '大学英语(3)'],
  );
});

// 以下用例来自真实页面常见写法

test('只有两列的 CSV', () => {
  assert.deepEqual(parseExams('课程,考试时间\n高等数学,2027-01-05 14:00-16:00\n', AUTUMN).exams, [
    exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00' }),
  ]);
});

test('Excel 复制时首个表头为空，列不错位', () => {
  const text = tsv(['', '课程', '考试时间', '考场'], ['1', '高等数学', '2027-01-05 14:00-16:00', '教一101']);
  assert.deepEqual(parseExams(text, AUTUMN).exams, [
    exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一101' }),
  ]);
});

test('Excel 复制的格内换行：引号里的换行不断行', () => {
  const text = tsv(['课程', '考试时间', '考场'], ['高等数学', '"2027-01-05\n14:00-16:00"', '教一101']);
  assert.deepEqual(parseExams(text, AUTUMN), {
    exams: [exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一101' })],
    warnings: [],
  });
});

test('「第2时段」不是两点', () => {
  assert.deepEqual(moment('2027-01-05 第2时段 14:00-16:00'), ['2027-01-05', '14:00', '16:00']);
});

test('日期列带零点时间：以时间列为准', () => {
  const body = JSON.stringify({ rows: [{ KCM: '高等数学', KSRQ: '2027-01-05 00:00:00', KSSJMS: '14:00-16:00', JASMC: '教一101' }] });
  assert.deepEqual(parseExams(body, AUTUMN).exams, [
    exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一101' }),
  ]);
});

test('节次列只写数字', () => {
  const text = tsv(['课程', '周次', '星期', '节次'], ['高等数学', '18', '一', '3-4']);
  assert.deepEqual(parseExams(text, AUTUMN).exams, [exam('高等数学', '2027-01-04', { startTime: '10:00', endTime: '11:40' })]);
});

test('星期列写「天」', () => {
  const text = tsv(['课程', '周次', '星期', '考试时间'], ['高等数学', '18', '天', '14:00-16:00']);
  assert.deepEqual(parseExams(text, AUTUMN).exams, [exam('高等数学', '2027-01-10', { startTime: '14:00', endTime: '16:00' })]);
});

test('没写年份的数字日期', () => {
  assert.deepEqual(moment('01-05 14:00-16:00'), ['2027-01-05', '14:00', '16:00']);
  assert.deepEqual(moment('1/5 14:00-16:00'), ['2027-01-05', '14:00', '16:00']);
});

test('「考场人数」「座位数」不并进考场与座位号', () => {
  const text = tsv(
    ['课程', '考试时间', '考场', '考场人数', '座位数', '座位号'],
    ['高等数学', '2027-01-05 14:00-16:00', '教一101', '45', '60', '12'],
  );
  const [first] = parseExams(text, AUTUMN).exams;
  assert.deepEqual([first?.location, first?.seatNo], ['教一101', '12']);
});

test('跨列的分页脚不产生说明', () => {
  const html = `<table>${tr('th', ['课程', '考试时间', '考场'])}${tr('td', ['高等数学', '2027-01-05 14:00-16:00', '教一101'])}
    <tr><td colspan="3">共 1 条 第 1/1 页</td></tr></table>`;
  const { exams, warnings } = parseExams(html, AUTUMN);
  assert.equal(exams.length, 1);
  assert.deepEqual(warnings, []);
});

test('跨列的说明行带日期也不当考试', () => {
  const html = `<table>${tr('th', ['课程', '考试时间', '考场'])}${tr('td', ['高等数学', '2027-01-05 14:00-16:00', '教一101'])}
    <tr><td colspan="3">打印日期：2026-12-20</td></tr></table>`;
  assert.deepEqual(parseExams(html, AUTUMN).exams.map((item) => item.courseName), ['高等数学']);
});

test('外层布局表格里嵌着考试表格', () => {
  const inner = table(['课程', '考试时间', '考场'], ['高等数学', '2027-01-05 14:00-16:00', '教一101']);
  assert.deepEqual(parseExams(`<table><tr><td>菜单</td><td>${inner}</td></tr></table>`, AUTUMN).exams, [
    exam('高等数学', '2027-01-05', { startTime: '14:00', endTime: '16:00', location: '教一101' }),
  ]);
});

test('HTML 注释掉的列不占位', () => {
  const html = `<table><tr><th>课程</th><!-- <th>操作</th> --><th>考试时间</th></tr>${tr('td', ['高等数学', '2027-01-05 14:00-16:00'])}</table>`;
  assert.deepEqual(parseExams(html, AUTUMN).exams.map((item) => item.date), ['2027-01-05']);
});

test('同页课程清单的「时间」是上课周次范围，不当考试', () => {
  const html =
    table(['课程名称', '教师', '时间', '地点'], ['高等数学', '张三', '1-16周 星期一 3-4节', '教一101']) +
    table(['课程名称', '考试时间', '考场'], ['高等数学', '2027-01-05 14:00-16:00', '教一101']);
  assert.deepEqual(parseExams(html, AUTUMN).exams.map((item) => item.date), ['2027-01-05']);
});
