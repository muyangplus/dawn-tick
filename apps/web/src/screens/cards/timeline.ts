import {
  expandEventDates,
  formatDate,
  formatTime,
  isRepeating,
  LAB_COLOR,
  repeatOn,
  WEEKDAY_LABELS,
  type EventPriority,
  type EventRow,
} from '@dawn-tick/core';
import type { AppData } from '../../data.ts';
import type { AdjustTarget } from '../../components/adjust-dialog.tsx';
import { feedItemsOn } from '../../lib/calendar-feeds.ts';
import { formatDayCountdown, formatPeriodRange } from '../../lib/format.ts';
import { timelineCopy } from '../../copy/home-timeline.ts';

/** 条目性质标签：`lessonsByDate` 的课次→课程，`reschedules` 的调课/调休/停课→调整，`todos` 的 exam→考试、todo|temp→日程。 */
export type TimelineNature = (typeof timelineCopy.nature)[keyof typeof timelineCopy.nature];
const NATURE = timelineCopy.nature;

export interface TimelineItem {
  key: string;
  /** 所属日期；null 表示未排期 */
  date: string | null;
  /** 当天排序用的分钟数 */
  minute: number;
  /** 同一天内的先后：课程 → 调课/调休 → 待办 */
  rank: number;
  /** 渲染用的粗分类；考试与实验单独一种，便于用 data-kind 定位 */
  kind: 'lesson' | 'adjust' | 'todo' | 'exam' | 'lab' | 'feed';
  /** 类型标签文案（课程 / 调整 / 日程 / 考试） */
  nature: TimelineNature;
  title: string;
  /** 次要说明（关联课程、倒计时、备注）；课程条目为空，不再显示节次 */
  detail: string;
  /** 地点：课程取教室，事件取 location；null 表示不渲染地点行 */
  location: string | null;
  /** 左侧竖排时间列上半：开始时间；null 表示该条目没有开始时间 */
  startText: string | null;
  /** 左侧竖排时间列下半：结束时间（课程）或截止时间（待办/考试） */
  endText: string | null;
  /** 时间列改写状态（停课）：非空时时间列只显示这几个字，原时间挪到副标题 */
  statusText?: string | null;
  /** 结束/截止时间戳；null 表示没有时间，永不自动完成 */
  endEpoch: number | null;
  /** 手动勾选（只有带事件行的待办/考试会有） */
  done: boolean;
  /** 到点自动完成：有结束/截止时间且已经过去；纯展示层判定，不写数据库 */
  autoDone: boolean;
  /** 正在进行：课程已经开始、还没结束；纯展示层判定 */
  running: boolean;
  /** 已完成 = 手动勾选 或 到点自动完成 */
  completed: boolean;
  /** 是否还允许手动勾选：自动完成的条目不再提供勾选框，避免与自动判定互相打架 */
  checkable: boolean;
  /** 逐条「开启倒计时」打开时的剩余天数文案；null 表示不显示 */
  countdownText?: string | null;
  /** 该课程/条目的颜色；null 表示用主题主色 */
  color: string | null;
  /** 用户标的优先级；没标为 null */
  priority?: EventPriority | null;
  event?: EventRow;
  lessonTarget?: AdjustTarget;
}

export function dateLabel(date: string | null, timeZone: string): string {
  if (date === null) return timelineCopy.undated;
  const [year, month, day] = date.split('-').map(Number);
  const weekday =
    WEEKDAY_LABELS[(new Date(Date.UTC(year as number, (month as number) - 1, day as number)).getUTCDay() + 6) % 7] ?? '';
  void timeZone;
  return timelineCopy.dateLabel(month as number, day as number, weekday);
}

/** 待办排序用的时间键：开始时刻优先，其次截止时刻，再退到日期。 */
function scheduleKeyOf(row: EventRow): number {
  if (row.start_at !== null && row.start_at !== undefined) return row.start_at;
  if (row.due_at !== null && row.due_at !== undefined) return row.due_at;
  if (row.on_date !== null && row.on_date !== undefined) return Date.parse(`${row.on_date}T00:00:00Z`);
  return Number.MAX_SAFE_INTEGER;
}

function priorityOf(row: EventRow): EventPriority | null {
  return row.priority === 1 || row.priority === 2 || row.priority === 3 ? row.priority : null;
}

