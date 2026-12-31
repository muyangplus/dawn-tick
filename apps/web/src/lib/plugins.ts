import { loadCapacitorPlugin } from './native.ts';
import type { LanSyncRequest, McpAccessListen, McpAccessRequest } from './native.ts';
import type { ReminderKind } from './reminder-actions.ts';

/**
 * Capacitor 插件契约：插件名、方法名、参数与返回字段的唯一 TS 定义。
 *
 * 边界：
 * - 只写契约与加载入口，不写业务逻辑；业务归一（如通知状态默认值）留在 `system-actions.ts`、
 *   `widget-pin.ts`、`import-window.ts`、`widget-snapshot.ts`；
 * - Android 侧实现分别位于 `apps/mobile/android/app/src/main/java/com/dawntick/app/`
 *   下的 `system/SystemActionsPlugin.java`、`widget/WidgetPinPlugin.kt`、
 *   `school/SchoolWindowPlugin.kt`、`widget/WidgetRefreshPlugin.kt`、
 *   `install/ApkInstallerPlugin.kt`、`share/FileSharePlugin.kt`、`lan/LanSyncPlugin.kt`、
 *   `reminder/ReminderActionsPlugin.kt`、`secret/SecretStorePlugin.kt`、`ai/AiStreamPlugin.kt`、
 *   `quick/QuickActionsPlugin.kt`、`share/ShareTargetPlugin.kt`、`calendar/SystemCalendarPlugin.kt`；
 * - 两端对照表见 `apps/mobile/docs/plugins.contract.md`。改方法名或返回字段时三处一起改
 *   （本文件、Java/Kotlin 实现、契约文档），否则 JS 侧只会静默拿到 `undefined`；
 * - `apps/web/test/plugins.test.ts` 静态核对方法名与文档，Android 编译在打包机上另跑。
 */

/** 已注册的 Capacitor 插件名，与各自 `@CapacitorPlugin(name = …)` 逐字一致。 */
export const PLUGIN_NAMES = {
  systemActions: 'SystemActions',
  schoolWindow: 'SchoolWindow',
  widgetPin: 'DawnTickWidget',
  widgetRefresh: 'WidgetRefresh',
  apkInstaller: 'ApkInstaller',
  fileShare: 'FileShare',
  lanSync: 'LanSync',
  reminderActions: 'ReminderActions',
  secretStore: 'SecretStore',
  aiStream: 'AiStream',
  quickActions: 'QuickActions',
  classSession: 'ClassSession',
  shareTarget: 'ShareTarget',
  systemCalendar: 'SystemCalendar',
  adaptUpload: 'AdaptUpload',
  mcpAccess: 'McpAccess',
} as const;

/** 插件名联合类型。 */
export type PluginName = (typeof PLUGIN_NAMES)[keyof typeof PLUGIN_NAMES];

/**
 * 每个插件对外暴露的方法清单。
 *
 * 接口是编译期契约，这里是运行期清单：`apps/web/test/plugins.test.ts` 用它逐项核对
 * Java/Kotlin 的 `@PluginMethod` 与契约文档，改名时测试会先失败，不必等 Android 运行时。
 * 新增方法时同步接口、本清单、Android 实现与契约文档。
 */
