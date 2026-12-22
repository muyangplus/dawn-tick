import { WEEKDAY_LABELS, describeWeeks, maskToWeeks, type SemesterSnapshot, type ThemePreset } from '@dawn-tick/core';
import { courseTextOn, courseTint, resolveTokens, type ColorTokens } from '../design/tokens.ts';
import { mix } from '../design/contrast.ts';
import { exportImageCopy } from '../copy/export-image.ts';
import { rect, renderPng, safeColor, text, type TimetableCanvasFactory } from './canvas-draw.ts';

/**
 * 整学期课表图片：星期 × 节次的一页总表，每条排课写明周次、节次与地点。
 *
 * - 只画排课本身，不含单次的调课、停课与放假；
 * - 同一天节次有重叠的排课上下叠放，行高随内容增加，所以卡片高度不严格对应节次；
 * - 模型不依赖画布与当前时间，折行按字宽估算，绘制时再按实际宽度截断。
 */

export const SEMESTER_IMAGE_WIDTH = 1400;
export const SEMESTER_IMAGE_SCALE = 2;
const PADDING = 36;
const AXIS_WIDTH = 72;
const TABLE_TOP = PADDING + 80;
const HEADER_HEIGHT = 36;
const MIN_ROW_HEIGHT = 46;
const EMPTY_GRID_HEIGHT = 300;
const CARD_GAP = 4;
const CARD_PADDING_X = 12;
const CARD_PADDING_Y = 7;
const NAME_SIZE = 13;
const DETAIL_SIZE = 11;
const NAME_LINE = 18;
const DETAIL_LINE = 15;
const NOTE_SIZE = 12;
const NOTE_LINE = 18;

export interface SemesterImageCard {
  scheduleId: string;
  nameLines: string[];
  /** 周次与节次、地点、教师 */
  detailLines: string[];
  color: string;
  tint: string;
  textColor: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SemesterImageModel {
  width: number;
  height: number;
  scale: number;
  pixelWidth: number;
  pixelHeight: number;
  semesterName: string;
  subtitle: string;
  footer: string;
  empty: boolean;
  columns: { label: string; x: number; width: number }[];
  rows: { periodNo: number; time: string; y: number; height: number }[];
  cards: SemesterImageCard[];
  /** 没有排课时间的课程，列在表格下方 */
  unscheduled: string[];
  gridHeight: number;
  tokens: ColorTokens;
}

/** 估算字宽：中文与全角按一个字宽，其余按 0.58。 */
function estimateWidth(value: string, size: number): number {
  let units = 0;
  for (const char of value) units += (char.codePointAt(0) as number) >= 0x2e80 ? 1 : 0.58;
  return units * size;
}

/** 按估算宽度折行；超过行数时最后一行带上剩余全部文字，由绘制截断。 */
export function wrapText(value: string, size: number, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const char of value) {
    if (current !== '' && lines.length < maxLines - 1 && estimateWidth(current + char, size) > maxWidth) {
      lines.push(current);
      current = char;
    } else {
      current += char;
    }
  }
  if (current !== '') lines.push(current);
  return lines;
}

/** 周次与节次：一行放得下就写一行，否则节次单独一行，周次只在逗号处换行。 */
function whenLines(weeks: string, when: string, maxWidth: number): string[] {
  const single = exportImageCopy.semester.when(weeks, when);
  if (estimateWidth(single, DETAIL_SIZE) <= maxWidth) return [single];
  const lines: string[] = [];
  let current = '';
  for (const part of weeks.split(/(?<=,)/)) {
    if (current !== '' && estimateWidth(current + part, DETAIL_SIZE) > maxWidth) {
      lines.push(current);
      current = part;
    } else {
      current += part;
    }
  }
  return [...lines, current, when];
}

interface Entry {
  periodStart: number;
  periodEnd: number;
  firstWeek: number;
  nameLines: string[];
  detailLines: string[];
  color: string;
  scheduleId: string;
  minHeight: number;
}

/** 节次首尾相接地重叠的排课归为一组，组内上下叠放。 */
function clustersOf(entries: readonly Entry[]): Entry[][] {
  const sorted = [...entries].sort(
    (left, right) =>
      left.periodStart - right.periodStart ||
      left.periodEnd - right.periodEnd ||
      left.firstWeek - right.firstWeek ||
      left.scheduleId.localeCompare(right.scheduleId),
  );
  const clusters: Entry[][] = [];
  let end = 0;
  for (const entry of sorted) {
    const current = clusters[clusters.length - 1];
    if (current === undefined || entry.periodStart > end) {
      clusters.push([entry]);
      end = entry.periodEnd;
    } else {
      current.push(entry);
      end = Math.max(end, entry.periodEnd);
    }
  }
  return clusters;
}

