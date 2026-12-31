import {
  addDays,
  dateWallClockToEpoch,
  weekOfDate,
  weekStart,
  type AppSettings,
  type Storage,
  type WidgetStyle,
} from '@dawn-tick/core';
import type { AppData, LessonCell } from './data.ts';
import { ensureContrast, mix, parseHex } from './design/contrast.ts';
import { resolveTokens, type ColorTokens } from './design/tokens.ts';
import { writeMetaJson } from './lib/meta.ts';
import { WIDGET_SNAPSHOT_META_KEY } from './lib/meta-keys.ts';
import { isDesktopApp } from './lib/capabilities.ts';
import { PLUGIN_NAMES, loadPlugin, type WidgetRefreshPlugin } from './lib/plugins.ts';
import { countdownHideAt, isCountdownVisible } from './lib/countdown-visibility.ts';
import { currentRepeats } from './lib/repeats.ts';
import { todoTimes } from './screens/cards/timeline.ts';

export const WIDGET_SNAPSHOT_KEY = WIDGET_SNAPSHOT_META_KEY;

/**
 * 小组件配色：取设计令牌的语义色，与悬浮窗同一口径；Kotlin 侧缺失时回退内置常量。
 * 字段名即 Kotlin `WidgetStore.kt` 的 JSON 键名，由 `check-widget-contract.mjs` 双向校验。
 */
export interface WidgetColors {
  /** 正文色，对应 `ColorTokens.text`。 */
  ink: string;
  /** 次要文字色，对应 `ColorTokens.muted`。 */
  muted: string;
  /** 卡面底色，对应 `ColorTokens.surface`；透明背景与渐变玻璃为带 alpha 的 `#AARRGGBB`。 */
  surface: string;
  /** 强调色（倒计时/天数），取 AA 达标的 `ColorTokens.primaryStrong`，与悬浮窗倒计时一致。 */
  accent: string;
  /** A-15 旧字段：`ColorTokens.dangerStrong`；新快照继续携带，旧版 APK 仍能读到强调色。 */
  danger: string;
  /** 分隔线与进度条底色。 */
  line: string;
  /** 勾选框轮廓，与卡面对比不低于 3:1。 */
  outline: string;
  /** 今天、正在上的课等当前项的底色。 */
  selected: string;
  /** `selected` 底色上的强调色：课程色块里考试的图标与剩余天数。 */
  onSelected: string;
  /** 卡面渐变的两端；与 `surface` 同色时不画渐变。 */
  surfaceFrom: string;
  surfaceTo: string;
  /** 渐变玻璃里强调卡片的两端与上面的文字色。 */
  heroFrom: string;
  heroTo: string;
  onHero: string;
  /** 课程色块里待办行的底色，以及过期行的底色与文字。 */
  row: string;
  dangerRow: string;
  onDangerRow: string;
}

/** 一门课在小组件里的三种颜色。 */
export interface WidgetCourseColors {
  /** 色条：课程原色。 */
  color: string;
  /** 浅色块底色，上面放 `ink`。 */
  tint: string;
  /** 实色块底色，上面放白字。 */
  solid: string;
}

export interface WidgetLesson {
  title: string;
  room: string | null;
  startsAt: number;
  endsAt: number;
  color: string;
  tint: string;
  solid: string;
}

/** 某一天的课；没课的日子也有一项，小组件据此区分「没课」与「快照没覆盖到」。 */
export interface WidgetDay {
  /** 快照时区的日期 `YYYY-MM-DD`。 */
  date: string;
  /** 当天所属周次，早于第 1 周时为 1。 */
  week: number;
  /** 按开始时间升序，不含停课。 */
  lessons: WidgetLesson[];
}

export interface WidgetGridLesson {
  title: string;
  room: string | null;
  color: string;
  tint: string;
  solid: string;
  dayOfWeek: number;
  periodStart: number;
  periodEnd: number;
  /** 上课时刻，用来认出正在上的那一节；没有节次时间为 0 */
  startsAt: number;
  /** 该课所在日期被停课：小组件在课名后标注 */
  cancelled: boolean;
}

export interface WidgetExam {
  title: string;
  date: string;
  startAt: number;
  /** 从小组件里消失的时刻（考完或勾选完成次日），规则同首页倒计时；0 表示一直显示 */
  hideAt: number;
}