export const PLUGIN_METHODS = {
  [PLUGIN_NAMES.systemActions]: [
    'openExternal',
    'isIgnoringBatteryOptimizations',
    'requestIgnoreBatteryOptimizations',
    'notificationStatus',
    'openNotificationSettings',
    'readNativeLog',
    'clearNativeLog',
    'setNativeLogLevel',
    'abi',
  ],
  [PLUGIN_NAMES.schoolWindow]: ['open', 'available'],
  [PLUGIN_NAMES.widgetPin]: ['requestPin', 'readStates'],
  [PLUGIN_NAMES.widgetRefresh]: ['refresh', 'pendingTodos', 'clearTodos'],
  [PLUGIN_NAMES.apkInstaller]: ['installApk', 'verifyApk', 'downloadNetwork'],
  [PLUGIN_NAMES.fileShare]: ['shareFile', 'revealFile'],
  [PLUGIN_NAMES.lanSync]: ['start', 'stop', 'networks', 'poll', 'respond', 'scanDiscovery'],
  [PLUGIN_NAMES.reminderActions]: ['schedule', 'cancel', 'pending', 'requestPermissionInfo', 'pollActions'],
  [PLUGIN_NAMES.secretStore]: ['encrypt', 'decrypt', 'isAvailable'],
  [PLUGIN_NAMES.aiStream]: ['start', 'cancel'],
  [PLUGIN_NAMES.quickActions]: ['take'],
  [PLUGIN_NAMES.classSession]: ['sync', 'policyAccess', 'openPolicySettings'],
  [PLUGIN_NAMES.shareTarget]: ['take'],
  [PLUGIN_NAMES.systemCalendar]: ['access', 'requestAccess', 'replaceAll', 'clear'],
  [PLUGIN_NAMES.adaptUpload]: ['submit'],
  [PLUGIN_NAMES.mcpAccess]: ['start', 'stop', 'poll', 'respond'],
} as const satisfies Record<PluginName, readonly string[]>;

/** 安卓侧的原生系统动作插件（打开链接、电池优化白名单、通知状态）。 */
export interface SystemActionsPlugin {
  /** 用系统浏览器打开 http/https 链接；`opened` 为 true 表示已交给系统。 */
  openExternal(options: { url: string }): Promise<{ opened: boolean }>;
  /** 是否已在电池优化白名单里。 */
  isIgnoringBatteryOptimizations(): Promise<{ ignoring: boolean }>;
  /** 跳系统页申请白名单：已发起跳转时 `requested` 为 true，本来就在白名单时 `ignoring` 为 true。 */
  requestIgnoreBatteryOptimizations(): Promise<{ ignoring?: boolean; requested?: boolean }>;
  /**
   * 通知状态：应用级开关、运行时权限与通知渠道分开报。
   * `runtime` 取值 `granted` / `denied` / `prompt` / `permanently-denied`。
   */
  notificationStatus(options: { asked: boolean }): Promise<{
    appEnabled?: boolean;
    runtime?: string;
    asked?: boolean;
    channelId?: string | null;
    channelName?: string | null;
    channelMuted?: boolean;
  }>;
  /** 跳系统通知设置页；给了 `channelId` 就直达该渠道。 */
  openNotificationSettings(options: { channelId?: string }): Promise<{ opened: boolean }>;
  /**
   * 读原生诊断日志（`filesDir/diag/native.log`），返回最近约 200 行。
   *
   * `maxBytes` 限制读取尾部字节数（默认 256KB）；`text` 为空串表示日志还没写入或已清空。
   * 日志格式 `时间戳 [级别] 范围: 消息`，单文件 512KB 滚动为 `native.log.1`。
   */
  readNativeLog(options?: { maxBytes?: number }): Promise<{
    text?: string;
    /** 日志文件绝对路径，供导出时显示/定位。 */
    path?: string;
    /** 本次返回文本的 UTF-8 字节数。 */
    bytes?: number;
  }>;
  /** 清空原生诊断日志（当前文件与滚动文件）；`cleared` 为 true 表示已执行。 */
  clearNativeLog(): Promise<{ cleared: boolean }>;
  /** 原生日志级别门槛（error/warn/info/debug/trace），持久化在原生侧，下次启动仍生效。 */
  setNativeLogLevel(options: { level: string }): Promise<void>;
  /**
   * 设备支持的 ABI（`Build.SUPPORTED_ABIS`，按系统优先级排序）。
   *
   * `primary` 是第一个 ABI，`abis` 原样返回；客户端据此在 arm64-v8a / armeabi-v7a
   * 两个更新包之间选择（`lib/android-abi.ts`）。旧安装包没有该方法时调用会失败，
   * 更新逻辑按 arm64-v8a 回退。
   */
  abi(): Promise<{ primary?: string; abis?: string[] }>;
}

