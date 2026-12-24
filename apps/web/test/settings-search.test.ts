import test from 'node:test';
import assert from 'node:assert/strict';
import { searchSettings, type SettingHit } from '../src/screens/settings-search.ts';
import { SETTINGS_GROUP_IDS } from '../src/screens/settings-groups.ts';
import { settingsPageCopy } from '../src/copy/settings-page.ts';
import { installDesktop } from './kit/mcp.ts';
import { installCapacitorPlatform } from './kit/platform.ts';

const places = (hits: readonly SettingHit[]): string[] => hits.map((hit) => `${hit.group}/${hit.setting ?? ''}`);

test('空查询没有结果', () => {
  assert.deepEqual(searchSettings(''), []);
  assert.deepEqual(searchSettings('  '), []);
  assert.deepEqual(searchSettings('绝对没有这一项'), []);
});

test('偏好与存储同步类的设置都能搜到，写明所在位置', () => {
  const [zone] = searchSettings('时区跟随设备');
  assert.deepEqual([zone?.group, zone?.setting], ['time', '时区跟随设备']);
  assert.equal(zone?.where, settingsPageCopy.search.where('设置', settingsPageCopy.groups.time));
  const [backup] = searchSettings('导出备份');
  assert.deepEqual([backup?.group, backup?.setting], ['storage', '导出备份']);
  assert.equal(backup?.where, settingsPageCopy.search.where('设置', settingsPageCopy.groups.storage));
});

test('搜索结果只有分组，不再带页面', () => {
  const hits = ['设', '导', '同步', '更新'].flatMap(searchSettings);
  assert.ok(hits.length > 0);
  for (const hit of hits) assert.ok(!('page' in hit), hit.label);
});

test('「复制诊断信息」能搜到，指向诊断与维护', () => {
  assert.ok(places(searchSettings('复制诊断信息')).includes('maintenance/复制诊断信息'));
  assert.ok(places(searchSettings('诊断信息')).includes('maintenance/复制诊断信息'));
});

test('分组标题对上时列出分组本身，不带具体项', () => {
  const hit = searchSettings(settingsPageCopy.groups.reminders)[0];
  assert.equal(hit?.label, settingsPageCopy.groups.reminders);
  assert.equal(hit?.setting, undefined);
  assert.equal(hit?.where, '设置');
});

test('不分大小写，忽略首尾空白；开头就对上的排在前面', () => {
  assert.deepEqual(places(searchSettings(' api ')), places(searchSettings('API')));
  assert.ok(places(searchSettings('api')).includes('ai/API 密钥'));
  const labels = searchSettings('导').map((hit) => hit.label.startsWith('导'));
  assert.ok(labels.includes(true));
  assert.deepEqual(labels, [...labels].sort((left, right) => Number(right) - Number(left)));
});

test('每个分组都能按标题搜到，指向的分组都存在', () => {
  for (const id of SETTINGS_GROUP_IDS) {
    const own = searchSettings(settingsPageCopy.groups[id]).filter((hit) => hit.group === id && hit.setting === undefined);
    assert.equal(own.length, 1, id);
  }
  const known: readonly string[] = SETTINGS_GROUP_IDS;
  for (const word of ['设', '导', '示', '时', '备', '更', 'a', 'e']) {
    for (const hit of searchSettings(word)) assert.ok(known.includes(hit.group), hit.group);
  }
});

test('当前平台没有的设置不列出', () => {
  assert.deepEqual(searchSettings('开机'), []);
  const restore = installDesktop();
  try {
    assert.ok(places(searchSettings('开机')).some((place) => place.startsWith('appearance/')));
  } finally {
    restore();
  }
});

test('每晚预告只在安卓与 Windows 能搜到', () => {
  assert.deepEqual(searchSettings('每晚预告'), []);
  for (const install of [installDesktop, installCapacitorPlatform]) {
    const restore = install();
    try {
      assert.deepEqual(places(searchSettings('每晚预告')), ['reminders/每晚预告明天安排'], install.name);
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
    for (const word of words) assert.deepEqual(places(searchSettings(word)), [`reminders/${word}`], word);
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
    assert.deepEqual(places(searchSettings(word)), [`reminders/${word}`]);
  } finally {
    restore();
  }
});