export function buildSemesterImageModel(snapshot: SemesterSnapshot, preset: ThemePreset): SemesterImageModel {
  const { semester } = snapshot;
  const tokens = resolveTokens(preset, 'light');
  const courses = new Map(snapshot.courses.map((course) => [course.id, course]));
  const schedules = snapshot.schedules.filter(
    (row) => courses.has(row.course_id) && maskToWeeks(row.weeks_mask, semester.total_weeks).length > 0,
  );
  const lastDay = schedules.reduce((day, row) => Math.max(day, row.day_of_week), 5);
  const columnWidth = (SEMESTER_IMAGE_WIDTH - PADDING * 2 - AXIS_WIDTH) / lastDay;
  const textWidth = columnWidth - CARD_GAP * 2 - CARD_PADDING_X - 8;

  const slotOf = new Map(snapshot.slots.map((slot) => [slot.period_no, slot]));
  const periodCount = Math.max(0, ...slotOf.keys(), ...schedules.map((row) => row.period_end));
  const heights = Array.from({ length: periodCount }, () => MIN_ROW_HEIGHT);

  const days = Array.from({ length: lastDay }, (_, index) =>
    clustersOf(
      schedules
        .filter((row) => row.day_of_week === index + 1)
        .map((row): Entry => {
          const course = courses.get(row.course_id);
          const custom = typeof row.start_time === 'string' && typeof row.end_time === 'string';
          const when = custom
            ? `${row.start_time}–${row.end_time}`
            : exportImageCopy.semester.periods(row.period_start, row.period_end);
          const nameLines = wrapText(course?.name ?? '', NAME_SIZE, textWidth, 2);
          const room = row.room ?? course?.location ?? '';
          const teacher = course?.teacher ?? '';
          const detailLines = [
            ...whenLines(describeWeeks(row.weeks_mask, semester.total_weeks), when, textWidth),
            ...[room, teacher].filter((line) => line !== ''),
          ];
          return {
            scheduleId: row.id,
            periodStart: row.period_start,
            periodEnd: row.period_end,
            firstWeek: maskToWeeks(row.weeks_mask, semester.total_weeks)[0] ?? 0,
            nameLines,
            detailLines,
            color: safeColor(course?.color ?? '', tokens.primary),
            minHeight: CARD_PADDING_Y * 2 + nameLines.length * NAME_LINE + detailLines.length * DETAIL_LINE,
          };
        }),
    ),
  );

  const spanOf = (cluster: readonly Entry[]): { from: number; to: number } => ({
    from: Math.min(...cluster.map((entry) => entry.periodStart)) - 1,
    to: Math.max(...cluster.map((entry) => entry.periodEnd)),
  });
  // 行高只增不减：逐组补足后，前面已满足的组不会再变矮
  for (const cluster of days.flat()) {
    const { from, to } = spanOf(cluster);
    const needed = cluster.reduce((sum, entry) => sum + entry.minHeight + CARD_GAP, CARD_GAP);
    const missing = needed - heights.slice(from, to).reduce((sum, height) => sum + height, 0);
    if (missing <= 0) continue;
    const share = Math.ceil(missing / (to - from));
    for (let index = from; index < to; index += 1) heights[index] = (heights[index] as number) + share;
  }

  const gridTop = TABLE_TOP + HEADER_HEIGHT;
  let cursor = gridTop;
  const rows = heights.map((height, index) => {
    const slot = slotOf.get(index + 1);
    const row = {
      periodNo: index + 1,
      time: slot === undefined ? '' : `${slot.start_time}–${slot.end_time}`,
      y: cursor,
      height,
    };
    cursor += height;
    return row;
  });
  const gridHeight = periodCount === 0 ? EMPTY_GRID_HEIGHT : cursor - gridTop;

  const cards = days.flatMap((clusters, day) =>
    clusters.flatMap((cluster) => {
      const { from, to } = spanOf(cluster);
      const total = heights.slice(from, to).reduce((sum, height) => sum + height, 0);
      const used = cluster.reduce((sum, entry) => sum + entry.minHeight + CARD_GAP, CARD_GAP);
      const extra = (total - used) / cluster.length;
      let y = (rows[from]?.y ?? gridTop) + CARD_GAP;
      return cluster.map((entry): SemesterImageCard => {
        const tint = courseTint(tokens.surface, entry.color, 0.18);
        const card: SemesterImageCard = {
          scheduleId: entry.scheduleId,
          nameLines: entry.nameLines,
          detailLines: entry.detailLines,
          color: entry.color,
          tint,
          textColor: courseTextOn(tint),
          x: PADDING + AXIS_WIDTH + day * columnWidth + CARD_GAP,
          y,
          width: columnWidth - CARD_GAP * 2,
          height: entry.minHeight + extra,
        };
        y += card.height + CARD_GAP;
        return card;
      });
    }),
  );

  const scheduled = new Set(schedules.map((row) => row.course_id));
  const loose = snapshot.courses.filter((course) => !scheduled.has(course.id)).map((course) => course.name);
  const unscheduled =
    loose.length === 0
      ? []
      : wrapText(exportImageCopy.semester.unscheduled(loose), NOTE_SIZE, SEMESTER_IMAGE_WIDTH - PADDING * 2, 3);
  const height = gridTop + gridHeight + 16 + unscheduled.length * NOTE_LINE + 24 + PADDING;

  return {
    width: SEMESTER_IMAGE_WIDTH,
    height,
    scale: SEMESTER_IMAGE_SCALE,
    pixelWidth: SEMESTER_IMAGE_WIDTH * SEMESTER_IMAGE_SCALE,
    pixelHeight: height * SEMESTER_IMAGE_SCALE,
    semesterName: semester.name,
    subtitle: exportImageCopy.semester.subtitle(semester.start_date, semester.total_weeks, courses.size),
    footer: exportImageCopy.semester.footer,
    empty: cards.length === 0,
    columns: Array.from({ length: lastDay }, (_, index) => ({
      label: WEEKDAY_LABELS[index] ?? '',
      x: PADDING + AXIS_WIDTH + index * columnWidth,
      width: columnWidth,
    })),
    rows,
    cards,
    unscheduled,
    gridHeight,
    tokens,
  };
}

