import { overlayCopy as copy } from '../../copy/timetable-overlay.ts';
import type { OverlayLesson } from '../../lib/timetable-overlay.ts';
import type { Lane, LessonBox } from './lesson-layout.ts';

/** 叠加课表的一节课：虚线边、淡底色，不接收指针事件，下面的空白格照常可点。 */
export function OverlayBlock({
  lesson,
  source,
  box,
  lane: { lane, lanes },
}: {
  lesson: OverlayLesson;
  source: string;
  box: LessonBox;
  lane: Lane;
}) {
  const time = copy.time(lesson.startTime, lesson.endTime);
  return (
    <div
      role="group"
      aria-label={copy.lessonAria(source, lesson.name, time, lesson.room)}
      data-role="overlay-lesson"
      className="pointer-events-none absolute flex min-w-0 flex-col gap-0.5 overflow-hidden rounded-sm border border-dashed px-1 py-0.5 tablet:px-1.5"
      style={{
        top: `${box.top}px`,
        height: `${box.height}px`,
        left: `calc(${(lane * 100) / lanes}% + ${lanes === 1 ? 4 : 1}px)`,
        width: `calc(${100 / lanes}% - ${lanes === 1 ? 8 : 2}px)`,
        backgroundColor: `color-mix(in srgb, var(--dt-surface) 93%, ${lesson.color})`,
        borderColor: `color-mix(in srgb, var(--dt-surface) 40%, ${lesson.color})`,
      }}
    >
      <span className="break-words text-3xs text-ink/80 [overflow-wrap:anywhere] tablet:text-xs">{lesson.name}</span>
      <span className="tabular break-words text-4xs text-ink/80 [overflow-wrap:anywhere] tablet:text-2xs">{time}</span>
      {lesson.room !== null && lesson.room !== '' && (
        <span className="break-words text-4xs text-ink/80 [overflow-wrap:anywhere] tablet:text-2xs">{lesson.room}</span>
      )}
    </div>
  );
}
