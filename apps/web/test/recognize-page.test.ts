import test from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_FRAME_SEPARATOR, type PageMapping } from '@dawn-tick/core';
import { createStorage } from '@dawn-tick/core/testing';
import { readPageMapping, writePageMapping } from '../src/lib/adapt-memory.ts';
import { recognizePage } from '../src/screens/import/recognize-page.ts';

const HOST = 'https://jw.example.edu.cn';
/** 有星期表头：自动能认；第 1 行起按对应关系也能认 */
const PAGE = `<table><tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th></tr>
<tr><td>第1节</td><td>示例数学<br>1-8周</td><td></td><td></td></tr></table>`;
/** 没有星期表头：只有手动指定才能认 */
const PLAIN = PAGE.replace('星期一', '甲').replace('星期二', '乙').replace('星期三', '丙');
/** 星期列右移一列，结果与自动识别不同，看得出用的是哪一种 */
const SHIFTED: PageMapping = { headerRow: 0, dayStartColumn: 0, dayCount: 3, periodColumn: null };
const PROPER: PageMapping = { headerRow: 0, dayStartColumn: 1, dayCount: 3, periodColumn: 0 };

function pasted(html: string, url = `${HOST}/kb?xh=1`): string {
  return `<<<DAWNTICK>>>${JSON.stringify({ v: 2, url })}${PAGE_FRAME_SEPARATOR}${html}<<<END>>>`;
}

test('没记住过表格：自动识别，来历里带页面地址', async () => {
  const { result, origin } = await recognizePage(createStorage(), pasted(PAGE), { totalWeeks: 20 });
  assert.equal(result.schedules.length, 1);
  assert.equal(origin.by, 'auto');
  assert.equal(origin.mapping, null);
  assert.equal(origin.pageUrl, `${HOST}/kb?xh=1`);
  assert.equal(origin.entryUrl, null);
  assert.equal(origin.html, PAGE);
  assert.equal(origin.schedules, result.schedules);
});

test('这个教务地址记住过表格：先按记住的', async () => {
  const storage = createStorage();
  await writePageMapping(storage, HOST, PROPER);
  const { result, origin } = await recognizePage(storage, pasted(PLAIN), { totalWeeks: 20 });
  assert.equal(result.schedules[0]?.dayOfWeek, 1);
  assert.equal(origin.by, 'mapping');
  assert.deepEqual(origin.mapping, PROPER);

  // 自动也能认的页面，仍以记住的为准
  await writePageMapping(storage, HOST, SHIFTED);
  const preferred = await recognizePage(storage, pasted(PAGE), { totalWeeks: 20 });
  assert.equal(preferred.origin.by, 'mapping');
  assert.ok(preferred.result.schedules.some((item) => item.dayOfWeek === 2));

  // 别的教务地址不受影响
  const other = await recognizePage(storage, pasted(PAGE, 'https://other.example.edu.cn/'), { totalWeeks: 20 });
  assert.equal(other.origin.by, 'auto');
});

test('记住的表格认不出时回到自动识别，记住的不动', async () => {
  const storage = createStorage();
  const stale: PageMapping = { headerRow: 30, dayStartColumn: 1, dayCount: 7, periodColumn: null };
  await writePageMapping(storage, HOST, stale);
  const { result, origin } = await recognizePage(storage, pasted(PAGE), { totalWeeks: 20 });
  assert.equal(result.schedules[0]?.dayOfWeek, 1);
  assert.equal(origin.by, 'auto');
  assert.equal(origin.mapping, null);
  assert.deepEqual(await readPageMapping(storage, HOST), stale);
});

test('这次手动指定的优先于记住的，认不出也不回到自动', async () => {
  const storage = createStorage();
  await writePageMapping(storage, HOST, SHIFTED);
  const given = await recognizePage(storage, pasted(PLAIN), { totalWeeks: 20, mapping: PROPER });
  assert.deepEqual(given.origin.mapping, PROPER);
  assert.equal(given.result.schedules[0]?.dayOfWeek, 1);
  const failed = await recognizePage(storage, pasted(PAGE), { totalWeeks: 20, mapping: { ...PROPER, headerRow: 30 } });
  assert.equal(failed.result.schedules.length, 0);
  assert.equal(failed.origin.by, 'failed');
});

test('页面没带地址时按登录入口找记住的表格', async () => {
  const storage = createStorage();
  await writePageMapping(storage, HOST, PROPER);
  const { origin } = await recognizePage(storage, PLAIN, { totalWeeks: 20, entryUrl: `${HOST}/login` });
  assert.equal(origin.by, 'mapping');
  assert.equal(origin.pageUrl, null);
  assert.equal(origin.entryUrl, `${HOST}/login`);
});

test('都认不出：来历标成没认出来', async () => {
  const { result, origin } = await recognizePage(createStorage(), pasted('<p>请先登录</p>'), { totalWeeks: 20 });
  assert.equal(result.schedules.length, 0);
  assert.equal(origin.by, 'failed');
});
