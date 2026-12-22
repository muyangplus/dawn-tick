/** 设置 · 外观与动效 · 全局快捷键（Windows）。 */
export const globalShortcutsCopy = {
  title: '全局快捷键',
  enableLabel: '启用全局快捷键',
  enableDescription: '在其他程序里也能使用，需要晓刻在后台运行',
  actions: { show: '唤出晓刻', todo: '快速加待办' },
  unset: '未设置',
  recording: '按下组合键，Esc 取消',
  recordAria: (action: string, keys: string) => `${action}：${keys}，点击修改`,
  clear: '清除',
  clearAria: (action: string) => `清除「${action}」的快捷键`,
  duplicate: (action: string) => `已用于「${action}」`,
  unsupportedKey: '只支持 Ctrl、Alt、Shift 加字母、数字或 F1 至 F12',
  occupied: '没有注册成功，可能被其他程序占用，请换一个',
} as const;
