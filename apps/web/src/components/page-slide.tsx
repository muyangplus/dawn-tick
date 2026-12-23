import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { SLIDE_DISTANCE, SLIDE_DURATION, motionEnabled, slideDirection, type PagePosition } from '../lib/motion.ts';

/** 翻周、翻日与周日切换时，新内容从对应一侧滑入。只播动画，不重建内容。 */
export function PageSlide({ scope, date, children }: PagePosition & { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<PagePosition>({ scope, date });

  useLayoutEffect(() => {
    const direction = slideDirection(last.current, { scope, date });
    last.current = { scope, date };
    const element = root.current;
    if (direction === 0 || element === null || typeof element.animate !== 'function') return;
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (!motionEnabled(document.documentElement.dataset.motion, reduced)) return;
    const animation = element.animate(
      [
        { opacity: 0, transform: `translateX(${direction * SLIDE_DISTANCE}px)` },
        { opacity: 1, transform: 'none' },
      ],
      { duration: SLIDE_DURATION, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    return () => animation.cancel();
  }, [scope, date]);

  return <div ref={root}>{children}</div>;
}
