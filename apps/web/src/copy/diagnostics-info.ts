import { fail } from './common.ts';

/** 诊断信息：设置里一键复制的环境摘要。 */
export const diagnosticsInfoCopy = {
  copyButton: '复制诊断信息',
  copyHelp: '包含版本、系统、存储与最近的错误，不含课表内容',
  copied: '已复制诊断信息',
  copyFailed: fail('复制诊断信息', null, '请重试'),

  heading: '晓刻 DawnTick 诊断信息',
  line: (label: string, value: string) => `${label}：${value}`,
  generatedAt: '生成时间',
  version: '版本',
  versionValue: (version: string, channel: string) => `${version}（${channel}）`,
  platform: '平台',
  platformName: { web: '浏览器', tauri: 'Windows', capacitor: 'Android' },
  userAgent: '浏览器内核',
  language: '语言',
  timeZone: '时区',
  timeZoneValue: (app: string, device: string) => `${app}（设备 ${device}）`,
  screen: '窗口',
  screenValue: (width: number, height: number, ratio: number) => `${width}×${height}，缩放 ${ratio}`,
  theme: '外观',
  themeValue: (preset: string, mode: string, resolved: string) => `${preset}，${mode}（当前 ${resolved}）`,
  storage: '存储',
  schema: '数据库版本',
  preset: '预设版本',
  downloadSource: '更新来源',
  log: '日志',
  logValue: (enabled: boolean, level: string) => `${enabled ? '开' : '关'}，级别 ${level}`,
  unknown: '未知',
  recent: '最近的错误与警告',
  noRecent: '无',
} as const;
