import { checkQuietHours, DEFAULT_QUIET_HOURS, encodeQuietHours, parseQuietHours, type QuietHours } from './quiet-hours.ts';
import { DEFAULT_TIME_ZONE } from './time.ts';
import { readMetaMany, type Storage } from './storage.ts';
import { checkGlobalShortcut } from './global-shortcut.ts';
import { GITHUB_MIRROR_AUTO, checkGithubMirrorSetting, normalizeGithubMirrorSetting } from './github-mirror.ts';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ThemePreset = 'vivid' | 'fresh' | 'mono' | 'muted';
export type WidgetBackground = 'light' | 'dark' | 'transparent';
/** Windows 悬浮窗样式 */
export type WidgetVariant = 'bar' | 'today' | 'minimal' | 'combo' | 'exam';
export const WIDGET_VARIANTS: readonly WidgetVariant[] = ['bar', 'today', 'minimal', 'combo', 'exam'];
/** 悬浮窗样式选择器的中文名；新增样式时只改这里，设置页与测试同源。 */
export const WIDGET_VARIANT_LABEL: Record<WidgetVariant, string> = {
  bar: '紧凑条：下一节课 + 倒计时',
  today: '今日课表：今天的课，当前课高亮',
  minimal: '极简数字：只显示大号倒计时',
  combo: '组合卡：下一节课 + 待办作业',
  exam: '考试倒计时：下一场考试 + 剩余天数',
};

export const THEME_PRESETS: readonly ThemePreset[] = ['vivid', 'fresh', 'mono', 'muted'];
/** 周视图可显示的天数：1–7 天任意一天。 */
export const VIEW_DAY_OPTIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];
export const WIDGET_BACKGROUNDS: readonly WidgetBackground[] = ['light', 'dark', 'transparent'];

/** 安卓桌面小组件的样式：follow 取界面风格，其余固定为一种。 */
export type WidgetStyle = 'follow' | 'soft' | 'glass' | 'block';
export const WIDGET_STYLES: readonly WidgetStyle[] = ['follow', 'soft', 'glass', 'block'];
export const WIDGET_STYLE_LABEL: Record<WidgetStyle, string> = {
  follow: '跟随界面风格',
  soft: '柔和卡片',
  glass: '渐变玻璃',
  block: '课程色块',
};

/** 考试在安卓待办小组件里的位置：date 与待办按时间混排，first 把最近一场放在第一行，hidden 不列出。 */
export type WidgetTodoExams = 'date' | 'first' | 'hidden';
export const WIDGET_TODO_EXAMS: readonly WidgetTodoExams[] = ['date', 'first', 'hidden'];
export const WIDGET_TODO_EXAMS_LABEL: Record<WidgetTodoExams, string> = {
  date: '按日期混排',
  first: '最近一场置顶',
  hidden: '不显示',
};

/** 考试临近时排复习：ask 排好后等确认，write 直接写进日程，off 不排。 */
export type AutoReviewMode = 'ask' | 'write' | 'off';
export const AUTO_REVIEW_MODES: readonly AutoReviewMode[] = ['ask', 'write', 'off'];

/** 日志级别；dev 渠道默认 trace，其余默认 info。 */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'trace';
export const LOG_LEVELS: readonly LogLevel[] = ['error', 'warn', 'info', 'debug', 'trace'];

/** 待办排序方式：按开始时间、或按类型。 */
export type TodoSort = 'start' | 'type' | 'priority';
export const TODO_SORTS: readonly TodoSort[] = ['start', 'type', 'priority'];

/** 数据库日志模式：auto 随存储位置（便携关、安装开），on 用 WAL，off 用单文件 DELETE。 */
export type WalMode = 'auto' | 'on' | 'off';
export const WAL_MODES: readonly WalMode[] = ['auto', 'on', 'off'];

