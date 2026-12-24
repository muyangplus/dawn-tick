/** 学期最后一周起的「新建下学期」提示。 */
export const nextSemesterCopy = {
  aria: '新建下学期',
  lastWeek: (name: string) => `「${name}」已到最后一周`,
  ended: (name: string) => `「${name}」已结束`,
  create: '新建下学期',
  later: '稍后',
  dismiss: '不再提示',
  dismissWhat: '保存失败',
  dismissNext: '请重试',
  dialogTitle: '新建下学期',
  dialogDescription: '创建后切换到新学期，接着导入课表',
  dialogDescriptionLastWeek: '创建后切换到新学期并导入课表。本学期没上完的课可在课表页左上角切回',
} as const;
