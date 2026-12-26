import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLATFORMS, deriveGiveKey } from './give-key.mjs';

const SCRIPT = fileURLToPath(new URL('./give-key.mjs', import.meta.url));
/** 字节 00..1f */
const MASTER = Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString('hex');
const RELEASE_KEY = '42f98439aeab09d9743f55ccd192eb6c6c0250ba1b095c89d8cc346a4075688d';
const BETA_KEY = 'bcb9ccf719356ec6dc2bf054ceef95b31c8b08f58cd2aa312a16c5bd5709fee6';
const HEADER_SHAPE = /^X-[0-9a-f]{12}$/;

/** 在子进程里跑脚本；`written` 是环境变量文件里追加的内容，没写过时为 null。 */
function runScript({ master, args = [], withEnvFile = true, before }) {
  const dir = mkdtempSync(join(tmpdir(), 'give-key-'));
  try {
    const envFile = join(dir, 'env');
    if (before !== undefined) writeFileSync(envFile, before);
    const env = { ...process.env };
    delete env.GIVE_KEY;
    delete env.GITHUB_ENV;
    if (master !== undefined) env.GIVE_KEY = master;
    if (withEnvFile) env.GITHUB_ENV = envFile;
    const result = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      written: existsSync(envFile) ? readFileSync(envFile, 'utf8') : null,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('密钥按版本与平台分开，与原生端用同一组向量', () => {
  const release = deriveGiveKey(MASTER, '0.17.0', 'windows');
  assert.equal(release.from, '0.17.0/windows');
  assert.equal(release.key, RELEASE_KEY);
  const beta = deriveGiveKey(MASTER, '0.17.0-beta.1', 'windows');
  assert.equal(beta.from, '0.17.0-beta.1/windows');
  assert.equal(beta.key, BETA_KEY);
  assert.notEqual(deriveGiveKey(MASTER, '0.17.0', 'android').key, RELEASE_KEY);
});

test('请求头名各版本、平台相同，换总密钥才变', () => {
  const headers = PLATFORMS.flatMap((platform) =>
    ['0.17.0', '0.18.0'].map((version) => deriveGiveKey(MASTER, version, platform).header),
  );
  assert.ok(headers.every((header) => HEADER_SHAPE.test(header)), '请求头名形状不对');
  assert.equal(new Set(headers).size, 1);
  assert.ok(deriveGiveKey('ff'.repeat(32), '0.17.0', 'windows').header !== headers[0], '换总密钥后请求头名没有变');
});

test('总密钥、版本号、平台格式不对时报错，报错不带总密钥', () => {
  for (const master of ['', 'abc', MASTER.toUpperCase(), `${MASTER}00`, `${MASTER}\n`]) {
    assert.throws(
      () => deriveGiveKey(master, '0.17.0', 'windows'),
      (error) => /GIVE_KEY/.test(error.message) && (master === '' || !error.message.includes(master)),
    );
  }
  for (const version of ['', '0.17.0/x', '0.17.0\nA=1', 'x'.repeat(41)]) {
    assert.throws(() => deriveGiveKey(MASTER, version, 'windows'), /版本号格式不对/);
  }
  for (const platform of ['', 'web', 'Windows']) assert.throws(() => deriveGiveKey(MASTER, '0.17.0', platform), /平台只能是/);
});

test('没有配置总密钥：退出 0，不写环境变量', () => {
  for (const master of [undefined, '', '  ']) {
    const result = runScript({ master, args: ['--version=0.17.0', '--platform=windows'] });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.written, null);
    assert.doesNotMatch(result.stdout, /add-mask/);
  }
});

test('配置后先遮住密钥与请求头名，再追加环境变量', () => {
  const result = runScript({ master: `${MASTER}\n`, args: ['--version=0.17.0', '--platform=windows'], before: 'OLD=1\n' });
  assert.equal(result.status, 0, result.stderr);
  const [old, from, key, header, ...rest] = result.written.split('\n');
  assert.equal(old, 'OLD=1');
  assert.equal(from, 'DT_GIVE_FROM=0.17.0/windows');
  assert.equal(key, `DT_GIVE_KEY=${RELEASE_KEY}`);
  assert.deepEqual(rest, ['']);
  const name = header.replace(/^DT_GIVE_HEADER=/, '');
  assert.ok(HEADER_SHAPE.test(name), '请求头名形状不对');

  const lines = result.stdout.trim().split('\n');
  assert.equal(lines[0], `::add-mask::${RELEASE_KEY}`);
  assert.ok(lines[1] === `::add-mask::${name}`, '第二行没有遮住请求头名');
  // 遮住之后的输出里不再出现
  const later = lines.slice(2).join('\n') + result.stderr;
  assert.ok(![RELEASE_KEY, name, MASTER].some((secret) => later.includes(secret)), '遮住之后又输出了密钥');
});

test('参数不全或不在 GitHub Actions 里：报错退出，不写环境变量', () => {
  for (const args of [[], ['--version=0.17.0'], ['--version=0.17.0', '--platform=web']]) {
    const result = runScript({ master: MASTER, args });
    assert.notEqual(result.status, 0);
    assert.equal(result.written, null);
    assert.ok(!(result.stdout + result.stderr).includes(MASTER), '报错带出了总密钥');
  }
  const outside = runScript({ master: MASTER, args: ['--version=0.17.0', '--platform=windows'], withEnvFile: false });
  assert.notEqual(outside.status, 0);
  assert.doesNotMatch(outside.stdout, /add-mask/);
});
