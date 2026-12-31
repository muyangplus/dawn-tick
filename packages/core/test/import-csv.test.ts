import test from 'node:test';
import assert from 'node:assert/strict';
import { matchWeekday, parseCsv, parsePeriodLabel, parseTimetableMatrix } from '../src/import/csv.ts';

test('CSV 引号与字段内换行', () => {
  const rows = parseCsv('a,b\n"x,1","y\n2"\n');
  assert.deepEqual(rows, [
    ['a', 'b'],
    ['x,1', 'y\n2'],
  ]);
  assert.deepEqual(parseCsv('a,"say ""hi"""'), [['a', 'say "hi"']]);
  assert.deepEqual(parseCsv('a,b\r\nc,d'), [
    ['a', 'b'],
    ['c', 'd'],
  ]);
});

test('星期表头识别', () => {
  assert.equal(matchWeekday('周一'), 1);
  assert.equal(matchWeekday('星期三'), 3);
  assert.equal(matchWeekday('Sunday'), 7);
  assert.equal(matchWeekday('节次'), null);
});

test('节次标签识别', () => {
  assert.deepEqual(parsePeriodLabel('第1-2节'), { periodStart: 1, periodEnd: 2, timeSlot: null });
  assert.deepEqual(parsePeriodLabel('3'), { periodStart: 3, periodEnd: 3, timeSlot: null });
  assert.deepEqual(parsePeriodLabel('1-2节(08:00-09:40)'), {
    periodStart: 1,
    periodEnd: 2,
    timeSlot: { periodNo: 1, startTime: '08:00', endTime: '09:40' },
  });
  assert.equal(parsePeriodLabel('合计'), null);
  assert.equal(parsePeriodLabel('99-100'), null);
});

test('二维矩阵解析出课程、教师、地点与周次', () => {
  const matrix = [
    ['节次', '周一', '周二', '周三'],
    ['1-2节', '高等数学\n张老师\n教三-201\n1-16周', '', '大学物理@李老师@理科楼-105\n2-16周(双)'],
    ['3-4节', '', '大学英语\n王老师\n外语楼-302', ''],
  ];
  const parsed = parseTimetableMatrix(matrix, 20);

  assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.slots.length, 3);

  const math = parsed.slots.find((slot) => slot.name === '高等数学');
  assert.equal(math?.dayOfWeek, 1);
  assert.equal(math?.periodStart, 1);
  assert.equal(math?.periodEnd, 2);
  assert.equal(math?.teacher, '张老师');
  assert.equal(math?.room, '教三-201');
  assert.equal(math?.weeks?.length, 16);

  const physics = parsed.slots.find((slot) => slot.name === '大学物理');
  assert.equal(physics?.dayOfWeek, 3);
  assert.equal(physics?.teacher, '李老师');
  assert.equal(physics?.room, '理科楼-105');
  assert.deepEqual(physics?.weeks, [2, 4, 6, 8, 10, 12, 14, 16]);

  const english = parsed.slots.find((slot) => slot.name === '大学英语');
  assert.equal(english?.dayOfWeek, 2);
  assert.equal(english?.periodStart, 3);
  assert.equal(english?.weeks, null);
});

test('矩阵带时间标签时产出节次时间', () => {
  const matrix = [
    ['', '周一', '周二', '周三'],
    ['1-2节(08:00-09:40)', '高数', '', ''],
    ['3-4节(10:00-11:40)', '', '大物', ''],
  ];
  const parsed = parseTimetableMatrix(matrix, 20);
  assert.deepEqual(parsed.timeSlots, [
    { periodNo: 1, startTime: '08:00', endTime: '09:40' },
    { periodNo: 3, startTime: '10:00', endTime: '11:40' },
  ]);
});

test('缺少星期表头时给出警告', () => {
  const parsed = parseTimetableMatrix([['节次', '一', '二'], ['1-2节', 'x', 'y']], 20);
  assert.deepEqual(parsed.slots, []);
  assert.ok(parsed.warnings.some((warning) => warning.includes('星期表头')));
});