function minuteOf(epoch: number | null, timeZone: string): number {
  if (epoch === null) return 0;
  const [hour, minute] = formatTime(epoch, timeZone).split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

/** 钟点 HH:MM → 当天第几分钟，只用于排序。 */
function clockMinute(time: string | null): number {
  const [hour, minute] = (time ?? '00:00').split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

/**
 * 待办 / 作业 / 考试的起止时刻。作业只有截止；其余以开始时刻为准，
 * 只填了一个时刻时截止等于开始，不算结束时间，否则一到点就会自动完成。
 */
export function todoTimes(todo: EventRow): { start: number | null; end: number | null } {
  const start = todo.start_at ?? null;
  const due = todo.due_at ?? null;
  if (todo.type === 'homework') return { start: null, end: due ?? todo.end_at ?? start };
  const end = todo.end_at ?? due;
  return start !== null && end === start ? { start, end: null } : { start, end };
}

/** 自动完成阈值：有结束/截止时间且已到点；无时间的条目不自动完成，此处只判定不回写数据库。 */
function isOverdue(endEpoch: number | null, now: number): boolean {
  return endEpoch !== null && endEpoch <= now;
}

/** 停课记录对应的原课次：节次与起止时间（自定义时间优先，否则按作息表）；找不到排课返回 null。 */
function originalSlotOf(
  data: AppData,
  scheduleId: string | null,
): { period: string; time: string | null; minute: number } | null {
  if (scheduleId === null) return null;
  for (const course of data.courses) {
    const schedule = course.schedules.find((row) => row.id === scheduleId);
    if (schedule === undefined) continue;
    const start = schedule.startTime ?? data.slots.find((slot) => slot.period_no === schedule.periodStart)?.start_time ?? null;
    const end = schedule.endTime ?? data.slots.find((slot) => slot.period_no === schedule.periodEnd)?.end_time ?? null;
    return {
      period: formatPeriodRange(schedule.periodStart, schedule.periodEnd),
      time: start === null || end === null ? null : `${start}–${end}`,
      minute: clockMinute(start),
    };
  }
  return null;
}

/** 把某一天的课程、调课与待办合成一条时间线 */
export function buildTimeline(data: AppData, date: string, now: number = Date.now()): TimelineItem[] {
  const items: TimelineItem[] = [];

  for (const lesson of data.lessonsByDate.get(date) ?? []) {
    const endEpoch = lesson.endAt;
    const autoDone = isOverdue(endEpoch, now);
    const running = lesson.startAt <= now && lesson.endAt > now;
    items.push({
      key: `lesson-${lesson.scheduleId}-${lesson.startAt}`,
      date: lesson.date,
      minute: minuteOf(lesson.startAt, data.timeZone),
      rank: 0,
      kind: 'lesson',
      nature: NATURE.lesson,
      title: lesson.courseName,
      // 课程条目不再显示「第 X 节」：左侧时间列已经给出开始–结束时间
      detail: '',
      location: lesson.room,
      startText: formatTime(lesson.startAt, data.timeZone),
      endText: formatTime(lesson.endAt, data.timeZone),
      endEpoch,
      done: false,
      autoDone,
      running,
      completed: autoDone,
      checkable: false,
      color: lesson.color,
      lessonTarget: {
        scheduleId: lesson.scheduleId,
        courseId: lesson.courseId,
        courseName: lesson.courseName,
        date: lesson.date,
        periodStart: lesson.periodStart,
        periodEnd: lesson.periodEnd,
      },
    });
  }

  for (const item of data.reschedules) {
    const itemDate = item.on_date ?? null;
    if (itemDate !== null && itemDate !== date) continue;
    // 停课只说明这节课不上了，不是待办：默认已完成，直接进「已完成」分组，不计入未完成安排
    const cancelled = item.action === 'cancel';
    if (cancelled && !data.showCancelled) continue;
    const original = cancelled ? originalSlotOf(data, item.ref_schedule_id ?? null) : null;
    const newPeriod =
      item.new_period_start === null
        ? null
        : formatPeriodRange(item.new_period_start, item.new_period_end ?? item.new_period_start);
    const detail =
      item.type === 'makeup'
        ? timelineCopy.makeup
        : cancelled
          ? original === null
            ? ''
            : timelineCopy.cancelledFrom(original.period, original.time)
          : item.new_date !== null
            ? timelineCopy.movedTo(item.new_date, newPeriod)
            : timelineCopy.rescheduled;
    const startAt = item.start_at ?? null;
    const endEpoch = item.end_at ?? null;
    const done = item.done === 1 || cancelled;
    const autoDone = isOverdue(endEpoch, now);
    items.push({
      key: `adjust-${item.id}`,
      date: itemDate,
      minute: original?.minute ?? minuteOf(startAt, data.timeZone),
      rank: 1,
      kind: 'adjust',
      nature: item.nature === 'lab' ? NATURE.lab : NATURE.adjust,
      title: item.title,
      detail,
      location: item.location ?? item.new_room ?? null,
      startText: startAt === null ? null : formatTime(startAt, data.timeZone),
      endText: endEpoch === null ? null : formatTime(endEpoch, data.timeZone),
      statusText: cancelled ? timelineCopy.cancelled : null,
      endEpoch,
      done,
      autoDone,
      running: false,
      completed: done || autoDone,
      checkable: false,
      color: null,
      event: item,
    });
  }

  // 待办排序：按类型（作业→考试→实验→日程）、按优先级（高→中→低→未标）或按开始时间；同级内仍按时间
  const todoTypeRank: Record<string, number> = { homework: 0, exam: 1, lab: 2, todo: 3, temp: 4 };
  const orderedTodos = [...data.exams, ...data.todos].sort((left, right) => {
    if (data.todoSort === 'type') {
      const rankDiff = (todoTypeRank[left.type] ?? 9) - (todoTypeRank[right.type] ?? 9);
      if (rankDiff !== 0) return rankDiff;
    }
    if (data.todoSort === 'priority') {
      const rankDiff = (left.priority ?? 4) - (right.priority ?? 4);
      if (rankDiff !== 0) return rankDiff;
    }
    return scheduleKeyOf(left) - scheduleKeyOf(right);
  });

  for (const [todoIndex, todo] of orderedTodos.entries()) {
    const { start: startEpoch, end: endEpoch } = todoTimes(todo);
    /** 排序与倒计时看的时刻：有开始看开始，否则看截止 */
    const anchor = startEpoch ?? endEpoch;
    const todoDate = todo.on_date ?? (anchor === null ? null : formatDate(anchor, data.timeZone));
    // 选中日期的日程：当天条目 + 未排期条目
    if (todoDate !== null && todoDate !== date) continue;
    const linkedCourse = data.courses.find((course) => course.id === todo.subject);
    const isExam = todo.type === 'exam';
    const isHomework = todo.type === 'homework';
    const done = todo.done === 1;
    // 「需要手动确认完成」的条目不自动完成：过期也留在待办列表
    const manual = todo.manual_done === 1;
    const autoDone = manual ? false : isOverdue(endEpoch, now);
    const deadline = endEpoch ?? todo.due_at ?? null;
    const overdue = manual && deadline !== null && deadline <= now && !done;
    const parts: string[] = [];
    if (linkedCourse !== undefined) parts.push(linkedCourse.name);
    if (todo.repeat_freq !== null && todo.repeat_freq !== undefined) parts.push(timelineCopy.repeat[todo.repeat_freq]);
    if (anchor !== null && anchor > now) {
      parts.push(formatDayCountdown(anchor, now, data.timeZone));
    }
    const steps = data.steps.get(todo.id) ?? [];
    if (steps.length > 0) parts.push(timelineCopy.steps(steps.filter((step) => step.done === 1).length, steps.length));
    if (overdue) parts.push(timelineCopy.overdue);
    if (todo.note !== null && todo.note.length > 0) parts.push(todo.note);
    items.push({
      key: `todo-${todo.id}`,
      date: todoDate,
      minute: data.todoSort !== 'start' ? todoIndex : minuteOf(anchor, data.timeZone),
      rank: 2,
      kind: isExam ? 'exam' : 'todo',
      nature: isExam ? NATURE.exam : isHomework ? NATURE.homework : NATURE.todo,
      title: todo.title,
      detail: parts.join(' · '),
      location: todo.location,
      startText: startEpoch === null ? null : formatTime(startEpoch, data.timeZone),
      endText: endEpoch === null ? null : formatTime(endEpoch, data.timeZone),
      endEpoch,
      done,
      autoDone,
      running: false,
      completed: done || autoDone,
      checkable: !autoDone,
      countdownText:
        todo.countdown === 1 && anchor !== null && (anchor > now || formatDate(now, data.timeZone) === todoDate)
          ? formatDayCountdown(anchor, now, data.timeZone)
          : null,
      color: linkedCourse?.color ?? null,
      priority: priorityOf(todo),
      event: todo,
    });
  }

  // 实验条目：重复的实验在每个上课日各列一条；自定义时间优先，否则按节次换算起止时间
  for (const row of data.labs) {
    if (row.period_start === null || !expandEventDates(row, data.semester).includes(date)) continue;
    const lab = isRepeating(row) && data.semester !== null ? repeatOn(row, date, data.semester, data.timeZone) : row;
    const startTime =
      lab.start_time ?? data.slots.find((slot) => slot.period_no === lab.period_start)?.start_time ?? null;
    const head: number = row.period_start;
    const tail: number = row.period_end ?? row.period_start;
    const endTime = lab.end_time ?? data.slots.find((slot) => slot.period_no === tail)?.end_time ?? null;
    items.push({
      key: `lab-${lab.id}`,
      date,
      minute: clockMinute(startTime),
      rank: 0,
      kind: 'lab',
      nature: NATURE.lab,
      title: lab.title,
      detail: formatPeriodRange(head, tail),
      location: lab.location,
      startText: startTime,
      endText: endTime,
      endEpoch: null,
      done: lab.done === 1,
      autoDone: false,
      running: false,
      completed: lab.done === 1,
      checkable: true,
      countdownText: null,
      color: LAB_COLOR,
      priority: priorityOf(lab),
      event: lab,
    });
  }

  for (const { key, feedName, entry, startAt, endAt, runsFrom, doneAt } of feedItemsOn(data.feeds ?? [], date, data.timeZone)) {
    const autoDone = isOverdue(doneAt, now);
    items.push({
      key,
      date,
      minute: minuteOf(startAt, data.timeZone),
      rank: 3,
      kind: 'feed',
      nature: NATURE.feed,
      title: entry.title,
      detail: entry.note === null ? feedName : `${feedName} · ${entry.note}`,
      location: entry.location,
      startText: startAt === null ? null : formatTime(startAt, data.timeZone),
      endText: endAt === null ? null : formatTime(endAt, data.timeZone),
      statusText: startAt === null && endAt === null ? timelineCopy.allDay : null,
      endEpoch: doneAt,
      done: false,
      autoDone,
      running: !autoDone && runsFrom !== null && runsFrom <= now,
      completed: autoDone,
      checkable: false,
      color: null,
    });
  }

  return items.sort((left, right) => {
    const leftDate = left.date ?? '9999-99-99';
    const rightDate = right.date ?? '9999-99-99';
    if (leftDate !== rightDate) return leftDate.localeCompare(rightDate);
    if (left.rank !== right.rank) return left.rank - right.rank;
    return left.minute - right.minute;
  });
}

/** 按日期把时间线切成若干组 */
export function groupTimeline(items: readonly TimelineItem[]): Array<{ date: string | null; items: TimelineItem[] }> {
  const groups: Array<{ date: string | null; items: TimelineItem[] }> = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.date === item.date) last.items.push(item);
    else groups.push({ date: item.date, items: [item] });
  }
  return groups;
}

export interface TimelineSections {
  /** 未完成的条目，按原顺序留在主时间线 */
  main: TimelineItem[];
  /** 已完成的条目（手动勾选 或 到点自动完成），单独成组并置顶 */
  completed: TimelineItem[];
}

/** 已完成条目从主时间线移出单独成组；main 为空时调用方据此自动展开已完成分组。 */
export function splitTimeline(items: readonly TimelineItem[]): TimelineSections {
  const main: TimelineItem[] = [];
  const completed: TimelineItem[] = [];
  for (const item of items) {
    if (item.completed) completed.push(item);
    else main.push(item);
  }
  return { main, completed };
}