/** 内嵌教务窗口插件：打开页面并带回页面内容。 */
export interface SchoolWindowPlugin {
  /** 当前平台是否支持内嵌教务窗口；安卓恒为 `{ platform: 'android', supported: true }`。 */
  available(): Promise<{ platform?: string; supported?: boolean }>;
  /** 打开 `url`；用户取消时 `payload` 为空串。 */
  open(options: { url: string }): Promise<{ payload?: string }>;
}

/** 主屏小组件插件：请求添加、读取每种尺寸的当前状态。 */
export interface WidgetPinPlugin {
  /**
   * 请求把某个小组件放到桌面。
   * `status` 取值 `added` / `already-added` / `cancelled` / `unsupported` / `disabled` / `rejected`。
   */
  requestPin(options: { provider: string }): Promise<{ status?: string; reason?: string }>;
  /** 读每种尺寸的状态；`enabled === false` 表示组件被系统或启动器停用。 */
  readStates(): Promise<{
    supported?: boolean;
    widgets?: { provider?: string; added?: boolean; enabled?: boolean }[];
  }>;
}

/** 待办小组件里勾选的一条：`date` 是条目日期，没有为空串；重复条目据此认出是哪一周。 */
export interface WidgetTodoMark {
  id: string;
  date: string;
}

/** 小组件刷新插件：Web 层写完快照后请求系统立即重绘，并取回待办小组件里的勾选。 */
export interface WidgetRefreshPlugin {
  /** 触发所有已放置小组件重绘；无返回值。 */
  refresh(): Promise<void>;
  /** 还没写进数据库的勾选；取后仍保留，写完调用 `clearTodos`。 */
  pendingTodos(): Promise<{ todos?: WidgetTodoMark[] }>;
  /** 清掉已写进数据库的勾选；不触发重绘。 */
  clearTodos(options: { todos: readonly WidgetTodoMark[] }): Promise<void>;
  /** 应用运行时在小组件里勾选；事件不带内容，收到后调用 `pendingTodos`。 */
  addListener(eventName: 'todoMarked', listener: () => void): Promise<{ remove: () => Promise<void> }>;
}

/** 安卓 APK 安装器：把下载好的安装包交给系统安装器。 */
export interface ApkInstallerPlugin {
  /**
   * 唤起系统安装器。
   *
   * `path` 只接受应用缓存 / 外部私有下载目录内的绝对路径或 `file://` URI，且必须是 `.apk`；
   * 未授权「安装未知应用」时跳本应用设置页并返回 `opened: false`、`needsPermission: true`。
   */
  installApk(options: { path: string }): Promise<{ opened?: boolean; needsPermission?: boolean }>;
  /** 核对已下载 APK 的 SHA-256；文件不在或读不出时 `valid: false`。 */
  verifyApk(options: { path: string; sha256: string }): Promise<{ valid: boolean }>;
  /** 当前上网走的是不是 Wi-Fi 或有线；读不到时 `wifi: false`。 */
  downloadNetwork(): Promise<{ wifi: boolean }>;
}

/** 安卓文件分享：分享导出文件，或打开它所在的系统文件目录。 */
export interface FileSharePlugin {
  /** `ACTION_SEND` + FileProvider 分享；`mimeType` 缺省按扩展名推断。 */
  shareFile(options: { path: string; mimeType?: string }): Promise<{ shared: boolean }>;
  /**
   * Android 没有「打开所在文件夹」：先开系统文件应用的所在目录，失败退 `content://` 目录，
   * 再失败回退分享面板；`via` 取值 `documents` / `content` / `share`。
   */
  revealFile(options: { path: string }): Promise<{ opened: boolean; via?: string }>;
}

