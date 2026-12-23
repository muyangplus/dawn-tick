import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_META_KEYS } from '@dawn-tick/core';
import { semesterRow } from '@dawn-tick/core/testing';
import { APP_META_KEYS, NEXT_SEMESTER_DISMISSED_META_KEY } from '../src/lib/meta-keys.ts';
import { nextSemesterPromptOf } from '../src/lib/next-semester.ts';

type Source = Parameters<typeof nextSemesterPromptOf>[0];

// 学期自 2026-09-07（周一）起 20 周：最后一周是 2027-01-18 至 2027-01-24
const SEMESTER = semesterRow();

function promptOf(overrides: Partial<Source> = {}) {
  return nextSemesterPromptOf({ today: '2027-01-20', semester: SEMESTER, semesters: [SEMESTER], ...overrides });
}

test('新建下学期提示：最后一周周一起提示，前一天不提示', () => {
  assert.equal(promptOf({ today: '2026-10-08' }), null);
  assert.equal(promptOf({ today: '2027-01-17' }), null);
  assert.deepEqual(promptOf({ today: '2027-01-18' }), { semesterId: SEMESTER.id, name: SEMESTER.name, ended: false });
});

test('新建下学期提示：最后一天仍算最后一周，次日起算已结束', () => {
  assert.equal(promptOf({ today: '2027-01-24' })?.ended, false);
  assert.equal(promptOf({ today: '2027-01-25' })?.ended, true);
  assert.equal(promptOf({ today: '2027-06-01' })?.ended, true);
});

test('新建下学期提示：开学日不是周一时按所在周算', () => {
  // 2026-09-09 是周三，第 1 周仍从 09-07 起
  const semester = semesterRow({ start_date: '2026-09-09' });
  const at = (today: string) => promptOf({ today, semester, semesters: [semester] });
  assert.equal(at('2027-01-17'), null);
  assert.equal(at('2027-01-18')?.ended, false);
  assert.equal(at('2027-01-25')?.ended, true);
});

test('新建下学期提示：已有开学更晚的学期时不提示，更早的不影响', () => {
  const later = semesterRow({ id: 'sem-later', start_date: '2027-03-01', is_active: 0 });
  const earlier = semesterRow({ id: 'sem-earlier', start_date: '2026-03-02', is_active: 0 });
  assert.equal(promptOf({ semesters: [SEMESTER, later] }), null);
  assert.equal(promptOf({ today: '2027-02-01', semesters: [earlier, SEMESTER, later] }), null);
  assert.equal(promptOf({ semesters: [earlier, SEMESTER] })?.semesterId, SEMESTER.id);
});

test('新建下学期提示：没有学期时不提示', () => {
  assert.equal(promptOf({ semester: null, semesters: [] }), null);
});

test('新建下学期提示：「不再提示」的键已登记，不进备份', () => {
  assert.ok(APP_META_KEYS.includes(NEXT_SEMESTER_DISMISSED_META_KEY));
  assert.equal(BACKUP_META_KEYS.includes(NEXT_SEMESTER_DISMISSED_META_KEY), false);
});
