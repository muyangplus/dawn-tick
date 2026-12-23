/**
 * 法定放假表：全国统一的放假与调休上班日。
 *
 * 数据来自预设快照的 `sources.holidays`（预设仓库 `presets/holidays/<年份>.json`），
 * 随预设在线更新；各校校历与地方安排由用户在课表里「设为假日/非假日」。
 */
import { effectiveHolidays } from './config/index.ts';
import type { HolidayYear } from './config/validate.ts';
import { addDays } from './time.ts';

interface HolidayLookup {
  source: readonly HolidayYear[];
  holidays: ReadonlyMap<string, string>;
  workdays: ReadonlyMap<string, string>;
}

let cached: HolidayLookup | undefined;

/** 展开成按日期查的表；预设覆盖换了才重建。跨年的日期以后一年的通知为准。 */
function lookup(): HolidayLookup {
  const source = effectiveHolidays();
  if (cached?.source === source) return cached;
  const holidays = new Map<string, string>();
  const workdays = new Map<string, string>();
  for (const year of source) {
    for (const { name, from, to } of year.holidays) {
      for (let date = from; date <= to; date = addDays(date, 1)) {
        holidays.set(date, name);
        workdays.delete(date);
      }
    }
    for (const { date, name } of year.workdays) {
      workdays.set(date, name);
      holidays.delete(date);
    }
  }
  cached = { source, holidays, workdays };
  return cached;
}

/** 放假表里的节日名；不是放假返回 null。 */
export function builtinHolidayName(date: string): string | null {
  return lookup().holidays.get(date) ?? null;
}

/** 调休上班说明；不是调休上班返回 null。 */
export function builtinWorkdayName(date: string): string | null {
  return lookup().workdays.get(date) ?? null;
}

export function builtinHolidays(): string[] {
  return [...lookup().holidays.keys()].sort();
}

export function builtinWorkdays(): string[] {
  return [...lookup().workdays.keys()].sort();
}
