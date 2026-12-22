import type { TimeSlotRow } from '@dawn-tick/core';

export type PeriodSlot = Pick<TimeSlotRow, 'period_no' | 'start_time' | 'end_time'>;

export interface PeriodClock {
  startTime: string;
  endTime: string;
}

/** 起止节次对应的钟点；任一节没有作息时间时返回 null。 */
export function periodClockOf(slots: readonly PeriodSlot[], periodStart: number, periodEnd: number): PeriodClock | null {
  const start = slots.find((slot) => slot.period_no === periodStart);
  const end = slots.find((slot) => slot.period_no === periodEnd);
  if (start === undefined || end === undefined) return null;
  return { startTime: start.start_time, endTime: end.end_time };
}