/** 周一一格课的矩阵；返回课次与警告。 */
function mondayCell(cell: string, label = '1-2节') {
  return parseTimetableMatrix([['节次', '周一', '周二', '周三'], [label, cell, '', '']], 20);
}

test('节次标签里的钟点、连接号与中文数字', () => {
  const first = { periodStart: 1, periodEnd: 1, timeSlot: { periodNo: 1, startTime: '08:00', endTime: '08:45' } };
  for (const label of ['第1节 08:00~08:45', '第1节 8:00–8:45', '第1节\n08:00\n08:45', '1\n08:00\n08:45', '第一节 08:00-08:45']) {
    assert.deepEqual(parsePeriodLabel(label), first, JSON.stringify(label));
  }
  assert.deepEqual(parsePeriodLabel('第一节'), { periodStart: 1, periodEnd: 1, timeSlot: null });
  assert.deepEqual(parsePeriodLabel('第十一节'), { periodStart: 11, periodEnd: 11, timeSlot: null });
  assert.deepEqual(parsePeriodLabel('第三、四节'), { periodStart: 3, periodEnd: 4, timeSlot: null });
  assert.equal(parsePeriodLabel('08:00-08:45'), null, '只有钟点时没有节次');
});

test('含「周」「单」的课程名与教师名不当周次', () => {
  const chip = mondayCell('单片机原理\n张三\n教A101\n1-8周');
  assert.equal(chip.slots.length, 1);
  assert.equal(chip.slots[0]?.name, '单片机原理');
  assert.equal(chip.slots[0]?.teacher, '张三');
  assert.deepEqual(chip.slots[0]?.weeks, [1, 2, 3, 4, 5, 6, 7, 8]);

  const math = mondayCell('高等数学\n周杰\n教A101\n1-8周').slots[0];
  assert.equal(math?.teacher, '周杰');
  assert.equal(math?.room, '教A101');
  assert.deepEqual(math?.weeks, [1, 2, 3, 4, 5, 6, 7, 8]);

  const book = mondayCell('周易研究\n1-8周\n张三').slots[0];
  assert.equal(book?.name, '周易研究');
  assert.equal(book?.teacher, '张三');
});

test('C/C++ 不按斜杠拆开，斜杠分隔的单行格照常拆', () => {
  const lang = mondayCell('C/C++程序设计\n张三\n教A101\n1-8周').slots;
  assert.equal(lang.length, 1);
  assert.equal(lang[0]?.name, 'C/C++程序设计');
  assert.equal(lang[0]?.teacher, '张三');
  const inline = mondayCell('高等数学/张三/教A101/1-8周').slots[0];
  assert.equal(inline?.name, '高等数学');
  assert.equal(inline?.room, '教A101');
  assert.equal(inline?.weeks?.length, 8);
});

test('一格两门课分别导入', () => {
  for (const cell of [
    '高等数学\n1-8周\n张三\n教A101\n大学物理\n9-16周\n李四\n教B202',
    '高等数学\n1-8周\n张三\n教A101\n----------\n大学物理\n9-16周\n李四\n教B202',
  ]) {
    const { slots } = mondayCell(cell);
    assert.deepEqual(
      slots.map((slot) => [slot.name, slot.weeks?.[0], slot.weeks?.at(-1), slot.teacher, slot.room]),
      [['高等数学', 1, 8, '张三', '教A101'], ['大学物理', 9, 16, '李四', '教B202']],
    );
  }
});

test('同一门课的两段周次不拆出多余课程', () => {
  const { slots } = mondayCell('高等数学\n1-4周\n6-8周\n张三\n教A101');
  assert.equal(slots.length, 1);
  assert.deepEqual(slots[0]?.weeks, [1, 2, 3, 4, 6, 7, 8]);
});

