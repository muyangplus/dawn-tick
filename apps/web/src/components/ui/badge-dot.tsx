import { cn } from '../../lib/cn.ts';

/** 入口上的提示圆点；`label` 供读屏朗读。 */
export function BadgeDot({ label, className }: { label: string; className?: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      data-role="badge-dot"
      className={cn('size-2 shrink-0 rounded-full bg-primary-strong', className)}
    />
  );
}
