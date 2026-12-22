import { deleteEvent, type EventRow, type ManagedCourse, type Occurrence, type Storage } from '@dawn-tick/core';
import { scheduleCopy } from '../../copy/home-schedule.ts';
import { moveRecordOf } from '../timetable/lesson-adjustment.ts';
import { writeReschedule } from '../timetable/move-controller.ts';

const USER_ID = 'u1';

/** 整天停课：调来的课次按它的原日期记，替换掉原来的调课。 */
export async function cancelLessons(
  storage: Storage,
  lessons: readonly Occurrence[],
  context: { semesterId: string; reschedules: readonly EventRow[] },
): Promise<void> {
  for (const lesson of lessons) {
    await writeReschedule(storage, {
      userId: USER_ID,
      semesterId: context.semesterId,
      refScheduleId: lesson.scheduleId,
      onDate: moveRecordOf(context.reschedules, lesson)?.on_date ?? lesson.date,
      action: 'cancel',
      title: scheduleCopy.cancelTitle(lesson.courseName),
    });
  }
}

/** 整天顺延到 `target`：节次与换过的教室不变；调来的课次挪回原位时只删调课记录。 */
export async function moveLessons(
  storage: Storage,
  lessons: readonly Occurrence[],
  target: string,
  context: { semesterId: string; reschedules: readonly EventRow[]; courses: readonly ManagedCourse[] },
): Promise<void> {
  const schedules = context.courses.flatMap((course) => course.schedules);
  for (const lesson of lessons) {
    const record = moveRecordOf(context.reschedules, lesson);
    const onDate = record?.on_date ?? lesson.date;
    const schedule = schedules.find((row) => row.id === lesson.scheduleId);
    const backInPlace =
      record !== undefined &&
      record.new_room === null &&
      onDate === target &&
      schedule?.periodStart === lesson.periodStart &&
      schedule.periodEnd === lesson.periodEnd;
    if (backInPlace) {
      await deleteEvent(storage, record.id);
      continue;
    }
    await writeReschedule(storage, {
      userId: USER_ID,
      semesterId: context.semesterId,
      refScheduleId: lesson.scheduleId,
      onDate,
      action: 'move',
      title: scheduleCopy.moveTitle(lesson.courseName),
      newDate: target,
      newPeriodStart: lesson.periodStart,
      newPeriodEnd: lesson.periodEnd,
      newRoom: record?.new_room ?? null,
    });
  }
}