/** 待办小组件的一行：没完成的作业、日程与考试；重复条目每次一行。 */
export interface WidgetTodo {
  /** `events.id`；重复条目的几行 id 相同，用 `date` 区分 */
  id: string;
  /** 条目日期 `YYYY-MM-DD`，没有为空串 */
  date: string;
  title: string;
  /** 考试：不能勾选，显示剩余天数 */
  exam: boolean;
  /** 每周重复：在小组件里勾选只管这一次 */
  repeats: boolean;
  /** 显示的时刻：有开始看开始，否则看截止；没有为 0 */
  at: number;
  /** 需要手动确认的截止时刻，过后标为已过期；没有为 0 */
  overdueAt: number;
  /** 到点自动完成或考完、从列表消失的时刻；没有为 0 */
  hideAt: number;
}

export type ResolvedWidgetStyle = Exclude<WidgetStyle, 'follow'>;

export interface WidgetSnapshot {
  updatedAt: number;
  week: number;
  /** `grid` 所在周的周一（快照时区）；小组件据此判断本周还是下周。 */
  weekStart: string;
  timeZone: string;
  background: AppSettings['widgetBackground'];
  /** 实际使用的样式，「跟随界面风格」在写入时已换成具体一种 */
  style: ResolvedWidgetStyle;
  /** 主题语义色（含卡面底色与强调色）；旧版快照可能没有该字段，Android 侧回退内置常量。 */
  colors?: WidgetColors | null;
  /** 从写入当天起连续 7 天的课：小组件按显示时刻自己选今天、正在上与下一节。 */
  days: WidgetDay[];
  /** 写入时刻正在上的课；`current` / `next` / `today` 供没有 `days` 的旧版 APK 读取。 */
  current: WidgetLesson | null;
  /** 写入时刻的下一节课；新版 APK 在 7 天内都没课时也用它。 */
  next: WidgetLesson | null;
  today: WidgetLesson[];
  /** 写入当天所在周要上的课。 */
  grid: WidgetGridLesson[];
  /** 下一周的周次与课：过了周日没打开应用时一周概览改用这份。 */
  nextWeek: number;
  nextGrid: WidgetGridLesson[];
  exams: WidgetExam[];
  /** 按时间升序，没有时间的在最后；最多 `WIDGET_TODO_LIMIT` 条 */
  todos: WidgetTodo[];
  /** 最近一场考试放在待办的第一行；考完后换下一场，由小组件按显示时刻挑选 */
  examFirst: boolean;
}

