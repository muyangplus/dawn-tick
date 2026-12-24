import { useMemo, type KeyboardEvent } from 'react';
import { CalendarDays, MapPin, Timer } from 'lucide-react';
import { formatTime, weekOfDate, type Occurrence } from '@dawn-tick/core';
import type { AppData } from '../data.ts';
import { Countdown } from '../components/countdown.tsx';
import { Button } from '../components/ui/button.tsx';
import { EmptyState } from '../components/ui/empty-state.tsx';
import { cn } from '../lib/cn.ts';
import { formatPeriodRange, formatRemaining } from '../lib/format.ts';
import { useNowTick } from '../lib/use-now.ts';
import { overlayLessons, type OverlaySource } from '../lib/timetable-overlay.ts';
import { overlayCopy } from '../copy/timetable-overlay.ts';
import { todayCopy } from '../copy/home-today.ts';

export interface TodayViewProps {
  data: AppData;
  /** 日模式查看的日期（YYYY-MM-DD）：顶部日期翻页决定 */
  date: string;
  /** 查看的是不是今天：只有今天才显示「正在上课」「下一节课」 */
  isToday: boolean;
  /** 空态主按钮：切回周视图看本周安排（由上层提供；没有入口时不渲染按钮） */
  onOpenWeek?: () => void;
  /** 课程行可点：点开当天这次课的详情（详情里有调课入口，与周视图同一条路径） */
  onSelectLesson: (lesson: Occurrence) => void;
  /** 淡色叠加的另一张课表 */
  overlay?: OverlaySource | null;
}

/** 剩余时间逐秒走、进度条每 10 秒走：单独成组件，不带着整页重渲染 */
function RemainingText({ endAt }: { endAt: number }) {
  const now = useNowTick(1000);
  return <>{todayCopy.remaining(formatRemaining(endAt, now))}</>;
}

function LessonProgress({ startAt, endAt }: { startAt: number; endAt: number }) {
  const now = useNowTick(10_000);
  const ratio = Math.min(1, Math.max(0, (now - startAt) / Math.max(1, endAt - startAt)));
  return (
    <div className="dt-progress" aria-hidden data-role="today-current-progress">
      <span style={{ transform: `translateX(${(ratio - 1) * 100}%)` }} />
    </div>
  );
}

const lessonKey = (lesson: Occurrence): string => `${lesson.scheduleId}-${lesson.startAt}`;

const ROW_FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-strong focus-visible:ring-offset-2 focus-visible:ring-offset-page';

/** 整块可点：鼠标、触控与键盘（Enter / Space）都打开同一次课的详情。 */
function openProps(lesson: Occurrence, onSelect: (lesson: Occurrence) => void) {
  return {
    role: 'button',
    tabIndex: 0,
    'aria-label': todayCopy.openLesson(lesson.courseName),
    onClick: () => onSelect(lesson),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      onSelect(lesson);
    },
  } as const;
}