function drawSemester(ctx: CanvasRenderingContext2D, model: SemesterImageModel): void {
  const { tokens } = model;
  const left = PADDING;
  const right = model.width - PADDING;
  const gridTop = TABLE_TOP + HEADER_HEIGHT;
  const gridBottom = gridTop + model.gridHeight;
  ctx.textBaseline = 'middle';
  rect(ctx, tokens.bg, 0, 0, model.width, model.height);
  rect(ctx, tokens.primary, left, PADDING + 2, 6, 36);
  text(ctx, model.semesterName, left + 18, PADDING + 22, 28, tokens.text, 'left', true, right - left - 24);
  text(ctx, model.subtitle, left + 18, PADDING + 54, 14, tokens.muted);

  rect(ctx, tokens.surface, left, TABLE_TOP, right - left, HEADER_HEIGHT + model.gridHeight);
  rect(ctx, tokens.surfaceMuted, left, TABLE_TOP, AXIS_WIDTH, HEADER_HEIGHT + model.gridHeight);
  text(ctx, exportImageCopy.axisHeader, left + AXIS_WIDTH / 2, TABLE_TOP + HEADER_HEIGHT / 2, 12, tokens.muted, 'center');
  for (const column of model.columns) {
    text(ctx, column.label, column.x + column.width / 2, TABLE_TOP + HEADER_HEIGHT / 2, 13, tokens.text, 'center', true);
  }

  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const x of [left, ...model.columns.map((column) => column.x), right]) {
    ctx.moveTo(x, TABLE_TOP);
    ctx.lineTo(x, gridBottom);
  }
  for (const y of [TABLE_TOP, gridTop, ...model.rows.map((row) => row.y), gridBottom]) {
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
  }
  ctx.stroke();

  for (const row of model.rows) {
    const middle = row.y + row.height / 2;
    text(ctx, String(row.periodNo), left + AXIS_WIDTH / 2, row.time === '' ? middle : middle - 9, 13, tokens.text, 'center', true);
    if (row.time !== '') text(ctx, row.time, left + AXIS_WIDTH / 2, middle + 10, 9, tokens.muted, 'center');
  }

  for (const card of model.cards) {
    rect(ctx, card.tint, card.x, card.y, card.width, card.height);
    rect(ctx, card.color, card.x, card.y, 5, card.height);
    const maxWidth = card.width - CARD_PADDING_X - 6;
    let y = card.y + CARD_PADDING_Y;
    for (const line of card.nameLines) {
      text(ctx, line, card.x + CARD_PADDING_X, y + NAME_LINE / 2, NAME_SIZE, card.textColor, 'left', true, maxWidth);
      y += NAME_LINE;
    }
    const detailColor = mix(card.textColor, card.tint, 0.15);
    for (const line of card.detailLines) {
      text(ctx, line, card.x + CARD_PADDING_X, y + DETAIL_LINE / 2, DETAIL_SIZE, detailColor, 'left', false, maxWidth);
      y += DETAIL_LINE;
    }
  }

  if (model.empty) {
    text(ctx, exportImageCopy.semester.empty, (left + AXIS_WIDTH + right) / 2, gridTop + model.gridHeight / 2, 18, tokens.muted, 'center');
  }
  let noteY = gridBottom + 16;
  for (const line of model.unscheduled) {
    text(ctx, line, left, noteY + NOTE_LINE / 2, NOTE_SIZE, tokens.text, 'left', false, right - left);
    noteY += NOTE_LINE;
  }
  text(ctx, model.footer, left, noteY + 14, 11, tokens.muted);
}

export async function renderSemesterPng(
  model: SemesterImageModel,
  options: { canvasFactory?: TimetableCanvasFactory } = {},
): Promise<Uint8Array> {
  return renderPng(model, (ctx) => drawSemester(ctx, model), options.canvasFactory);
}
