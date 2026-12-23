import { appShellCopy } from './app-shell.ts';

/** 快捷键弹窗与侧栏入口。 */
export const shortcutsCopy = {
  title: '快捷键',
  openAria: '查看快捷键',
  hint: '焦点在输入框时不生效',
  pagesTitle: '切换页面',
  pages: {
    timetable: appShellCopy.nav.timetable,
    schedule: appShellCopy.nav.schedule,
    settings: appShellCopy.nav.settings,
    devices: appShellCopy.nav.devices,
    help: appShellCopy.nav.help,
  },
  timetableTitle: '课表',
  prev: '上一屏或前一天',
  next: '下一屏或后一天',
  today: '回到今天',
  generalTitle: '通用',
  globalTitle: '在其他程序里',
  search: '搜索',
  show: '查看快捷键',
  back: '关闭弹窗或返回上一级',
} as const;
