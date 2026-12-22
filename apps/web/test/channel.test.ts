import test from 'node:test';
import assert from 'node:assert/strict';
import { CHANNEL, CHANNEL_LABEL, FEATURES, appVersion, featureVisible, type Channel } from '../src/channel.ts';

test('未注入渠道时默认开发版', () => {
  assert.equal(CHANNEL, 'dev');
  assert.equal(CHANNEL_LABEL.dev, '开发版');
});

test('诊断入口在正式版隐藏', () => {
  assert.equal(featureVisible('diagnostics', 'dev'), true);
  assert.equal(featureVisible('diagnostics', 'beta'), true);
  assert.equal(featureVisible('diagnostics', 'release'), false);
});

test('功能表含诊断、AI 与外部服务三项', () => {
  assert.deepEqual(Object.keys(FEATURES), ['diagnostics', 'ai', 'mcp']);
});

test('外部服务（MCP）只在 dev 渠道可见', () => {
  assert.equal(featureVisible('mcp', 'dev'), true);
  assert.equal(featureVisible('mcp', 'beta'), false);
  assert.equal(featureVisible('mcp', 'release'), false);
});

test('AI 在三个渠道都可见', () => {
  assert.equal(featureVisible('ai', 'dev'), true);
  assert.equal(featureVisible('ai', 'beta'), true);
  assert.equal(featureVisible('ai', 'release'), true);
  assert.deepEqual([...FEATURES.ai], ['dev', 'beta', 'release']);
});

test('按渠道隐藏的功能仍只在登记的渠道可见', () => {
  assert.deepEqual([...FEATURES.diagnostics], ['dev', 'beta']);
  assert.equal(featureVisible('diagnostics', 'release'), false);
  assert.notEqual(featureVisible('diagnostics', 'release'), featureVisible('ai', 'release'));
});

test('功能表的渠道取值都在渠道集合内', () => {
  const channels: readonly Channel[] = ['dev', 'beta', 'release'];
  for (const [id, list] of Object.entries(FEATURES)) {
    assert.ok(list.length > 0, `${id} 未声明任何渠道`);
    for (const channel of list) {
      assert.ok(channels.includes(channel), `${id} 含未知渠道 ${channel}`);
    }
  }
});

test('版本号为构建时取值，缺失时回退', () => {
  assert.match(appVersion(), /^\d+\.\d+\.\d+/);
});
