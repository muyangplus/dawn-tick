import { formatTime, type Occurrence } from '@dawn-tick/core';
import { hasClassMode } from './lib/capabilities.ts';
import { nativeErrorMessage } from './lib/native.ts';
import { loadPlugin, PLUGIN_NAMES, type ClassSessionPayload, type ClassSessionPlugin } from './lib/plugins.ts';
import { logDebug, logWarn } from './log.ts';
import { classSessionCopy } from './copy/class-session.ts';

/** 一次交给原生侧的天数：两周不打开应用仍然有效 */
const HORIZON_MS = 14 * 24 * 60 * 60 * 1000;

export interface ClassSessionInput {
  /** 按日期分组的课次（不含停课与调走的），每天按开始时间升序 */
  lessonsByDate: ReadonlyMap<string, readonly Occurrence[]>;
  timeZone: string;
  now: number;
  /** 上课自动静音 */
  mute: boolean;
  /** 不静音的课程 id */
  muteExcluded: readonly string[];
  /** 上课时显示进度通知 */
  progress: boolean;
}

/** 正在上的和未来两周的课次；两项都不需要的课次不列。 */
export function buildClassSessions(input: ClassSessionInput): ClassSessionPayload[] {
  if (!input.mute && !input.progress) return [];
  const excluded = new Set(input.muteExcluded);
  const out: ClassSessionPayload[] = [];
  for (const lessons of input.lessonsByDate.values()) {
    for (const lesson of lessons) {
      if (lesson.cancelled || lesson.endAt <= input.now || lesson.startAt > input.now + HORIZON_MS) continue;
      const mute = input.mute && !excluded.has(lesson.courseId);
      if (!mute && !input.progress) continue;
      const next = lessons
        .filter((item) => !item.cancelled && item.startAt >= lesson.endAt)
        .sort((left, right) => left.startAt - right.startAt)[0];
      out.push({
        start: lesson.startAt,
        end: lesson.endAt,
        title: lesson.courseName,
        body: classSessionCopy.body(
          { room: lesson.room, end: formatTime(lesson.endAt, input.timeZone) },
          next === undefined
            ? null
            : { name: next.courseName, room: next.room, start: formatTime(next.startAt, input.timeZone) },
        ),
        mute,
        notify: input.progress,
      });
    }
  }
  return out.sort((left, right) => left.start - right.start);
}

async function loadClassSessionPlugin(): Promise<ClassSessionPlugin | null> {
  if (!hasClassMode()) return null;
  try {
    return await loadPlugin<ClassSessionPlugin>(PLUGIN_NAMES.classSession);
  } catch (cause: unknown) {
    logWarn('reminder', '上课静音插件不可用', { message: nativeErrorMessage(cause) });
    return null;
  }
}

/** 把课次交给原生侧；失败返回 false，下次数据变化时重试。 */
export async function syncClassSessions(sessions: ClassSessionPayload[]): Promise<boolean> {
  const plugin = await loadClassSessionPlugin();
  if (plugin === null) return false;
  try {
    await plugin.sync({ sessions });
    logDebug('reminder', '上课静音与进度已同步', { count: sessions.length });
    return true;
  } catch (cause: unknown) {
    logWarn('reminder', '上课静音与进度同步失败', { message: nativeErrorMessage(cause) });
    return false;
  }
}

/** 是否有系统的勿扰权限；读不到返回 null。 */
export async function readDndAccess(): Promise<boolean | null> {
  const plugin = await loadClassSessionPlugin();
  if (plugin === null) return null;
  try {
    return (await plugin.policyAccess()).granted === true;
  } catch (cause: unknown) {
    logWarn('permission', '勿扰权限读取失败', { message: nativeErrorMessage(cause) });
    return null;
  }
}

/** 打开系统的勿扰权限页；返回是否打开。 */
export async function openDndSettings(): Promise<boolean> {
  const plugin = await loadClassSessionPlugin();
  if (plugin === null) return false;
  try {
    return (await plugin.openPolicySettings()).opened === true;
  } catch (cause: unknown) {
    logWarn('permission', '勿扰权限页打开失败', { message: nativeErrorMessage(cause) });
    return false;
  }
}