/** 更新来源：auto 选最快的；site 官网，github 发布仓库。旧值 gitee 读出来按 auto。 */
export type DownloadSourceChoice = 'auto' | 'site' | 'github';
export const DOWNLOAD_SOURCE_CHOICES: readonly DownloadSourceChoice[] = ['auto', 'site', 'github'];
export const DOWNLOAD_SOURCE_CHOICE_LABEL: Record<DownloadSourceChoice, string> = {
  auto: '自动',
  site: '官网',
  github: 'GitHub',
};

/** 界面动效：system 跟随系统「减少动态效果」，full 始终播放，off 全部关闭。 */
export type MotionMode = 'system' | 'full' | 'off';
export const MOTION_MODES: readonly MotionMode[] = ['system', 'full', 'off'];
export const MOTION_LABEL: Record<MotionMode, string> = {
  system: '跟随系统',
  full: '始终播放',
  off: '关闭动效',
};

/** 主窗口界面风格：soft 不透明卡片配浅阴影，glass 渐变背景配半透明卡片；与配色、深浅模式各自独立。 */
export type UiStyle = 'soft' | 'glass';
export const UI_STYLES: readonly UiStyle[] = ['soft', 'glass'];
export const UI_STYLE_LABEL: Record<UiStyle, string> = {
  soft: '柔和卡片',
  glass: '渐变玻璃',
};

/** 主窗口字号：只放大文字，不影响悬浮窗与安卓小组件。 */
export type FontSizeMode = 'standard' | 'large' | 'xlarge';
export const FONT_SIZE_MODES: readonly FontSizeMode[] = ['standard', 'large', 'xlarge'];
export const FONT_SIZE_LABEL: Record<FontSizeMode, string> = {
  standard: '标准',
  large: '较大',
  xlarge: '特大',
};

