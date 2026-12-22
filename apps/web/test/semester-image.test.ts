import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { DEFAULT_SETTINGS, type CourseRow, type CourseScheduleRow, type EventRow, type SemesterSnapshot, type TimeSlotRow } from '@dawn-tick/core';
import { courseRow, eventRow, scheduleRow, semesterRow, timeSlotRow, weekRange } from '@dawn-tick/core/testing';
import { exportImageCopy } from '../src/copy/export-image.ts';
import { resolveTokens } from '../src/design/tokens.ts';
import type { TimetableCanvasFactory } from '../src/lib/canvas-draw.ts';
import { buildPdfFromPng } from '../src/lib/pdf.ts';
import {
  buildSemesterImageModel,
  renderSemesterPng,
  wrapText,
  type SemesterImageCard,
  type SemesterImageModel,
} from '../src/lib/semester-image.ts';
import { timetableFileName } from '../src/lib/timetable-image.ts';

const PRESET = DEFAULT_SETTINGS.themePreset;
const ALL_WEEKS = weekRange(1, 20);
const SLOTS: TimeSlotRow[] = [
  timeSlotRow(1, '08:00', '08:45'),
  timeSlotRow(2, '08:55', '09:40'),
  timeSlotRow(3, '10:00', '10:45'),
  timeSlotRow(4, '10:55', '11:40'),
  timeSlotRow(5, '14:00', '14:45'),
  timeSlotRow(6, '14:55', '15:40'),
];

function snapshot(
  courses: CourseRow[],
  schedules: CourseScheduleRow[],
  extra: Partial<SemesterSnapshot> = {},
): SemesterSnapshot {
  return { semester: semesterRow(), slots: SLOTS, courses, schedules, events: [], steps: new Map(), ...extra };
}

const build = (...args: Parameters<typeof snapshot>): SemesterImageModel => buildSemesterImageModel(snapshot(...args), PRESET);

function cardOf(model: SemesterImageModel, scheduleId: string): SemesterImageCard {
  const card = model.cards.find((item) => item.scheduleId === scheduleId);
  assert.ok(card !== undefined, `缺少排课 ${scheduleId}`);
  return card;
}

/** 卡片互不重叠、都在表格里，文字放得下。 */
function assertLayout(model: SemesterImageModel): void {
  const last = model.rows.at(-1);
  const bottom = last === undefined ? 0 : last.y + last.height;
  for (const [index, card] of model.cards.entries()) {
    assert.ok(card.y >= (model.rows[0]?.y ?? 0) && card.y + card.height <= bottom + 0.01, `${card.scheduleId} 超出表格`);
    assert.ok(card.height >= card.nameLines.length * 18 + card.detailLines.length * 15, `${card.scheduleId} 高度不够放文字`);
    for (const other of model.cards.slice(index + 1)) {
      const apart =
        card.x + card.width <= other.x ||
        other.x + other.width <= card.x ||
        card.y + card.height <= other.y ||
        other.y + other.height <= card.y;
      assert.ok(apart, `${card.scheduleId} 与 ${other.scheduleId} 重叠`);
    }
  }
}

interface Drawn {
  text: string;
  x: number;
  y: number;
}

/** 每个字符按 12 宽计，记录画出的文字。 */
function fakeCanvas(): { factory: TimetableCanvasFactory; drawn: Drawn[]; size: () => [number, number] | null } {
  const drawn: Drawn[] = [];
  let size: [number, number] | null = null;
  const noop = (): void => {};
  const context = {
    scale: noop,
    fillRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    measureText: (value: string) => ({ width: value.length * 12 }),
    fillText: (text: string, x: number, y: number) => void drawn.push({ text, x, y }),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
      width,
      height,
    }),
  };
  return {
    drawn,
    size: () => size,
    factory: (width, height) => {
      size = [width, height];
      return { width, height, getContext: () => context as unknown as CanvasRenderingContext2D };
    },
  };
}

