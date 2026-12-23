import test from 'node:test';
import assert from 'node:assert/strict';
import { matchShortcut, PAGE_SHORTCUTS, pageShortcut, shortcutGroups, type ShortcutKeyEvent } from '../src/lib/shortcuts.ts';
import { globalShortcutsCopy } from '../src/copy/settings-global-shortcuts.ts';
import { shortcutsCopy } from '../src/copy/shortcuts.ts';

const press = (overrides: Partial<ShortcutKeyEvent>): ShortcutKeyEvent => ({
  key: '',
  code: '',
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...overrides,
});

const PAGES = ['timetable', 'schedule', 'settings', 'help'] as const;

test('Alt + 1 至 4 依次对应课表、日程、设置、帮助', () => {
  PAGES.forEach((page, index) => {
    const digit = String(index + 1);
    assert.deepEqual(matchShortcut(press({ altKey: true, key: digit, code: `Digit${digit}` })), { kind: 'page', page });
  });
});

test('Alt + 数字认物理键位：Option 把 key 变成符号也能切页', () => {
  ['¡', '™', '£', '¢'].forEach((key, index) => {
    assert.deepEqual(matchShortcut(press({ altKey: true, key, code: `Digit${index + 1}` })), { kind: 'page', page: PAGES[index] });
  });
  assert.equal(matchShortcut(press({ altKey: true, key: '1', code: 'KeyA' })), null);
});

test('超出页面数或带其他修饰键的数字不触发', () => {
  const one = { altKey: true, key: '1', code: 'Digit1' };
  assert.equal(matchShortcut(press({ altKey: true, key: '5', code: 'Digit5' })), null);
  assert.equal(matchShortcut(press({ altKey: true, key: '∞', code: 'Digit5' })), null);
  assert.equal(matchShortcut(press({ altKey: true, key: '6', code: 'Digit6' })), null);
  assert.equal(matchShortcut(press({ altKey: true, key: '0', code: 'Digit0' })), null);
  assert.equal(matchShortcut(press({ ...one, shiftKey: true })), null);
  assert.equal(matchShortcut(press({ ...one, ctrlKey: true })), null);
  assert.equal(matchShortcut(press({ ...one, metaKey: true })), null);
  assert.equal(matchShortcut(press({ key: '1', code: 'Digit1' })), null, '不按 Alt');
});

test('方向键与 T 翻课表，按住 Ctrl / Alt / Meta 时不触发', () => {
  const cases = [
    { key: 'ArrowLeft', code: 'ArrowLeft', kind: 'prev' },
    { key: 'ArrowRight', code: 'ArrowRight', kind: 'next' },
    { key: 't', code: 'KeyT', kind: 'today' },
    { key: 'T', code: 'KeyT', kind: 'today' },
  ];
  for (const { key, code, kind } of cases) {
    assert.deepEqual(matchShortcut(press({ key, code })), { kind });
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey'] as const) {
      assert.equal(matchShortcut(press({ key, code, [modifier]: true })), null, `${modifier}+${key}`);
    }
  }
});

test('/ 打开搜索，半角与全角问号都打开快捷键', () => {
  assert.deepEqual(matchShortcut(press({ key: '/', code: 'Slash' })), { kind: 'search' });
  assert.deepEqual(matchShortcut(press({ key: '?', code: 'Slash', shiftKey: true })), { kind: 'shortcuts' });
  assert.deepEqual(matchShortcut(press({ key: '？', code: 'Slash', shiftKey: true })), { kind: 'shortcuts' });
  assert.equal(matchShortcut(press({ key: 'a', code: 'KeyA' })), null);
});

test('pageShortcut 写成 aria-keyshortcuts 格式', () => {
  assert.deepEqual(PAGES.map(pageShortcut), ['Alt+1', 'Alt+2', 'Alt+3', 'Alt+4']);
});

test('清单与 PAGE_SHORTCUTS 同序，每页一行', () => {
  assert.deepEqual([...PAGE_SHORTCUTS], [...PAGES]);
  const groups = shortcutGroups();
  assert.deepEqual(groups.map((group) => group.title), [
    shortcutsCopy.pagesTitle,
    shortcutsCopy.timetableTitle,
    shortcutsCopy.generalTitle,
  ]);
  assert.deepEqual(
    groups[0]?.rows,
    PAGES.map((page, index) => ({ keys: ['Alt', String(index + 1)], label: shortcutsCopy.pages[page] })),
  );
  const keys = groups.flatMap((group) => group.rows.map((row) => row.keys.join('+')));
  assert.equal(new Set(keys).size, keys.length, '按键不重复');
  for (const key of ['←', '→', 'T', '/', '?', 'Esc']) assert.ok(keys.includes(key), key);
});

test('启用了系统级快捷键时末尾多一组，按键拆开显示；没有时不列', () => {
  const base = shortcutGroups();
  assert.deepEqual(shortcutGroups([]), base);
  const groups = shortcutGroups([
    { action: 'show', keys: 'Ctrl+Alt+K' },
    { action: 'todo', keys: 'Ctrl+Shift+F2' },
  ]);
  assert.deepEqual(groups.slice(0, -1), base);
  assert.deepEqual(groups.at(-1), {
    title: shortcutsCopy.globalTitle,
    rows: [
      { keys: ['Ctrl', 'Alt', 'K'], label: globalShortcutsCopy.actions.show },
      { keys: ['Ctrl', 'Shift', 'F2'], label: globalShortcutsCopy.actions.todo },
    ],
  });
  assert.deepEqual(shortcutGroups([{ action: 'todo', keys: 'Ctrl+Alt+N' }]).at(-1)?.rows.length, 1, '只列启用的项');
});
