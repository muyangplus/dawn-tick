import test from 'node:test';
import assert from 'node:assert/strict';
import { UPDATE_RESUME_META_KEY } from '../src/lib/meta-keys.ts';
import { UPDATE_RESUME_MAX_AGE_MS, saveUpdateResume, takeUpdateResume } from '../src/lib/update-resume.ts';
import { metaStorage } from './kit/update.ts';

const NOW = 1_760_000_000_000;

test('更新重启后回到原页面，只用一次', async () => {
  const { storage } = metaStorage();
  await saveUpdateResume(storage, 'schedule', NOW);
  assert.equal(await takeUpdateResume(storage, NOW + 5_000), 'schedule');
  assert.equal(await takeUpdateResume(storage, NOW + 6_000), null);
});

test('旧版本记下的「设备与同步」页回到设置，同样只用一次、过期作废', async () => {
  const old = JSON.stringify({ view: 'devices', at: NOW });
  const { storage } = metaStorage({ [UPDATE_RESUME_META_KEY]: old });
  assert.equal(await takeUpdateResume(storage, NOW + 5_000), 'settings');
  assert.equal(await takeUpdateResume(storage, NOW + 6_000), null);
  const stale = metaStorage({ [UPDATE_RESUME_META_KEY]: old });
  assert.equal(await takeUpdateResume(stale.storage, NOW + UPDATE_RESUME_MAX_AGE_MS + 1), null);
});

test('没有记录时返回 null', async () => {
  assert.equal(await takeUpdateResume(metaStorage().storage, NOW), null);
});

test('30 分钟内有效，超过或时间倒退则作废并清掉记录', async () => {
  assert.equal(UPDATE_RESUME_MAX_AGE_MS, 30 * 60_000);
  const cases: Array<[age: number, expected: string | null]> = [
    [UPDATE_RESUME_MAX_AGE_MS, 'help'],
    [UPDATE_RESUME_MAX_AGE_MS + 1, null],
    [-1, null],
  ];
  for (const [age, expected] of cases) {
    const { storage, rows } = metaStorage();
    await saveUpdateResume(storage, 'help', NOW);
    assert.equal(await takeUpdateResume(storage, NOW + age), expected, `经过 ${age} 毫秒`);
    assert.equal(rows.get(UPDATE_RESUME_META_KEY), '');
  }
});

test('损坏或未知的内容被忽略', async () => {
  const broken = [
    '{oops',
    'null',
    '"settings"',
    JSON.stringify({ view: 'unknown', at: NOW }),
    JSON.stringify({ view: 'settings' }),
    JSON.stringify({ view: 'settings', at: String(NOW) }),
  ];
  for (const value of broken) {
    const { storage } = metaStorage({ [UPDATE_RESUME_META_KEY]: value });
    assert.equal(await takeUpdateResume(storage, NOW), null, value);
  }
});
