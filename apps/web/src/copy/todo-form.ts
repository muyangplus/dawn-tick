import { DELETE_UNDOABLE, fail } from './common.ts';

/** 待办表单：添加与详情编辑共用（日程 / 作业 / 考试 / 实验）。 */
export const todoFormCopy = {
  kind: {
    todo: '日程',
    homework: '作业',
    exam: '考试',
    lab: '实验',
  },
  /** 提前提醒的可选项，可以选几个 */
  advance: {
    same: '准时',
    half: '提前 30 分钟',
    day: '提前 1 天',
    three: '提前 3 天',
    week: '提前 1 周',
  },

  /** 不在固定选项里的提前量（助手或导入写入的） */
  advanceCustom: (minutes: number) =>
    minutes % 1440 === 0
      ? `提前 ${minutes / 1440} 天`
      : minutes % 60 === 0
        ? `提前 ${minutes / 60} 小时`
        : `提前 ${minutes} 分钟`,

  createTitle: '添加待办',
  editTitle: '编辑待办',
  createDescription: '日程、作业、考试或实验',
  editDescription: '保存后覆盖这一条',

  saving: (kind: string) => `正在保存${kind}…`,
  saved: (kind: string, title: string) => `已保存${kind}「${title}」`,
  added: (kind: string, title: string) => `已添加${kind}「${title}」`,
  saveFailed: (reason: string) => fail('保存', reason, '请重试'),
  deleteTitle: '删除待办',
  deleteDescription: (title: string, repeating: boolean) =>
    DELETE_UNDOABLE(title, repeating ? ['全部周次', '关联提醒'] : ['关联提醒']),
  deleteConfirmButton: '确认删除',
  deleting: '正在删除…',
  deleted: (title: string) => `已删除「${title}」`,
  deleteFailed: (reason: string) => fail('删除', reason, '请重试'),
  copyTitle: (title: string) => `${title} 副本`,
  copying: '正在复制…',
  copied: (title: string) => `已复制为「${title}」`,
  copyFailed: (reason: string) => fail('复制', reason, '请重试'),

  quickLabel: '一句话添加',
  quickPlaceholder: '如：周五下午三点交高数作业',
  quickHint: '识别日期、时间、类型和课程，填入下面的表单',
  quickButton: '填入',
  quickFilled: (parts: readonly string[]) => `已填入：${parts.join(' · ')}`,
  quickAdvance: (minutes: number) =>
    minutes === 0 ? '准时提醒' : minutes % 1440 === 0 ? `提前 ${minutes / 1440} 天提醒` : `提前 ${minutes} 分钟提醒`,
  locationNote: (location: string) => `地点：${location}`,

  typeLabel: '类型',
  typeButton: (kind: string) => `待办类型：${kind}`,
  titleLabel: {
    todo: '标题',
    homework: '作业名称',
    exam: '考试名称',
    lab: '实验名称',
  },
  courseLabel: '关联课程（可选）',
  courseHintLab: '实验显示在该课所在列',
  courseAria: '关联课程',
  noCourse: '不关联',

  dateLabel: {
    todo: '日期',
    homework: '日期',
    exam: '考试日期',
    lab: '首次日期',
  },
  timeLabel: '时间',
  examTimeLabel: '开考时间',
  startTimeLabel: '开始时间',
  endTimeLabel: '结束时间',
  advanceLabel: '提前提醒（可多选）',
  advanceLoading: '正在读取…',
  advanceHint: (count: number) => (count === 0 ? '不提醒' : `共提醒 ${count} 次`),
  advanceAriaExam: '考试提前提醒',
  advanceAria: '待办提前提醒',
  customTimeLabel: '自定义时间',
  customTimeDescription: '按真实起止时间显示',

  priorityLabel: '优先级',
  priorityNone: '不标',
  priority: { 1: '高', 2: '中', 3: '低' },
  priorityAria: (name: string) => `优先级：${name}`,

  dateRepeatLabel: '重复',
  dateRepeat: { none: '不重复', day: '每天', week: '每周', month: '每月' },
  dateRepeatAria: '日程重复',
  dateRepeatFirst: '首次日期',
  repeatUntilLabel: '重复到',
  repeatUntilProblem: { missing: '请选择日期', early: '不能早于首次日期', late: '最长两年' },
  repeatCount: (count: number) => `共 ${count} 次，每次单独勾选`,

  repeatLabel: '每周重复',
  repeatDescription: '关闭时只在这一天',
  repeatAria: { lab: '实验每周重复', homework: '作业每周重复' },
  weekdayLabel: '星期',
  weekdayAria: { lab: '实验星期', homework: '作业星期' },
  repeatNote: '按「星期」与所选周次重复',
  repeatHelp: '「首次日期」只决定第一次上课的日期',
  periodStartLabel: '起始节',
  periodStartAria: '实验起始节',
  periodEndLabel: '结束节',
  periodEndAria: '实验结束节',
  clockPeriods: (range: string | null) => (range === null ? '已按起止时间回填节次' : `已按起止时间回填节次（${range}）`),

  locationLabel: '地点（可选）',
  locationAriaLab: '实验地点',
  locationAriaExam: '考试地点',
  seatLabel: '座位号（可选）',
  seatAria: '座位号',
  countdownLabel: '显示倒计时',
  countdownDescription: '在倒计时卡片里显示剩余天数',
  timetableLabel: '显示在课表上',
  timetableDescription: '占用课表格子',
  manualDoneLabel: '需要手动确认完成',
  manualDoneDescription: '过期后仍留在待办列表',
  noteLabel: '备注',

  stepsLabel: '步骤',
  stepsProgress: (done: number, total: number) => `已完成 ${done} / ${total}`,
  stepTitleAria: (index: number) => `第 ${index} 步`,
  stepDoneAria: (index: number) => `完成第 ${index} 步`,
  stepRemoveAria: (index: number) => `删除第 ${index} 步`,
  stepPlaceholder: '如：查资料',
  stepAddButton: '添加步骤',

  deleteItemAria: (title: string) => `删除待办 ${title}`,
  deleteButton: '删除待办',
  cancel: '取消',
  copyButton: '复制待办',
  saveButton: '保存',
} as const;
