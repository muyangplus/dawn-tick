import {
  dateWallClockToEpoch,
  dayOfWeek,
  eventImagePromptMessages,
  eventPromptMessages,
  formatDate,
  parseEventDrafts,
  type AiClient,
  type AiEventDraft,
  type CreateEventInput,
} from '@dawn-tick/core';
import { todoFormCopy } from '../../copy/todo-form.ts';
import { eventTypeFor, kindDefaults } from '../todo-form-model.ts';

/** 没给时刻的草稿按表单默认的 09:00。 */
export const AI_DEFAULT_TIME = '09:00';

export interface AiEventContext {
  userId: string;
  semesterId: string;
  timeZone: string;
}

/**
 * 草稿 → 新建条目的输入，与手动新建（不关联课程）同一口径：
 * 有起止时刻按自定义时间写，作业的截止取结束（没有结束取开始）。
 * 只有考试能填地点，其余类型的地点写进备注。
 */
export function eventInputOfDraft(draft: AiEventDraft, context: AiEventContext): CreateEventInput {
  const defaults = kindDefaults(draft.kind);
  const customTime = draft.startTime !== null && draft.endTime !== null;
  const startAt = dateWallClockToEpoch(draft.date, draft.startTime ?? AI_DEFAULT_TIME, context.timeZone);
  const endAt = customTime ? dateWallClockToEpoch(draft.date, draft.endTime as string, context.timeZone) : null;
  const note =
    draft.kind === 'exam' || draft.location === null
      ? draft.note
      : [todoFormCopy.locationNote(draft.location), draft.note].filter((line) => line !== null).join('\n');
  return {
    userId: context.userId,
    type: eventTypeFor(draft.kind, false),
    title: draft.title,
    semesterId: context.semesterId,
    onDate: draft.date,
    startAt,
    endAt,
    dueAt: draft.kind === 'homework' ? (endAt ?? startAt) : null,
    subject: null,
    location: draft.kind === 'exam' ? draft.location : null,
    seatNo: null,
    note,
    countdown: defaults.countdown,
    manualDone: defaults.manualDone,
    startTime: customTime ? draft.startTime : null,
    endTime: customTime ? draft.endTime : null,
    showInTimetable: false,
  };
}

/** 让 AI 把描述或图片整理成日程草稿；给了图片时，描述作补充说明一起发送。 */
export async function generateEventDrafts(
  client: AiClient,
  source: { text: string; image: string | null },
  now: number,
  timeZone: string,
  signal?: AbortSignal,
): Promise<{ items: AiEventDraft[]; warnings: string[] }> {
  const today = formatDate(now, timeZone);
  const context = { today, weekday: dayOfWeek(today), timeZone };
  const output = await client.complete({
    messages:
      source.image === null
        ? eventPromptMessages(source.text, context)
        : eventImagePromptMessages(source.image, source.text, context),
    ...(signal === undefined ? {} : { signal }),
  });
  return parseEventDrafts(output);
}