test('周次或节次写了却认不出时给出提示', () => {
  const weeks = mondayCell('高等数学\n0周\n张三');
  assert.equal(weeks.slots[0]?.weeks, null);
  assert.ok(weeks.warnings.some((item) => item.includes('高等数学') && item.includes('0周')), weeks.warnings.join('；'));

  const period = mondayCell('高等数学\n1-8周', '晚自习');
  assert.equal(period.slots.length, 0);
  assert.ok(period.warnings.some((item) => item.includes('晚自习')), period.warnings.join('；'));
});

/** 1..n 或 from..to 的连续周次。 */
function weekSpan(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_item, index) => from + index);
}

test('同一门课前后半学期节次不同：各成一条排课', () => {
  const { slots } = mondayCell('物理\n1-8周(3-4节)\n9-16周(5-6节)\n张三', '3-4节');
  assert.deepEqual(
    slots.map((slot) => [slot.name, slot.periodStart, slot.periodEnd, slot.weeks, slot.teacher]),
    [['物理', 3, 4, weekSpan(1, 8), '张三'], ['物理', 5, 6, weekSpan(9, 16), '张三']],
  );
});

test('一格多门课行数对不上时提示核对', () => {
  const { slots, warnings } = mondayCell('高数\n1-16周\n张三\n体育\n操场\n1-8周');
  assert.equal(slots[0]?.name, '高数');
  assert.ok(warnings.some((item) => item.includes('高数') && item.includes('核对')), warnings.join('；'));

  assert.deepEqual(mondayCell('高数\n1-8周\n张三\n体育\n9-16周\n李四').warnings, [], '行数对得上时不提示');
});

test('周次与课程名写在同一行', () => {
  const cases: Array<[string, string, number[] | null]> = [
    ['高等数学(1-8周)\n张三', '高等数学', weekSpan(1, 8)],
    ['高等数学 1-8周\n张三', '高等数学', weekSpan(1, 8)],
    ['高等数学（1-7周单）\n张三', '高等数学', [1, 3, 5, 7]],
    ['大学物理2 1-8周(单)\n张三', '大学物理2', [1, 3, 5, 7]],
    ['30周年校史\n张三', '30周年校史', null],
    // 后面另有周次行时，以周次行为准
    ['周易\n1-8周\n张三', '周易', weekSpan(1, 8)],
  ];
  for (const [cell, name, weeks] of cases) {
    const { slots } = mondayCell(cell);
    assert.deepEqual(slots.map((slot) => [slot.name, slot.weeks, slot.teacher]), [[name, weeks, '张三']], JSON.stringify(cell));
  }
});

test('不带「楼」「室」的地点：在教师前后都能识别', () => {
  const cases: Array<[string, string | null, string]> = [
    ['程序设计\n张三\n机房-204\n1-8周', '张三', '机房-204'],
    ['程序设计\n机房-204\n张三\n1-8周', '张三', '机房-204'],
    ['程序设计\n张三\n1-8周\n计算中心-204', '张三', '计算中心-204'],
    ['程序设计\n计算中心-204\n1-8周\n张三', '张三', '计算中心-204'],
    // 没写教师时地点不当教师
    ['程序设计\n机房-204\n1-8周', null, '机房-204'],
    ['程序设计\n计算中心-204\n1-8周', null, '计算中心-204'],
    // 没有房间号
    ['程序设计\n张三\n机房\n1-8周', '张三', '机房'],
    ['程序设计\n机房\n1-8周', null, '机房'],
    // 全角连接号；「东阶」不含场所词，只能靠连接号与房间号认出
    ['程序设计\n机房－204\n张三\n1-8周', '张三', '机房－204'],
    ['程序设计\n东阶－204\n张三\n1-8周', '张三', '东阶－204'],
  ];
  for (const [cell, teacher, room] of cases) {
    const { slots, warnings } = mondayCell(cell);
    assert.deepEqual(
      slots.map((slot) => [slot.name, slot.teacher, slot.room, slot.weeks]),
      [['程序设计', teacher, room, weekSpan(1, 8)]],
      JSON.stringify(cell),
    );
    assert.deepEqual(warnings, [], JSON.stringify(cell));
  }
});

