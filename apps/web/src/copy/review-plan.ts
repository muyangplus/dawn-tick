import { fail } from './common.ts';

/** 考前复习安排：生成、逐条修改与写入。 */
export const reviewPlanCopy = {
  openButton: '安排复习',
  dialogTitle: '安排复习',
  dialogDescription: (title: string, date: string) => `${title} · ${date}`,
  countLabel: '次数',
  minutesLabel: '每次分钟数',
  perDayLabel: '每天最多',
  preferLabel: '时段',
  prefer: { morning: '上午', afternoon: '下午', evening: '晚上' },
  generateButton: '重新生成',
  listTitle: (count: number) => `复习时段（${count}）`,
  empty: '考前没有空档，可手动添加',
  short: (made: number, wanted: number) => `空档只够 ${made} 次，少于所选的 ${wanted} 次`,
  dateAria: (index: number) => `第 ${index} 次日期`,
  startAria: (index: number) => `第 ${index} 次开始时间`,
  endAria: (index: number) => `第 ${index} 次结束时间`,
  removeAria: (index: number) => `删除第 ${index} 次`,
  problem: {
    incomplete: '日期或时间不完整',
    order: '结束时间应晚于开始时间',
    afterExam: '不在今天到考试前一天之间',
    overlap: '与已有安排重叠',
  },
  addButton: '加一次',
  cancelButton: '取消',
  writeButton: (count: number) => `写入 ${count} 条日程`,
  writing: '正在写入复习安排…',
  written: (count: number) => `已添加 ${count} 条复习日程`,
  writeFailed: (reason: string) => fail('写入复习安排', reason, '请重试'),
  eventTitle: (exam: string) => `复习：${exam}`,
} as const;