test('整学期课表：单双周、连续与非连续周次都写在卡片上', () => {
  const model = build(
    [courseRow('c-1', '高等数学')],
    [
      scheduleRow('all', 'c-1', ALL_WEEKS, { day_of_week: 1 }),
      scheduleRow('odd', 'c-1', weekRange(1, 19, 2), { day_of_week: 2 }),
      scheduleRow('even', 'c-1', weekRange(2, 20, 2), { day_of_week: 3 }),
      scheduleRow('gap', 'c-1', [1, 2, 3, 7, 9, 10], { day_of_week: 4 }),
      scheduleRow('once', 'c-1', [8], { day_of_week: 5, period_start: 3, period_end: 3 }),
    ],
  );
  const when = (id: string): string => cardOf(model, id).detailLines.join('');
  assert.equal(when('all'), '1-20周 第 1–2 节');
  assert.equal(when('odd'), '1-19周(单) 第 1–2 节');
  assert.equal(when('even'), '2-20周(双) 第 1–2 节');
  assert.equal(when('gap'), '1-3,7,9-10周 第 1–2 节');
  assert.equal(when('once'), '8周 第 3 节');
  assert.deepEqual(model.unscheduled, []);
  assertLayout(model);
});

test('整学期课表：周次超出学期的部分不写，整条超出时课程列入未排时间', () => {
  const model = build(
    [courseRow('c-1', '跨学期课'), courseRow('c-2', '学期外的课')],
    [scheduleRow('part', 'c-1', weekRange(15, 25)), scheduleRow('out', 'c-2', [25, 26], { day_of_week: 7, period_end: 9 })],
  );
  assert.deepEqual(model.cards.map((card) => card.scheduleId), ['part']);
  assert.equal(cardOf(model, 'part').detailLines[0], '15-20周 第 1–2 节');
  assert.equal(model.columns.length, 5, '不画的排课不撑开周末列');
  assert.equal(model.rows.length, 6, '不画的排课不增加节次行');
  assert.equal(model.unscheduled.join(''), '未排时间：学期外的课');
});

test('整学期课表：同一格多门课上下叠放，行高随之增加，按首周排序', () => {
  const courses = ['甲', '乙', '丙', '丁'].map((name, index) =>
    courseRow(`c-${index}`, name, { teacher: '张老师', location: '教三-201' }),
  );
  const schedules = [
    scheduleRow('s-3', 'c-3', [16]),
    scheduleRow('s-1', 'c-1', [5, 6]),
    scheduleRow('s-0', 'c-0', [1, 2]),
    scheduleRow('s-2', 'c-2', [9, 10]),
  ];
  const model = build(courses, schedules);
  assertLayout(model);
  assert.equal(model.cards.length, 4);
  assert.deepEqual([...model.cards].sort((a, b) => a.y - b.y).map((card) => card.scheduleId), ['s-0', 's-1', 's-2', 's-3']);
  assert.ok((model.rows[0]?.height ?? 0) > (model.rows[2]?.height ?? 0), '只有重叠的节次变高');
  assert.deepEqual(build(courses, [...schedules].reverse()).cards, model.cards, '与读取顺序无关');
});

test('整学期课表：部分重叠、首尾相接与不同星期混排都不重叠', () => {
  const courses = Array.from({ length: 8 }, (_, index) => courseRow(`c-${index}`, `课程${index}`, { teacher: '李老师' }));
  const spans: Array<[number, number, number]> = [
    [1, 1, 4], [1, 2, 3], [1, 4, 5], [1, 6, 6], [2, 1, 2], [2, 3, 4], [2, 3, 3], [3, 1, 6],
  ];
  const model = build(
    courses,
    spans.map(([day, from, to], index) =>
      scheduleRow(`s-${index}`, `c-${index}`, ALL_WEEKS, { day_of_week: day, period_start: from, period_end: to }),
    ),
  );
  assert.equal(model.cards.length, 8);
  assertLayout(model);
  // 没有重叠的课对齐自己的节次
  for (const [id, period] of [['s-3', 6], ['s-4', 1], ['s-7', 1]] as const) {
    assert.equal(cardOf(model, id).y, (model.rows[period - 1]?.y ?? 0) + 4, id);
  }
  const lastRow = model.rows.at(-1)!;
  const whole = cardOf(model, 's-7');
  assert.equal(whole.y + whole.height, lastRow.y + lastRow.height - 4, '占满全部节次');
});

test('整学期课表：长课名最多两行，绘制时截断并带省略号', async () => {
  const name = '马克思主义基本原理概论与当代中国社会发展专题研讨课程（双语教学实验班）';
  const model = build([courseRow('c-1', name, { location: '第三教学楼东侧附属实验中心五层阶梯教室' })], [scheduleRow('s-1', 'c-1', ALL_WEEKS)]);
  const card = cardOf(model, 's-1');
  assert.equal(card.nameLines.length, 2);
  assert.equal(card.nameLines.join(''), name);
  assertLayout(model);
  const canvas = fakeCanvas();
  await renderSemesterPng(model, { canvasFactory: canvas.factory });
  const inside = canvas.drawn.filter((item) => item.x > card.x && item.x < card.x + card.width && item.y > card.y);
  assert.ok(inside.some((item) => item.text.endsWith('…')));
  for (const item of inside) assert.ok(item.x + item.text.length * 12 <= card.x + card.width, item.text);
});

