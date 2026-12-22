import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FONT_SIZE_MODES } from '@dawn-tick/core';
import { FONT_SCALE, FONT_SIZE } from '../src/design/tokens.ts';
import { cn } from '../src/lib/cn.ts';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const styles = readFileSync(join(srcDir, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** 取选择器完全一致的规则里的全部声明。 */
function declarations(selector: string): Map<string, string> {
  const found = [...styles.matchAll(/([^{};]+)\{([^{}]*)\}/g)].filter(
    (match) => match[1]!.trim().replace(/\s+/g, ' ') === selector,
  );
  assert.equal(found.length, 1, `styles.css 里「${selector}」应恰好一条`);
  return new Map([...found[0]![2]!.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]));
}

const modeSelector = (mode: string): string => `:root[data-font-size='${mode}']`;
const scaledModes = FONT_SIZE_MODES.filter((mode) => mode !== 'standard');

test('--dt-font-scale 与 FONT_SCALE 一致，标准档不放大', () => {
  assert.equal(FONT_SCALE.standard, 1);
  assert.equal(styles.includes(modeSelector('standard')), false);
  for (const mode of scaledModes) {
    assert.equal(Number(declarations(modeSelector(mode)).get('--dt-font-scale')), FONT_SCALE[mode], mode);
  }
});

test('放大规则覆盖 @theme 的每个字号与行高，基准值一致', () => {
  const base = [...declarations('@theme')].filter(([name]) => name.startsWith('--text-'));
  // 防止解析落空时两边都为空也算通过
  for (const key of Object.keys(FONT_SIZE)) assert.ok(base.some(([name]) => name === `--text-${key}`), `@theme 缺少 --text-${key}`);
  const expected = Object.fromEntries(base.map(([name, value]) => [name, `calc(${value} * var(--dt-font-scale))`]));
  const scaled = declarations(scaledModes.map(modeSelector).join(', '));
  assert.deepEqual(Object.fromEntries([...scaled].sort()), Object.fromEntries(Object.entries(expected).sort()));
});

/** 固定字号类；em 跟随父级字号，不算。 */
const FIXED_TEXT = /\btext-\[(?:length:)?(\d*\.?\d+)(px|rem)\]/g;

function suggestion(px: number): string {
  const [key, value] = Object.entries(FONT_SIZE).reduce((best, item) =>
    Math.abs(parseFloat(item[1]) - px) < Math.abs(parseFloat(best[1]) - px) ? item : best,
  );
  return `text-${key}（${value}）`;
}

function fixedTextClasses(source: string): string[] {
  return [...source.matchAll(FIXED_TEXT)].map((match) => {
    const px = Number(match[1]) * (match[2] === 'rem' ? 16 : 1);
    return `${match[0]} 应改用 ${suggestion(px)}`;
  });
}

test('固定字号类的识别与建议', () => {
  assert.deepEqual(fixedTextClasses('text-[10px] sm:text-[0.75rem]'), [
    'text-[10px] 应改用 text-3xs（10px）',
    'text-[0.75rem] 应改用 text-xs（12px）',
  ]);
  assert.deepEqual(fixedTextClasses('text-[0.9em] text-2xs text-[#fff]'), []);
});

test('源码里没有写死的字号类', () => {
  const files = readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file));
  assert.ok(files.length > 100, `只扫到 ${files.length} 个文件`);
  const problems = files.flatMap((file) => {
    const path = join(srcDir, file);
    return readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line, index) => fixedTextClasses(line).map((item) => `${relative(srcDir, path)}:${index + 1} ${item}`));
  });
  assert.deepEqual(problems, [], `写死的字号不随字号设置放大：\n${problems.join('\n')}`);
});

test('cn 不把自定义字号当成文字颜色', () => {
  for (const size of ['text-4xs', 'text-3xs', 'text-2xs']) {
    assert.equal(cn(size, 'text-muted'), `${size} text-muted`);
    assert.equal(cn('text-muted', size), `text-muted ${size}`);
  }
});

test('cn 里后写的字号覆盖前一个', () => {
  assert.equal(cn('text-2xs', 'text-sm'), 'text-sm');
  assert.equal(cn('text-sm', 'text-2xs'), 'text-2xs');
  assert.equal(cn('text-4xs', 'text-3xs'), 'text-3xs');
});
