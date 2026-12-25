import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_OPTION_LIMIT, modelOptions } from '../src/screens/settings/ai-model-options.ts';

const MODELS = ['deepseek-chat', 'deepseek-reasoner', 'Qwen3-Max'];
const many = (count: number): string[] => Array.from({ length: count }, (_, index) => `m-${index}`);

test('模型候选：刚展开列出全部，当前模型排最前', () => {
  assert.deepEqual(modelOptions(MODELS, 'deepseek-reasoner', false), {
    items: ['deepseek-reasoner', 'deepseek-chat', 'Qwen3-Max'],
    hidden: 0,
  });
  assert.deepEqual(modelOptions(MODELS, '', false).items, MODELS);
});

test('模型候选：输入后按名称筛选，不分大小写，输入的名称排最前', () => {
  assert.deepEqual(modelOptions(MODELS, ' qwen ', true).items, ['qwen', 'Qwen3-Max']);
  assert.deepEqual(modelOptions(MODELS, 'deepseek-chat', true).items, ['deepseek-chat'], '列表里有的不重复');
  assert.deepEqual(modelOptions(MODELS, 'my-model', true).items, ['my-model'], '列表里没有的也能用');
  assert.deepEqual(modelOptions(MODELS, '  ', true).items, MODELS, '清空输入后列出全部');
});

test('模型候选：没有列表时只有输入的名称', () => {
  assert.deepEqual(modelOptions([], '', false), { items: [], hidden: 0 });
  assert.deepEqual(modelOptions([], 'my-model', true), { items: ['my-model'], hidden: 0 });
});

test('模型候选：总数不超过上限，写明没列出的数量', () => {
  assert.deepEqual(modelOptions(many(MODEL_OPTION_LIMIT), '', false).hidden, 0);
  const models = many(MODEL_OPTION_LIMIT + 5);
  const all = modelOptions(models, '', false);
  assert.equal(all.items.length, MODEL_OPTION_LIMIT);
  assert.equal(all.hidden, 5);
  const last = models.at(-1) as string;
  const current = modelOptions(models, last, false);
  assert.equal(current.items[0], last, '排在上限之后的当前模型也列出');
  assert.equal(current.items.length, MODEL_OPTION_LIMIT);
  assert.equal(current.hidden, 5);
  const typed = modelOptions(models, 'm-', true);
  assert.equal(typed.items[0], 'm-');
  assert.equal(typed.items.length, MODEL_OPTION_LIMIT);
  assert.equal(typed.hidden, 6);
});