export interface AppSettings {
  timeZone: string;
  autoTimeZone: boolean;
  viewDays: number;
  /** 课表窗口以今天为第一天；关闭后从本周周一开头 */
  weekStartsToday: boolean;
  /** 课表窗口与一周概览跳过周六与周日 */
  hideWeekends: boolean;
  theme: ThemeMode;
  themePreset: ThemePreset;
  /** 主窗口界面风格 */
  uiStyle: UiStyle;
  /** 界面动效：跟随系统 / 始终播放 / 关闭 */
  motion: MotionMode;
  /** 主窗口字号 */
  fontSize: FontSizeMode;
  widgetBackground: WidgetBackground;
  /** 安卓桌面小组件样式 */
  widgetStyle: WidgetStyle;
  /** 安卓待办小组件里的考试 */
  widgetTodoExams: WidgetTodoExams;
  /** 注册开机自启 */
  autoStart: boolean;
  /** 开机自启时隐藏主窗口，仅驻留托盘 */
  startHidden: boolean;
  /** Windows 全局快捷键总开关：在其他程序里也生效 */
  globalShortcuts: boolean;
  /** 唤出主窗口的快捷键，格式见 `global-shortcut.ts`；空串为不用 */
  globalShortcutShow: string;
  /** 快速加待办的快捷键；空串为不用 */
  globalShortcutTodo: string;
  /** 周视图里淡色显示非本周课程，已结课的不显示 */
  showOtherWeeks: boolean;
  /** 周视图与首页时间线显示停课的课次 */
  showCancelled: boolean;
  /** 课前提醒总开关：未单独设置的课程按下面的分钟数提醒 */
  classReminderEnabled: boolean;
  /** 课前提醒默认提前分钟数 */
  classReminderMinutes: number;
  /** 勿扰时段：按星期的时段，内含的提醒顺延或跳过 */
  quietHours: QuietHours;
  /** 每晚发一条通知，预告明天的安排（安卓与 Windows） */
  nightlyPreview: boolean;
  /** 每晚预告的时间（HH:MM，按显示时区） */
  nightlyPreviewTime: string;
  /** 预告通知上给出「设闹钟」，按第一节课设系统闹钟（安卓） */
  nightlyAlarm: boolean;
  /** 闹钟比第一节课提前几分钟 */
  nightlyAlarmMinutes: number;
  /** 上课自动静音：上课开启系统勿扰，下课恢复（安卓） */
  classMute: boolean;
  /** 不自动静音的课程 id */
  classMuteExcluded: readonly string[];
  /** 上课时显示进度通知（安卓） */
  classProgress: boolean;
  /** 某天没有日程时提示明日预告 */
  tomorrowPreview: boolean;
  /** 显示开学倒计时 */
  semesterCountdown: boolean;
  /** 显示下一个假期倒计时 */
  holidayCountdown: boolean;
  /** Windows 悬浮窗样式 */
  widgetVariant: WidgetVariant;
  /** 是否接收测试版更新；null 表示未设置（beta 渠道默认开，其余默认关） */
  receiveBeta: boolean | null;
  /** 启动后及运行期间每天自动检查版本更新 */
  autoCheckUpdate: boolean;
  /** 发现新版本后自动下载安装包：Windows 安装版，以及连着 Wi-Fi 的安卓 */
  autoDownloadUpdate: boolean;
  /** 更新到新版本后弹出新版本内容 */
  releaseNotesOnUpdate: boolean;
  /** 更新下载源：自动 / 官网 / GitHub；旧库缺键或存着 gitee 时按 auto */
  downloadSource: DownloadSourceChoice;
  /** GitHub 来源的镜像：auto 自动选，direct 直连，其余为镜像代号或自定义地址 */
  githubMirror: string;
  /** 待办排序：按开始时间 / 按类型 */
  todoSort: TodoSort;
  /** 考试临近时自动排复习 */
  autoReview: AutoReviewMode;
  /** 开发者特性：默认关闭；打开后按开发版特性运行（更新渠道不受影响） */
  devFeatures: boolean;
  /** 应用诊断日志：是否写 dawn-tick.log */
  logEnabled: boolean;
  /** 日志级别：error / warn / info / debug / trace */
  logLevel: LogLevel;
  /** 数据库日志模式：auto / on / off */
  walMode: WalMode;
  /** 自动备份总开关 */
  autoBackup: boolean;
  /** 启动时备份一次 */
  backupOnStart: boolean;
  /** 每天备份一次 */
  backupDaily: boolean;
  /** 保留最近多少份快照 */
  backupKeep: number;
  /** WebDAV 目录地址（完整 URL） */
  webdavUrl: string;
  webdavUser: string;
  /** WebDAV 密码：`enc:v1:` 信封（平台密钥加密），旧版明文读取时自动迁移；只存本机，不参与导出 */
  webdavPassword: string;
  /** 自动同步总开关 */
  webdavAuto: boolean;
  /** 启动时同步一次 */
  webdavOnStart: boolean;
  /** 每天同步一次 */
  webdavDaily: boolean;
  /** 远端保留历史多份（关闭时固定文件名覆盖） */
  webdavHistory: boolean;
  /** AI：OpenAI 兼容接口地址 */
  aiBaseUrl: string;
  /** AI：模型名称 */
  aiModel: string;
  /** AI：API 密钥，与 WebDAV 密码同样加密，只存本机，不参与导出 */
  aiApiKey: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  timeZone: DEFAULT_TIME_ZONE,
  autoTimeZone: false,
  /** 新安装默认 5 天：一周工作日，列宽最宽；存量用户已落库的值不受影响 */
  viewDays: 5,
  weekStartsToday: true,
  /** 新安装默认不显示周末；存量用户显式存过的 0/1 优先 */
  hideWeekends: true,
  theme: 'system',
  themePreset: 'fresh',
  uiStyle: 'soft',
  motion: 'system',
  fontSize: 'standard',
  widgetBackground: 'light',
  widgetStyle: 'follow',
  widgetTodoExams: 'date',
  autoStart: false,
  startHidden: true,
  globalShortcuts: false,
  globalShortcutShow: 'Ctrl+Alt+K',
  globalShortcutTodo: 'Ctrl+Alt+N',
  showOtherWeeks: true,
  showCancelled: false,
  classReminderEnabled: true,
  classReminderMinutes: 20,
  quietHours: DEFAULT_QUIET_HOURS,
  nightlyPreview: false,
  nightlyPreviewTime: '21:00',
  nightlyAlarm: false,
  nightlyAlarmMinutes: 60,
  classMute: false,
  classMuteExcluded: [],
  classProgress: false,
  tomorrowPreview: true,
  semesterCountdown: true,
  holidayCountdown: true,
  widgetVariant: 'bar',
  receiveBeta: null,
  autoCheckUpdate: true,
  autoDownloadUpdate: true,
  releaseNotesOnUpdate: true,
  downloadSource: 'auto',
  githubMirror: GITHUB_MIRROR_AUTO,
  todoSort: 'start',
  autoReview: 'off',
  devFeatures: false,
  logEnabled: true,
  logLevel: 'info',
  walMode: 'auto',
  autoBackup: true,
  backupOnStart: true,
  backupDaily: true,
  backupKeep: 10,
  webdavUrl: '',
  webdavUser: '',
  webdavPassword: '',
  webdavAuto: false,
  webdavOnStart: true,
  webdavDaily: true,
  webdavHistory: false,
  aiBaseUrl: '',
  aiModel: '',
  aiApiKey: '',
};

