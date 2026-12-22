import test from 'node:test';
import assert from 'node:assert/strict';
import { crossedVersionNotes, groupNotes, parseReleaseHistory, versionsBetween } from '../src/lib/update-notes.ts';
import type { UpdateManifest } from '../src/update.ts';

const item = (version: string) => ({ version, date: '2026-10-01', notes: `- ${version} 的内容` });
const versionsOf = (items: readonly { version: string }[]) => items.map(({ version }) => version);

function manifest(patch: Partial<UpdateManifest> = {}): UpdateManifest {
  return { channel: 'release', version: '1.3.0', notes: '- 新内容', ...patch };
}

test('分组：按小节拆开，只数顶层条目，去掉渠道行', () => {
  const groups = groupNotes(
    [
      '渠道 dev · 来源 dev · 提交 abc1234',
      '',
      '### 新增',
      '- 第一条',
      '  - 子条目',
      '- 第二条',
      '',
      '### 修复',
      '- 第三条',
    ].join('\r\n'),
  );
  assert.deepEqual(
    groups.map(({ title, count }) => [title, count]),
    [['新增', 2], ['修复', 1]],
  );
  assert.equal(groups[0]?.body, '- 第一条\n  - 子条目\n- 第二条');
});

test('分组：空小节丢掉，小节之外的正文单独成组', () => {
  assert.deepEqual(groupNotes('### 新增\n\n### 修复\n- 一条\n'), [{ title: '修复', count: 1, body: '- 一条' }]);
  assert.deepEqual(groupNotes('开头说明\n\n### 修复\n- 一条'), [
    { title: null, count: 0, body: '开头说明' },
    { title: '修复', count: 1, body: '- 一条' },
  ]);
  assert.deepEqual(groupNotes('- 甲\n- 乙'), [{ title: null, count: 2, body: '- 甲\n- 乙' }]);
  assert.deepEqual(groupNotes(''), []);
  assert.deepEqual(groupNotes('渠道 dev · 来源 dev · 提交 abc1234'), []);
});

test('分组：更深的标题留在所属小节里', () => {
  const groups = groupNotes('### 新增\n#### 课表\n- 一条');
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.body, '#### 课表\n- 一条');
});

test('往期说明：丢掉不合格的条目，不抛错', () => {
  const good = item('1.2.0');
  const value = [
    good,
    null,
    'text',
    3,
    [],
    {},
    { ...good, version: 1 },
    { ...good, version: 'dev-latest' },
    { ...good, date: undefined },
    { ...good, notes: '  ' },
    { ...good, notes: ['x'] },
  ];
  assert.deepEqual(parseReleaseHistory(value), [good]);
  for (const bad of [undefined, null, 'x', 1, {}, { 0: good }]) assert.deepEqual(parseReleaseHistory(bad), []);
});

test('版本区间：不含起点，含终点，新的在前', () => {
  const notes = ['1.0.0', '1.10.0', '1.2.0', '1.9.0', '1.11.0'].map((version) => ({ version, date: null, body: '-' }));
  assert.deepEqual(versionsOf(versionsBetween(notes, '1.0.0', '1.10.0')), ['1.10.0', '1.9.0', '1.2.0']);
  assert.deepEqual(versionsBetween(notes, '1.10.0', '1.10.0'), []);
  assert.deepEqual(versionsBetween(notes, '', '1.10.0'), [], '起点读不出版本号');
});

test('版本区间：测试版与开发版后缀按基础版本比较', () => {
  const notes = ['1.2.0', '1.1.0', '1.0.0'].map((version) => ({ version, date: null, body: '-' }));
  assert.deepEqual(versionsOf(versionsBetween(notes, '1.0.0.202611200803', '1.2.0-beta.3')), ['1.2.0', '1.1.0']);
  assert.deepEqual(versionsOf(versionsBetween(notes, '1.1.0-beta.1', '1.2.0.202611200803')), ['1.2.0']);
});

test('跨版本：新版本在前，再列中间各版，不含已有的版本', () => {
  const history = ['1.0.0', '1.2.0', '1.1.0', '0.9.0', '1.4.0'].map(item);
  const result = crossedVersionNotes(manifest({ history }), '1.0.0');
  assert.deepEqual(versionsOf(result), ['1.3.0', '1.2.0', '1.1.0']);
  assert.equal(result[0]?.body, '- 新内容');
  assert.deepEqual(result[1], { version: '1.2.0', date: '2026-10-01', body: '- 1.2.0 的内容' });
});

test('跨版本：历史里也有目标版本时不重复', () => {
  const history = ['1.3.0', '1.2.0'].map(item);
  assert.deepEqual(versionsOf(crossedVersionNotes(manifest({ history }), '1.1.0')), ['1.3.0', '1.2.0']);
  assert.deepEqual(
    versionsOf(crossedVersionNotes(manifest({ version: '1.3.0-beta.2', history }), '1.1.0')),
    ['1.3.0-beta.2', '1.2.0'],
  );
});

test('跨版本：清单没有说明时用历史里的目标版本', () => {
  const history = ['1.3.0', '1.2.0'].map(item);
  for (const notes of ['', '  \n']) {
    const result = crossedVersionNotes(manifest({ notes, history }), '1.1.0');
    assert.deepEqual(versionsOf(result), ['1.3.0', '1.2.0']);
    assert.equal(result[0]?.body, '- 1.3.0 的内容');
  }
});

test('跨版本：开发版同号更新只列新内容', () => {
  const history = ['1.3.0', '1.2.0'].map(item);
  const result = crossedVersionNotes(
    manifest({ channel: 'dev', version: '1.3.0.202612220900', history }),
    '1.3.0.202612210900',
  );
  assert.deepEqual(versionsOf(result), ['1.3.0.202612220900']);
});

test('跨版本：没有清单、没有历史', () => {
  assert.deepEqual(crossedVersionNotes(null, '1.0.0'), []);
  assert.deepEqual(versionsOf(crossedVersionNotes(manifest(), '1.0.0')), ['1.3.0']);
  assert.deepEqual(crossedVersionNotes({ channel: 'release', version: '1.3.0' }, '1.0.0'), []);
});

test('跨版本：发布日期按北京时间', () => {
  const dateFor = (iso: string) => crossedVersionNotes(manifest({ releasedAt: Date.parse(iso) }), '1.0.0')[0]?.date;
  assert.equal(dateFor('2026-10-14T15:59:00Z'), '2026-10-14');
  assert.equal(dateFor('2026-10-14T16:00:00Z'), '2026-10-15');
  assert.equal(crossedVersionNotes(manifest(), '1.0.0')[0]?.date, null);
});
