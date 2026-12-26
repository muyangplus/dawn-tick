import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptEntryPath, adaptHost, buildAdaptPack, type AdaptPackInput } from '../src/import/adapt-pack.ts';

const INPUT: AdaptPackInput = {
  school: ' 示例大学 ',
  host: 'https://jw.example.edu.cn',
  system: 'jwglxt',
  by: 'auto',
  page: { page: '<table></table>', chars: 15, consistent: true },
  app: { version: '0.17.0', platform: 'web' },
};

test('教务网址只留协议、域名与端口', () => {
  assert.equal(adaptHost('https://jw.example.edu.cn/jwglxt/kb?xh=20260001#top'), 'https://jw.example.edu.cn');
  assert.equal(adaptHost('http://jw.example.edu.cn:8080/a'), 'http://jw.example.edu.cn:8080');
  assert.equal(adaptHost(' jw.example.edu.cn/login '), 'https://jw.example.edu.cn');
  assert.equal(adaptHost('https://user:pass@jw.example.edu.cn/'), 'https://jw.example.edu.cn');
});

test('不是网址的内容返回 null', () => {
  for (const raw of [null, undefined, '', '  ', 'javascript:1', 'javascript:alert(1)', 'about:blank', 'file:///a.b', 'localhost', '示例大学', 'https://']) {
    assert.equal(adaptHost(raw), null, String(raw));
    assert.equal(adaptEntryPath(raw), null, String(raw));
  }
});

test('登录入口去掉参数与会话号', () => {
  const base = 'https://jw.example.edu.cn';
  assert.equal(adaptEntryPath(`${base}/jwglxt/xtgl/login_slogin.html?time=1&xh=20260001#a`), '/jwglxt/xtgl/login_slogin.html');
  assert.equal(adaptEntryPath(`${base}/jsxsd/;jsessionid=ABCDEF0123456789ABCDEF`), '/jsxsd/');
  assert.equal(adaptEntryPath(`${base}/a;jsessionid=1F2E/login.do;x=1`), '/a/login.do');
});

test('入口可能指向个人时整个不带', () => {
  const base = 'https://jw.example.edu.cn';
  for (const path of ['', '/', '/;jsessionid=1', '/stu/20260001/kb', '/x12345', '/s/a1b2c3d4e5f6a7b8c9d0/home', '/(S(abc))/default.aspx', '/%E6%9D%8E', `/${'a/'.repeat(120)}`]) {
    assert.equal(adaptEntryPath(base + path), null, path);
  }
  assert.equal(adaptEntryPath(`${base}/kb/1234/index`), '/kb/1234/index');
});

test('没填的可选项不出现', () => {
  assert.deepEqual(buildAdaptPack(INPUT), {
    version: 1,
    school: '示例大学',
    host: 'https://jw.example.edu.cn',
    system: 'jwglxt',
    by: 'auto',
    mapping: null,
    page: '<table></table>',
    app: { version: '0.17.0', platform: 'web' },
  });
  const empty = buildAdaptPack({ ...INPUT, entry: null, periods: [], mapping: null });
  assert.equal('entry' in empty || 'periods' in empty, false);
});

test('只带约定的字段，多余的不进请求', () => {
  const pack = buildAdaptPack({
    ...INPUT,
    entry: '/login',
    mapping: { headerRow: 0, dayStartColumn: 1, dayCount: 7, periodColumn: null, dayLabels: ['李示例'] } as never,
    periods: [{ periodNo: 1, start: '08:00', end: '08:45', id: '20260001' } as never],
    app: { version: '0.17.0', platform: 'windows', user: '李示例' } as never,
    student: '李示例',
  } as AdaptPackInput);
  assert.deepEqual(Object.keys(pack).toSorted(), ['app', 'by', 'entry', 'host', 'mapping', 'page', 'periods', 'school', 'system', 'version']);
  assert.deepEqual(pack.mapping, { headerRow: 0, dayStartColumn: 1, dayCount: 7, periodColumn: null });
  assert.deepEqual(pack.periods, [{ periodNo: 1, start: '08:00', end: '08:45' }]);
  assert.deepEqual(pack.app, { version: '0.17.0', platform: 'windows' });
});

test('校名最多 40 字，作息最多 24 项', () => {
  const pack = buildAdaptPack({
    ...INPUT,
    school: '𠮷'.repeat(50),
    periods: Array.from({ length: 30 }, (_, index) => ({ periodNo: index + 1, start: '08:00', end: '08:45' })),
  });
  assert.equal([...pack.school].length, 40);
  assert.equal(pack.periods?.length, 24);
});