/** 快照保留份数的取值范围。 */
export const BACKUP_KEEP_MIN = 1;
export const BACKUP_KEEP_MAX = 100;

/** 数据库日志模式的存储键；开启数据库前要先读它。 */
export const WAL_META_KEY = 'wal_mode';

/** 一个设置项：存在 app_meta 的哪个键、怎么从字符串读回、怎么写成字符串、写之前怎么校验。 */
interface SettingField<V> {
  key: string;
  /** 读回：值缺失或不合法时用默认值 */
  parse: (raw: string | undefined, fallback: V) => V;
  /** 写入：返回 null 表示不写（例如「跟随渠道」的 receiveBeta） */
  encode: (value: V) => string | null;
  /** 写之前校验，返回错误文案；所有字段校验通过后才开始写，不会只写一半 */
  check?: (value: V) => string | null;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === '1' || value === 'true') return true;
  if (value === '0' || value === 'false') return false;
  return fallback;
}

function flag(key: string): SettingField<boolean> {
  return { key, parse: parseBoolean, encode: (value) => (value ? '1' : '0') };
}

function oneOf<V extends string>(key: string, options: readonly V[], label: string): SettingField<V> {
  return {
    key,
    parse: (raw, fallback) => (raw !== undefined && (options as readonly string[]).includes(raw) ? (raw as V) : fallback),
    encode: (value) => value,
    check: (value) => ((options as readonly string[]).includes(value) ? null : `${label}只能是 ${options.join(' / ')}`),
  };
}

function intRange(key: string, min: number, max: number, message: string): SettingField<number> {
  return {
    key,
    parse: (raw, fallback) => {
      const parsed = Number(raw);
      return raw !== undefined && Number.isFinite(parsed) && parsed >= min && parsed <= max ? Math.round(parsed) : fallback;
    },
    encode: (value) => String(Math.round(value)),
    check: (value) => (Number.isFinite(value) && value >= min && value <= max ? null : message),
  };
}

function text(key: string, trim: boolean): SettingField<string> {
  return {
    key,
    parse: (raw) => (trim ? (raw ?? '').trim() : (raw ?? '')),
    encode: (value) => (trim ? value.trim() : value),
  };
}

/** id 列表，存为 JSON 数组；去重，坏数据按默认值。 */
function idList(key: string): SettingField<readonly string[]> {
  return {
    key,
    parse: (raw, fallback) => {
      try {
        const value: unknown = raw === undefined ? null : JSON.parse(raw);
        return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : fallback;
      } catch {
        return fallback;
      }
    },
    encode: (value) => JSON.stringify([...new Set(value)]),
  };
}

const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function clock(key: string, label: string): SettingField<string> {
  return {
    key,
    parse: (raw, fallback) => (raw !== undefined && CLOCK_RE.test(raw) ? raw : fallback),
    encode: (value) => value,
    check: (value) => (CLOCK_RE.test(value) ? null : `${label}应为 HH:MM`),
  };
}