/**
 * 安卓局域网同步服务：只做监听、排队、取请求与回响应。
 *
 * 配对码/令牌校验、范围与数据导出导入都在 TS（`apps/web/src/lan-sync*.ts`），
 * 插件不认识业务 JSON；协议见 `apps/mobile/docs/lan-sync.contract.md`。
 */
export interface LanSyncPlugin {
  /**
   * 起监听；`port` 由系统分配。`host` 是用户在「切换网络」里选中的本机局域网地址，
   * 缺省时原生层自动选首选局域网；`deviceId` 是本机稳定设备 id，放进 UDP 广播。
   * socket 绑定通配地址，`listening === true` 表示已 bind。
   * 绑定失败会 reject，`message` 原样透传给 TS。
   */
  start(options?: { host?: string; deviceId?: string }): Promise<{
    host?: string;
    port?: number;
    listening?: boolean;
  }>;
  /** 关监听并让内存里的令牌全部失效；幂等。 */
  stop(): Promise<void>;
  /**
   * 本机候选网络（地址 / 网卡名 / 分类 / 首选优先级），供「切换网络」下拉；
   * `status` 是当前传输类型快照，供界面解释「为什么没有候选地址」。
   * 旧版本原生层可能不返回 `status`，TS 按 null 处理。
   */
  networks(): Promise<{
    networks?: { name?: string; address?: string; isLan?: boolean; kind?: string; preferred?: number }[];
    status?: {
      wifi?: boolean;
      ethernet?: boolean;
      mobile?: boolean;
      vpn?: boolean;
      ipv4Count?: number;
      interfaceSummary?: string;
    };
  }>;
  /** 取一条待处理请求；队列空时无字段，调用方按 null 处理。 */
  poll(): Promise<LanSyncRequest | null>;
  /** 回应 `poll` 取到的请求；原生层写回 HTTP 响应。 */
  respond(options: { id: number; status: number; body: string }): Promise<void>;
  /**
   * 扫描同网设备（UDP 广播，短超时）：只返回设备名 / 地址 / 端口 / 稳定 deviceId，
   * 不含配对码或令牌；Web 端不调用。旧版本原生层可能不带 `deviceId`。
   */
  scanDiscovery(options: { timeoutMs?: number }): Promise<{
    peers?: { name?: string; host?: string; port?: number; deviceId?: string }[];
  }>;
}

/** 通知/托盘动作事件：`id` 是排定时的通知 id，`kind` 与 `targetId` 供进程重启后找回条目。 */
export interface ReminderActionEvent {
  id: number;
  action: string;
  /** 课程 id 或 `events.id`；旧版本原生层可能不带 */
  targetId?: string;
  /** `class` / `todo` / `homework` / `exam` / `lab` / `preview`；旧版本原生层可能不带 */
  kind?: string;
}

/**
 * 提醒动作插件（R-07）：课前/日程提醒的定时、投递与通知按钮。
 *
 * 边界：只接管提醒投递，LocalNotifications 的其它用途保持原样；
 * 动作语义（贪睡/完成/勿扰）在 TS `lib/reminder-actions.ts`，原生侧只负责排定、
 * 展示通知、把按钮动作回传，并在进程不在线时把动作排队等 `pollActions`。
 */
