import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsPageCopy } from '../src/copy/settings-page.ts';
import { SETTINGS_GROUP_IDS, SETTINGS_SECTIONS } from '../src/screens/settings-groups.ts';

test('设置页四个分段都有标题，分组不重复', () => {
  assert.deepEqual(SETTINGS_SECTIONS.map((section) => section.title), ['课程', '提醒与显示', '数据与同步', '其他']);
  for (const section of SETTINGS_SECTIONS) assert.ok(section.groups.length > 0, section.id);
  assert.equal(new Set(SETTINGS_GROUP_IDS).size, SETTINGS_GROUP_IDS.length);
});

test('原「设备与同步」的七组都在设置里，每组都有标题', () => {
  const ids: readonly string[] = SETTINGS_GROUP_IDS;
  for (const id of ['storage', 'backup', 'update', 'webdav', 'lan', 'maintenance', 'about']) assert.ok(ids.includes(id), id);
  assert.deepEqual([...ids].sort(), Object.keys(settingsPageCopy.groups).sort());
  assert.equal(settingsPageCopy.groups.semesters, '学期与课程');
});
