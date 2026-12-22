import type { ReactNode } from 'react';

/** 按键标记。 */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-sm border border-line-strong bg-surface-muted px-1.5 font-sans text-xs text-ink">
      {children}
    </kbd>
  );
}