export interface ReminderActionsPlugin {
  /**
   * 排定一条提醒；同一 `id` 重复调用按最后一次覆盖。
   * `at` 是 epoch 毫秒，`kind` 决定通知上出现哪些动作。
   */
  schedule(options: {
    id: number;
    title: string;
    body?: string;
    at: number;
    kind: ReminderKind;
    targetId?: string;
    /** 只用于 `preview`：通知上给出「设闹钟」，点后按这一时刻设系统闹钟 */
    alarmAt?: number;
  }): Promise<void>;
  /** 取消一条提醒：闹钟与已展示的通知一起清掉。 */
  cancel(options: { id: number }): Promise<void>;
  /**
   * 持久化里的全部提醒（含已展示的），供前端对账；调用方按 `at` 过滤未到点的。
   * `snoozed` 为 true 时 `at` 是贪睡后的时刻，再次 `schedule` 前一直保留。
   */
  pending(): Promise<{ reminders?: { id?: number; at?: number; snoozed?: boolean }[] }>;
  /** 通知权限与精确闹钟状态：只报告，不弹系统弹窗。 */
  requestPermissionInfo(): Promise<{ notifications?: string; exactAlarm?: string }>;
  /** 取走进程不在线时堆积的动作；队列空时 `actions` 为空数组。 */
  pollActions(): Promise<{ actions?: ReminderActionEvent[] }>;
  /** 通知动作回传：插件在线时即时触发；进程重启后由 `pollActions` 补齐。 */
  addListener(
    eventName: 'actionPerformed',
    listener: (payload: ReminderActionEvent) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

/**
 * 本机密钥库插件（WebDAV 密码加密，Android）。
 *
 * 只收发 Base64 密文：密钥是 AndroidKeyStore 里的 AES-256-GCM 密钥，随应用卸载销毁；
 * 信封格式与 Windows DPAPI 一致，`enc:v1:` 前缀在 TS 侧（`lib/credentials.ts`）维护。
 */
export interface SecretStorePlugin {
  /** 加密明文，返回 Base64 密文。 */
  encrypt(options: { value: string }): Promise<{ ciphertext?: string }>;
  /** 解密 Base64 密文；密钥丢失、密文被改动时 reject。 */
  decrypt(options: { ciphertext: string }): Promise<{ value?: string }>;
  /** 密钥库是否可用；不可用时 Web 层回退明文并显式提示。 */
  isAvailable(): Promise<{ available?: boolean }>;
}

/** AI 流式请求的事件：`status` 先到，随后若干 `chunk`，最后 `end` 或 `error`。 */
export interface AiStreamEvent {
  id?: string;
  type?: 'status' | 'chunk' | 'end' | 'error';
  status?: number;
  /** 响应头，键为小写；随 `status` 给出 */
  headers?: Record<string, string>;
  text?: string;
  message?: string;
}

/**
 * AI 流式请求插件（Android）。
 *
 * CapacitorHttp 接管的全局 fetch 会把响应整段缓冲，SSE 逐字输出走这条通道；
 * `start` 立即 resolve，响应经 `aiStream` 事件按 `id` 推送。
 */
export interface AiStreamPlugin {
  /** 发起 POST；`headers` 带 API Key，原生侧不记日志。 */
  start(options: { id: string; url: string; headers: Record<string, string>; body: string }): Promise<void>;
  /** 断开连接；之后不再推送这个 `id` 的事件。 */
  cancel(options: { id: string }): Promise<void>;
  addListener(eventName: 'aiStream', listener: (event: AiStreamEvent) => void): Promise<{ remove: () => Promise<void> }>;
}

/** 外部 AI 访问的监听（Android）：只接受带令牌的局域网与本机请求，内容由界面层处理。 */
export interface McpAccessPlugin {
  /** 重新开始监听；已在监听的先停掉。 */
  start(options: { port: number; token: string }): Promise<McpAccessListen>;
  stop(): Promise<void>;
  /** 取一条待处理请求；没有时不带字段。 */
  poll(): Promise<Partial<McpAccessRequest>>;
  respond(options: { id: number; status: number; body: string }): Promise<void>;
  /** 有新请求；事件不带内容，收到后调用 `poll`。 */
  addListener(eventName: 'request', listener: () => void): Promise<{ remove: () => Promise<void> }>;
}

/**
 * 学校适配信息的提交（Android）。
 *
 * CapacitorHttp 会改写请求正文，来源验证按原始字节计算，所以由插件自己发送；地址固定在原生侧。
 */
export interface AdaptUploadPlugin {
  /** `now` 是刚取到的服务器时间（秒）；返回状态码与响应正文。 */
  submit(options: { body: string; now: number }): Promise<{ status: number; body: string }>;
}

/** 快捷入口插件（Android）：图标快捷方式与快捷设置磁贴的动作。 */
export interface QuickActionsPlugin {
  /** 取走待执行的动作；没有时不带 `action`。取值见 `lib/quick-actions.ts`。 */
  take(): Promise<{ action?: string }>;
  /** 应用已打开时又点了快捷入口；事件不带内容，收到后调用 `take`。 */
  addListener(eventName: 'quickAction', listener: () => void): Promise<{ remove: () => Promise<void> }>;
}

/** 一次上课：时刻为 epoch 毫秒；`mute` 到点开启勿扰，`notify` 显示进度通知。 */
export interface ClassSessionPayload {
  start: number;
  end: number;
  title: string;
  body: string;
  mute: boolean;
  notify: boolean;
}

/** 上课自动静音与进度通知（Android）：原生侧到点执行，应用关闭后仍有效。 */
export interface ClassSessionPlugin {
  /** 整体替换已排的课次；空数组表示关闭，正在静音时立即恢复。 */
  sync(options: { sessions: ClassSessionPayload[] }): Promise<void>;
  /** 是否有系统的勿扰权限；刚授权时正在上的课立即静音。 */
  policyAccess(): Promise<{ granted?: boolean }>;
  /** 打开系统的勿扰权限页。 */
  openPolicySettings(): Promise<{ opened?: boolean }>;
}

/** 接收分享插件（Android）：其他应用分享或用晓刻打开的文件与文字。 */
export interface ShareTargetPlugin {
  /**
   * 取走待处理的分享；没有时不带 `type`。
   * `type` 为 `text` 时带 `text`；为 `file` 时带 `name`、`mimeType` 与 Base64 的 `data`。
   * 文件超过 20 MB 或读不到时 reject，`message` 可直接展示。
   */
  take(): Promise<{ type?: string; text?: string; name?: string; mimeType?: string; data?: string }>;
  /** 应用已打开时又收到分享；事件不带内容，收到后调用 `take`。 */
  addListener(eventName: 'shareReceived', listener: () => void): Promise<{ remove: () => Promise<void> }>;
}

/** 写进系统日历的一条日程；全天日程的起止是 UTC 零点。 */
export interface SystemCalendarEvent {
  /** 由全部内容拼成：原生侧据此判断哪些没变 */
  key: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  timeZone: string;
  location: string;
  description: string;
}

/** 系统日历插件（Android）：只读写本应用建的「晓刻」日历。 */
export interface SystemCalendarPlugin {
  /** 日历权限状态：`granted` / `denied` / `prompt` / `prompt-with-rationale`；只读，不弹窗。 */
  access(): Promise<{ state?: string }>;
  /** 没有权限时弹系统授权框，返回授权后的状态。 */
  requestAccess(): Promise<{ state?: string }>;
  /** 让「晓刻」日历与 `events` 一致，没有日历时先建；没有权限或写入失败时 reject。 */
  replaceAll(options: { events: readonly SystemCalendarEvent[] }): Promise<{ added?: number; removed?: number }>;
  /** 删除「晓刻」日历；本来就没有时 `removed: false`。 */
  clear(): Promise<{ removed?: boolean }>;
}

/**
 * 加载 Capacitor 插件的唯一入口。
 *
 * - 非 Android 壳返回 `null`（调用方按「没有原生能力」回退）；
 * - 插件加载失败抛出原始错误，由调用方按自己的日志 scope 记录并回退。
 */
export async function loadPlugin<T>(name: PluginName): Promise<T | null> {
  return loadCapacitorPlugin<T>(name);
}