export function TodayView({ data, date, isToday, onOpenWeek, onSelectLesson, overlay = null }: TodayViewProps) {
  // 上下课都在整分，列表每分钟更新一次即可
  const now = useNowTick(60_000);
  const lessons = data.lessonsByDate.get(date) ?? [];
  const current = isToday ? data.currentLesson : undefined;
  const next = isToday ? data.nextLesson : undefined;
  const nextIsToday = next !== undefined && lessons.some((item) => item.startAt === next.startAt);
  /** 顶部大卡片：正在上的课，没有时是今天的下一节；它不在下面的列表里重复 */
  const hero = current ?? (nextIsToday ? next : undefined);
  const rows = hero === undefined ? lessons : lessons.filter((lesson) => lessonKey(lesson) !== lessonKey(hero));
  const week = data.semester === null ? 0 : weekOfDate(date, data.semester.start_date);
  const inSemester = data.semester !== null && week >= 1 && week <= data.semester.total_weeks;

  return (
    <section className="flex flex-col gap-3" aria-label={todayCopy.regionLabel}>
      <span className="text-xs text-muted">
        {inSemester ? todayCopy.summaryInSemester(week, lessons.length) : todayCopy.summary(lessons.length)}
      </span>

      {hero !== undefined && (
        <div
          {...openProps(hero, onSelectLesson)}
          className={cn('dt-hero dt-press flex cursor-pointer flex-col gap-1 rounded-lg p-5', ROW_FOCUS)}
          data-role={current === undefined ? 'today-next' : 'today-current'}
        >
          <span className="dt-hero-muted flex items-center gap-2 text-xs">
            <Timer className="size-3" aria-hidden />
            {current === undefined ? todayCopy.nextLabel : todayCopy.currentLabel}
          </span>
          <span className="text-lg font-semibold">{hero.courseName}</span>
          <div className="flex flex-wrap items-baseline gap-x-3">
            {current === undefined ? (
              <Countdown target={hero.startAt} className="dt-hero-accent text-xl" />
            ) : (
              <span className="dt-hero-accent tabular text-xl font-semibold" data-role="today-current-remaining">
                <RemainingText endAt={current.endAt} />
              </span>
            )}
            <span className="dt-hero-muted tabular text-xs">
              {formatTime(hero.startAt, data.timeZone)}–{formatTime(hero.endAt, data.timeZone)}
              {hero.room !== null && ` · ${hero.room}`}
            </span>
          </div>
          {current !== undefined && (
            <div className="pt-2">
              <LessonProgress startAt={current.startAt} endAt={current.endAt} />
            </div>
          )}
        </div>
      )}

      {lessons.length === 0 && (
        <div data-role="day-empty">
          <EmptyState
            icon={CalendarDays}
            title={isToday ? todayCopy.emptyToday : todayCopy.emptyDay}
            action={
              onOpenWeek === undefined ? undefined : (
                <Button size="sm" variant="secondary" aria-label={todayCopy.openWeekButton} onClick={onOpenWeek}>
                  {todayCopy.openWeekButton}
                </Button>
              )
            }
          />
        </div>
      )}
      {rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((lesson) => {
            const isNext = nextIsToday && next !== undefined && next.startAt === lesson.startAt;
            const running = lesson.startAt <= now && lesson.endAt > now;
            const finished = lesson.endAt <= now;
            return (
              <li
                key={lessonKey(lesson)}
                {...openProps(lesson, onSelectLesson)}
                data-role="day-lesson"
                className={cn(
                  'dt-surface dt-press flex min-h-tap cursor-pointer items-center gap-3 rounded-lg p-3 text-left',
                  ROW_FOCUS,
                  finished && 'opacity-60',
                )}
              >
                <div className="tabular flex w-11 shrink-0 flex-col text-xs text-ink">
                  <span>{formatTime(lesson.startAt, data.timeZone)}</span>
                  <span className="text-muted">{formatTime(lesson.endAt, data.timeZone)}</span>
                </div>
                <span aria-hidden className="w-1 shrink-0 self-stretch rounded-full" style={{ backgroundColor: lesson.color }} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-base font-semibold text-ink">{lesson.courseName}</span>
                  <span className="flex items-center gap-2 truncate text-xs text-muted">
                    {formatPeriodRange(lesson.periodStart, lesson.periodEnd)}
                    {lesson.room !== null && (
                      <span className="flex items-center gap-1">
                        <MapPin className="size-3" aria-hidden />
                        {lesson.room}
                      </span>
                    )}
                  </span>
                </div>
                {running ? (
                  <span className="tabular text-sm text-primary-strong" data-role="today-running-remaining">
                    <RemainingText endAt={lesson.endAt} />
                  </span>
                ) : (
                  isNext && <Countdown target={lesson.startAt} short className="text-sm text-primary-strong" />
                )}
              </li>
            );
          })}
        </ul>
      )}

      {overlay !== null && <OverlayDay overlay={overlay} date={date} timeZone={data.timeZone} />}
    </section>
  );
}

/** 另一张课表当天的课：列在自己的课下面，不可点。 */
function OverlayDay({ overlay, date, timeZone }: { overlay: OverlaySource; date: string; timeZone: string }) {
  const lessons = useMemo(() => overlayLessons(overlay, [date], timeZone), [overlay, date, timeZone]);
  return (
    <section className="flex flex-col gap-2" aria-label={overlayCopy.dayTitle(overlay.name)} data-role="overlay-day">
      <span className="text-xs text-muted">{overlayCopy.dayTitle(overlay.name)}</span>
      {lessons.length === 0 ? (
        <span className="text-xs text-muted">{overlayCopy.dayEmpty}</span>
      ) : (
        <ul className="flex flex-col gap-1">
          {lessons.map((lesson) => (
            <li
              key={lesson.key}
              data-role="overlay-lesson"
              className="flex items-center gap-3 rounded-lg border border-dashed border-line px-3 py-2 text-xs text-muted"
              style={{ borderLeft: `4px dashed ${lesson.color}` }}
            >
              <span className="tabular w-24 shrink-0">{overlayCopy.time(lesson.startTime, lesson.endTime)}</span>
              <span className="min-w-0 flex-1 truncate">{lesson.name}</span>
              {lesson.room !== null && <span className="max-w-[40%] truncate">{lesson.room}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
