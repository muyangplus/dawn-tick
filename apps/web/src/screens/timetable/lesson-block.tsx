import type { LessonCell } from '../../data.ts';
import { CourseCard } from '../../components/course-card.tsx';
import { cn } from '../../lib/cn.ts';
import { formatPeriodRange } from '../../lib/format.ts';
import { LESSON_TOUCH_ACTION, lessonDraggable } from './drag-session.ts';
import type { Lane, LessonBox } from './lesson-layout.ts';
import type { DragState } from './use-lesson-drag.ts';
import { weekCopy } from '../../copy/timetable-week.ts';

export interface LessonBlockProps {
  lesson: LessonCell;
  /** 所在列的星期与周次，用于读屏播报 */
  weekday: string;
  week: number | null;
  holidayFirstDay: boolean;
  holidayName: string | undefined;
  box: LessonBox;
  /** 与别的卡片重叠时的分栏 */
  lane: Lane;
  /** 正被拖动的课次半透明显示 */
  dimmed: boolean;
  /** 有背景图：半透明的卡片（非本周、放假等）下面垫底色，文字不直接压在图上 */
  opaque?: boolean;
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>, lesson: LessonCell) => void;
  onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: React.PointerEvent<HTMLDivElement>, lesson: LessonCell) => void;
  onPointerCancel: (event: React.PointerEvent<HTMLDivElement>) => void;
  onClick: () => void;
}

/** 周视图里一张定位好的课程卡：按节次或自定义时间算位置，外层承接拖动指针事件。 */
export function LessonBlock({
  lesson,
  weekday,
  week,
  holidayFirstDay,
  holidayName,
  box,
  lane: { lane, lanes },
  dimmed,
  opaque = false,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onClick,
}: LessonBlockProps) {
  const { top, height, custom } = box;
  // 读屏播报：星期 + 节次 + 课程名 + 周次 + 地点（有则加）
  const ariaParts = [weekday, formatPeriodRange(lesson.periodStart, lesson.periodEnd), lesson.name];
  if (week !== null) ariaParts.push(weekCopy.weekAria(week));
  if (lesson.room !== null && lesson.room !== '') ariaParts.push(lesson.room);
  return (
    <div
      className={cn('absolute min-w-0', lanes === 1 && 'inset-x-1', opaque && 'rounded-sm bg-surface', dimmed && 'opacity-40')}
      data-role="lesson-cell"
      data-span={Math.max(1, lesson.periodEnd - lesson.periodStart + 1)}
      data-custom-time={custom ? 'true' : undefined}
      data-lanes={lanes > 1 ? lanes : undefined}
      style={{
        top: `${top}px`,
        height: `${height}px`,
        // 重叠的卡片等分列宽，左右各留 1px
        ...(lanes === 1
          ? {}
          : { left: `calc(${(lane * 100) / lanes}% + 1px)`, width: `calc(${100 / lanes}% - 2px)` }),
        // 留纵向滚动；拖起来后由 section 上的 touchmove 监听拦下滚动
        touchAction: LESSON_TOUCH_ACTION,
      }}
      onPointerDown={(event) => onPointerDown(event, lesson)}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => onPointerUp(event, lesson)}
      onPointerCancel={onPointerCancel}
    >
      <CourseCard
        name={lesson.name}
        color={lesson.color}
        room={lesson.room}
        teacher={lesson.teacher}
        ariaLabel={ariaParts.join(' ')}
        meta={
          lesson.lab
            ? [lesson.courseLabel, custom ? `${lesson.customStart}-${lesson.customEnd}` : `${lesson.startTime}-${lesson.endTime}`]
                .filter((item) => item !== null && item !== undefined && item !== '')
                .join(' · ')
            : custom
              ? `${lesson.customStart}-${lesson.customEnd}`
              : `${lesson.startTime}-${lesson.endTime}`
        }
        // 停课优先于调课，调课优先于放假与非本周
        tone={
          lesson.cancelled
            ? 'cancelled'
            : lesson.movedOut
              ? 'movedOut'
              : lesson.holiday
                ? 'holiday'
                : lesson.inWeek
                  ? 'solid'
                  : 'ghost'
        }
        badge={
          lesson.lab ? (
            <span className="inline-block rounded-sm bg-surface px-1 text-3xs text-accent-strong" data-role="lab-label">
              {lesson.eventLabel ?? weekCopy.eventBadgeFallback}
            </span>
          ) : lesson.movedIn ? (
            <span
              className="inline-block rounded-sm bg-surface px-1 text-3xs text-primary-strong"
              data-role="moved-in-label"
            >
              {weekCopy.movedInBadge}
            </span>
          ) : undefined
        }
        holidayLabel={lesson.holiday && holidayFirstDay ? holidayName ?? weekCopy.holidayFallback : weekCopy.holidayFallback}
        onClick={onClick}
        className={cn('h-full', lessonDraggable(lesson) && 'cursor-grab select-none')}
      />
    </div>
  );
}

/** 跟随指针的拖动鬼影 */
export function DragGhost({ drag }: { drag: DragState }) {
  return (
    <div
      aria-hidden
      data-role="drag-ghost"
      className="pointer-events-none fixed z-50 w-32 opacity-70 shadow-lg"
      style={{ left: `${drag.x + 12}px`, top: `${drag.y + 12}px` }}
    >
      <CourseCard
        name={drag.cell.name}
        color={drag.cell.color}
        meta={formatPeriodRange(drag.cell.periodStart, drag.cell.periodEnd)}
      />
    </div>
  );
}
