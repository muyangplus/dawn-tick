import { COUNT, retryThen } from './common.ts';

/** 课程详情里的「课前提醒」分区。 */
export const courseReminderCopy = {
  sectionTitle: '课前提醒',
  useGlobalLabel: '使用全局配置',
  customDescription: '本课程单独设置',
  presetButton: (minutes: number) => COUNT('minute', minutes),
  advancesAria: '课前提醒提前时间',
  advancesHint: (count: number, limit: number) =>
    count === 0 ? '至少选一个提前时间' : count >= limit ? `最多 ${limit} 次` : `可多选，已选 ${count} 次`,
  advanceLabel: '其他分钟数',
  addButton: '添加',
  skipHolidays: '放假当天不提醒',
  snooze: '允许贪睡 5 分钟',
  saveButton: '保存提醒',
  deleteButton: '删除提醒',
  saving: '正在保存提醒…',
  saved: (advances: readonly number[]) => `已设置课前 ${advances.map((minutes) => COUNT('minute', minutes)).join('、')}提醒`,
  saveFailed: '保存提醒失败',
  deleting: '正在删除提醒…',
  deleted: '已删除提醒',
  deleteFailed: '删除提醒失败',
  retryNext: retryThen('重新打开课程详情'),
  deleteConfirmTitle: '删除提醒',
  deleteConfirmDescription: '将删除这节课的全部课前提醒，不可撤销',
  deleteConfirmButton: '确认删除',
} as const;
