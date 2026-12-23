import { cn } from '../../lib/cn.ts';
import type { TimetableBackground } from '../../lib/timetable-background.ts';

/** 背景图与盖在上面的淡化层。上面的文字都要有不透明底色，不能直接压在图上。 */
export function TimetableBackdrop({ background, className }: { background: TimetableBackground; className: string }) {
  return (
    <div
      aria-hidden
      data-role="timetable-backdrop"
      className={cn('pointer-events-none absolute bg-cover bg-center', className)}
      style={{ backgroundImage: `url("${background.image}")` }}
    >
      <div className="absolute inset-0 bg-surface" style={{ opacity: background.fade / 100 }} />
    </div>
  );
}
