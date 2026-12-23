import { CalendarClock, MapPin, PencilLine, Plus, Trash2, User, X } from 'lucide-react';
import { deleteCourse, deleteEvent, deleteSchedule, WEEKDAY_LABELS, type EventRow, type RemovedRow, type Storage } from '@dawn-tick/core';
import type { CourseDetail, LessonCell } from '../data.ts';
import { Button } from './ui/button.tsx';
import { NoteText } from './note-text.tsx';
import { confirmAction } from './ui/confirm-dialog.tsx';
import { COUNT, DELETE_UNDOABLE, fail } from '../copy/common.ts';
import { errorMessage } from '../lib/errors.ts';
import { toastDeleted } from '../lib/undo-delete.ts';
import { logWarn } from '../log.ts';
import { adjustmentSummary } from '../screens/timetable/lesson-adjustment.ts';
import { formatPeriodRange } from '../lib/format.ts';
import type { CourseEventItem } from '../lib/course-events.ts';
import { ReminderForm } from './reminder-form.tsx';
import { CourseMuteField } from './course-mute-field.tsx';
import { toast } from './ui/toaster.tsx';
import { lessonCopy } from '../copy/timetable-lesson.ts';

export interface LessonDetailProps {
  storage: Storage;
  userId: string;
  cell: LessonCell;
  detail: CourseDetail;
  onChanged: () => void;
  onClose: () => void;
  /** 打开课程编辑（课程信息与排课时段都在同一个表单里） */
  onEditCourse?: (courseId: string) => void;
  /** 打开「调课」弹窗（改期／停课／调休／临时加课），目标就是当前这一课次 */
  onAdjust?: (cell: LessonCell) => void;
  /** 这一格对应的停课 / 调课记录（课表单击已调整的课次时才有） */
  adjustment?: EventRow | null;
  /** 「修改调整」：带着原记录打开调课弹窗；缺省时只能删除 */
  onEditAdjust?: (event: EventRow) => void;
  /** 上课自动静音的课程开关；没有开启这项功能时不给 */
  mute?: { excluded: readonly string[]; onChange: (excluded: string[]) => Promise<void> } | undefined;
  /** 这门课未完成的作业与考试，按时间升序 */
  events?: readonly CourseEventItem[];
  onOpenEvent?: (event: EventRow) => void;
  /** 新建关联到这门课的作业或考试；缺省时不显示新增按钮 */
  onAddEvent?: (kind: 'homework' | 'exam') => void;
}

