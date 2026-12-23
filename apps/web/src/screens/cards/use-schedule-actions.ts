import { useMemo } from 'react';
import {
  WEEKDAY_LABELS,
  addDays,
  dateRange,
  deleteEvent,
  deleteEvents,
  moveEvents,
  setEventDone,
  setEventsDone,
  type EventMove,
  type EventPick,
  type EventRow,
  type RemovedRow,
  type Storage,
} from '@dawn-tick/core';
import type { AppData } from '../../data.ts';
import { toast } from '../../components/ui/toaster.tsx';
import { useAction } from '../../lib/action.ts';
import { errorMessage } from '../../lib/errors.ts';
import { failureText } from '../../lib/fail.ts';
import { skipOccurrence } from '../../lib/skip-occurrence.ts';
import { toastDeleted, toastUndoable } from '../../lib/undo-delete.ts';
import { eventDeleteCopy } from '../../copy/event-delete.ts';
import { scheduleCopy } from '../../copy/home-schedule.ts';
import { writeDayKind } from './day-kind.ts';
import { cancelLessons, moveLessons } from './day-lessons.ts';
import { logError, logInfo } from '../../log.ts';

/** 一次「设为连续假期」最多覆盖的天数 */
export const MAX_HOLIDAY_RANGE_DAYS = 60;

export interface ScheduleActions {
  /** 把某天设为假日（沿用当天已有的假日名，没有就用「放假」） */
  setHoliday(date: string): Promise<boolean>;
  /** 把某天设为非假日（记一条 workday，扣掉内置假日） */
  setWorkday(date: string): Promise<boolean>;
  /** 调休上班日按星期几的课表补课；null 表示不补课 */
  setMakeup(date: string, dayOfWeek: number | null): Promise<boolean>;
  /** 把一段连续日期设为假日：超出 60 天或日期为空时提示并返回 false */
  setHolidayRange(from: string, to: string): Promise<boolean>;
  /** 把某天的课全部停掉 */
  cancelDayLessons(date: string): Promise<boolean>;
  /** 把某天的课顺延到次日同节次 */
  moveDayLessons(date: string): Promise<boolean>;
  /** 勾选 / 取消勾选一条日程（时间线与倒计时卡片共用）；重复条目只改 event 所在那一次 */
  setDone(event: EventRow, done: boolean): Promise<void>;
  /** 软删除一条调课/调休记录 */
  deleteAdjust(event: EventRow): Promise<void>;
  /** 删除一条待办/作业/考试/实验 */
  removeEvent(event: EventRow): Promise<void>;
  /** 按日期重复的日程只跳过 event 所在的这一次 */
  skipEvent(event: EventRow): Promise<void>;
  /** 一起勾选或取消完成 */
  setManyDone(picks: readonly EventPick[], done: boolean): Promise<boolean>;
  /** 一起改期；重复的条目不动 */
  moveMany(ids: readonly string[], move: EventMove): Promise<boolean>;
  /** 一起删除 */
  removeMany(ids: readonly string[]): Promise<boolean>;
}

/**
 * 日程卡片的写库动作：卡片只发 intent（哪一天、哪一条），写库、失败提示与刷新都在这里。
 *
 * 批量动作（假日、停课、顺延）走 `useAction`：有整页蒙版的进行中提示与统一的失败提示；
 * 单条勾选与删除保持原来的轻量写回，不盖蒙版。
 */
