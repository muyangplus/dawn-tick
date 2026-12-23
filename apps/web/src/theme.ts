import type { ThemeMode, ThemePreset, UiStyle } from '@dawn-tick/core';
import { courseTint, cssVariables, resolveTokens } from './design/tokens.ts';

export function resolveMode(mode: ThemeMode, prefersDark: boolean): 'light' | 'dark' {
  if (mode === 'system') return prefersDark ? 'dark' : 'light';
  return mode;
}

export { courseTint, resolveTokens };

export function applyTheme(
  preset: ThemePreset,
  mode: ThemeMode,
  style: UiStyle = 'soft',
  root: HTMLElement = document.documentElement,
): 'light' | 'dark' {
  const prefersDark =
    typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = resolveMode(mode, prefersDark);
  root.dataset.theme = resolved;
  root.dataset.preset = preset;
  root.dataset.uiStyle = style;
  for (const [key, value] of Object.entries(cssVariables(preset, resolved, style))) {
    root.style.setProperty(key, value);
  }
  return resolved;
}
