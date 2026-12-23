/**
 * 应用内快捷键的唯一定义：按键到动作的映射，以及快捷键弹窗里的清单。
 * 焦点在输入框、弹窗打开或有操作进行中时不触发，由挂监听的一方判断。
 */
import { globalShortcutsCopy } from '../copy/settings-global-shortcuts.ts';
import { shortcutsCopy } from '../copy/shortcuts.ts';
import type { GlobalShortcutBinding } from './global-shortcuts.ts';

/** Alt + 数字依次对应的页面，与桌面侧栏同序。 */
export const PAGE_SHORTCUTS = ['timetable', 'schedule', 'settings', 'devices', 'help'] as const;

export type ShortcutPage = (typeof PAGE_SHORTCUTS)[number];

export type ShortcutAction =
  | { kind: 'page'; page: ShortcutPage }
  | { kind: 'prev' }
  | { kind: 'next' }
  | { kind: 'today' }
  | { kind: 'search' }
  | { kind: 'shortcuts' };

export type ShortcutKeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;

export function matchShortcut(event: ShortcutKeyEvent): ShortcutAction | null {
  if (event.ctrlKey || event.metaKey) return null;
  if (event.altKey) {
    // 认物理键位：macOS 的 Option + 数字会把 key 变成符号
    const digit = event.shiftKey ? null : /^Digit([1-9])$/.exec(event.code);
    const page = digit === null ? undefined : PAGE_SHORTCUTS[Number(digit[1]) - 1];
    return page === undefined ? null : { kind: 'page', page };
  }
  switch (event.key) {
    case 'ArrowLeft':
      return { kind: 'prev' };
    case 'ArrowRight':
      return { kind: 'next' };
    case 't':
    case 'T':
      return { kind: 'today' };
    case '/':
      return { kind: 'search' };
    case '?':
    // 中文输入法打开时可能给全角问号
    case '？':
      return { kind: 'shortcuts' };
    default:
      return null;
  }
}

/** 某一页的快捷键，写成 `aria-keyshortcuts` 的格式。 */
export function pageShortcut(page: ShortcutPage): string {
  return `Alt+${PAGE_SHORTCUTS.indexOf(page) + 1}`;
}

export interface ShortcutRow {
  keys: readonly string[];
  label: string;
}

export interface ShortcutGroup {
  title: string;
  rows: readonly ShortcutRow[];
}

/** 弹窗里的清单；`global` 是已启用的系统级快捷键，没有时不列那一组。 */
export function shortcutGroups(global: readonly GlobalShortcutBinding[] = []): ShortcutGroup[] {
  return [
    {
      title: shortcutsCopy.pagesTitle,
      rows: PAGE_SHORTCUTS.map((page) => ({ keys: pageShortcut(page).split('+'), label: shortcutsCopy.pages[page] })),
    },
    {
      title: shortcutsCopy.timetableTitle,
      rows: [
        { keys: ['←'], label: shortcutsCopy.prev },
        { keys: ['→'], label: shortcutsCopy.next },
        { keys: ['T'], label: shortcutsCopy.today },
      ],
    },
    {
      title: shortcutsCopy.generalTitle,
      rows: [
        { keys: ['/'], label: shortcutsCopy.search },
        { keys: ['?'], label: shortcutsCopy.show },
        { keys: ['Esc'], label: shortcutsCopy.back },
      ],
    },
    ...(global.length === 0
      ? []
      : [
          {
            title: shortcutsCopy.globalTitle,
            rows: global.map((item) => ({
              keys: item.keys.split('+'),
              label: globalShortcutsCopy.actions[item.action],
            })),
          },
        ]),
  ];
}
