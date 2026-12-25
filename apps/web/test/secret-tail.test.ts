import test from 'node:test';
import assert from 'node:assert/strict';
import { secretTail } from '../src/lib/secret-tail.ts';

test('密钥末尾：不足 12 位不显示，否则取末 4 位', () => {
  assert.equal(secretTail(''), null);
  assert.equal(secretTail('sk-45678901'), null);
  assert.equal(secretTail('sk-456789012'), '9012');
  assert.equal(secretTail(`sk-${'x'.repeat(40)}wxyz`), 'wxyz');
});

test('密钥末尾：首尾空白不算长度，也不会显示出来', () => {
  assert.equal(secretTail('  sk-45678901  '), null);
  assert.equal(secretTail(' sk-456789012\n'), '9012');
});
