import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GITHUB_MIRROR_AUTO,
  GITHUB_MIRROR_DIRECT,
  checkGithubMirror,
  checkGithubMirrorSetting,
  isCustomGithubMirror,
  normalizeGithubMirror,
  normalizeGithubMirrorSetting,
} from '../src/github-mirror.ts';
import { DEFAULT_SETTINGS, readSettings, writeSettings } from '../src/settings.ts';
import { createStorage } from './kit/index.ts';

const META_KEY = 'github_mirror';

const INVALID: ReadonlyArray<[value: string, reason: RegExp]> = [
  ['http://mirror.example.com', /https:\/\//],
  ['https:mirror.example.com', /https:\/\//],
  ['https:/mirror.example.com', /https:\/\//],
  ['ftp://mirror.example.com', /https:\/\//],
  ['javascript:alert(1)', /https:\/\//],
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

test('不带协议的域名是镜像代号，不是镜像地址', () => {
  assert.match(String(checkGithubMirror('mirror.example.com')), /格式不对/);
  assert.equal(checkGithubMirrorSetting('mirror.example.com'), null);
  assert.equal(isCustomGithubMirror('mirror.example.com'), false);
  assert.equal(isCustomGithubMirror('https://mirror.example.com'), true);
  for (const value of ['Mirror.example.com', '-mirror', 'a b', 'a/b', 'a'.repeat(81)]) {
    assert.notEqual(checkGithubMirrorSetting(value), null, value);
  }
});

test('旧值迁移：空串改为直连，内置镜像地址改为代号，其他地址保留', () => {
  for (const [old, now] of [
    ['', GITHUB_MIRROR_DIRECT],
    ['https://gh-proxy.com', 'gh-proxy.com'],
    ['https://gh-proxy.com/', 'gh-proxy.com'],
    ['https://ghfast.top', 'https://ghfast.top'],
    ['https://mirror.example.com/gh/', 'https://mirror.example.com/gh'],
    [GITHUB_MIRROR_AUTO, GITHUB_MIRROR_AUTO],
    [GITHUB_MIRROR_DIRECT, GITHUB_MIRROR_DIRECT],
    ['ghproxy.net', 'ghproxy.net'],
  ] as const) {
    assert.equal(normalizeGithubMirrorSetting(old), now, old);
  }
});

test('与对象内置属性同名的镜像代号照常处理', () => {
  assert.equal(normalizeGithubMirrorSetting('constructor'), 'constructor');
  assert.equal(checkGithubMirrorSetting('constructor'), null);
});

test('镜像设置项：自动、直连与合法地址通过，auto 本身不是镜像地址', () => {
  for (const value of [GITHUB_MIRROR_AUTO, GITHUB_MIRROR_DIRECT, '', 'https://mirror.example.com']) {
    assert.equal(checkGithubMirrorSetting(value), null, value);
  }
  for (const [value, reason] of INVALID) assert.match(String(checkGithubMirrorSetting(value)), reason, value);
  assert.notEqual(checkGithubMirror(GITHUB_MIRROR_AUTO), null);
});

test('GitHub 镜像默认自动，保存时规范化', async () => {
  assert.equal(DEFAULT_SETTINGS.githubMirror, GITHUB_MIRROR_AUTO);
  const storage = createStorage();
  assert.equal((await readSettings(storage)).githubMirror, GITHUB_MIRROR_AUTO);
  assert.equal(await storage.readMeta(META_KEY), undefined, '读取默认值不写库');

  const saved = await writeSettings(storage, { githubMirror: ' https://mirror.example.com/gh/ ' });
  assert.equal(saved.githubMirror, 'https://mirror.example.com/gh');
  assert.equal(await storage.readMeta(META_KEY), 'https://mirror.example.com/gh');
});

test('GitHub 镜像可改直连与改回自动；库里的旧值读取时换成现在的写法', async () => {
  const storage = createStorage();
  for (const [old, now] of [
    ['', GITHUB_MIRROR_DIRECT],
    ['https://gh-proxy.com', 'gh-proxy.com'],
    ['https://ghfast.top', 'https://ghfast.top'],
  ] as const) {
    await storage.writeMeta(META_KEY, old);
    assert.equal((await readSettings(storage)).githubMirror, now, old);
  }

  for (const value of [GITHUB_MIRROR_AUTO, GITHUB_MIRROR_DIRECT, 'ghproxy.net']) {
    assert.equal((await writeSettings(storage, { githubMirror: value })).githubMirror, value);
    assert.equal(await storage.readMeta(META_KEY), value);
    assert.equal((await readSettings(storage)).githubMirror, value);
  }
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