export function useScheduleActions(input: {
  storage: Storage;
  data: AppData;
  onChanged: () => void;
}): ScheduleActions {
  const { storage, data, onChanged } = input;
  const { run } = useAction();
  const semesterId = data.semester === null ? null : data.semester.id;

  return useMemo<ScheduleActions>(() => {
    /** 单条写入的统一兜底：失败只记日志并提示，不抛给调用方 */
    async function write(what: string, task: () => Promise<void>): Promise<boolean> {
      try {
        await task();
        onChanged();
        return true;
      } catch (cause: unknown) {
        const message = errorMessage(cause);
        logError('timetable', '日程写入失败', { action: what, message });
        toast.error(failureText(scheduleCopy.writeFailed(what), message, scheduleCopy.retry));
        return false;
      }
    }

    /** 删除一条并给出「撤销」 */
    async function removeRow(what: string, message: string, event: EventRow): Promise<void> {
      const removed: RemovedRow[] = [];
      const ok = await write(what, () => deleteEvent(storage, event.id, { removed }));
      if (ok) toastDeleted(message, { storage, removed, onRestored: onChanged });
    }

    return {
      async setHoliday(date) {
        if (semesterId === null) return false;
        return run({
          scope: 'timetable',
          label: scheduleCopy.settingHoliday,
          ok: scheduleCopy.holidaySet,
          fail: { what: scheduleCopy.holidayFailed, next: scheduleCopy.retry },
          task: async () => {
            await writeDayKind(storage, {
              semesterId,
              dates: [date],
              type: 'holiday',
              title: data.holidayLabels.get(date) ?? scheduleCopy.holidayTitle,
            });
            onChanged();
          },
        }).then((result) => result.ok);
      },

      async setWorkday(date) {
        if (semesterId === null) return false;
        return run({
          scope: 'timetable',
          label: scheduleCopy.settingWorkday,
          ok: scheduleCopy.workdaySet,
          fail: { what: scheduleCopy.workdayFailed, next: scheduleCopy.retry },
          task: async () => {
            await writeDayKind(storage, { semesterId, dates: [date], type: 'workday', title: scheduleCopy.workdayTitle });
            onChanged();
          },
        }).then((result) => result.ok);
      },

      async setMakeup(date, asDayOfWeek) {
        if (semesterId === null) return false;
        const weekday = asDayOfWeek === null ? '' : (WEEKDAY_LABELS[asDayOfWeek - 1] ?? '');
        return run({
          scope: 'timetable',
          label: scheduleCopy.settingMakeup,
          ok: asDayOfWeek === null ? scheduleCopy.makeupSkipped : scheduleCopy.makeupSet(date, weekday),
          fail: { what: scheduleCopy.makeupFailed, next: scheduleCopy.retry },
          task: async () => {
            await writeDayKind(
              storage,
              asDayOfWeek === null
                ? { semesterId, dates: [date], type: 'workday', title: scheduleCopy.makeupSkipTitle }
                : { semesterId, dates: [date], type: 'makeup', title: scheduleCopy.makeupTitle(weekday), asDayOfWeek },
            );
            onChanged();
          },
        }).then((result) => result.ok);
      },

      async setHolidayRange(from, to) {
        if (semesterId === null) return false;
        const first = from <= to ? from : to;
        const last = from <= to ? to : from;
        const dates = dateRange(first, last);
        if (dates.length === 0 || dates.length > MAX_HOLIDAY_RANGE_DAYS) {
          toast.error(scheduleCopy.rangeTooLong(MAX_HOLIDAY_RANGE_DAYS));
          return false;
        }
        return run({
          scope: 'timetable',
          label: scheduleCopy.settingRange,
          ok: scheduleCopy.rangeSet(dates.length),
          fail: { what: scheduleCopy.rangeFailed, next: scheduleCopy.retry },
          task: async () => {
            await writeDayKind(storage, { semesterId, dates, type: 'holiday', title: scheduleCopy.rangeHolidayTitle });
            onChanged();
          },
        }).then((result) => result.ok);
      },

      async cancelDayLessons(date) {
        if (semesterId === null) return false;
        const lessons = data.lessonsByDate.get(date) ?? [];
        if (lessons.length === 0) {
          toast.error(scheduleCopy.noLessons);
          return false;
        }
        return run({
          scope: 'timetable',
          label: scheduleCopy.cancelling,
          ok: scheduleCopy.cancelled(lessons.length),
          fail: { what: scheduleCopy.cancelFailed, next: scheduleCopy.retry },
          task: async () => {
            await cancelLessons(storage, lessons, { semesterId, reschedules: data.reschedules });
            onChanged();
          },
        }).then((result) => result.ok);
      },

      async moveDayLessons(date) {
        if (semesterId === null) return false;
        const lessons = data.lessonsByDate.get(date) ?? [];
        if (lessons.length === 0) {
          toast.error(scheduleCopy.noLessons);
          return false;
        }
        const target = addDays(date, 1);
        return run({
          scope: 'timetable',
          label: scheduleCopy.moving,
          ok: scheduleCopy.moved(lessons.length, target),
          fail: { what: scheduleCopy.moveFailed, next: scheduleCopy.retry },
          task: async () => {
            await moveLessons(storage, lessons, target, { semesterId, reschedules: data.reschedules, courses: data.courses });
            onChanged();
          },
        }).then((result) => result.ok);
      },

      async setDone(event, done) {
        await write(done ? scheduleCopy.markDone : scheduleCopy.unmarkDone, async () => {
          await setEventDone(storage, event.id, done, event.on_date);
          logInfo('timetable', '条目完成状态已更新', { id: event.id, done });
        });
      },

      async deleteAdjust(event) {
        await removeRow(scheduleCopy.deleteAdjust, scheduleCopy.adjustDeleted, event);
      },

      async removeEvent(event) {
        await removeRow(scheduleCopy.deleteEvent, scheduleCopy.eventDeleted(event.title), event);
      },

      async skipEvent(event) {
        const date = event.on_date;
        if (date === null) return;
        let restore: (() => Promise<number>) | null = null;
        await write(eventDeleteCopy.skipWhat, async () => {
          restore = await skipOccurrence(storage, event, date);
        });
        if (restore !== null) toastUndoable(eventDeleteCopy.skipped(event.title, date), restore, onChanged);
      },

      async setManyDone(picks, done) {
        const what = done ? scheduleCopy.markDone : scheduleCopy.unmarkDone;
        const result = await run({
          scope: 'timetable',
          label: scheduleCopy.batchSaving,
          ok: done ? scheduleCopy.batchDone(picks.length) : scheduleCopy.batchUndone(picks.length),
          fail: { what: scheduleCopy.writeFailed(what), next: scheduleCopy.retry },
          task: async () => {
            await setEventsDone(storage, picks, done);
            onChanged();
          },
        });
        return result.ok;
      },

      async moveMany(ids, move) {
        const result = await run({
          scope: 'timetable',
          label: scheduleCopy.batchSaving,
          fail: { what: scheduleCopy.batchMoveFailed, next: scheduleCopy.retry },
          task: async () => {
            const count = await moveEvents(storage, ids, move, data.timeZone);
            if (count > 0) onChanged();
            return count;
          },
        });
        if (!result.ok) return false;
        const count = result.value ?? 0;
        if (count === 0) toast.info(scheduleCopy.batchMoveNone);
        else toast.success('date' in move ? scheduleCopy.batchMovedTo(count, move.date) : scheduleCopy.batchPostponed(count, move.days));
        return true;
      },

      async removeMany(ids) {
        const removed: RemovedRow[] = [];
        const result = await run({
          scope: 'timetable',
          label: scheduleCopy.batchDeleting,
          fail: { what: scheduleCopy.writeFailed(scheduleCopy.deleteEvent), next: scheduleCopy.retry },
          task: async () => {
            await deleteEvents(storage, ids, { removed });
            onChanged();
          },
        });
        if (result.ok) toastDeleted(scheduleCopy.batchDeleted(ids.length), { storage, removed, onRestored: onChanged });
        return result.ok;
      },
    };
  }, [data, onChanged, run, semesterId, storage]);
}
