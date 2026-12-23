import test from 'node:test';
import assert from 'node:assert/strict';
import { searchSettings, type SettingHit } from '../src/screens/settings-search.ts';
import { SETTINGS_GROUP_IDS } from '../src/screens/settings-group-summaries.ts';
import { settingsPageCopy } from '../src/copy/settings-page.ts';
import { devicesCopy } from '../src/copy/sync-devices.ts';
import { installDesktop } from './kit/mcp.ts';
import { installCapacitorPlatform } from './kit/platform.ts';

/** 设备页的分组：id 与标题 */
const DEVICE_GROUPS: ReadonlyArray<{ id: string; title: string }> = [
  { id: 'storage', title: devicesCopy.groupStorage },
  { id: 'backup', title: devicesCopy.groupBackup },
  { id: 'update', title: devicesCopy.groupUpdate },
  { id: 'webdav', title: devicesCopy.groupWebdav },
  { id: 'lan', title: devicesCopy.groupLan },
  { id: 'maintenance', title: devicesCopy.groupMaintenance },
  { id: 'about', title: devicesCopy.groupAbout },
];

const places = (hits: readonly SettingHit[]): string[] => hits.map((hit) => `${hit.page}/${hit.group}/${hit.setting ?? ''}`);

test('空查询没有结果', () => {
  assert.deepEqual(searchSettings(''), []);
  assert.deepEqual(searchSettings('  '), []);
  assert.deepEqual(searchSettings('绝对没有这一项'), []);
});

test('两页的设置都能搜到，写明所在位置', () => {
  const [zone] = searchSettings('时区跟随设备');
  assert.deepEqual([zone?.page, zone?.group, zone?.setting], ['settings', 'time', '时区跟随设备']);
  assert.equal(zone?.where, settingsPageCopy.search.where('设置', settingsPageCopy.groups.time));
  const [backup] = searchSettings('导出备份');
  assert.deepEqual([backup?.page, backup?.group], ['devices', 'storage']);
  assert.ok(backup?.where.includes('设备与同步'));
});

test('「复制诊断信息」能搜到，指向诊断与维护', () => {
  assert.ok(places(searchSettings('复制诊断信息')).includes('devices/maintenance/复制诊断信息'));
  assert.ok(places(searchSettings('诊断信息')).includes('devices/maintenance/复制诊断信息'));
});

test('分组标题对上时列出分组本身，不带具体项', () => {
  const hit = searchSettings(settingsPageCopy.groups.reminders)[0];
  assert.equal(hit?.label, settingsPageCopy.groups.reminders);
  assert.equal(hit?.setting, undefined);
  assert.equal(hit?.where, '设置');
});

test('不分大小写，忽略首尾空白；开头就对上的排在前面', () => {
  assert.deepEqual(places(searchSettings(' api ')), places(searchSettings('API')));
  assert.ok(places(searchSettings('api')).includes('settings/ai/API 密钥'));
  const labels = searchSettings('导').map((hit) => hit.label.startsWith('导'));
  assert.ok(labels.includes(true));
  assert.deepEqual(labels, [...labels].sort((left, right) => Number(right) - Number(left)));
});

test('每个分组都能按标题搜到，指向的分组都存在', () => {
  const devices = DEVICE_GROUPS.map((group) => group.id);
  const known = { settings: SETTINGS_GROUP_IDS as readonly string[], devices };
  for (const id of SETTINGS_GROUP_IDS) {
    assert.ok(searchSettings(settingsPageCopy.groups[id]).some((hit) => hit.page === 'settings' && hit.group === id && hit.setting === undefined), id);
  }
  for (const meta of DEVICE_GROUPS) {
    assert.ok(searchSettings(meta.title).some((hit) => hit.page === 'devices' && hit.group === meta.id && hit.setting === undefined), meta.id);
  }
  for (const word of ['设', '导', '示', '时', '备', '更', 'a', 'e']) {
    for (const hit of searchSettings(word)) assert.ok(known[hit.page].includes(hit.group), `${hit.page}/${hit.group}`);
  }
});

test('当前平台没有的设置不列出', () => {
  assert.deepEqual(searchSettings('开机'), []);
  const restore = installDesktop();
  try {
    assert.ok(places(searchSettings('开机')).some((place) => place.startsWith('settings/appearance/')));
  } finally {
    restore();
  }
});

test('每晚预告只在安卓与 Windows 能搜到', () => {
  assert.deepEqual(searchSettings('每晚预告'), []);
  for (const install of [installDesktop, installCapacitorPlatform]) {
    const restore = install();
    try {
      assert.deepEqual(places(searchSettings('每晚预告')), ['settings/reminders/每晚预告明天安排'], install.name);
    } finally {
      restore();
    }
  }
});

test('上课自动静音与进度通知只在安卓能搜到', () => {
  const words = ['上课自动静音', '上课进度通知'];
  for (const word of words) assert.deepEqual(searchSettings(word), [], word);
  const restoreDesktop = installDesktop();
  try {
    for (const word of words) assert.deepEqual(searchSettings(word), [], word);
  } finally {
    restoreDesktop();
  }
  const restore = installCapacitorPlatform();
  try {
    for (const word of words) assert.deepEqual(places(searchSettings(word)), [`settings/reminders/${word}`], word);
  } finally {
    restore();
  }
});

test('预告闹钟只在安卓能搜到', () => {
  const word = '通知里可设闹钟';
  assert.deepEqual(searchSettings(word), []);
  const restoreDesktop = installDesktop();
  try {
    assert.deepEqual(searchSettings(word), []);
  } finally {
    restoreDesktop();
  }
  const restore = installCapacitorPlatform();
  try {
    assert.deepEqual(places(searchSettings(word)), [`settings/reminders/${word}`]);
  } finally {
    restore();
  }
});
