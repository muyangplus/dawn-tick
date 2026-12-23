/** Windows 托盘图标的提示文字；第一行的应用名由 Rust 侧加。 */
export const trayCopy = {
  current: (lesson: { name: string; end: string }) => `正在上课：${lesson.name}，${lesson.end} 下课`,
  next: (lesson: { day: string; time: string; name: string; room: string | null }) =>
    `下一节：${lesson.day} ${lesson.time} ${lesson.name}${lesson.room === null || lesson.room === '' ? '' : ` · ${lesson.room}`}`,
  noNext: '暂无后续课程',
  today: '今天',
  tomorrow: '明天',
  monthDay: (month: number, day: number) => `${month}月${day}日`,
} as const;
