import test from 'node:test';
import assert from 'node:assert/strict';
import type { PageMapping } from '@dawn-tick/core';
import { createStorage } from '@dawn-tick/core/testing';
import {
  addAdaptReceipt,
  readAdaptPrompt,
  readAdaptReceipts,
  readPageMapping,
  rememberAsked,
  removeAdaptReceipt,
  setAdaptMuted,
  writePageMapping,
} from '../src/lib/adapt-memory.ts';
import { ADAPT_PROMPT_META_KEY, ADAPT_RECEIPTS_META_KEY, PAGE_MAPPINGS_META_KEY } from '../src/lib/meta-keys.ts';

const HOST = 'https://jw.example.edu.cn';
const MAPPING: PageMapping = { headerRow: 1, dayStartColumn: 2, dayCount: 7, periodColumn: null };

test('没有记录时：没静音，也没问过', async () => {
  const storage = createStorage();
  assert.deepEqual(await readAdaptPrompt(storage), { muted: false, asked: [] });
  assert.deepEqual(await readAdaptReceipts(storage), []);
  assert.equal(await readPageMapping(storage, HOST), null);
  assert.equal(await readPageMapping(storage, null), null);
});

test('问过的学校只记一次，最多留最近 50 个', async () => {
  const storage = createStorage();
  await rememberAsked(storage, ['示例大学', HOST]);
  await rememberAsked(storage, ['示例大学']);
  assert.deepEqual((await readAdaptPrompt(storage)).asked, ['示例大学', HOST]);
  await rememberAsked(storage, Array.from({ length: 60 }, (_, index) => `学校${index}`));
  const { asked } = await readAdaptPrompt(storage);
  assert.equal(asked.length, 50);
  assert.equal(asked.at(-1), '学校59');
});

test('以后别问保留问过的学校，恢复时一起清掉', async () => {
  const storage = createStorage();
  await rememberAsked(storage, ['示例大学']);
  await setAdaptMuted(storage, true);
  assert.deepEqual(await readAdaptPrompt(storage), { muted: true, asked: ['示例大学'] });
  await rememberAsked(storage, ['样本学院']);
  assert.equal((await readAdaptPrompt(storage)).muted, true);
  await setAdaptMuted(storage, false);
  assert.deepEqual(await readAdaptPrompt(storage), { muted: false, asked: [] });
});

test('回执：新的在前，最多 20 条，撤回后删掉', async () => {
  const storage = createStorage();
  for (let index = 0; index < 22; index += 1) {
    await addAdaptReceipt(storage, { receipt: `r${index}`, school: '示例大学', at: index });
  }
  const list = await readAdaptReceipts(storage);
  assert.equal(list.length, 20);
  assert.deepEqual(list[0], { receipt: 'r21', school: '示例大学', at: 21 });
  const left = await removeAdaptReceipt(storage, 'r21');
  assert.equal(left.length, 19);
  assert.equal(left[0]?.receipt, 'r20');
  assert.deepEqual(await readAdaptReceipts(storage), left);
  assert.equal((await removeAdaptReceipt(storage, '不存在')).length, 19);
});

test('手动指定的表格按教务地址读写、覆盖与清除', async () => {
  const storage = createStorage();
  await writePageMapping(storage, HOST, MAPPING);
  await writePageMapping(storage, 'https://other.example.edu.cn', { ...MAPPING, periodColumn: 0 });
  assert.deepEqual(await readPageMapping(storage, HOST), MAPPING);
  await writePageMapping(storage, HOST, { ...MAPPING, headerRow: 0 });
  assert.equal((await readPageMapping(storage, HOST))?.headerRow, 0);
  await writePageMapping(storage, HOST, null);
  assert.equal(await readPageMapping(storage, HOST), null);
  assert.equal((await readPageMapping(storage, 'https://other.example.edu.cn'))?.periodColumn, 0);
});

test('手动指定的表格最多记 20 个，先丢最早写的', async () => {
  const storage = createStorage();
  for (let index = 0; index < 21; index += 1) await writePageMapping(storage, `https://s${index}.example.edu.cn`, MAPPING);
  assert.equal(await readPageMapping(storage, 'https://s0.example.edu.cn'), null);
  assert.deepEqual(await readPageMapping(storage, 'https://s20.example.edu.cn'), MAPPING);
});

test('损坏的数据回到默认值，坏条目单独丢弃', async () => {
  const storage = createStorage();
  for (const raw of ['{ 坏', '[]', '"x"', '{"muted":true}']) {
    await storage.writeMeta(ADAPT_PROMPT_META_KEY, raw);
    assert.deepEqual(await readAdaptPrompt(storage), { muted: false, asked: [] }, raw);
  }
  await storage.writeMeta(ADAPT_PROMPT_META_KEY, '{"muted":"yes","asked":["示例大学",1,null]}');
  assert.deepEqual(await readAdaptPrompt(storage), { muted: false, asked: ['示例大学'] });

  await storage.writeMeta(ADAPT_RECEIPTS_META_KEY, '{}');
  assert.deepEqual(await readAdaptReceipts(storage), []);
  await storage.writeMeta(ADAPT_RECEIPTS_META_KEY, '[null,{"receipt":"r"},{"receipt":"r1","school":"示例大学","at":1,"extra":2}]');
  assert.deepEqual(await readAdaptReceipts(storage), [{ receipt: 'r1', school: '示例大学', at: 1 }]);

  await storage.writeMeta(PAGE_MAPPINGS_META_KEY, '[]');
  assert.equal(await readPageMapping(storage, HOST), null);
  const broken = [{ ...MAPPING, headerRow: -1 }, { ...MAPPING, dayCount: 1.5 }, { ...MAPPING, periodColumn: 'x' }, { headerRow: 0 }, null];
  for (const item of broken) {
    await storage.writeMeta(PAGE_MAPPINGS_META_KEY, JSON.stringify({ [HOST]: item, 'https://ok.example.edu.cn': MAPPING }));
    assert.equal(await readPageMapping(storage, HOST), null, JSON.stringify(item));
    assert.deepEqual(await readPageMapping(storage, 'https://ok.example.edu.cn'), MAPPING);
  }
});