function prefersDark(): boolean {
  return (
    typeof globalThis.matchMedia === 'function' &&
    globalThis.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

/**
 * 小组件取色模式：深色底固定用暗色令牌、浅色底固定用亮色令牌；
 * 透明底跟随应用主题（`system` 时看系统偏好）。底色与令牌背景色接近，保证文字对比度。
 */
function widgetColorMode(settings: AppSettings): 'light' | 'dark' {
  if (settings.widgetBackground === 'dark') return 'dark';
  if (settings.widgetBackground === 'light') return 'light';
  if (settings.theme === 'system') return prefersDark() ? 'dark' : 'light';
  return settings.theme;
}

/** 透明底的不透明度：与悬浮窗 `.mini-bg-transparent` 的 55% 保持一致。 */
export const WIDGET_TRANSPARENT_ALPHA = 0.55;

/** 给 `#RRGGBB` 补 alpha，产出 Android `Color.parseColor` 支持的 `#AARRGGBB`。 */
export function withAlpha(hex: string, alpha: number): string {
  const { r, g, b } = parseHex(hex);
  const channel = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
  return `#${channel(alpha * 255)}${channel(r)}${channel(g)}${channel(b)}`.toUpperCase();
}

/** 卡面底色：透明背景按统一不透明度叠在桌面上，其余直接用预设的 surface。 */
export function buildWidgetSurface(
  background: AppSettings['widgetBackground'],
  surface: string,
): string {
  return background === 'transparent' ? withAlpha(surface, WIDGET_TRANSPARENT_ALPHA) : surface;
}

/** 渐变玻璃的卡面不透明度：壁纸透出一点，文字仍看得清。 */
export const WIDGET_GLASS_ALPHA = 0.92;

/** 「跟随界面风格」换成当前的界面风格。 */
export function resolveWidgetStyle(settings: AppSettings): ResolvedWidgetStyle {
  return settings.widgetStyle === 'follow' ? settings.uiStyle : settings.widgetStyle;
}

function widgetTokens(settings: AppSettings): ColorTokens {
  const uiStyle = resolveWidgetStyle(settings) === 'glass' ? 'glass' : 'soft';
  return resolveTokens(settings.themePreset, widgetColorMode(settings), uiStyle);
}

/** 色块里原色的占比：深色底要更浓才看得出是哪种颜色。 */
const TINT_AMOUNT = { light: 0.16, dark: 0.3 };
const DANGER_ROW_AMOUNT = { light: 0.12, dark: 0.28 };

/** 快照配色：预设与模式都来自设置，保证小组件与悬浮窗的配色随主题一致。 */
export function buildWidgetColors(settings: AppSettings): WidgetColors {
  const tokens = widgetTokens(settings);
  const mode = widgetColorMode(settings);
  const glass = resolveWidgetStyle(settings) === 'glass';
  const dangerRow = mix(tokens.surface, tokens.danger, DANGER_ROW_AMOUNT[mode]);
  return {
    ink: tokens.text,
    muted: tokens.muted,
    surface:
      glass && settings.widgetBackground !== 'transparent'
        ? withAlpha(tokens.surface, WIDGET_GLASS_ALPHA)
        : buildWidgetSurface(settings.widgetBackground, tokens.surface),
    accent: tokens.primaryStrong,
    danger: tokens.dangerStrong,
    line: tokens.border,
    outline: tokens.borderStrong,
    selected: tokens.selected,
    onSelected: ensureContrast(tokens.primaryStrong, tokens.selected),
    surfaceFrom: glass ? tokens.glowPrimary : tokens.surface,
    surfaceTo: glass ? tokens.glowAccent : tokens.surface,
    heroFrom: tokens.heroFrom,
    heroTo: tokens.heroTo,
    onHero: tokens.onHero,
    row: mode === 'dark' ? mix(tokens.surface, '#FFFFFF', 0.06) : tokens.bg,
    dangerRow,
    onDangerRow: ensureContrast(tokens.dangerStrong, dangerRow),
  };
}

/** 由课程原色得出小组件用的三种颜色。 */
export function widgetCourseColors(color: string, settings: AppSettings): WidgetCourseColors {
  const tokens = widgetTokens(settings);
  const tint = mix(tokens.surface, color, TINT_AMOUNT[widgetColorMode(settings)]);
  return { color, tint, solid: ensureContrast(color, '#FFFFFF') };
}

/** 快照覆盖的天数（含写入当天）：几天不打开应用，小组件仍能显示当天的课。 */
export const WIDGET_SNAPSHOT_DAYS = 7;

/** 待办最多带几条：小组件放不下更多，只用来算「还有 N 项」。 */
export const WIDGET_TODO_LIMIT = 50;

/**
 * 没完成的条目，去留与日程页一致：到点自动完成的不列，过期需手动确认的留着。
 * 考试的去留与倒计时一致，考完即不列。
 */
function widgetTodos(data: AppData, settings: AppSettings, now: number): WidgetTodo[] {
  const rows = [...data.exams, ...currentRepeats(data.todos, now)].flatMap((row) => {
    if (row.done === 1) return [];
    const exam = row.type === 'exam';
    if (exam && (settings.widgetTodoExams === 'hidden' || !isCountdownVisible(row, now, data.timeZone))) return [];
    const { start, end } = todoTimes(row);
    const manual = !exam && row.manual_done === 1;
    if (!exam && !manual && end !== null && end <= now) return [];
    const date = row.on_date ?? '';
    const at = start ?? end ?? 0;
    const order = at > 0 ? at : date === '' ? Number.MAX_SAFE_INTEGER : dateWallClockToEpoch(date, '00:00', data.timeZone);
    const todo: WidgetTodo = {
      id: row.id,
      date,
      title: row.title,
      exam,
      repeats: data.repeats.has(row.id),
      at,
      overdueAt: manual ? (end ?? 0) : 0,
      hideAt: exam ? (countdownHideAt(row, data.timeZone) ?? 0) : manual ? 0 : (end ?? 0),
    };
    return [{ order, todo }];
  });
  return rows
    .sort((left, right) => left.order - right.order)
    .slice(0, WIDGET_TODO_LIMIT)
    .map((row) => row.todo);
}

/**
 * 上课时刻，自定义时间优先于节次时间；都没有为 0。
 * 课程的钟点按学期时区；实验等日程的钟点在 `data/grid.ts` 里按显示时区写出，要按同一时区换回。
 */
function startOf(lesson: LessonCell, data: AppData): number {
  const clock = lesson.customStart ?? lesson.startTime;
  if (clock === '') return 0;
  const zone = lesson.lab ? data.timeZone : (data.semester?.time_zone ?? data.timeZone);
  return dateWallClockToEpoch(lesson.date, clock, zone);
}

/**
 * 从 `monday` 起一周实际要上的课：别周的非本周课与已调走的原位置都不进。
 * 按日期筛选，`data` 的窗口多出几天或被学期边界夹住都不影响结果。
 */
function weekGrid(data: AppData, monday: string, settings: AppSettings): WidgetGridLesson[] {
  const sunday = addDays(monday, 6);
  const grid: WidgetGridLesson[] = [];
  for (const lessons of data.grid.values()) {
    for (const lesson of lessons) {
      if (!lesson.inWeek || lesson.movedOut) continue;
      if (lesson.date < monday || lesson.date > sunday) continue;
      // 「始终不显示周末」也作用于一周概览：周末课不进快照，补课日除外
      if (settings.hideWeekends && lesson.dayOfWeek >= 6 && !data.makeupDays.has(lesson.date)) continue;
      grid.push({
        title: lesson.name,
        room: lesson.room,
        ...widgetCourseColors(lesson.color, settings),
        dayOfWeek: lesson.dayOfWeek,
        periodStart: lesson.periodStart,
        periodEnd: lesson.periodEnd,
        startsAt: startOf(lesson, data),
        cancelled: lesson.cancelled,
      });
    }
  }
  return grid;
}

/**
 * Android 主屏小组件读取的快照，避免小组件侧重复实现课表逻辑。
 * `data` 的窗口要覆盖今天所在周，`nextWeekData` 的窗口要覆盖下一周。
 */
export function buildWidgetSnapshot(
  data: AppData,
  settings: AppSettings,
  now: number = Date.now(),
  nextWeekData: AppData = data,
): WidgetSnapshot {
  const weekOn = (date: string): number =>
    data.semester === null ? data.week : Math.max(1, weekOfDate(date, data.semester.start_date));
  const toLesson = (item: AppData['todayLessons'][number]): WidgetLesson => ({
    title: item.courseName,
    room: item.room,
    startsAt: item.startAt,
    endsAt: item.endAt,
    ...widgetCourseColors(item.color, settings),
  });

  const days = Array.from({ length: WIDGET_SNAPSHOT_DAYS }, (_, offset): WidgetDay => {
    const date = addDays(data.today, offset);
    return {
      date,
      week: weekOn(date),
      lessons: (data.lessonsByDate.get(date) ?? []).map(toLesson).sort((left, right) => left.startsAt - right.startsAt),
    };
  });

  const monday = weekStart(data.today);
  const nextMonday = addDays(monday, 7);

  return {
    updatedAt: now,
    week: data.week,
    weekStart: monday,
    timeZone: data.timeZone,
    background: settings.widgetBackground,
    style: resolveWidgetStyle(settings),
    colors: buildWidgetColors(settings),
    days,
    current: data.currentLesson === undefined ? null : toLesson(data.currentLesson),
    next: data.nextLesson === undefined ? null : toLesson(data.nextLesson),
    today: data.todayLessons.map(toLesson),
    grid: weekGrid(data, monday, settings),
    nextWeek: weekOn(nextMonday),
    nextGrid: weekGrid(nextWeekData, nextMonday, settings),
    exams: data.exams.map((exam) => ({
      title: exam.title,
      date: exam.on_date ?? '',
      startAt: exam.start_at ?? 0,
      hideAt: countdownHideAt(exam, data.timeZone) ?? 0,
    })),
    todos: widgetTodos(data, settings, now),
    examFirst: settings.widgetTodoExams === 'first',
  };
}

export async function writeWidgetSnapshot(
  storage: Storage,
  data: AppData,
  settings: AppSettings,
  nextWeekData: AppData = data,
): Promise<void> {
  await writeMetaJson(storage, WIDGET_SNAPSHOT_KEY, buildWidgetSnapshot(data, settings, Date.now(), nextWeekData), { scope: 'widget' });
  try {
    const plugin = await loadPlugin<WidgetRefreshPlugin>(PLUGIN_NAMES.widgetRefresh);
    if (plugin !== null) await plugin.refresh();
  } catch {
    // 插件未注册时跳过，快照仍会在系统周期刷新时生效
  }
}

/** 主窗口数据变更后广播给悬浮窗的事件名。 */
export const WIDGET_DATA_CHANGED_EVENT = 'widget-data-changed';

/** 通知悬浮窗重新读课表：主窗口每次数据加载完成后调用，悬浮窗不必等自己的轮询间隔。 */
export async function notifyWidgetWindows(): Promise<void> {
  if (!isDesktopApp()) return;
  try {
    const { emit } = await import('@tauri-apps/api/event');
    await emit(WIDGET_DATA_CHANGED_EVENT);
  } catch {
    // 事件不可用时，悬浮窗仍会按轮询间隔刷新
  }
}
