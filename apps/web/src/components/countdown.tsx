import { formatCountdown, formatShortCountdown } from '../lib/format.ts';
import { cn } from '../lib/cn.ts';
import { useNowTick } from '../lib/use-now.ts';

export interface CountdownProps {
  target: number;
  short?: boolean;
  className?: string;
}

export function Countdown({ target, short = false, className }: CountdownProps) {
  const now = useNowTick(1000);
  const remaining = target - now;
  return (
    <span className={cn('tabular font-semibold', className)}>
      {short ? formatShortCountdown(remaining) : formatCountdown(remaining)}
    </span>
  );
}
