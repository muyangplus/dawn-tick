import { COUNT, fail } from './common.ts';

/** 学校适配：导入后询问、确认内容、上传、回执。 */
export const adaptCopy = {
  /** 询问 */
  askTitle: (school: string | null) => `愿意帮${school ?? '你的学校'}做适配吗？`,
  askBody: '上传课表的页面结构，用来做学校预设。姓名、学号不会上传，课程、教师和教室换成编号',
  ask: '查看上传内容',
  decline: '暂不上传',
  mute: '不再询问',
  muted: '已设为不再询问，可在导入课表第一步恢复',

  /** 从识别诊断进入 */
  failedEntry: '帮忙适配这所学校',
  sheetTitle: '学校适配',
  sheetDescription: '确认内容后再上传',

  /** 确认内容 */
  schoolLabel: '学校',
  schoolPlaceholder: '学校全称',
  pickSchool: '选择学校',
  hostLabel: '教务网址',
  hostPlaceholder: 'https://jw.example.edu.cn',
  hostInvalid: '请填写教务系统的网址',
  includeEntry: (entry: string) => `附上登录入口 ${entry}`,
  includePeriods: (count: number) => `附上作息（${COUNT('lesson', count)}）`,
  includePeriodsHint: '确认与学校作息一致再勾选',
  previewTitle: '将要上传的全部内容',
  previewFields: '基本信息',
  previewPage: '课表结构',
  incomplete: '填好学校与教务网址后显示',
  inconsistent: '换成编号后，部分节次或周次与原课表不同，仍可上传',
  noTimetable: '页面里没有找到课表，请复制课表页面后重试',
  retention: '上传的内容在处理完成或满 180 天后删除，也可撤回。官网的云备份每份保留 365 天，删除后仍可能留有副本',
  tooLarge: '内容超过上限，请保存为文件',
  checking: '正在连接…',
  unavailable: '暂时不能上传，可保存为文件',
  submit: '上传',
  submitting: '正在上传适配信息…',
  save: '保存为文件',
  cancel: '取消',
  timeout: '连接超时',

  failures: {
    closed: fail('上传', '接口已暂停接收', '请保存为文件，或稍后重试'),
    limited: fail('上传', '上传次数过多', '请稍后重试，或保存为文件'),
    large: fail('上传', '内容超过上限', '请保存为文件'),
    rejected: fail('上传', '内容未通过检查', '请保存为文件，或更新晓刻后重试'),
    network: fail('上传', '网络连接失败', '请重试，或保存为文件'),
  },

  /** 存成文件 */
  saveFilter: '学校适配信息',
  saved: '已保存适配信息',
  publicNote: '提交到 GitHub 后，所有人都能看到文件内容',
  openGithub: '去 GitHub 提交',
  openGithubFail: fail('打开 GitHub', null, '请检查默认浏览器后重试'),

  /** 完成 */
  thanksTitle: '已收到，谢谢',
  thanksBody: '适配好后随新版本发布。进度与撤回在导入课表第一步',

  /** 回执 */
  receiptsTitle: '学校适配',
  receiptLine: (school: string, date: string) => `${school} · ${date} 上传`,
  check: '查进度',
  checkAria: (school: string) => `查看${school}的适配进度`,
  withdraw: '撤回',
  withdrawAria: (school: string) => `撤回${school}的适配信息`,
  progress: {
    new: '等待处理',
    gone: '已撤回或过期',
    done: (note: string) => (note === '' ? '已处理' : `已处理：${note}`),
  },
  progressFail: fail('查询进度', '网络连接失败', '请稍后重试'),
  withdrawConfirm: {
    title: (school: string) => `撤回${school}的适配信息`,
    body: '将删除已上传的内容，不可撤销。官网的云备份每份保留 365 天，到期前仍可能留有副本',
    action: '撤回',
  },
  withdrawn: '已撤回',
  withdrawFail: fail('撤回', '网络连接失败', '请稍后重试'),
  mutedLine: '导入后不再询问学校适配',
  unmute: '重新询问',
} as const;
