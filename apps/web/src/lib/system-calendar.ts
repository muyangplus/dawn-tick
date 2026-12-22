import {
  addDays,
  dateWallClockToEpoch,
  expand,
  expandInputOf,
  formatDate,
  loadSemesterSnapshot,
  resolveDayKind,
  weekStart,
  type SemesterSnapshot,
  type Storage,
} from '@dawn-tick/core';
import { systemCalendarCopy as copy } from '../copy/system-calendar.ts';
import { logInfo, logWarn } from '../log.ts';
import { isAndroidApp } from './capabilities.ts';
import { errorMessage } from './errors.ts';
import { collectEventExtras } from './ics-export-events.ts';
import { readMetaJson, writeMetaJson } from './meta.ts';
import { SYSTEM_CALENDAR_META_KEY } from './meta-keys.ts';
import { PLUGIN_NAMES, loadPlugin, type SystemCalendarEvent, type SystemCalendarPlugin } from './plugins.ts';

/**
 * 把当前学期的课程、实验与考试写进安卓系统日历里单独的「晓刻」日历。
 * 只写不读：每次给出完整清单，由原生侧比对后增删。开关是本机设置，不进备份与同步。
 */
export interface SystemCalendarState {
  enabled: boolean;
  /** 上次写入成功的时刻；0 表示还没写过 */
  lastAt: number;
  count: number;
  /** 上次写入失败的原因；成功后清空 */
  error: string | null;
}

const OFF: SystemCalendarState = { enabled: false, lastAt: 0, count: 0, error: null };

function parseState(value: unknown): SystemCalendarState | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Partial<SystemCalendarState>;
  return {
    enabled: raw.enabled === true,
    lastAt: typeof raw.lastAt === 'number' ? raw.lastAt : 0,
    count: typeof raw.count === 'number' ? raw.count : 0,
    error: typeof raw.error === 'string' ? raw.error : null,
  };
}

export async function readSystemCalendarState(storage: Storage): Promise<SystemCalendarState> {
  return readMetaJson(storage, SYSTEM_CALENDAR_META_KEY, { parse: parseState, fallback: OFF, scope: 'timetable' });
}

async function writeState(storage: Storage, state: SystemCalendarState): Promise<void> {
  await writeMetaJson(storage, SYSTEM_CALENDAR_META_KEY, state, { scope: 'timetable' });
}

function withKey(uid: string, event: Omit<SystemCalendarEvent, 'key'>): SystemCalendarEvent {
  const { title, start, end, allDay, timeZone, location, description } = event;
  return { key: JSON.stringify([uid, title, start, end, allDay, timeZone, location, description]), ...event };
}

/** 学期内要写进日历的全部条目：课程按调课、停课与放假展开；放假日的实验不写。 */
export function systemCalendarEvents(snapshot: SemesterSnapshot): SystemCalendarEvent[] {
  const { semester } = snapshot;
  const timeZone = semester.time_zone;
  // 开学日不是周一时，第一周也从周一算起
  const from = weekStart(semester.start_date);
  const input = expandInputOf(snapshot, from, addDays(from, semester.total_weeks * 7 - 1));
  const teachers = new Map(snapshot.courses.map((course) => [course.id, course.teacher ?? '']));
  const lessons = expand(input).map((lesson) =>
    withKey(`${lesson.scheduleId}-${lesson.date}`, {
      title: lesson.courseName,
      start: lesson.startAt,
      end: lesson.endAt,
      allDay: false,
      timeZone,
      location: lesson.room ?? '',
      description: teachers.get(lesson.courseId) ?? '',
    }),
  );

  const dayKinds = resolveDayKind(input.dayKinds ?? []);
  const extrasOf = (type: 'lab' | 'exam') =>
    collectEventExtras(
      snapshot.events.filter((row) => row.type === type),
      snapshot.slots,
      semester,
    ).events;
  const labs = extrasOf('lab').filter((event) => dayKinds.get(formatDate(event.start, timeZone))?.type !== 'holiday');
  const extras = [...labs, ...extrasOf('exam')].map((event) => {
    const allDay = event.allDay === true;
    // 系统日历的全天日程按 UTC 零点存，结束是次日零点
    const midnight = dateWallClockToEpoch(formatDate(event.start, timeZone), '00:00', 'UTC');
    return withKey(event.uid, {
      title: event.summary,
      start: allDay ? midnight : event.start,
      end: allDay ? midnight + 86_400_000 : event.end,
      allDay,
      timeZone: allDay ? 'UTC' : timeZone,
      location: event.location ?? '',
      description: event.description ?? '',
    });
  });
  return distinctKeys([...lessons, ...extras]);
}

