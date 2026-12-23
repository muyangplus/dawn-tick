/** 在课表上叠加显示另一张课表。 */
export const overlayCopy = {
  label: '叠加另一张课表',
  hint: '淡色显示，只在本机生效',
  help: '可选其他学期，或在「设置 → 学期与课程」的对比空闲时间里添加的同学课表',
  none: '不叠加',
  saveWhat: '保存失败',
  saveNext: '请重试',
  legend: (name: string) => `淡色为「${name}」的课`,
  dayTitle: (name: string) => `「${name}」的课`,
  dayEmpty: '这一天没有课',
  lessonAria: (source: string, name: string, time: string, room: string | null) =>
    [source, name, time, ...(room === null || room === '' ? [] : [room])].join(' '),
  time: (start: string, end: string) => `${start}–${end}`,
} as const;
