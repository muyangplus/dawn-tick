/** 设置页里存储、同步、更新等分组的一行摘要。 */
export const devicesCopy = {
  locationCustom: '自定义位置',
  locationDefault: '默认位置',
  persisted: '已持久化',
  notPersisted: '未持久化',
  joined: (...parts: string[]) => parts.join(' · '),
  lanSummary: '同局域网直传',
  noSnapshots: '暂无快照',
  recentSnapshots: (count: number) => `最近 ${count} 份快照`,
  webdavConfigured: '已配置',
  webdavNotConfigured: '未配置',
  logLevel: (level: string, enabled: boolean) => `日志级别 ${level}${enabled ? '' : ' · 已关闭'}`,
} as const;
