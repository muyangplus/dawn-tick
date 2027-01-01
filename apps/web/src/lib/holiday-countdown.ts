import { addDays, builtinHolidayName, diffDays } from '@dawn-tick/core';

export interface HolidayCountdown {
  /** 今天正在放的假；不放假为 null */
  current: string | null;
  /** 下一段假期的名称与剩余天数，不含正在放的这一段 */
  next: { name: string; days: number } | null;
}

/**
 * 假期徽标的数据。相连且同名的放假日算一段，只倒数到每段的第一天。
 * 内置假期中间被设为非假日的那几天不拆段。
 */
export function holidayCountdown(labels: ReadonlyMap<string, string>, today: string): HolidayCountdown {
  const startsOn = (date: string, name: string): boolean => {
    for (let day = addDays(date, -1); ; day = addDays(day, -1)) {
      if (labels.get(day) === name) return false;
      if (builtinHolidayName(day) !== name) return true;
    }
  };
  let next: HolidayCountdown['next'] = null;
  let nextDate: string | null = null;
  for (const [date, name] of labels) {
    if (date <= today || (nextDate !== null && date >= nextDate) || !startsOn(date, name)) continue;
    nextDate = date;
    next = { name, days: diffDays(date, today) };
  }
  return { current: labels.get(today) ?? null, next };
}
