import test from 'node:test';
import assert from 'node:assert/strict';
import { THEME_PRESETS, UI_STYLES } from '@dawn-tick/core';
import { PRESETS, cssVariables, resolveTokens } from '../src/design/tokens.ts';
import { applyTheme } from '../src/theme.ts';

const MODES = ['light', 'dark'] as const;

test('令牌按界面风格取值，不传时等于 soft', () => {
  for (const preset of THEME_PRESETS) {
    for (const mode of MODES) {
      const name = `${preset}/${mode}`;
      assert.equal(resolveTokens(preset, mode, 'soft'), PRESETS[preset][mode], name);
      assert.equal(resolveTokens(preset, mode, 'glass'), PRESETS[preset].glass[mode], name);
      assert.equal(resolveTokens(preset, mode), resolveTokens(preset, mode, 'soft'), name);
      assert.deepEqual(cssVariables(preset, mode), cssVariables(preset, mode, 'soft'), name);
      assert.notDeepEqual(cssVariables(preset, mode, 'glass'), cssVariables(preset, mode, 'soft'), name);
    }
  }
});

test('运行时变量取自对应风格的令牌，两种风格的变量名相同', () => {
  for (const preset of THEME_PRESETS) {
    for (const mode of MODES) {
      for (const style of UI_STYLES) {
        const tokens = resolveTokens(preset, mode, style);
        const variables = cssVariables(preset, mode, style);
        const name = `${preset}/${mode}/${style}`;
        assert.equal(variables['--dt-muted'], tokens.muted, name);
        assert.equal(variables['--dt-primary-strong'], tokens.primaryStrong, name);
        assert.equal(variables['--dt-glow-primary'], tokens.glowPrimary, name);
        assert.equal(variables['--dt-glow-accent'], tokens.glowAccent, name);
        assert.equal(variables['--dt-hero-from'], tokens.heroFrom, name);
        assert.equal(variables['--dt-hero-to'], tokens.heroTo, name);
        assert.equal(variables['--dt-on-hero'], tokens.onHero, name);
      }
      // 换风格靠逐个覆盖变量：少一个就会留下上一种风格的值
      assert.deepEqual(
        Object.keys(cssVariables(preset, mode, 'glass')).sort(),
        Object.keys(cssVariables(preset, mode, 'soft')).sort(),
      );
    }
  }
});

test('按模式命名的变量供悬浮窗使用，不随界面风格变', () => {
  const scoped = (style: 'soft' | 'glass'): Array<[string, string]> =>
    Object.entries(cssVariables('vivid', 'light', style)).filter(([name]) => /^--dt-(light|dark)-/.test(name));
  assert.ok(scoped('soft').length > 0);
  assert.deepEqual(scoped('glass'), scoped('soft'));
});

test('applyTheme 把界面风格写到根节点，不传时为 soft', () => {
  const written = new Map<string, string>();
  const root = {
    dataset: {} as Record<string, string>,
    style: { setProperty: (name: string, value: string) => void written.set(name, value) },
  };
  const element = root as unknown as HTMLElement;
  assert.equal(applyTheme('fresh', 'light', 'glass', element), 'light');
  assert.equal(root.dataset['uiStyle'], 'glass');
  assert.equal(written.get('--dt-glow-primary'), PRESETS.fresh.glass.light.glowPrimary);
  applyTheme('fresh', 'light', undefined, element);
  assert.equal(root.dataset['uiStyle'], 'soft');
  assert.equal(written.get('--dt-glow-primary'), PRESETS.fresh.light.glowPrimary);
});
