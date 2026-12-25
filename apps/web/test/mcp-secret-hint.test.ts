import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mcpCopy as copy } from '../src/copy/mcp.ts';
import { setSecretStoreForTests } from '../src/lib/credentials.ts';
import { secretHint } from '../src/mcp/secret-hint.ts';
import { cipherStore } from './kit/mcp.ts';

beforeEach(() => setSecretStoreForTests(cipherStore()));
afterEach(() => setSecretStoreForTests(undefined));

const sealed = (text: string): string => `enc:v1:cipher(${text})`;

test('没有机密：不显示', async () => {
  assert.equal(await secretHint({ kind: 'http', secret: '' }), null);
  assert.equal(await secretHint({ kind: 'stdio', secret: '' }), null);
});

test('长令牌：只显示末 4 位', async () => {
  assert.equal(await secretHint({ kind: 'http', secret: sealed('tk-abcdefgh-9xYz') }), copy.tokenTail('9xYz'));
});

test('短令牌：只说明已保存，不露出内容', async () => {
  assert.equal(await secretHint({ kind: 'http', secret: sealed('tk-1') }), copy.tokenSaved);
});

test('环境变量：只列名称，不含值', async () => {
  const secret = sealed(JSON.stringify({ API_KEY: 'value-of-api-key', REGION: 'cn-east' }));
  const hint = await secretHint({ kind: 'stdio', secret });
  assert.equal(hint, copy.envNames(['API_KEY', 'REGION']));
  assert.doesNotMatch(hint!, /value-of-api-key|-key|cn-east/);
});

test('空环境变量：不显示', async () => {
  assert.equal(await secretHint({ kind: 'stdio', secret: sealed('{}') }), null);
});

test('解密失败：返回说明，不抛出', async () => {
  assert.equal(await secretHint({ kind: 'http', secret: 'enc:v1:broken' }), copy.secretUnreadable);
  assert.equal(await secretHint({ kind: 'stdio', secret: 'enc:v1:broken' }), copy.secretUnreadable);
  setSecretStoreForTests(null);
  assert.equal(await secretHint({ kind: 'http', secret: sealed('tk-abcdefgh-9xYz') }), copy.secretUnreadable);
});