export function LessonDetail({
  storage,
  userId,
  cell,
  detail,
  onChanged,
  onClose,
  onEditCourse,
  onAdjust,
  adjustment = null,
  onEditAdjust,
  mute,
  events = [],
  onOpenEvent,
  onAddEvent,
}: LessonDetailProps) {
  async function removeAdjustment(event: EventRow): Promise<void> {
    const ok = await confirmAction({
      title: lessonCopy.deleteAdjustTitle,
      description: lessonCopy.deleteAdjustDescription,
      confirmLabel: lessonCopy.deleteAdjustConfirm,
    });
    if (!ok) return;
    const removed: RemovedRow[] = [];
    try {
      await deleteEvent(storage, event.id, { removed });
    } catch (cause: unknown) {
      logWarn('timetable', '删除调整失败', { eventId: event.id, error: errorMessage(cause) });
      toast.error(fail(lessonCopy.adjustDeleteWhat, errorMessage(cause)));
      return;
    }
    toastDeleted(lessonCopy.adjustDeleted, { storage, removed, onRestored: onChanged });
    onChanged();
    onClose();
  }

  async function removeSchedule(id: string, label: string): Promise<void> {
    const ok = await confirmAction({
      title: lessonCopy.deleteScheduleTitle,
      description: DELETE_UNDOABLE(label),
      confirmLabel: lessonCopy.deleteScheduleConfirm,
    });
    if (!ok) return;
    const removed: RemovedRow[] = [];
    try {
      await deleteSchedule(storage, id, { removed });
    } catch (cause: unknown) {
      logWarn('timetable', '删除排课失败', { scheduleId: id, error: errorMessage(cause) });
      toast.error(fail(lessonCopy.scheduleDeleteWhat, errorMessage(cause)));
      return;
    }
    toastDeleted(lessonCopy.scheduleDeleted, { storage, removed, onRestored: onChanged });
    onChanged();
    onClose();
  }

  async function removeCourse(id: string, name: string): Promise<void> {
    const ok = await confirmAction({
      title: lessonCopy.deleteCourseTitle,
      description: DELETE_UNDOABLE(name, [
        `${lessonCopy.schedulesPart} ${COUNT('schedule', detail.schedules.length)}`,
        `${lessonCopy.remindersPart} ${COUNT('reminder', detail.reminders.length)}`,
      ]),
      confirmLabel: lessonCopy.deleteCourseConfirm,
    });
    if (!ok) return;
    const removed: RemovedRow[] = [];
    try {
      await deleteCourse(storage, id, { removed });
    } catch (cause: unknown) {
      logWarn('timetable', '删除课程失败', { courseId: id, error: errorMessage(cause) });
      toast.error(fail(lessonCopy.courseDeleteWhat, errorMessage(cause)));
      return;
    }
    toastDeleted(lessonCopy.courseDeleted(name), { storage, removed, onRestored: onChanged });
    onChanged();
    onClose();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-base font-semibold text-ink">{detail.course?.name ?? cell.name}</span>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
            {(detail.course?.teacher ?? cell.teacher) !== null && (
              <span className="flex items-center gap-1">
                <User className="size-3" aria-hidden />
                {detail.course?.teacher ?? cell.teacher}
              </span>
            )}
            {(detail.course?.location ?? cell.room) !== null && (
              <span className="flex items-center gap-1">
                <MapPin className="size-3" aria-hidden />
                {detail.course?.location ?? cell.room}
              </span>
            )}
            {detail.course?.credits !== null && detail.course?.credits !== undefined && (
              <span>{lessonCopy.credits(detail.course.credits)}</span>
            )}
          </div>
        </div>
        <Button size="icon" variant="ghost" aria-label={lessonCopy.closeAria} onClick={onClose}>
          <X className="size-4" aria-hidden />
        </Button>
      </div>

      {adjustment !== null && (
        <section
          className="flex flex-col gap-2 rounded-md border border-line bg-surface-muted p-3"
          aria-label={lessonCopy.adjustAria}
          data-role="lesson-adjustment"
        >
          <span className="text-sm text-ink">{adjustmentSummary(cell, adjustment)}</span>
          <div className="flex flex-wrap gap-2">
            {onEditAdjust !== undefined && (
              <Button variant="secondary" size="sm" onClick={() => onEditAdjust(adjustment)}>
                <PencilLine className="size-4" aria-hidden />
                {lessonCopy.editAdjustButton}
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => void removeAdjustment(adjustment)}>
              <Trash2 className="size-4" aria-hidden />
              {lessonCopy.deleteAdjustButton}
            </Button>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2" aria-label={lessonCopy.schedulesAria}>
        <span className="text-sm font-medium text-ink">{lessonCopy.schedulesTitle}</span>
        {detail.schedules.map((row) => (
          <div
            key={row.id}
            className="flex min-h-tap items-center justify-between gap-2 rounded-md border border-line px-3 py-2"
          >
            <div className="flex flex-col">
              <span className="tabular text-xs text-ink">
                {WEEKDAY_LABELS[row.day_of_week - 1] ?? ''} {formatPeriodRange(row.period_start, row.period_end)}
              </span>
              <span className="text-xs text-muted">{row.weeks_raw ?? lessonCopy.weeksUnmarked}</span>
            </div>
            <div className="flex items-center gap-1">
              {onEditCourse !== undefined && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={lessonCopy.editScheduleAria}
                  onClick={() => {
                    onClose();
                    onEditCourse(detail.course?.id ?? cell.courseId);
                  }}
                >
                  <PencilLine className="size-4" aria-hidden />
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                aria-label={lessonCopy.deleteScheduleAria}
                onClick={() =>
                  void removeSchedule(
                    row.id,
                    `${WEEKDAY_LABELS[row.day_of_week - 1] ?? ''} ${formatPeriodRange(row.period_start, row.period_end)}`,
                  )
                }
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </div>
          </div>
        ))}
      </section>

      {detail.course !== undefined && (
        <section className="flex flex-col gap-2" aria-label={lessonCopy.eventsTitle} data-role="lesson-events">
          <span className="text-sm font-medium text-ink">{lessonCopy.eventsTitle}</span>
          {events.length === 0 && <span className="text-xs text-muted">{lessonCopy.eventsEmpty}</span>}
          {events.map((item) => (
            <button
              key={`${item.event.id}-${item.event.on_date ?? ''}`}
              type="button"
              className="flex min-h-tap items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-left hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-strong"
              data-role="lesson-event"
              aria-label={lessonCopy.editEventAria(item.event.title)}
              onClick={() => onOpenEvent?.(item.event)}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm text-ink">
                  <span className="text-muted">{lessonCopy.eventKind[item.kind]}</span> {item.event.title}
                </span>
                <span className="tabular text-xs text-muted">
                  {item.when ?? lessonCopy.eventUndated}
                  {item.overdue && ` · ${lessonCopy.eventOverdue}`}
                </span>
              </span>
              {item.countdown !== null && (
                <span className="tabular shrink-0 text-xs font-semibold text-danger-strong">{item.countdown}</span>
              )}
            </button>
          ))}
          {onAddEvent !== undefined && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => onAddEvent('homework')}>
                <Plus className="size-4" aria-hidden />
                {lessonCopy.addHomeworkButton}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onAddEvent('exam')}>
                <Plus className="size-4" aria-hidden />
                {lessonCopy.addExamButton}
              </Button>
            </div>
          )}
        </section>
      )}

      {detail.course !== undefined && (
        <ReminderForm storage={storage} userId={userId} courseId={detail.course.id} onChanged={onChanged} />
      )}
      {detail.course !== undefined && mute !== undefined && (
        <CourseMuteField courseId={detail.course.id} {...mute} />
      )}

      {(detail.course?.note ?? '') !== '' && (
        <section className="flex flex-col gap-1" aria-label={lessonCopy.noteTitle}>
          <span className="text-sm font-medium text-ink">{lessonCopy.noteTitle}</span>
          <NoteText note={detail.course?.note ?? ''} />
        </section>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {onAdjust !== undefined && (
          <Button variant="secondary" aria-label={lessonCopy.adjustButton} onClick={() => onAdjust(cell)}>
            <CalendarClock className="size-4" aria-hidden />
            {lessonCopy.adjustButton}
          </Button>
        )}
        {onEditCourse !== undefined && (
          <Button variant="secondary" onClick={() => onEditCourse(detail.course?.id ?? cell.courseId)}>
            <PencilLine className="size-4" aria-hidden />
            {lessonCopy.editButton}
          </Button>
        )}
        <Button
          variant="ghost"
          onClick={() =>
            void removeCourse(
              detail.course?.id ?? cell.courseId,
              detail.course?.name ?? cell.name,
            )
          }
        >
          <Trash2 className="size-4" aria-hidden />
          {lessonCopy.deleteCourseButton}
        </Button>
      </div>
    </div>
  );
}