function globalShortcut(key: string): SettingField<string> {
  return {
    key,
    parse: (raw, fallback) => (raw !== undefined && checkGlobalShortcut(raw) === null ? raw : fallback),
    encode: (value) => value,
    check: checkGlobalShortcut,
  };
}

/** 全部设置项，顺序即 `SETTING_META_KEYS` 的顺序。 */
const FIELDS: { readonly [K in keyof AppSettings]: SettingField<AppSettings[K]> } = {
  timeZone: {
    key: 'time_zone',
    parse: (raw, fallback) => raw ?? fallback,
    encode: (value) => value,
    check: (value) => (value.length === 0 ? '时区不能为空' : null),
  },
  autoTimeZone: flag('auto_time_zone'),
  viewDays: {
    key: 'view_days',
    parse: (raw, fallback) => (VIEW_DAY_OPTIONS.includes(Number(raw)) ? Number(raw) : fallback),
    encode: (value) => String(value),
    check: (value) => (VIEW_DAY_OPTIONS.includes(value) ? null : `周视图天数只能是 ${VIEW_DAY_OPTIONS.join(' / ')}`),
  },
  weekStartsToday: flag('week_starts_today'),
  hideWeekends: flag('hide_weekends'),
  theme: oneOf<ThemeMode>('theme', ['light', 'dark', 'system'], '主题'),
  themePreset: oneOf('theme_preset', THEME_PRESETS, '配色'),
  uiStyle: oneOf('ui_style', UI_STYLES, '界面风格'),
  motion: oneOf('motion', MOTION_MODES, '动效'),
  fontSize: oneOf('font_size', FONT_SIZE_MODES, '字号'),
  widgetBackground: oneOf('widget_background', WIDGET_BACKGROUNDS, '小组件背景'),
  widgetStyle: oneOf('widget_style', WIDGET_STYLES, '小组件样式'),
  widgetTodoExams: oneOf('widget_todo_exams', WIDGET_TODO_EXAMS, '待办小组件里的考试'),
  autoStart: flag('auto_start'),
  startHidden: flag('start_hidden'),
  globalShortcuts: flag('global_shortcuts'),
  globalShortcutShow: globalShortcut('global_shortcut_show'),
  globalShortcutTodo: globalShortcut('global_shortcut_todo'),
  showOtherWeeks: flag('show_other_weeks'),
  showCancelled: flag('show_cancelled'),
  classReminderEnabled: flag('class_reminder_enabled'),
  classReminderMinutes: intRange('class_reminder_minutes', 1, 180, '提醒提前分钟数需要在 1 到 180 之间'),
  quietHours: { key: 'quiet_hours', parse: parseQuietHours, encode: encodeQuietHours, check: checkQuietHours },
  nightlyPreview: flag('nightly_preview'),
  nightlyPreviewTime: clock('nightly_preview_time', '每晚预告时间'),
  nightlyAlarm: flag('nightly_alarm'),
  nightlyAlarmMinutes: intRange('nightly_alarm_minutes', 0, 240, '闹钟提前分钟数需要在 0 到 240 之间'),
  classMute: flag('class_mute'),
  classMuteExcluded: idList('class_mute_excluded'),
  classProgress: flag('class_progress'),
  tomorrowPreview: flag('tomorrow_preview'),
  semesterCountdown: flag('semester_countdown'),
  holidayCountdown: flag('holiday_countdown'),
  widgetVariant: oneOf('widget_variant', WIDGET_VARIANTS, '悬浮窗样式'),
  receiveBeta: {
    key: 'receive_beta',
    // 没设置过是 null：跟随当前渠道
    parse: (raw) => (raw === '1' || raw === 'true' ? true : raw === '0' || raw === 'false' ? false : null),
    encode: (value) => (value === null ? null : value ? '1' : '0'),
  },
  autoCheckUpdate: flag('auto_check_update'),
  autoDownloadUpdate: flag('auto_download_update'),
  releaseNotesOnUpdate: flag('release_notes_on_update'),
  downloadSource: oneOf('download_source', DOWNLOAD_SOURCE_CHOICES, '更新来源'),
  githubMirror: {
    key: 'github_mirror',
    parse: (raw, fallback) => (raw !== undefined && checkGithubMirrorSetting(raw) === null ? normalizeGithubMirrorSetting(raw) : fallback),
    encode: normalizeGithubMirrorSetting,
    check: checkGithubMirrorSetting,
  },
  todoSort: oneOf('todo_sort', TODO_SORTS, '待办排序'),
  autoReview: oneOf('auto_review', AUTO_REVIEW_MODES, '自动安排复习'),
  devFeatures: flag('dev_features'),
  logEnabled: flag('log_enabled'),
  logLevel: oneOf('log_level', LOG_LEVELS, '日志级别'),
  walMode: oneOf(WAL_META_KEY, WAL_MODES, '数据库日志模式'),
  autoBackup: flag('auto_backup'),
  backupOnStart: flag('backup_on_start'),
  backupDaily: flag('backup_daily'),
  backupKeep: intRange('backup_keep', BACKUP_KEEP_MIN, BACKUP_KEEP_MAX, `保留份数需要在 ${BACKUP_KEEP_MIN} 到 ${BACKUP_KEEP_MAX} 之间`),
  webdavUrl: text('webdav_url', true),
  webdavUser: text('webdav_user', true),
  webdavPassword: text('webdav_password', false),
  webdavAuto: flag('webdav_auto'),
  webdavOnStart: flag('webdav_on_start'),
  webdavDaily: flag('webdav_daily'),
  webdavHistory: flag('webdav_history'),
  aiBaseUrl: text('ai_base_url', true),
  aiModel: text('ai_model', true),
  aiApiKey: text('ai_api_key', false),
};

