/**
 * 更新下载文案：分片下载、下载源探测与 version.json 校验的错误和状态行。
 */
export const appUpdateCopy = {
  download: {
    cancelled: '已取消下载',
    rangeUnsupported: '服务器不支持 Range 请求',
    chunkTimeout: '下载分片超时',
    bodyTimeout: '下载数据超时',
    requestTimeout: '下载请求超时',
    httpStatus: (status: number) => `更新来源返回 ${status}`,
    chunkMissing: '下载分片缺失，已停止写入',
    sizeMismatch: (expected: number, actual: number) =>
      `更新包大小不一致（应为 ${expected} 字节，实际 ${actual} 字节），已停止写入`,
    offline: '当前环境无法联网下载更新',
    tooSlow: '下载太慢',
    incomplete: '下载中断',
    linesFailed: (reasons: readonly string[]) => reasons.join('；'),
  },

  /** 线路测速结果（设置 · 更新） */
  lines: {
    speed: (name: string, speed: string) => `${name} ${speed}/s`,
    unavailable: (name: string) => `${name} 不可用`,
    unmeasured: '下载前自动测速',
    measuring: '正在测速…',
    noPackage: '无法获取安装包信息，请稍后重试',
  },

  manifest: {
    emptyFileName: 'assets 文件名为空',
    fileNotObject: (key: string) => `${key} 不是对象`,
    fileMissingName: (key: string) => `缺少文件 ${key} 的 name`,
    fileBadSize: (key: string) => `${key} 的 size 不是有效字节数`,
    fileBadSha256: (key: string) => `${key} 的 sha256 不是 64 位十六进制`,
    notObject: 'version.json 不是对象',
    badSchema: (schema: number) => `schema 不是 ${schema}`,
    badChannel: '渠道不是 dev / beta / release',
    missingVersion: '缺少版本号',
    badReleasedAt: 'releasedAt 不是毫秒时间戳',
    badCommit: 'commit 不是字符串',
    badNotes: 'notes 不是字符串',
    badTag: 'tag 不是非空字符串',
    badChecksums: 'checksums 不是文件名',
    missingFiles: '缺少 files',
    noPlatformFile: (keys: string) => `缺少文件（${keys} 至少一个）`,
  },

  abiTimeout: '读取设备 ABI 超时',
} as const;