test('班级与教室同在一格时取教室', () => {
  const cases: Array<[string, string]> = [
    ['程序设计\n张三\n计科-2101\n教A101\n1-8周', '教A101'],
    ['程序设计\n张三\n教A101\n计科-2101\n1-8周', '教A101'],
    ['程设\n张三\n计科-2101\n机房-204', '机房-204'],
    ['程设\n张三\n机房-204\n计科-2101', '机房-204'],
  ];
  for (const [cell, room] of cases) {
    const { slots, warnings } = mondayCell(cell);
    assert.deepEqual(slots.map((slot) => [slot.teacher, slot.room]), [['张三', room]], JSON.stringify(cell));
    assert.deepEqual(warnings, [], '地点已识别时不提示多余文本');
  }
});

test('两段周次之间的「机房」是地点，不拆成课程', () => {
  const { slots } = mondayCell('程设\n1-8周\n张三\n机房\n9-16周\n李四');
  assert.deepEqual([...new Set(slots.map((slot) => slot.name))], ['程设']);
  const first = slots.filter((slot) => slot.weeks?.includes(1));
  assert.deepEqual(first.map((slot) => [slot.weeks, slot.teacher, slot.room]), [[weekSpan(1, 8), '张三', '机房']]);
});

test('认不出地点且有文本没导入时提示核对', () => {
  const lost = mondayCell('程序设计\n张三\n望江苑\n1-8周');
  assert.equal(lost.slots[0]?.teacher, '张三');
  assert.equal(lost.slots[0]?.room, null);
  assert.equal(lost.warnings.length, 1, lost.warnings.join('；'));
  assert.ok(lost.warnings[0]?.includes('程序设计') && lost.warnings[0].includes('望江苑'), lost.warnings[0]);
  assert.ok(!lost.warnings[0]?.includes('张三'), '已导入的教师不在提示里');

  const digits = mondayCell('程设\n张三\n204');
  assert.deepEqual(digits.slots.map((slot) => [slot.teacher, slot.room]), [['张三', null]]);
  assert.ok(digits.warnings.some((item) => item.includes('204')), digits.warnings.join('；'));
  assert.deepEqual(mondayCell('程设\n48\n张三\n2.5').warnings, [], '学时与学分不提示');

  assert.deepEqual(mondayCell('程序设计\n张三\n1-8周').warnings, [], '文本都已导入时不提示');
  assert.deepEqual(mondayCell('程序设计\n张三\n机房-204\n望江苑\n1-8周').warnings, [], '地点已识别时不提示');
});

test('从 CSV 文本导入时保留机房类地点', () => {
  const text = [
    '节次,周一,周二,周三',
    '1-2节,"程序设计\n张三\n机房-204\n1-8周",,数据库/计算中心-204/李四/1-8周',
    '3-4节,,"大学英语\n王五\n望江苑\n1-8周",',
  ].join('\r\n');
  const { slots, warnings } = parseTimetableMatrix(parseCsv(text), 20);
  assert.deepEqual(
    slots.map((slot) => [slot.name, slot.dayOfWeek, slot.periodStart, slot.periodEnd, slot.teacher, slot.room, slot.weeks]),
    [
      ['程序设计', 1, 1, 2, '张三', '机房-204', weekSpan(1, 8)],
      ['数据库', 3, 1, 2, '李四', '计算中心-204', weekSpan(1, 8)],
      ['大学英语', 2, 3, 4, '王五', null, weekSpan(1, 8)],
    ],
  );
  assert.equal(warnings.length, 1, warnings.join('；'));
  assert.ok(warnings[0]?.includes('大学英语') && warnings[0].includes('望江苑'), warnings[0]);
});