test('折行：空串没有行，单字超宽也单独成行，拼回原文', () => {
  assert.deepEqual(wrapText('', 12, 100, 2), []);
  assert.deepEqual(wrapText('甲乙丙', 12, 5, 9), ['甲', '乙', '丙']);
  assert.deepEqual(wrapText('甲乙丙', 12, 5, 2), ['甲', '乙丙']);
  assert.deepEqual(wrapText('甲😀乙', 12, 12, 3), ['甲', '😀', '乙'], '不拆开代理对');
});

test('整学期课表：周末有课才加列，列宽铺满表格', () => {
  const course = [courseRow('c-1', '体育')];
  const labels = (day: number): string[] =>
    build(course, [scheduleRow('s', 'c-1', ALL_WEEKS, { day_of_week: day })]).columns.map((column) => column.label);
  assert.deepEqual(labels(5), ['周一', '周二', '周三', '周四', '周五']);
  assert.deepEqual(labels(6), ['周一', '周二', '周三', '周四', '周五', '周六']);
  assert.deepEqual(labels(7), ['周一', '周二', '周三', '周四', '周五', '周六', '周日']);
  const model = build(course, [scheduleRow('s', 'c-1', ALL_WEEKS, { day_of_week: 7 })]);
  const sunday = model.columns[6]!;
  assert.ok(Math.abs(sunday.x + sunday.width - (model.width - 36)) < 0.01);
  const card = cardOf(model, 's');
  assert.ok(card.x >= sunday.x && card.x + card.width <= sunday.x + sunday.width);
});

test('整学期课表：没有排课的课程列在表格下方，全部课程计入副标题', () => {
  const model = build([courseRow('c-1', '高等数学'), courseRow('c-2', '毕业设计'), courseRow('c-3', '社会实践')], [scheduleRow('s', 'c-1', [1])]);
  assert.deepEqual(model.unscheduled, ['未排时间：毕业设计、社会实践']);
  assert.equal(model.empty, false);
  assert.match(model.subtitle, /2026-09-07 开学 · 共 20 周 · 课程 3/);
  const without = build([courseRow('c-1', '高等数学')], [scheduleRow('s', 'c-1', [1])]);
  assert.ok(model.height > without.height, '给未排时间留出高度');
});

test('整学期课表：未排时间最多三行', () => {
  const courses = Array.from({ length: 60 }, (_, index) => courseRow(`c-${index}`, `没有排课的课程第${index}门`));
  const model = build(courses, []);
  assert.equal(model.unscheduled.length, 3);
  assert.equal(model.empty, true);
});

test('整学期课表：空学期画空态，没有节次也能出图', async () => {
  for (const slots of [SLOTS, []]) {
    const model = build([], [], { slots });
    assert.equal(model.empty, true);
    assert.equal(model.rows.length, slots.length);
    assert.ok(model.gridHeight > 0);
    const canvas = fakeCanvas();
    await renderSemesterPng(model, { canvasFactory: canvas.factory });
    assert.ok(canvas.drawn.some((item) => item.text === exportImageCopy.semester.empty));
  }
});

test('整学期课表：不含停课、调课与放假，页脚写明', () => {
  const courses = [courseRow('c-1', '高等数学')];
  const schedules = [scheduleRow('s-1', 'c-1', ALL_WEEKS)];
  const events: EventRow[] = [
    eventRow('cancel', 'reschedule', { ref_schedule_id: 's-1', on_date: '2026-09-14', action: 'cancel' }),
    eventRow('move', 'reschedule', {
      ref_schedule_id: 's-1', on_date: '2026-09-21', action: 'move', new_date: '2026-09-26',
      new_period_start: 5, new_period_end: 6, new_room: '临时教室',
    }),
    eventRow('holiday', 'holiday', { on_date: '2026-10-12' }),
  ];
  assert.deepEqual(build(courses, schedules, { events }), build(courses, schedules));
  assert.equal(build(courses, schedules).footer, exportImageCopy.semester.footer);
  assert.match(exportImageCopy.semester.footer, /不含单次调课、停课与放假/);
});

