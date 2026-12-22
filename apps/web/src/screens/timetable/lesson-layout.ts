import type { LessonCell } from '../../data.ts';
import { minuteOf, minuteToY, type GridMetrics, type GridSlot } from '../../lib/grid-metrics.ts';

/** 卡片在一列里的纵向位置（像素）。 */
export interface LessonBox {
  top: number;
  height: number;
  /** 按自定义时间定位 */
  custom: boolean;
}

export interface GridFrame {
  slots: readonly GridSlot[];
  metrics: GridMetrics;
  rowHeight: number;
  gridHeight: number;
}

/** 自定义时间的条目按真实分钟定位（含头部补白），其余按节次占整格；上下各留 2px 间隙。 */
export function lessonBox(
  lesson: Pick<LessonCell, 'periodStart' | 'periodEnd' | 'customStart' | 'customEnd'>,
  frame: GridFrame,
): LessonBox {
  const { slots, metrics, rowHeight, gridHeight } = frame;
  const startMinute = minuteOf(lesson.customStart);
  const endMinute = minuteOf(lesson.customEnd);
  const custom = startMinute !== null && endMinute !== null;
  const customTop = custom ? minuteToY(startMinute, slots, rowHeight, metrics) : 0;
  const customBottom = custom ? minuteToY(endMinute, slots, rowHeight, metrics) : 0;
  const rawTop = custom ? customTop + 2 : metrics.padTop + (lesson.periodStart - 1) * rowHeight + 2;
  const rawHeight = custom
    ? Math.max(24, customBottom - customTop - 4)
    : (lesson.periodEnd - lesson.periodStart + 1) * rowHeight - 4;
  // 补白已按分钟展开，这里只兜底：极端值仍保证卡片落在网格内可见
  const height = Math.min(rawHeight, gridHeight);
  return { top: Math.max(0, Math.min(rawTop, gridHeight - height)), height, custom };
}

/** 卡片在重叠组里的第几栏、这一组共几栏。 */
export interface Lane {
  lane: number;
  lanes: number;
}

/**
 * 时间重叠的卡片并排：互相连着重叠的算一组，组内每张放进第一个空出来的栏，整组等分列宽。
 * 返回值与入参一一对应；不重叠的卡片独占整列。
 */
export function overlapLanes(boxes: ReadonlyArray<Pick<LessonBox, 'top' | 'height'>>): Lane[] {
  const out: Lane[] = boxes.map(() => ({ lane: 0, lanes: 1 }));
  const order = boxes.map((_, index) => index).sort((left, right) => boxes[left]!.top - boxes[right]!.top || left - right);
  let group: number[] = [];
  /** 组内各栏最后一张卡片的下边 */
  let laneBottoms: number[] = [];
  const closeGroup = (): void => {
    for (const index of group) out[index]!.lanes = laneBottoms.length;
    group = [];
    laneBottoms = [];
  };
  for (const index of order) {
    const { top, height } = boxes[index]!;
    if (laneBottoms.every((bottom) => bottom <= top)) closeGroup();
    const free = laneBottoms.findIndex((bottom) => bottom <= top);
    const lane = free === -1 ? laneBottoms.length : free;
    laneBottoms[lane] = top + height;
    out[index]!.lane = lane;
    group.push(index);
  }
  closeGroup();
  return out;
}

/** 横向滑动翻页的最小距离（像素） */
const SWIPE_MIN = 60;

export interface TouchPoint {
  x: number;
  y: number;
}

/** 滑动翻页方向：横向位移够大且大于纵向位移才算，上下滚动时的斜划不翻页。 */
export function swipeDirection(start: TouchPoint, end: TouchPoint): 'prev' | 'next' | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) <= Math.abs(dy)) return null;
  return dx > 0 ? 'prev' : 'next';
}
