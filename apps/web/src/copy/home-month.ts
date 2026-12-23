import { COUNT } from './common.ts';

/** 日程页 · 月历。 */
export const monthCopy = {
  open: '月历',
  regionLabel: '月历',
  title: (year: number, month: number) => `${year}年${month}月`,
  prevMonth: '上个月',
  nextMonth: '下个月',
  thisMonth: '本月',
  close: '收起月历',
  weekdays: ['一', '二', '三', '四', '五', '六', '日'],
  workday: '班',
  makeup: (weekday: string) => `补${weekday}`,
  more: (count: number) => `+${count}`,
  dayAria: (month: number, day: number, parts: readonly string[]) =>
    [`${month}月${day}日`, ...parts].join('，'),
  holidayAria: (name: string) => `放假 ${name}`,
  workdayAria: '调休上班',
  makeupAria: (weekday: string) => `按${weekday}的课表补课`,
  itemAria: { exam: '考试', homework: '作业', plan: '日程' },
  itemsAria: (kind: string, count: number) => `${kind} ${COUNT('plan', count)}`,
} as const;