const FIELD_ENTRIES = Object.entries(FIELDS) as Array<[keyof AppSettings, SettingField<unknown>]>;

export const SETTING_META_KEYS: readonly string[] = FIELD_ENTRIES.map(([, field]) => field.key);

/**
 * 不进备份导出的设置键：备份文件可能被分享出去（WebDAV 密码、AI 密钥），
 * 以及只对本机有意义的项（数据库日志模式、开机自启、启动时隐藏、全局快捷键）——带到另一台设备会改动那台的系统行为。
 */
export const DEVICE_LOCAL_KEYS: readonly string[] = [
  WAL_META_KEY,
  'auto_start',
  'start_hidden',
  'global_shortcuts',
  'global_shortcut_show',
  'global_shortcut_todo',
];
export const EXPORT_EXCLUDED_KEYS: readonly string[] = ['webdav_password', 'ai_api_key', ...DEVICE_LOCAL_KEYS];
/** 局域网同步另外不带 WebDAV 地址与用户名、AI 地址与模型：密钥不随行，带过去只会得到一份配不全的配置。 */
export const LAN_EXCLUDED_KEYS: readonly string[] = ['webdav_url', 'webdav_user', 'ai_base_url', 'ai_model'];

export async function readSettings(storage: Storage): Promise<AppSettings> {
  const values = await readMetaMany(storage, FIELD_ENTRIES.map(([, field]) => field.key));
  const settings: Record<string, unknown> = {};
  FIELD_ENTRIES.forEach(([name, field], index) => {
    settings[name] = field.parse(values[index], DEFAULT_SETTINGS[name]);
  });
  return settings as unknown as AppSettings;
}

export async function writeSettings(storage: Storage, patch: Partial<AppSettings>): Promise<AppSettings> {
  const writes: Array<[string, string]> = [];
  for (const [name, field] of FIELD_ENTRIES) {
    const value = patch[name];
    if (value === undefined) continue;
    const problem = field.check?.(value) ?? null;
    if (problem !== null) throw new RangeError(problem);
    const encoded = field.encode(value);
    if (encoded !== null) writes.push([field.key, encoded]);
  }
  for (const [key, value] of writes) await storage.writeMeta(key, value);
  return readSettings(storage);
}
