/** 课表背景图。 */
export const backgroundCopy = {
  label: '课表背景图',
  hint: '只存本机，不进备份与同步',
  pick: '选择图片',
  replace: '更换图片',
  remove: '移除',
  fileAria: '选择课表背景图',
  fade: '淡化',
  fadeValue: (percent: number) => `${percent}%`,
  saving: '正在处理图片…',
  saveFailed: { what: '设置背景图失败', next: '请换一张图片再试' },
  writeWhat: '保存失败',
  writeNext: '请重试',
} as const;
