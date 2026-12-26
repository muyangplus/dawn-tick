import test from 'node:test';
import assert from 'node:assert/strict';
import type { SchoolEntry } from '@dawn-tick/core';
import {
  askedKeys,
  hostKnown,
  originEntry,
  originHost,
  packFromForm,
  shouldAskAdapt,
  type AdaptForm,
  type AdaptPackContext,
  type AdaptPromptInput,
  type ImportOrigin,
} from '../src/screens/import/adapt-model.ts';

const HOST = 'https://jw.example.edu.cn';
const ORIGIN: ImportOrigin = {
  html: '<table id="kbtable"></table>',
  totalWeeks: 20,
  by: 'auto',
  mapping: null,
  schedules: [],
  pageUrl: `${HOST}/jwglxt/kb?xh=20260001`,
  entryUrl: `${HOST}/jwglxt/login.html?t=1`,
};
const ASK: AdaptPromptInput = { origin: ORIGIN, school: '示例大学', known: false, memory: { muted: false, asked: [] } };
const FORM: AdaptForm = { school: '示例大学', host: HOST, includeEntry: false, includePeriods: false };
const CONTEXT: AdaptPackContext = {
  origin: ORIGIN,
  page: { page: '<table></table>', chars: 15, consistent: true },
  periods: [{ periodNo: 1, start: '08:00', end: '08:45' }],
  app: { version: '0.17.0', platform: 'web' },
};

test('教务地址取课表页面的，没有时取登录入口的', () => {
  assert.equal(originHost(ORIGIN), HOST);
  assert.equal(originHost({ ...ORIGIN, pageUrl: null }), HOST);
  assert.equal(originHost({ ...ORIGIN, pageUrl: 'about:blank', entryUrl: null }), null);
});

test('登录入口只在与课表页面同一地址时给出', () => {
  assert.equal(originEntry(ORIGIN), '/jwglxt/login.html');
  assert.equal(originEntry({ ...ORIGIN, entryUrl: 'https://cas.example.edu.cn/login' }), null);
  assert.equal(originEntry({ ...ORIGIN, entryUrl: null }), null);
});

test('问不问：预设里没有的学校，或靠手动指定、AI 认出来的才问', () => {
  assert.equal(shouldAskAdapt(ASK), true);
  assert.equal(shouldAskAdapt({ ...ASK, known: true }), false);
  for (const by of ['mapping', 'ai'] as const) {
    assert.equal(shouldAskAdapt({ ...ASK, known: true, origin: { ...ORIGIN, by } }), true, by);
  }
  assert.equal(shouldAskAdapt({ ...ASK, origin: null }), false);
  assert.equal(shouldAskAdapt({ ...ASK, origin: { ...ORIGIN, by: 'failed' } }), false);
  assert.equal(shouldAskAdapt({ ...ASK, memory: { muted: true, asked: [] } }), false);
});

test('问不问：校名或教务地址问过一次就不再问', () => {
  for (const key of ['示例大学', HOST]) {
    assert.equal(shouldAskAdapt({ ...ASK, memory: { muted: false, asked: [key] } }), false, key);
  }
  assert.equal(shouldAskAdapt({ ...ASK, memory: { muted: false, asked: ['样本学院'] } }), true);
  assert.deepEqual(askedKeys('示例大学', HOST), ['示例大学', HOST]);
  assert.deepEqual(askedKeys(null, null), []);
  assert.deepEqual(askedKeys('', HOST), [HOST]);
});

test('教务地址在不在预设里：只比协议、域名与端口', () => {
  const entries: SchoolEntry[] = [{ id: 'a', name: '示例大学', system: 'jwglxt', url: `${HOST}/jwglxt/x.html`, source: 'builtin' }];
  assert.equal(hostKnown(entries, HOST), true);
  assert.equal(hostKnown(entries, 'https://other.example.edu.cn'), false);
  assert.equal(hostKnown(entries, null), false);
});

test('默认不带登录入口与作息，勾选后才带', () => {
  const plain = packFromForm(FORM, CONTEXT);
  assert.ok(plain !== null);
  assert.equal('entry' in plain || 'periods' in plain, false);
  assert.equal(plain.host, HOST);
  const full = packFromForm({ ...FORM, includeEntry: true, includePeriods: true }, CONTEXT);
  assert.equal(full?.entry, '/jwglxt/login.html');
  assert.deepEqual(full?.periods, CONTEXT.periods);
  assert.ok(!JSON.stringify(full).includes('20260001'));
});

test('改了教务网址就不带登录入口', () => {
  const pack = packFromForm({ ...FORM, host: 'https://new.example.edu.cn/login', includeEntry: true }, CONTEXT);
  assert.equal(pack?.host, 'https://new.example.edu.cn');
  assert.equal(pack !== null && 'entry' in pack, false);
});

test('学校或网址没填好时不组装', () => {
  assert.equal(packFromForm({ ...FORM, school: '  ' }, CONTEXT), null);
  assert.equal(packFromForm({ ...FORM, host: '' }, CONTEXT), null);
  assert.equal(packFromForm({ ...FORM, host: '示例' }, CONTEXT), null);
});

test('教务系统按页面识别，认不出时填 other；识别方式与手动指定原样带上', () => {
  const systemOf = (html: string): string | undefined => packFromForm(FORM, { ...CONTEXT, origin: { ...ORIGIN, html } })?.system;
  assert.equal(systemOf('<div class="timetable_con"></div>'), 'jwglxt');
  assert.equal(systemOf('<script src="/qzdatasource.js"></script>'), 'qzdatasource');
  assert.equal(systemOf('<table></table>'), 'other');
  const mapping = { headerRow: 0, dayStartColumn: 1, dayCount: 7, periodColumn: 0 };
  const pack = packFromForm(FORM, { ...CONTEXT, origin: { ...ORIGIN, by: 'mapping', mapping } });
  assert.equal(pack?.by, 'mapping');
  assert.deepEqual(pack?.mapping, mapping);
});
