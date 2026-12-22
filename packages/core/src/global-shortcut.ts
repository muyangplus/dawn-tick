/**
 * 系统级全局快捷键（Windows）的格式：修饰键加一个主键，写成 `Ctrl+Alt+K`。
 *
 * 修饰键固定按 Ctrl、Alt、Shift 排列。同一字符串交给 Rust 侧 `global_shortcut.rs` 注册，
 * 主键只收两端写法一致的字母、数字与 F1–F12。空串表示这一项不用。
 */

const MODIFIERS = ['Ctrl', 'Alt', 'Shift'] as const;
const MAIN_KEY = /^(?:[A-Z]|[0-9]|F(?:[1-9]|1[0-2]))$/;

/** 至少两个修饰键：单个修饰键的组合（如 Ctrl+C）会抢走其他程序的常用按键。 */
const MIN_MODIFIERS = 2;

/** 合法或为空时返回 null，否则返回错误文案。 */
export function checkGlobalShortcut(value: string): string | null {
  if (value === '') return null;
  const parts = value.split('+');
  const key = parts.pop() ?? '';
  if (!MAIN_KEY.test(key)) return '只支持字母、数字与 F1 至 F12';
  const ordered = MODIFIERS.filter((item) => parts.includes(item));
  if (ordered.join('+') !== parts.join('+')) return '快捷键格式不对';
  if (parts.length < MIN_MODIFIERS) return '至少同时按住 Ctrl、Alt、Shift 中的两个';
  return null;
}

export interface ShortcutKeys {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/**
 * 键盘事件换成快捷键字符串，不检查是否合法。
 * 还只按着修饰键、用了 Win 键或主键不支持时返回 null。认物理键位，不受输入法影响。
 */
export function globalShortcutOf(event: ShortcutKeys): string | null {
  if (event.metaKey) return null;
  const key = event.code.replace(/^(?:Key|Digit)(?=.$)/, '');
  if (!MAIN_KEY.test(key)) return null;
  const held = { Ctrl: event.ctrlKey, Alt: event.altKey, Shift: event.shiftKey };
  return [...MODIFIERS.filter((item) => held[item]), key].join('+');
}