test('整学期课表：排课地点优先于课程地点，自定义时间写钟点，空地点不占行', () => {
  const model = build(
    [courseRow('c-1', '高等数学', { teacher: '张老师', location: '教三-201' }), courseRow('c-2', '自习')],
    [
      scheduleRow('own', 'c-1', ALL_WEEKS, { room: '理科楼-105' }),
      scheduleRow('course', 'c-1', ALL_WEEKS, { day_of_week: 2 }),
      scheduleRow('clock', 'c-2', ALL_WEEKS, { day_of_week: 3, start_time: '18:30', end_time: '20:05' }),
    ],
  );
  assert.deepEqual(cardOf(model, 'own').detailLines, ['1-20周 第 1–2 节', '理科楼-105', '张老师']);
  assert.deepEqual(cardOf(model, 'course').detailLines, ['1-20周 第 1–2 节', '教三-201', '张老师']);
  assert.deepEqual(cardOf(model, 'clock').detailLines, ['1-20周 18:30–20:05']);
});

test('整学期课表：节次表缺行时按排课补行，钟点留空', () => {
  const model = build([courseRow('c-1', '晚课')], [scheduleRow('s', 'c-1', ALL_WEEKS, { period_start: 7, period_end: 8 })]);
  assert.deepEqual(model.rows.map((row) => row.periodNo), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(model.rows[0]?.time, '08:00–08:45');
  assert.equal(model.rows[7]?.time, '');
  assertLayout(model);
});

test('整学期课表：坏色值退回主题主色', () => {
  const model = build([courseRow('c-1', '甲', { color: 'red' })], [scheduleRow('s', 'c-1', [1])]);
  assert.equal(cardOf(model, 's').color, resolveTokens(PRESET, 'light').primary);
});

const LONG_WEEKS = weekRange(1, 30).filter((week) => week % 3 !== 0);

test(
  '整学期课表：周次很碎时仍能看到完整周次与节次',
  () => {
    const model = build(
      [courseRow('c-1', '周末课')],
      [scheduleRow('s', 'c-1', LONG_WEEKS, { day_of_week: 7, period_start: 10, period_end: 12 })],
      { semester: semesterRow({ total_weeks: 30 }) },
    );
    const card = cardOf(model, 's');
    // 与实现同口径估宽：中文一个字宽，其余 0.58
    const width = (line: string): number => [...line].reduce((sum, char) => sum + (char.codePointAt(0)! >= 0x2e80 ? 1 : 0.58), 0) * 11;
    for (const line of card.detailLines) assert.ok(width(line) <= card.width - 18, `放不下：${line}`);
  },
);

test('整学期课表出图：2 倍像素、标题与课程都画出，可装进单页 PDF', async () => {
  const model = build([courseRow('c-1', '高等数学')], [scheduleRow('s', 'c-1', ALL_WEEKS)]);
  const canvas = fakeCanvas();
  const png = await renderSemesterPng(model, { canvasFactory: canvas.factory });
  assert.deepEqual(canvas.size(), [model.width * 2, model.height * 2]);
  assert.ok(Number.isInteger(model.pixelHeight));
  const texts = canvas.drawn.map((item) => item.text);
  for (const text of ['2026-2027 第一学期', '高等数学', '1-20周 第 1–2 节', '周五', '08:00–08:45']) {
    assert.ok(texts.includes(text), `没有画出 ${text}`);
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  assert.deepEqual([view.getUint32(16), view.getUint32(20)], [model.pixelWidth, model.pixelHeight]);
  assert.equal(inflateSync(png.subarray(41, 41 + view.getUint32(33))).length, model.pixelHeight * (1 + model.pixelWidth * 3));

  const pdf = Buffer.from(buildPdfFromPng(png, { width: model.pixelWidth, height: model.pixelHeight })).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.equal(pdf.match(/\/Type\s*\/Page\b/g)?.length, 1);
});

test('整学期课表：Canvas 不可用时给出可读原因', async () => {
  await assert.rejects(renderSemesterPng(build([], []), { canvasFactory: () => null }), /Canvas/);
});

test('整学期课表文件名与同一天的周课表不同', () => {
  const stamp = Date.parse('2026-10-21T12:00:00Z');
  assert.equal(timetableFileName('2026 秋', 'png', stamp, 'semester'), 'DawnTick-2026 秋-整学期-2026-10-21.png');
  assert.equal(timetableFileName(null, 'pdf', stamp, 'semester'), 'DawnTick-课表-整学期-2026-10-21.pdf');
  assert.equal(timetableFileName('2026 秋', 'png', stamp), 'DawnTick-2026 秋-2026-10-21.png');
});
