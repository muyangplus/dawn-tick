import type { AiMessage } from './client.ts';

/** 输入太长时截断：粘贴整页 HTML 很容易超出模型上下文。 */
export const AI_INPUT_LIMIT = 60_000;

function clip(text: string): string {
  return text.length > AI_INPUT_LIMIT ? text.slice(0, AI_INPUT_LIMIT) : text;
}

export interface SchedulePromptContext {
  totalWeeks: number;
  /** 节次与时间，如 `1 08:00-08:45` */
  periods: readonly string[];
}

function schedulePrompt(source: string, context: SchedulePromptContext): AiMessage {
  const periods = context.periods.length === 0 ? '（未提供）' : context.periods.join('；');
  return {
    role: 'system',
    content: [
      `你把用户给出的${source}整理成 JSON 数组，只输出 JSON，不要解释。`,
      '每个元素：{"courseName": 课程名, "dayOfWeek": 1-7（周一为 1）, "periodStart": 开始节次, "periodEnd": 结束节次, "weeks": 上课周次数组如 [1,2,3] 或文本 "1-16"、"1-16单"、"2-16双", "room": 教室或 null, "teacher": 教师或 null}。',
      `本学期共 ${context.totalWeeks} 周。节次对照：${periods}。只有时间没有节次时按对照换算。`,
      '同一门课每个上课时段一项；不确定的字段填 null，不要编造。',
    ].join('\n'),
  };
}

export function schedulePromptMessages(input: string, context: SchedulePromptContext): AiMessage[] {
  return [schedulePrompt('课表内容（网页文本、表格或描述）', context), { role: 'user', content: clip(input) }];
}

/** 识别课表截图或照片；`image` 是 data URL。 */
export function scheduleImagePromptMessages(image: string, context: SchedulePromptContext): AiMessage[] {
  return [
    schedulePrompt('课表截图或照片', context),
    {
      role: 'user',
      content: '识别图里的全部课程。先按表头确定每一列是星期几，再按左侧节次或时间确定每格占哪几节；一格里有多门课时分开列。',
      images: [image],
    },
  ];
}

export interface EventPromptContext {
  /** 今天，YYYY-MM-DD */
  today: string;
  /** 今天星期几，1-7 */
  weekday: number;
  timeZone: string;
}

function eventPrompt(source: string, context: EventPromptContext): AiMessage {
  return {
    role: 'system',
    content: [
      `你把用户${source}整理成日程 JSON 数组，只输出 JSON，不要解释。`,
      '每个元素：{"kind": "todo" | "homework" | "exam", "title": 标题, "date": "YYYY-MM-DD", "startTime": "HH:MM" 或 null, "endTime": "HH:MM" 或 null, "location": 地点或 null, "note": 备注或 null}。',
      'homework 是作业，date 与 startTime 填截止时间；exam 是考试；其余都是 todo。',
      `今天是 ${context.today}，星期 ${context.weekday}，时区 ${context.timeZone}。「明天」「下周三」等按今天换算成具体日期。`,
      '描述里没有的字段填 null，不要编造。',
    ].join('\n'),
  };
}

export function eventPromptMessages(input: string, context: EventPromptContext): AiMessage[] {
  return [eventPrompt('的描述', context), { role: 'user', content: clip(input) }];
}

/** 识别群通知、海报等图片里的安排；`image` 是 data URL，`input` 是用户另写的补充说明。 */
export function eventImagePromptMessages(image: string, input: string, context: EventPromptContext): AiMessage[] {
  const extra = input.trim();
  return [
    eventPrompt('给出的通知截图、海报或照片', context),
    {
      role: 'user',
      content: [
        '列出图里需要参加、提交或截止的全部安排，一件事一项。没写年份的日期取离今天最近的那一次；没写日期的不要列。报名方式、要求等写进 note。',
        ...(extra === '' ? [] : [`补充说明：${clip(extra)}`]),
      ].join('\n'),
      images: [image],
    },
  ];
}

export interface ExamPromptContext {
  /** 学期第一天，YYYY-MM-DD */
  semesterStart: string;
  totalWeeks: number;
  /** 节次与时间，如 `1 08:00-08:45` */
  periods: readonly string[];
}

/** 识别考试安排：`source` 是粘贴的文字，或考试安排的截图（data URL）。 */
export function examPromptMessages(
  source: { text: string } | { image: string },
  context: ExamPromptContext,
): AiMessage[] {
  const periods = context.periods.length === 0 ? '（未提供）' : context.periods.join('；');
  return [
    {
      role: 'system',
      content: [
        '你把用户给出的考试安排整理成 JSON 数组，只输出 JSON，不要解释。',
        '每个元素：{"courseName": 课程名, "date": "YYYY-MM-DD", "startTime": "HH:MM" 或 null, "endTime": "HH:MM" 或 null, "location": 考场或 null, "seatNo": 座位号或 null, "note": 考试名称或方式，没有为 null}。',
        `本学期第 1 周从 ${context.semesterStart} 起，共 ${context.totalWeeks} 周，周一为每周第一天。没写年份的日期按本学期推算；只写周次与星期的换算成日期。`,
        `节次对照：${periods}。只有节次没有时间时按对照换算。`,
        '一场考试一项；不确定的字段填 null，没有日期的不要列，不要编造。',
      ].join('\n'),
    },
    'image' in source
      ? { role: 'user', content: '识别图里的全部考试。先按表头确定每一列的含义，再逐行读取。', images: [source.image] }
      : { role: 'user', content: clip(source.text) },
  ];
}
