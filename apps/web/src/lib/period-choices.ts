import { periodCopy } from '../copy/period-select.ts';
import type { PeriodSlot } from './period-clock.ts';

/** 起止节次在表单里的原文。 */
export interface PeriodRange {
  start: string;
  end: string;
}

/** 可选的节次；当前值不在节次表里时补上，免得显示成空白。 */
export function periodChoices(slots: readonly PeriodSlot[], current: string): number[] {
  const periods = slots.map((slot) => slot.period_no);
  const value = Number(current);
  if (Number.isInteger(value) && value >= 1 && !periods.includes(value)) periods.push(value);
  return periods.sort((left, right) => left - right);
}

/** 选项写整节的起止时间；选中后只写这一端的时间。没有作息时间的只写节次。 */
export function formatPeriodOption(period: number, slots: readonly PeriodSlot[], edge?: 'start' | 'end'): string {
  const slot = slots.find((item) => item.period_no === period);
  if (slot === undefined) return periodCopy.period(period);
  const time =
    edge === 'start' ? slot.start_time : edge === 'end' ? slot.end_time : `${slot.start_time}–${slot.end_time}`;
  return periodCopy.periodWithTime(period, time);
}

/** 改起始节时保持节数不变，超出最后一节就截到最后一节；结束节选到起始节之前时，起始节跟着提前。 */
export function periodRangePatch(
  range: PeriodRange,
  edge: 'start' | 'end',
  next: string,
  slots: readonly PeriodSlot[],
): PeriodRange {
  // 留空或不是数字的一端按 NaN 算，视为只有一节
  const start = Number.parseInt(range.start, 10);
  const end = Number.parseInt(range.end, 10);
  const value = Number(next);
  if (edge === 'end') return { start: value >= start ? range.start : next, end: next };
  const span = Number.isNaN(end - start) ? 0 : Math.max(0, end - start);
  const last = Math.max(value, ...slots.map((slot) => slot.period_no));
  return { start: next, end: String(Math.min(value + span, last)) };
}
