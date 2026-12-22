import test from 'node:test';
import assert from 'node:assert/strict';
import { updateTaskCopy } from '../src/copy/update-task.ts';
import { openSignedManifest } from '../src/lib/signed-manifest.ts';
import { createSigningKey } from './kit/signing.ts';

const MANIFEST = { schema: 2, channel: 'release', version: '0.6.6', notes: '新增：课表 😀' };
const key = createSigningKey();
const other = createSigningKey();

function base64Of(text: string): string {
  return Buffer.from(text).toString('base64');
}

function flipByte(base64: string): string {
  const bytes = Buffer.from(base64, 'base64');
  bytes[0]! ^= 1;
  return bytes.toString('base64');
}

test('发布脚本签的清单在客户端验过，内容原样取回', async () => {
  const opened = await openSignedManifest(key.sign(MANIFEST), [key.publicKey]);
  assert.deepEqual(opened, { ok: true, value: MANIFEST });
});

test('多个公钥任意一个验过即可，无效的公钥跳过', async () => {
  const envelope = key.sign(MANIFEST);
  assert.equal((await openSignedManifest(envelope, [other.publicKey, key.publicKey])).ok, true);
  assert.equal((await openSignedManifest(envelope, [key.publicKey, other.publicKey])).ok, true);
  assert.equal((await openSignedManifest(envelope, ['不是 base64', base64Of('不是公钥'), key.publicKey])).ok, true);
});

test('公钥不符、没有公钥、内容或签名被改时签名不符', async () => {
  const envelope = key.sign(MANIFEST);
  const mismatch = { ok: false, error: updateTaskCopy.signatureMismatch };
  const keys = [key.publicKey];
  assert.deepEqual(await openSignedManifest(envelope, [other.publicKey]), mismatch);
  assert.deepEqual(await openSignedManifest(envelope, []), mismatch);
  const forged = base64Of(JSON.stringify({ ...MANIFEST, version: '9.9.9' }));
  assert.deepEqual(await openSignedManifest({ ...envelope, payload: forged }, keys), mismatch);
  assert.deepEqual(await openSignedManifest({ ...envelope, signature: flipByte(envelope.signature) }, keys), mismatch);
  assert.deepEqual(await openSignedManifest({ ...envelope, signature: other.sign(MANIFEST).signature }, keys), mismatch);
});

test('外层格式不对时按清单格式错误处理', async () => {
  const envelope = key.sign(MANIFEST);
  const broken: unknown[] = [
    null,
    undefined,
    '<html></html>',
    [envelope],
    {},
    MANIFEST,
    { ...envelope, schema: 2 },
    { ...envelope, payload: MANIFEST },
    { ...envelope, payload: '不是 base64' },
    { ...envelope, signature: undefined },
    { ...envelope, signature: '不是 base64' },
    { ...envelope, signature: base64Of('太短') },
  ];
  for (const value of broken) {
    assert.deepEqual(
      await openSignedManifest(value, [key.publicKey]),
      { ok: false, error: updateTaskCopy.manifestInvalid },
      JSON.stringify(value),
    );
  }
});

test('签名有效但内容不是 JSON 时按清单格式错误处理', async () => {
  const envelope = key.signBytes(new TextEncoder().encode('不是 JSON'));
  assert.deepEqual(await openSignedManifest(envelope, [key.publicKey]), {
    ok: false,
    error: updateTaskCopy.manifestInvalid,
  });
});
