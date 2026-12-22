/** 从其他应用分享到晓刻（安卓）。 */
export const shareTargetCopy = {
  what: '打开分享的内容',
  imageNeedsAi: '当前版本不能识别图片',
  unsupported: (name: string) => `不支持「${name}」这类文件`,
  unsupportedNext: '可分享 ICS、CSV、Excel（xlsx）、课表截图、晓刻的备份与课表分享文件',
  unnamed: '未命名文件',
  retryNext: '请重新分享，或在晓刻里选择文件导入',
  busy: '请先保存或关闭正在编辑的内容，再重新分享',
  importShareTitle: '导入同学的课表？',
  importShareDescription: '会新建一个学期，不影响当前学期。',
  importShareConfirm: '导入',
} as const;
