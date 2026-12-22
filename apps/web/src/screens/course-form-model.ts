import { createCourse, deleteCourse, setSchedules, type CreateCourseInput, type ScheduleInput, type Storage } from '@dawn-tick/core';

/**
 * 颜色选项：当前主题的课程色；课程原来的颜色不在里面时（换过主题、导入或自定义）追加在最后，
 * 编辑其他字段不会把它换掉。
 */
export function colorChoices(palette: readonly string[], original: string | null): string[] {
  if (original === null || original.length === 0) return [...palette];
  const known = palette.some((color) => color.toLowerCase() === original.toLowerCase());
  return known ? [...palette] : [...palette, original];
}

/** 打开表单时选中的颜色：编辑取课程原色（按色板里的写法），新建取第一个。 */
export function initialColor(palette: readonly string[], original: string | null, fallback: string): string {
  if (original === null || original.length === 0) return palette[0] ?? fallback;
  return palette.find((color) => color.toLowerCase() === original.toLowerCase()) ?? original;
}

/** 新建课程连同排课：排课写失败时撤掉刚建的课程，重试不会留下两门同名课。返回课程 id。 */
export async function createCourseWithSchedules(
  storage: Storage,
  course: CreateCourseInput,
  schedules: readonly ScheduleInput[],
  totalWeeks: number,
): Promise<string> {
  const id = String((await createCourse(storage, course))['id']);
  try {
    await setSchedules(storage, id, schedules, { totalWeeks });
  } catch (cause: unknown) {
    // 撤销失败也只抛原来的错误：用户要看的是保存为什么没成
    await deleteCourse(storage, id).catch(() => undefined);
    throw cause;
  }
  return id;
}
