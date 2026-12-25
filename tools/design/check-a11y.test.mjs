import test from 'node:test';
import assert from 'node:assert/strict';
import { AA_TEXT, contrastRatio, ensureContrast, mix, parseHex, pickTextOn } from '../../apps/web/src/design/contrast.ts';
import { PRESETS, TAP_MIN, courseTint, resolveTokens } from '../../apps/web/src/design/tokens.ts';
import { readFileSync } from 'node:fs';
import {
  HERO_TEXT,
  MODES,
  PAGE_TEXT,
  STYLES,
  checkRootColors,
  checkStaticTokens,
  heroBackgrounds,
  pageBackgrounds,
  runChecks,
} from './check-a11y.mjs';

const styles = readFileSync(new URL('../../apps/web/src/styles.css', import.meta.url), 'utf8');

test('对比度计算', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#FFFFFF')), 21);
  assert.equal(contrastRatio('#123456', '#123456').toFixed(2), '1.00');
  assert.equal(parseHex('#fff').r, 255);
  assert.throws(() => parseHex('红色'), /非法颜色值/);
  assert.throws(() => parseHex('#12345'), /非法颜色值/);
});

test('候选前景色取更优者', () => {
  assert.equal(pickTextOn('#FFFFFF').color, '#111111');
  assert.equal(pickTextOn('#111111').color, '#FFFFFF');
});

test('混色与达标修正', () => {
  assert.equal(mix('#000000', '#FFFFFF', 0.5), '#808080');
  const fixed = ensureContrast('#FF6B4A', '#FFF7F2', AA_TEXT);
  assert.ok(contrastRatio(fixed, '#FFF7F2') >= AA_TEXT, `${fixed} 应达标`);
});

test('原色在浅底上不达标是已知事实，故文字走 strong 变体', () => {
  const vividLight = PRESETS.vivid.light;
  assert.ok(contrastRatio(vividLight.primary, vividLight.bg) < AA_TEXT);
  assert.ok(contrastRatio(vividLight.primaryStrong, vividLight.bg) >= AA_TEXT);
});

test('四套主题两种界面风格的语义配对全部达标', () => {
  const { rows } = runChecks(styles);
  assert.deepEqual(rows.filter((row) => !row.ok), []);
  // 每种风格、每个模式的检查项相同，防止漏查 glass
  const counts = Object.keys(PRESETS).flatMap((preset) =>
    STYLES.flatMap((style) =>
      MODES.map((mode) => rows.filter((row) => row.preset === preset && row.style === style && row.mode === mode).length),
    ),
  );
  assert.equal(counts.length, 16);
  assert.deepEqual([...new Set(counts)], [rows.length / 16]);
  for (const name of [...PAGE_TEXT.map((key) => `${key}/背景渐变`), ...HERO_TEXT.map((key) => `${key}/大卡片渐变`)]) {
    assert.equal(rows.filter((row) => row.pair === name).length, 16, name);
  }
});

test('背景与大卡片的取样含两端与中间色', () => {
  const colors = { bg: '#000000', glowAccent: '#0000FF', glowPrimary: '#FF0000' };
  const page = pageBackgrounds(colors);
  for (const expected of ['#000000', '#0000FF', '#FF0000', '#800080']) assert.ok(page.includes(expected), expected);
  const hero = heroBackgrounds({ heroFrom: '#000000', heroTo: '#FFFFFF' });
  assert.deepEqual([hero[0], hero[5], hero.at(-1)], ['#000000', '#808080', '#FFFFFF']);
});

test('soft 的背景没有高光，glass 的高光与底色不同', () => {
  for (const preset of Object.keys(PRESETS)) {
    for (const mode of MODES) {
      const soft = resolveTokens(preset, mode, 'soft');
      assert.deepEqual([...new Set(pageBackgrounds(soft))], [soft.bg], `${preset}/${mode}`);
      const glass = resolveTokens(preset, mode, 'glass');
      assert.ok(glass.glowPrimary !== glass.bg && glass.glowAccent !== glass.bg, `${preset}/${mode}`);
    }
  }
});

test('styles.css 的默认颜色与清爽学院浅色 soft 一致', () => {
  assert.deepEqual(checkRootColors(styles), []);
});

test('默认颜色缺失或改动都能查出', () => {
  const before = checkRootColors(styles).length;
  const missing = checkRootColors(styles.replace(/^\s*--dt-glow-primary:.*\n/m, ''));
  assert.equal(missing.length, before + 1);
  assert.ok(missing.some((item) => item.startsWith('默认颜色 --dt-glow-primary: css=undefined')));
  const changed = checkRootColors(styles.replace(/--dt-hero-from:[^;]+;/, '--dt-hero-from: #123456;'));
  assert.ok(changed.some((item) => item.startsWith('默认颜色 --dt-hero-from: css=#123456')));
});

test('styles.css 静态令牌与 tokens.ts 一致', () => {
  assert.deepEqual(checkStaticTokens(), []);
});

test('课程色块内文字达标', () => {
  for (const [preset, tokens] of Object.entries(PRESETS)) {
    for (const style of STYLES) {
      for (const mode of MODES) {
        const colors = resolveTokens(preset, mode, style);
        for (const color of tokens.courses) {
          const tint = courseTint(colors.surface, color);
          assert.ok(
            contrastRatio(colors.text, tint) >= AA_TEXT,
            `${preset}/${style}/${mode} ${color} 块内文字不达标`,
          );
        }
      }
    }
  }
});

test('触控下限不小于 44px', () => {
  assert.ok(TAP_MIN >= 44);
});
