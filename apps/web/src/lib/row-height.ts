/** 课表行高的换算：按卡片实际内容量一次，直接算出目标行高，不做逐帧微调。 */

export const ROW_HEIGHT_MIN = 56;
export const ROW_HEIGHT_MAX = 96;
/** 卡片高度 = 节次数 × 行高 − 4（上下各留 2px），折算时补回来。 */
const CARD_INSET = 4;
/** 收回行高要留的余量：临界点上不会来回加减。 */
const SHRINK_MARGIN = 8;
/** 行高按 4px 取整，减少无意义的重排。 */
const STEP = 4;

export interface CardMeasurement {
  /** 卡片占几节 */
  span: number;
  /** 卡片内容高度（scrollHeight） */
  contentHeight: number;
}

export interface RowHeightLimits {
  min: number;
  max: number;
}

const DEFAULT_LIMITS: RowHeightLimits = { min: ROW_HEIGHT_MIN, max: ROW_HEIGHT_MAX };

const roundUp = (value: number): number => Math.ceil(value / STEP) * STEP;

/**
 * 行高范围随字号放大：下限要放得下节次轴的三行字；
 * 上限按倍数的平方，因为窄列里字变大后每行更高、行数也更多。
 */
export function rowHeightLimits(fontScale: number): RowHeightLimits {
  return { min: roundUp(ROW_HEIGHT_MIN * fontScale), max: roundUp(ROW_HEIGHT_MAX * fontScale * fontScale) };
}

export const clampRowHeight = (value: number, { min, max }: RowHeightLimits): number =>
  Math.min(max, Math.max(min, value));

/** 内容需要的行高；没有任何可量内容时返回 null。 */
export function rowHeightFor(cards: readonly CardMeasurement[], limits: RowHeightLimits = DEFAULT_LIMITS): number | null {
  let needed = 0;
  for (const card of cards) {
    if (!Number.isFinite(card.span) || card.span < 1) continue;
    if (!Number.isFinite(card.contentHeight) || card.contentHeight <= 0) continue;
    needed = Math.max(needed, (card.contentHeight + CARD_INSET) / card.span);
  }
  return needed <= 0 ? null : clampRowHeight(roundUp(needed), limits);
}

/** 下一档行高：内容挤不下立即加高，收回要超过余量才生效。换字号后先收进新范围。 */
export function nextRowHeight(
  current: number,
  cards: readonly CardMeasurement[],
  limits: RowHeightLimits = DEFAULT_LIMITS,
): number {
  const base = clampRowHeight(current, limits);
  const target = rowHeightFor(cards, limits);
  if (target === null) return base;
  if (target > base) return target;
  if (target <= base - SHRINK_MARGIN) return target;
  return base;
}
