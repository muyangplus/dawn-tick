import { DELETE_UNDOABLE, fail } from './common.ts';

/** 重复日程的删除：只跳过一次，或删除整条。 */
export const eventDeleteCopy = {
  skipButton: (date: string) => `只跳过 ${date}`,
  allButton: '删除全部',
  allDescription: (title: string) => DELETE_UNDOABLE(title, ['全部日期', '关联提醒']),
  skipping: '正在跳过…',
  skipWhat: '跳过这一次',
  skipFailed: (reason: string) => fail('跳过这一次', reason, '请重试'),
  skipped: (title: string, date: string) => `「${title}」已跳过 ${date}`,
} as const;
