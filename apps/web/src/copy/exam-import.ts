import { COUNT } from './common.ts';

/** 导入考试安排：从教务页面、表格或截图识别，预览后写入。 */
export const examImportCopy = {
  openButton: '导入考试安排',
  title: '导入考试安排',
  description: '从教务的考试页面、表格或截图识别，确认后才写入。',

  /** 粘贴 */
  pasteLabel: '粘贴考试安排',
  pasteHint: '在教务的考试页面全选复制，或从 Excel 复制表格',
  pastePlaceholder: '需要包含课程与考试时间两列',
  recognize: '识别并预览',
  aiRecognize: '用 AI 识别',
  aiRunning: '正在用 AI 识别…',
  aiWhat: 'AI 识别',
  aiNoResult: 'AI 没有识别出考试',
  aiNext: '换一段更完整的内容或更清晰的截图再试',
  recognizeWhat: '识别考试安排',
  recognizeNext: '请复制带表头的整张表，或改用 AI 识别',
  recognizeNextNoAi: '请复制带表头的整张表',

  /** 文件与截图 */
  pickFile: '选择文件',
  fileAria: '选择考试安排文件',
  fileFormats: '支持 .xlsx / .csv / .txt / .html',
  readingFile: '正在读取文件…',
  fileUnsupported: (name: string) => `不支持「${name}」`,
  fileNext: '请选择 .xlsx / .csv / .txt / .html 文件',
  imageAria: '选择考试安排图片',
  imageAlt: '待识别的考试安排图片',

  /** 教务窗口 */
  windowLabel: '教务地址',
  windowHint: '登录后打开考试安排页面，再点「导入到晓刻」',
  windowPlaceholder: 'https://jw.example.edu.cn',
  windowOpen: '打开教务窗口',
  windowWhat: '打开教务窗口',
  windowNext: '请检查地址，或改用粘贴',
  windowEmpty: '窗口已关闭，没有带回内容',

  separator: '；',

  /** 预览 */
  back: '返回',
  previewAria: '识别到的考试',
  summary: (count: number, selected: number) => `识别到 ${COUNT('exam', count)}考试，已选 ${COUNT('exam', selected)}`,
  status: { new: '新增', update: '更新已有', same: '已存在' },
  noTime: '未定时刻',
  noRoom: '未定考场',
  seat: (seat: string) => `座位 ${seat}`,
  linked: (course: string) => `关联「${course}」`,
  confirm: (count: number) => `写入 ${COUNT('exam', count)}`,
  writing: '正在写入考试…',
  written: (created: number, updated: number) =>
    [created > 0 ? `新增 ${COUNT('exam', created)}` : '', updated > 0 ? `更新 ${COUNT('exam', updated)}` : '']
      .filter((part) => part !== '')
      .join('，') + '考试',
  writeWhat: '写入考试',
  writeNext: '请稍后重试，已写入的不会重复',
} as const;
