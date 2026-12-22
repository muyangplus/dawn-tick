import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { SIGNED_VERSION_FILE, VERSION_JSON_FILE, listArtifacts, writeVersionJson } from './version-json.mjs';
import {
  SIGNED_VERSION_SCHEMA,
  generateSigningKey,
  readPublicKeys,
  signManifest,
  verifySignedManifest,
  writeSignedManifest,
} from './sign-manifest.mjs';

function keyPair(namedCurve = 'prime256v1') {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    text: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}

function withTempDir(run) {
  const dir = mkdtempSync(join(tmpdir(), 'sign-manifest-'));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 在 out 目录放齐产物并生成 version.json，返回原始字节。 */
function seedVersion(dir) {
  for (const suffix of ['windows-x64-setup.exe', 'windows-x64-portable.zip', 'android-arm64.apk', 'android-arm32.apk', 'web.zip']) {
    writeFileSync(join(dir, `DawnTick-0.6.6-release-${suffix}`), `内容：${suffix}\n`);
  }
  writeVersion(dir);
  return readFileSync(join(dir, VERSION_JSON_FILE));
}

function writeVersion(dir) {
  writeVersionJson({
    outDir: dir,
    channel: 'release',
    version: '0.6.6',
    tag: 'v0.6.6',
    notes: '发布说明',
    commit: 'abcdef1234567890',
    releasedAt: 1_760_000_000_000,
  });
}

/** 改掉 base64 内容里的一个字节。 */
function flipByte(base64, index = 0) {
  const bytes = Buffer.from(base64, 'base64');
  bytes[index] ^= 1;
  return bytes.toString('base64');
}

function thrownBy(run) {
  try {
    run();
  } catch (error) {
    return error;
  }
  return assert.fail('应当报错');
}

/** 报错连同堆栈与 cause 都不能带私钥正文。 */
function assertNoKeyMaterial(error, pem) {
  const text = inspect(error, { depth: null });
  for (const line of pem.split('\n').filter((item) => item !== '' && !item.startsWith('-----'))) {
    assert.equal(text.includes(line.slice(0, 16)), false, '报错里出现了私钥内容');
  }
  assert.equal(text.includes('BEGIN'), false);
}

test('signManifest：payload 是原始字节，签名为 64 字节定长格式且能验过', () => {
  const key = keyPair();
  const bytes = Buffer.from('{\n  "版本": "0.6.6"\n}\n');
  const envelope = signManifest(bytes, key.pem, [key.text]);
  assert.deepEqual(Object.keys(envelope), ['schema', 'payload', 'signature']);
  assert.equal(envelope.schema, SIGNED_VERSION_SCHEMA);
  assert.deepEqual(Buffer.from(envelope.payload, 'base64'), bytes);
  assert.equal(Buffer.from(envelope.signature, 'base64').length, 64);
  assert.equal(verifySignedManifest(envelope, bytes, [key.text]), true);
  assert.equal(verifySignedManifest(envelope, bytes, [keyPair().text, key.text]), true, '多个公钥任意一个验过即可');
});

test('verifySignedManifest：篡改内容或签名、公钥不符、格式不对都不通过', () => {
  const key = keyPair();
  const bytes = Buffer.from('{"version":"0.6.6"}');
  const forged = Buffer.from('{"version":"9.9.9"}');
  const envelope = signManifest(bytes, key.pem, [key.text]);
  const keys = [key.text];

  assert.equal(verifySignedManifest(envelope, forged, keys), false, '与 version.json 不一致');
  assert.equal(verifySignedManifest({ ...envelope, payload: forged.toString('base64') }, forged, keys), false);
  assert.equal(verifySignedManifest({ ...envelope, signature: flipByte(envelope.signature) }, bytes, keys), false);
  assert.equal(verifySignedManifest({ ...envelope, signature: '' }, bytes, keys), false);
  assert.equal(verifySignedManifest(envelope, bytes, [keyPair().text]), false);
  assert.equal(verifySignedManifest(envelope, bytes, []), false);
  assert.equal(verifySignedManifest({ ...envelope, schema: 2 }, bytes, keys), false);
  assert.equal(verifySignedManifest(null, bytes, keys), false);
  assert.equal(verifySignedManifest({}, bytes, keys), false);
});

test('signManifest：私钥不配套、不是 PEM、不是 P-256 时报错且不带私钥内容', () => {
  const key = keyPair();
  const bytes = Buffer.from('{}');

  const mismatched = thrownBy(() => signManifest(bytes, key.pem, [keyPair().text]));
  assert.match(mismatched.message, /与客户端内置公钥不配套/);
  assertNoKeyMaterial(mismatched, key.pem);

  const body = key.pem.split('\n')[1];
  const damaged = `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
  for (const text of [body, damaged]) {
    const error = thrownBy(() => signManifest(bytes, text, [key.text]));
    assert.match(error.message, /不是有效的 PEM 私钥/);
    assertNoKeyMaterial(error, key.pem);
  }

  const p384 = keyPair('secp384r1');
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  for (const pem of [p384.pem, rsa]) {
    const error = thrownBy(() => signManifest(bytes, pem, [p384.text]));
    assert.match(error.message, /不是 P-256 私钥/);
    assertNoKeyMaterial(error, pem);
  }
});

test('writeSignedManifest：没有内置公钥时跳过，有公钥而缺私钥时报错', () =>
  withTempDir((dir) => {
    seedVersion(dir);
    const key = keyPair();
    assert.equal(writeSignedManifest({ outDir: dir, privateKeyPem: key.pem, publicKeys: [] }), false);
    assert.equal(writeSignedManifest({ outDir: dir, publicKeys: [] }), false);
    for (const privateKeyPem of [undefined, '', ' \n']) {
      assert.throws(
        () => writeSignedManifest({ outDir: dir, privateKeyPem, publicKeys: [key.text] }),
        /缺少 UPDATE_SIGNING_KEY/,
      );
    }
    assert.throws(
      () => writeSignedManifest({ outDir: dir, privateKeyPem: keyPair().pem, publicKeys: [key.text] }),
      /不配套/,
    );
    assert.equal(existsSync(join(dir, SIGNED_VERSION_FILE)), false, '跳过或报错时不留下文件');
  }));

test('writeSignedManifest：只新增 version.signed.json，version.json 保持原样', () =>
  withTempDir((dir) => {
    const bytes = seedVersion(dir);
    const key = keyPair();
    assert.equal(writeSignedManifest({ outDir: dir, privateKeyPem: key.pem, publicKeys: [key.text] }), true);

    assert.deepEqual(readFileSync(join(dir, VERSION_JSON_FILE)), bytes);
    assert.deepEqual(Object.keys(JSON.parse(bytes.toString('utf8'))).sort(), [
      'artifacts',
      'channel',
      'checksums',
      'commit',
      'files',
      'notes',
      'releasedAt',
      'schema',
      'tag',
      'version',
    ]);
    const envelope = JSON.parse(readFileSync(join(dir, SIGNED_VERSION_FILE), 'utf8'));
    assert.equal(verifySignedManifest(envelope, bytes, [key.text]), true);

    // 目录里已有签名文件时重新生成清单，它不算产物
    assert.equal(listArtifacts(dir).some((item) => JSON.stringify(item).includes(SIGNED_VERSION_FILE)), false);
    writeVersion(dir);
    assert.deepEqual(readFileSync(join(dir, VERSION_JSON_FILE)), bytes);
  }));

test('generateSigningKey：写出可用的私钥并追加公钥', () =>
  withTempDir((dir) => {
    const publicKeysFile = join(dir, 'public-keys.json');
    const privateKeyFile = join(dir, 'keys', 'update-signing.pem');
    const old = keyPair().text;
    writeFileSync(publicKeysFile, JSON.stringify([old]));

    const text = generateSigningKey({ privateKeyFile, publicKeysFile });
    assert.deepEqual(readPublicKeys(publicKeysFile), [old, text], '旧公钥保留');
    assert.equal(readFileSync(publicKeysFile, 'utf8').includes('PRIVATE'), false);
    if (process.platform !== 'win32') assert.equal(statSync(privateKeyFile).mode & 0o777, 0o600);

    const bytes = Buffer.from('{}');
    const envelope = signManifest(bytes, readFileSync(privateKeyFile, 'utf8'), readPublicKeys(publicKeysFile));
    assert.equal(verifySignedManifest(envelope, bytes, [text]), true);
  }));

test('generateSigningKey：已有私钥时报错，私钥与公钥列表都不改', () =>
  withTempDir((dir) => {
    const publicKeysFile = join(dir, 'public-keys.json');
    const privateKeyFile = join(dir, 'update-signing.pem');
    writeFileSync(publicKeysFile, '[]\n');
    writeFileSync(privateKeyFile, '已有私钥');
    assert.throws(() => generateSigningKey({ privateKeyFile, publicKeysFile }), /密钥已存在/);
    assert.equal(readFileSync(privateKeyFile, 'utf8'), '已有私钥');
    assert.equal(readFileSync(publicKeysFile, 'utf8'), '[]\n');
  }));
