import {
  dateWallClockToEpoch,
  examPromptMessages,
  formatTime,
  normalizeImportText,
  parseExamDrafts,
  updateEvent,
  type AiClient,
  type EventRow,
  type ExamParseContext,
  type ExamParseResult,
  type ImportedExam,
  type Storage,
} from '@dawn-tick/core';
import { createEventWithReminder, DEFAULT_ADVANCES, kindDefaults } from '../todo-form-model.ts';
import { aiInputOf } from '../import/ai-recognize.ts';

/** 没公布时刻的考试按表单默认的 09:00 记。 */
const DEFAULT_TIME = '09:00';

export interface ExamWriteContext {
  userId: string;
  semesterId: string;
  timeZone: string;
}

/** 新增、补全已有的一场，或与已有的完全一致 */
export type ExamStatus = 'new' | 'update' | 'same';

export interface ExamPlan {
  exam: ImportedExam;
  /** 名称对得上的课程 */
  course: { id: string; name: string } | null;
  existing: EventRow | null;
  status: ExamStatus;
}

/** 全角括号、空白与大小写不影响课程名是否相同。 */
const nameKey = (name: string): string => normalizeImportText(name).replace(/\s+/g, '').toLowerCase();

/** 教务公布的时刻、考场、座位与已有的一致；没公布的不比较。 */
function unchanged(exam: ImportedExam, row: EventRow, timeZone: string): boolean {
  if (exam.startTime !== null && (row.start_at === null || formatTime(row.start_at, timeZone) !== exam.startTime)) return false;
  if (exam.endTime !== null && (row.end_at === null || formatTime(row.end_at, timeZone) !== exam.endTime)) return false;
  if (exam.location !== null && row.location !== exam.location) return false;
  return exam.seatNo === null || row.seat_no === exam.seatNo;
}

/**
 * 识别结果与已有考试对照：同一天、同一门课的考试认作同一场，重复导入只补时刻、考场与座位号。
 * 一场已有的考试只对应一条识别结果；同一天有两场时先按开始时刻配对。
 */
export function planExams(
  exams: readonly ImportedExam[],
  events: readonly EventRow[],
  courses: ReadonlyArray<{ id: string; name: string }>,
  context: Pick<ExamWriteContext, 'semesterId' | 'timeZone'>,
): ExamPlan[] {
  const rows = events.filter(
    (row) => row.type === 'exam' && row.deleted_at === null && row.semester_id === context.semesterId,
  );
  const used = new Set<string>();
  const items = exams.map((exam) => {
    const key = nameKey(exam.courseName);
    return { exam, key, course: courses.find((item) => nameKey(item.name) === key) ?? null };
  });
  const claim = ({ exam, key, course }: (typeof items)[number], sameStart: boolean): EventRow | null => {
    const row = rows.find(
      (item) =>
        !used.has(item.id) &&
        item.on_date === exam.date &&
        (nameKey(item.title) === key || (course !== null && item.subject === course.id)) &&
        (!sameStart || (item.start_at !== null && formatTime(item.start_at, context.timeZone) === exam.startTime)),
    );
    if (row !== undefined) used.add(row.id);
    return row ?? null;
  };
  const exact = items.map((item) => claim(item, true));
  return items.map((item, index) => {
    const { exam, course } = item;
    const existing = exact[index] ?? claim(item, false);
    const status = existing === null ? 'new' : unchanged(exam, existing, context.timeZone) ? 'same' : 'update';
    return { exam, course, existing, status };
  });
}

/** 时刻相关的列：起止齐全时按自定义时间写，与手动新建一致。 */
function timesOf(exam: ImportedExam, timeZone: string) {
  const ranged = exam.startTime !== null && exam.endTime !== null;
  return {
    startAt: dateWallClockToEpoch(exam.date, exam.startTime ?? DEFAULT_TIME, timeZone),
    endAt: ranged ? dateWallClockToEpoch(exam.date, exam.endTime as string, timeZone) : null,
    startTime: ranged ? exam.startTime : null,
    endTime: ranged ? exam.endTime : null,
  };
}

/** 逐条写入；中途失败时已写入的保留，再导入一次会认出它们。 */
export async function writeExams(
  storage: Storage,
  plans: readonly ExamPlan[],
  context: ExamWriteContext,
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  for (const { exam, course, existing, status } of plans) {
    if (status === 'same') continue;
    const times = timesOf(exam, context.timeZone);
    if (existing !== null) {
      await updateEvent(storage, existing.id, {
        // 只公布了开始时刻且没有变化时，保留已填的结束时刻
        ...(exam.startTime === null ||
        (exam.endTime === null && existing.start_at !== null && formatTime(existing.start_at, context.timeZone) === exam.startTime)
          ? {}
          : { start_at: times.startAt, end_at: times.endAt, start_time: times.startTime, end_time: times.endTime }),
        ...(exam.location === null ? {} : { location: exam.location }),
        ...(exam.seatNo === null ? {} : { seat_no: exam.seatNo }),
        ...(existing.subject !== null || course === null ? {} : { subject: course.id }),
      });
      updated += 1;
      continue;
    }
    const { countdown, manualDone } = kindDefaults('exam');
    await createEventWithReminder(
      storage,
      {
        userId: context.userId,
        semesterId: context.semesterId,
        type: 'exam',
        title: exam.courseName,
        onDate: exam.date,
        ...times,
        subject: course?.id ?? null,
        location: exam.location,
        seatNo: exam.seatNo,
        note: exam.note,
        countdown,
        manualDone,
      },
      DEFAULT_ADVANCES,
    );
    created += 1;
  }
  return { created, updated };
}

/** 用 AI 识别粘贴的文字或截图。 */
export async function recognizeExamsWithAi(
  client: AiClient,
  source: { text: string } | { image: string },
  context: ExamParseContext,
  signal?: AbortSignal,
): Promise<ExamParseResult> {
  const output = await client.complete({
    messages: examPromptMessages('image' in source ? source : { text: aiInputOf(source.text) }, {
      semesterStart: context.semesterStart,
      totalWeeks: context.totalWeeks,
      periods: context.slots.map((slot) => `${slot.period_no} ${slot.start_time}-${slot.end_time}`),
    }),
    ...(signal === undefined ? {} : { signal }),
  });
  const { items, warnings } = parseExamDrafts(output);
  return { exams: items, warnings };
}
