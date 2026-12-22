import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_META_KEYS, exportBackup, importBackup } from '../src/backup.ts';
import { checkGlobalShortcut, globalShortcutOf, type ShortcutKeys } from '../src/global-shortcut.ts';
import {
  DEFAULT_SETTINGS,
  DEVICE_LOCAL_KEYS,
  EXPORT_EXCLUDED_KEYS,
  SETTING_META_KEYS,
  readSettings,
  writeSettings,
} from '../src/settings.ts';
import { createStorage } from './kit/index.ts';

const META_KEYS = ['global_shortcuts', 'global_shortcut_show', 'global_shortcut_todo'] as const;

const press = (code: string, overrides: Partial<ShortcutKeys> = {}): ShortcutKeys => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...overrides,
});

test('格式校验：两个以上修饰键加字母、数字或 F1 至 F12，空串表示不用', () => {
  for (const value of ['', 'Ctrl+Alt+K', 'Ctrl+Shift+0', 'Alt+Shift+9', 'Ctrl+Alt+Shift+Z', 'Ctrl+Alt+F1', 'Ctrl+Alt+F10', 'Alt+Shift+F12']) {
    assert.equal(checkGlobalShortcut(value), null, value);
  }
});

test('格式校验：修饰键不足两个', () => {
  for (const value of ['K', '+K', 'F5', 'Ctrl+C', 'Alt+F4', 'Shift+1']) {
    assert.match(checkGlobalShortcut(value) ?? '', /至少同时按住/, value);
  }
});

test('格式校验：修饰键顺序错、重复或写法不对', () => {
  for (const value of ['Alt+Ctrl+K', 'Shift+Alt+K', 'Ctrl+Ctrl+K', 'Ctrl+Alt+Alt+K', 'ctrl+alt+K', 'Control+Alt+K', 'Win+Alt+K', 'Ctrl++K', ' Ctrl+Alt+K']) {
    assert.match(checkGlobalShortcut(value) ?? '', /格式不对/, value);
  }
});

test('格式校验：主键不支持或缺失', () => {
  for (const value of ['Ctrl+Alt+k', 'Ctrl+Alt+F0', 'Ctrl+Alt+F13', 'Ctrl+Alt+F01', 'Ctrl+Alt+10', 'Ctrl+Alt+AB', 'Ctrl+Alt+Space', 'Ctrl+Alt+,', 'Ctrl+Alt', 'Ctrl+Alt+', 'Ctrl+Alt+K ', 'Ctrl+Alt+K\n', '+', ' ']) {
    assert.match(checkGlobalShortcut(value) ?? '', /只支持字母/, JSON.stringify(value));
  }
});

test('事件换算：认物理键位，修饰键固定排序', () => {
  assert.equal(globalShortcutOf(press('KeyK', { altKey: true, ctrlKey: true })), 'Ctrl+Alt+K');
  assert.equal(globalShortcutOf(press('Digit7', { shiftKey: true, altKey: true })), 'Alt+Shift+7');
  assert.equal(globalShortcutOf(press('F12', { shiftKey: true, altKey: true, ctrlKey: true })), 'Ctrl+Alt+Shift+F12');
  // 输入法与布局改变的是 key，结果只看 code
  const composing = { ...press('KeyQ', { ctrlKey: true, altKey: true }), key: 'Process' };
  assert.equal(globalShortcutOf(composing), 'Ctrl+Alt+Q');
});

test('事件换算：按着 Win 键、只按修饰键或主键不支持时为 null', () => {
  const held = { ctrlKey: true, altKey: true };
  assert.equal(globalShortcutOf(press('KeyK', { ...held, metaKey: true })), null);
  for (const code of ['ControlLeft', 'AltRight', 'ShiftLeft', 'MetaLeft', 'Space', 'Enter', 'Escape', 'Comma', 'Numpad1', 'ArrowUp', 'F13', 'Key', 'Digit', '']) {
    assert.equal(globalShortcutOf(press(code, held)), null, code || '(空)');
  }
});

