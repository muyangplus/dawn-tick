/** 自动检查后的轻提示、入口圆点与系统通知。 */
export const updateNoticeCopy = {
  notificationTitle: '晓刻更新',
  found: (version: string, ready: boolean) => (ready ? `新版本 ${version} 已下载` : `发现新版本 ${version}`),
  view: '查看',
  badge: '有新版本',
  available: (version: string) => `新版本 ${version}`,
  open: '查看更新',
} as const;
