import { fail } from './common.ts';

/** 考试临近时自动安排复习：提示条、确认弹窗与结果提示。 */
export const autoReviewCopy = {
  aria: '自动安排复习',
  one: (title: string, days: number, count: number) => `「${title}」还有 ${days} 天，已排好 ${count} 次复习`,
  many: (exams: number, count: number) => `${exams} 场考试临近，已排好 ${count} 次复习`,
  add: '加入日程',
  view: '查看',
  later: '稍后',
  dismiss: '不再提示',
  dialogTitle: '复习安排',
  dialogDescription: (count: number) => `共 ${count} 次`,
  examLine: (title: string, date: string) => `${title} · ${date}`,
  sessionLine: (date: string, start: string, end: string) => `${date} ${start}–${end}`,
  close: '关闭',
  adding: '正在写入复习安排…',
  added: (count: number) => `已安排 ${count} 次复习`,
  addFailed: (reason: string) => fail('写入复习安排', reason, '请重试'),
  dismissFailed: (reason: string) => fail('保存', reason, '请重试'),
  adjusted: (moved: number, removed: number) =>
    [moved > 0 ? `已调整 ${moved} 次复习` : '', removed > 0 ? `已删除 ${removed} 次复习` : ''].filter((part) => part !== '').join('，'),
  undo: '撤销',
  undone: '已撤销',
  undoFailed: (reason: string) => fail('撤销', reason, '请重试'),
} as const;
