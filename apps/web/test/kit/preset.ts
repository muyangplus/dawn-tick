import { readFileSync } from 'node:fs';
import type { HolidayYear } from '@dawn-tick/core';
import { canonicalPresetJson, sha256HexSync, type PresetSnapshot } from '../../src/preset-update.ts';

const FIXTURE = new URL('../../../../packages/core/test/fixtures/presets-0.3.0.json', import.meta.url);

/** 假想的 2028 年放假安排。 */
export const HOLIDAYS_2028: HolidayYear = {
  year: 2028,
  source: '2028 年安排（测试）',
  holidays: [{ name: '元旦', from: '2027-12-31', to: '2028-01-02' }],
  workdays: [{ date: '2028-01-08', name: '元旦调休上班' }],
};

/** 日期不存在的放假安排。 */
export const INVALID_HOLIDAYS = [
  { ...HOLIDAYS_2028, holidays: [{ name: '元旦', from: '2028-02-30', to: '2028-03-01' }] },
];

/** 真实快照换版本号与放假安排后重新签名；`holidays` 传 undefined 即旧快照，没有该字段。 */
export function presetSnapshot(
  version: string,
  holidays: unknown,
  patch: Partial<PresetSnapshot['sources']> = {},
): PresetSnapshot {
  const { hash: _ignored, ...base } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as PresetSnapshot;
  const { holidays: _dropped, ...sources } = base.sources;
  const unsigned = {
    ...base,
    version,
    sources: { ...sources, ...(holidays === undefined ? {} : { holidays }), ...patch },
  };
  return { ...unsigned, hash: `sha256:${sha256HexSync(canonicalPresetJson(unsigned))}` };
}