test('事件换算：带两个以上修饰键的结果都能通过校验，不足的交给校验拒绝', () => {
  const codes = [
    ...Array.from({ length: 26 }, (_, index) => `Key${String.fromCharCode(65 + index)}`),
    ...Array.from({ length: 10 }, (_, index) => `Digit${index}`),
    ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
  ];
  for (const code of codes) {
    for (let mask = 0; mask < 8; mask += 1) {
      const held = [mask & 1, mask & 2, mask & 4].map((bit) => bit !== 0);
      const keys = globalShortcutOf(press(code, { ctrlKey: held[0]!, altKey: held[1]!, shiftKey: held[2]! }));
      assert.ok(keys !== null, code);
      assert.equal(checkGlobalShortcut(keys) === null, held.filter(Boolean).length >= 2, keys);
    }
  }
});

test('设置：默认关闭，默认按键合法且不相同', async () => {
  const settings = await readSettings(createStorage());
  assert.equal(settings.globalShortcuts, false);
  assert.equal(settings.globalShortcutShow, 'Ctrl+Alt+K');
  assert.equal(settings.globalShortcutTodo, 'Ctrl+Alt+N');
  assert.equal(checkGlobalShortcut(settings.globalShortcutShow), null);
  assert.equal(checkGlobalShortcut(settings.globalShortcutTodo), null);
});

test('设置：写入后可读回，空串保留为不用', async () => {
  const storage = createStorage();
  await writeSettings(storage, { globalShortcuts: true, globalShortcutShow: 'Ctrl+Shift+F2', globalShortcutTodo: '' });
  assert.deepEqual(await Promise.all(META_KEYS.map((key) => storage.readMeta(key))), ['1', 'Ctrl+Shift+F2', '']);
  const settings = await readSettings(storage);
  assert.equal(settings.globalShortcuts, true);
  assert.equal(settings.globalShortcutShow, 'Ctrl+Shift+F2');
  assert.equal(settings.globalShortcutTodo, '', '清除后不回到默认按键');
});

test('设置：非法按键拒绝写入，库里写坏时回退默认', async () => {
  const storage = createStorage();
  await assert.rejects(writeSettings(storage, { globalShortcutShow: 'Ctrl+C' }), /至少同时按住/);
  await assert.rejects(writeSettings(storage, { globalShortcutTodo: 'Ctrl+Alt+F13' }), /只支持字母/);
  assert.equal(await storage.readMeta('global_shortcut_show'), undefined);
  assert.equal(await storage.readMeta('global_shortcut_todo'), undefined);

  await storage.writeMeta('global_shortcut_show', 'Alt+Ctrl+K');
  await storage.writeMeta('global_shortcut_todo', 'ctrl+alt+n');
  const settings = await readSettings(storage);
  assert.equal(settings.globalShortcutShow, DEFAULT_SETTINGS.globalShortcutShow);
  assert.equal(settings.globalShortcutTodo, DEFAULT_SETTINGS.globalShortcutTodo);
});

test('全局快捷键是本机设置：不进导出，导入也不改', async () => {
  for (const key of META_KEYS) {
    assert.ok(SETTING_META_KEYS.includes(key), key);
    assert.ok(DEVICE_LOCAL_KEYS.includes(key), key);
    assert.ok(EXPORT_EXCLUDED_KEYS.includes(key), key);
    assert.equal(BACKUP_META_KEYS.includes(key), false, key);
  }
  const source = createStorage();
  await writeSettings(source, { globalShortcuts: true, globalShortcutShow: 'Ctrl+Alt+J', viewDays: 3 });
  const payload = await exportBackup(source, { modules: ['settings'] });
  for (const key of META_KEYS) assert.equal(payload.meta[key], undefined, key);

  const target = createStorage();
  await writeSettings(target, { globalShortcutShow: 'Ctrl+Alt+M' });
  // 手工改过的备份文件里带着这些键，也不写入
  const edited = { ...payload, meta: { ...payload.meta, global_shortcuts: '1', global_shortcut_show: 'Ctrl+Alt+J' } };
  await importBackup(target, edited, { modules: ['settings'], mode: 'overwrite' });
  const settings = await readSettings(target);
  assert.equal(settings.viewDays, 3);
  assert.equal(settings.globalShortcuts, false);
  assert.equal(settings.globalShortcutShow, 'Ctrl+Alt+M');
});