/** 内容完全相同的两条（如调课后与原有课次重合）加序号区分，否则原生侧只会留一条。 */
function distinctKeys(events: readonly SystemCalendarEvent[]): SystemCalendarEvent[] {
  const seen = new Map<string, number>();
  return events.map((event) => {
    const count = seen.get(event.key) ?? 0;
    seen.set(event.key, count + 1);
    return count === 0 ? event : { ...event, key: `${event.key}#${count}` };
  });
}

type Loader = () => Promise<SystemCalendarPlugin | null>;
const loadCalendar: Loader = () => loadPlugin<SystemCalendarPlugin>(PLUGIN_NAMES.systemCalendar);

/** 同一时刻只写一份；排队期间又有变化时只补最后一次。 */
let running: Promise<void> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = running.then(task);
  running = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function writeCalendar(storage: Storage, semesterId: string | null, plugin: SystemCalendarPlugin): Promise<SystemCalendarState> {
  const snapshot = semesterId === null ? undefined : await loadSemesterSnapshot(storage, semesterId);
  const events = snapshot === undefined ? [] : systemCalendarEvents(snapshot);
  await plugin.replaceAll({ events });
  const state = { enabled: true, lastAt: Date.now(), count: events.length, error: null };
  await writeState(storage, state);
  return state;
}

interface RefreshRequest {
  storage: Storage;
  semesterId: string | null;
  load: Loader;
}

/** 排队中的刷新；新的请求直接替换它，执行时取到的总是最后一次。 */
let pending: RefreshRequest | null = null;

/** 数据变化后更新系统日历；没开启时什么也不做，没有学期时清空。失败只记下原因，在设置里显示。 */
export async function refreshSystemCalendar(storage: Storage, semesterId: string | null, load: Loader = loadCalendar): Promise<void> {
  const waiting = pending !== null;
  pending = { storage, semesterId, load };
  if (waiting) return running;
  await enqueue(async () => {
    const request = pending;
    pending = null;
    if (request !== null) await refresh(request);
  });
}

async function refresh({ storage, semesterId, load }: RefreshRequest): Promise<void> {
  const state = await readSystemCalendarState(storage);
  if (!state.enabled) return;
  try {
    const plugin = await load();
    if (plugin === null) return;
    const next = await writeCalendar(storage, semesterId, plugin);
    logInfo('timetable', '系统日历已更新', { count: next.count });
  } catch (cause: unknown) {
    logWarn('timetable', '系统日历更新失败', { message: errorMessage(cause) });
    // 数据库本身写不了时原因也存不下，日志里已有
    await writeState(storage, { ...state, error: errorMessage(cause) }).catch(() => undefined);
  }
}

/** 开启并立即写入一次；没给权限或写入失败时抛出原因，开关保持原样。 */
export async function enableSystemCalendar(storage: Storage, semesterId: string, load: Loader = loadCalendar): Promise<SystemCalendarState> {
  const plugin = await load();
  if (plugin === null) throw new Error(copy.unavailable);
  if ((await plugin.requestAccess()).state !== 'granted') throw new SystemCalendarAccessError();
  return enqueue(async () => {
    const before = await readSystemCalendarState(storage);
    // 先存开关：数据库写不了时不碰系统日历，免得留下一个关不掉的日历
    await writeState(storage, { ...before, enabled: true });
    try {
      return await writeCalendar(storage, semesterId, plugin);
    } catch (cause: unknown) {
      await writeState(storage, before);
      throw cause;
    }
  });
}

/** 关闭并删除「晓刻」日历；权限已被收回时删不掉，只关开关。 */
export async function disableSystemCalendar(storage: Storage, load: Loader = loadCalendar): Promise<void> {
  await enqueue(async () => {
    const plugin = await load();
    if (plugin !== null && (await plugin.access()).state === 'granted') await plugin.clear();
    await writeState(storage, OFF);
  });
}

export class SystemCalendarAccessError extends Error {
  constructor() {
    super(copy.noAccess);
  }
}

export function systemCalendarAvailable(): boolean {
  return isAndroidApp();
}
