/** 日程页侧列「倒计时」卡片。 */
export const countdownCopy = {
  cardTitle: '倒计时',
  untilSemester: (days: number) => `距开学还有 ${days} 天`,
  untilHoliday: (name: string, days: number) => `距${name}还有 ${days} 天`,
  onHoliday: (name: string) => `今天放假：${name}`,
  emptyTitle: '暂无倒计时',
  emptyDescription: '在待办里开启「显示倒计时」',
  addExamButton: '添加考试',
  editEvent: (title: string) => `编辑待办：${title}`,
  markDone: (title: string) => `标记完成：${title}`,
  seat: (seat: string) => `座位 ${seat}`,
  /** 条目类型角标 */
  type: {
    homework: '作业',
    exam: '考试',
    lab: '实验',
    todo: '日程',
    temp: '日程',
  } as Record<string, string>,
  typeFallback: '日程',
} as const;
