import test from 'node:test';
import assert from 'node:assert/strict';
import { GITHUB_MIRRORS, checkGithubMirror, normalizeGithubMirror } from '../src/github-mirror.ts';
import { DEFAULT_SETTINGS, readSettings, writeSettings } from '../src/settings.ts';
import { createStorage } from './kit/index.ts';

const META_KEY = 'github_mirror';

const INVALID: ReadonlyArray<[value: string, reason: RegExp]> = [
  ['http://mirror.example.com', /https:\/\//],
  ['https:mirror.example.com', /https:\/\//],
  ['https:/mirror.example.com', /https:\/\//],
  ['ftp://mirror.example.com', /https:\/\//],
  ['javascript:alert(1)', /https:\/\//],
  ['mirror.example.com', /格式不对/],
  ['https://', /格式不对/],
  ['https://user@mirror.example.com', /用户名或密码/],
  ['https://user:pass@mirror.example.com', /用户名或密码/],
  ['https://mirror.example.com/?target=', /不能带/],
  ['https://mirror.example.com?', /不能带/],
  ['https://mirror.example.com/#top', /不能带/],
  ['https://mirror.example.com/#', /不能带/],
  ['https://mirror.example.com/a b', /不能带/],
  ['https://mirror.example.com\\path', /不能带/],
];

test('镜像地址去掉首尾空白与末尾斜杠', () => {
  assert.equal(normalizeGithubMirror('https://mirror.example.com'), 'https://mirror.example.com');
  assert.equal(normalizeGithubMirror('  https://mirror.example.com/  '), 'https://mirror.example.com');
  assert.equal(normalizeGithubMirror('https://mirror.example.com/gh///'), 'https://mirror.example.com/gh');
  assert.equal(normalizeGithubMirror('   '), '');
});

test('镜像地址校验：空值与 https 地址通过', () => {
  for (const value of ['', '   ', 'https://mirror.example.com', 'https://mirror.example.com/', 'https://mirror.example.com:8443/gh']) {
    assert.equal(checkGithubMirror(value), null, value);
  }
});

test('镜像地址校验：协议、账号、查询串与片段不合法时给出原因', () => {
  for (const [value, reason] of INVALID) {
    assert.match(String(checkGithubMirror(value)), reason, value);
  }
});

test('内置镜像列表非空、不重复，每条都是规范化后的合法地址', () => {
  assert.ok(GITHUB_MIRRORS.length > 0);
  assert.equal(new Set(GITHUB_MIRRORS).size, GITHUB_MIRRORS.length);
  for (const mirror of GITHUB_MIRRORS) {
    // 空串也能通过校验，但它表示直连，不能进列表
    assert.notEqual(mirror, '');
    assert.equal(checkGithubMirror(mirror), null, mirror);
    assert.equal(normalizeGithubMirror(mirror), mirror);
  }
});

test('GitHub 镜像默认留空，保存时规范化，可清空', async () => {
  assert.equal(DEFAULT_SETTINGS.githubMirror, '');
  const storage = createStorage();
  assert.equal((await readSettings(storage)).githubMirror, '');
  assert.equal(await storage.readMeta(META_KEY), undefined, '读取默认值不写库');

  const saved = await writeSettings(storage, { githubMirror: ' https://mirror.example.com/gh/ ' });
  assert.equal(saved.githubMirror, 'https://mirror.example.com/gh');
  assert.equal(await storage.readMeta(META_KEY), 'https://mirror.example.com/gh');

  const cleared = await writeSettings(storage, { githubMirror: '' });
  assert.equal(cleared.githubMirror, '');
  assert.equal((await readSettings(storage)).githubMirror, '');
});

test('非法镜像地址写入报错，同一次的其它设置也不落库', async () => {
  const storage = createStorage();
  await writeSettings(storage, { githubMirror: 'https://mirror.example.com' });
  for (const [value, reason] of INVALID) {
    await assert.rejects(() => writeSettings(storage, { viewDays: 3, githubMirror: value }), reason, value);
  }
  assert.equal(await storage.readMeta(META_KEY), 'https://mirror.example.com');
  assert.equal(await storage.readMeta('view_days'), undefined);
});

test('库里存了非法镜像地址时按默认值读取', async () => {
  const storage = createStorage();
  for (const [value] of INVALID) {
    await storage.writeMeta(META_KEY, value);
    assert.equal((await readSettings(storage)).githubMirror, DEFAULT_SETTINGS.githubMirror, value);
  }
  await storage.writeMeta(META_KEY, 'https://mirror.example.com/');
  assert.equal((await readSettings(storage)).githubMirror, 'https://mirror.example.com', '合法值读取时规范化');
});
