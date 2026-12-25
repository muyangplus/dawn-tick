import type { CourseRow, CourseScheduleRow, EventRow, Storage } from '@dawn-tick/core';

/** 表单里可以直接选用的内容，来自各学期已保存的课程与条目。 */
export interface FieldSuggestions {
  teachers: string[];
  /** 地点与教室合在一起：同一个地方在课程、排课、考试里都可能填 */
  places: string[];
}

export const NO_SUGGESTIONS: FieldSuggestions = { teachers: [], places: [] };

/** 去重，用得多的在前，次数相同按拼音排。 */
export function rankTexts(values: ReadonlyArray<string | null | undefined>): string[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    const text = value?.trim() ?? '';
    if (text !== '') counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return [...counts]
    .sort(([leftText, left], [rightText, right]) => right - left || leftText.localeCompare(rightText, 'zh-CN', { numeric: true }))
    .map(([text]) => text);
}

export async function loadFieldSuggestions(storage: Pick<Storage, 'collection'>): Promise<FieldSuggestions> {
  const [courses, schedules, events] = await Promise.all([
    storage.collection<CourseRow>('courses').getAll(),
    storage.collection<CourseScheduleRow>('course_schedules').getAll(),
    storage.collection<EventRow>('events').getAll(),
  ]);
  const liveCourses = courses.filter((row) => row.deleted_at === null);
  const liveEvents = events.filter((row) => row.deleted_at === null);
  return {
    teachers: rankTexts(liveCourses.map((row) => row.teacher)),
    places: rankTexts([
      ...liveCourses.map((row) => row.location),
      ...schedules.filter((row) => row.deleted_at === null).map((row) => row.room),
      ...liveEvents.flatMap((row) => [row.location, row.new_room]),
    ]),
  };
}

/** 没输入或正好是其中一项时列出全部，否则按输入筛选，不分大小写。 */
export function filterSuggestions(suggestions: readonly string[], text: string): string[] {
  const keyword = text.trim().toLowerCase();
  if (keyword === '' || suggestions.some((item) => item.toLowerCase() === keyword)) return [...suggestions];
  return suggestions.filter((item) => item.toLowerCase().includes(keyword));
}
