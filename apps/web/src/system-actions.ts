import { toBase64Bytes } from '@dawn-tick/core';
import { isAndroidApp, isDesktopApp } from './lib/capabilities.ts';
import { invokeNative, nativeErrorMessage } from './lib/native.ts';
import { PLUGIN_NAMES, loadPlugin, type SystemActionsPlugin } from './lib/plugins.ts';
import { writeAndroidFile } from './lib/export-files.ts';
import { pathForLog, urlForLog } from './lib/log-redact.ts';
import { logDebug, logError, logInfo, logWarn } from './log.ts';
import { appSystemCopy } from './copy/app-system.ts';

/** 插件接口定义已集中到 `lib/plugins.ts`，这里保留原导出路径供旧调用方使用。 */
export type { SystemActionsPlugin } from './lib/plugins.ts';

export interface OpenExternalResult {
  ok: boolean;
  /** 失败原因（用户可读）；成功或已降级为可读文案时为 null */
  error: string | null;
}

/**
 * 用系统默认浏览器打开链接，并返回可展示的失败原因。
 *
 * 与 [openExternalUrl] 的区别：调用方需要在界面上说明「为什么没打开」时用它；
 * 只关心成功与否的老调用方继续用布尔版本。
 */
export async function openExternalUrlDetailed(url: string): Promise<OpenExternalResult> {
  const result = await openExternalWithReason(url);
  return { ok: result.ok, error: result.error };
}

/** 用系统默认浏览器打开链接：桌面端走原生命令，Android 走原生 ACTION_VIEW（WebView 的 window.open 会卡包可见性），Web 开新窗口。 */
export async function openExternalUrl(url: string): Promise<boolean> {
  return (await openExternalWithReason(url)).ok;
}

async function openExternalWithReason(url: string): Promise<OpenExternalResult> {
  if (isDesktopApp()) {
    try {
      await invokeNative('open_external_url', { url });
      logInfo('link', '已用默认浏览器打开链接', { url: urlForLog(url) });
      return { ok: true, error: null };
    } catch (cause: unknown) {
      const error = nativeErrorMessage(cause);
      logWarn('link', '默认浏览器打开失败', { url: urlForLog(url), message: error });
      return { ok: false, error: appSystemCopy.link.desktopOpenFailed(error) };
    }
  }
  const plugin = await loadSystemActions();
  if (plugin !== null) {
    try {
      if (await openWithSystem(url)) {
        logInfo('link', '已交给系统浏览器打开链接', { url: urlForLog(url) });
        return { ok: true, error: null };
      }
    } catch (cause: unknown) {
      const error = nativeErrorMessage(cause);
      logWarn('link', '原生打开失败，改用新窗口', { url: urlForLog(url), message: error });
      // 原生明确失败时不再静默降级：把原因交给界面，避免「点确认没反应」
      if (isAndroidApp()) return { ok: false, error: appSystemCopy.link.androidOpenFailed(error) };
    }
  }
  // 带 noopener 时返回值总是 null，分不出是否被拦截；改为打开后立即断开 opener
  const opened = window.open(url, '_blank');
  if (opened === null) {
    logWarn('link', '新窗口被拦截', { url: urlForLog(url) });
    return { ok: false, error: appSystemCopy.link.popupBlocked };
  }
  opened.opener = null;
  logInfo('link', '已在新窗口打开链接', { url: urlForLog(url) });
  return { ok: true, error: null };
}

/** 原生读到的通知状态：应用级开关 + 运行时权限 + 渠道静音。 */export interface NotifyStatusDetail {
  appEnabled: boolean;
  runtime: 'granted' | 'denied' | 'prompt' | 'permanently-denied';
  channelId: string | null;
  channelName: string | null;
  channelMuted: boolean;
}

function runtimeOf(value: string | undefined): NotifyStatusDetail['runtime'] {
  if (value === 'granted' || value === 'denied' || value === 'prompt' || value === 'permanently-denied') {
    return value;
  }
  return 'granted';
}

/** 通知状态：安卓走原生精确查询，其它平台返回 null 由调用方兜底。 */
export async function readNativeNotifyStatus(asked: boolean): Promise<NotifyStatusDetail | null> {
  const plugin = await loadSystemActions();
  if (plugin === null) return null;
  try {
    const result = await plugin.notificationStatus({ asked });
    return {
      appEnabled: result?.appEnabled !== false,
      runtime: runtimeOf(result?.runtime),
      channelId: typeof result?.channelId === 'string' && result.channelId !== '' ? result.channelId : null,
      channelName: typeof result?.channelName === 'string' && result.channelName !== '' ? result.channelName : null,
      channelMuted: result?.channelMuted === true,
    };
  } catch (cause: unknown) {
    logWarn('permission', '通知状态读取失败', { message: nativeErrorMessage(cause) });
    return null;
  }
}

/** 跳系统通知设置页；给了渠道 id 就直达该渠道。 */
export async function openNotifySettings(channelId?: string | null): Promise<boolean> {
  const plugin = await loadSystemActions();
  if (plugin === null) return false;
  try {
    const result = await plugin.openNotificationSettings(channelId === null || channelId === undefined ? {} : { channelId });
    logInfo('permission', '已跳转通知设置页', { channelId: channelId ?? null, opened: result?.opened === true });
    return true;
  } catch (cause: unknown) {
    logWarn('permission', '通知设置页跳转失败', { message: nativeErrorMessage(cause) });
    return false;
  }
}

async function loadSystemActions(): Promise<SystemActionsPlugin | null> {
  try {
    return await loadPlugin<SystemActionsPlugin>(PLUGIN_NAMES.systemActions);
  } catch (cause: unknown) {
    logWarn('app', '系统动作插件不可用', { message: nativeErrorMessage(cause) });
    return null;
  }
}

/** 原生调用加超时：插件未注册或桥卡住时给可读失败，而不是让按钮一直转圈。 */
async function withTimeout<T>(task: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function openWithSystem(url: string): Promise<boolean> {
  const plugin = await loadSystemActions();
  if (plugin === null) return false;
  const result = await withTimeout(plugin.openExternal({ url }), 8_000, appSystemCopy.link.nativeTimeout);
  return result.opened === true;
}

/** 是否已在电池优化白名单：false 表示后台可能被系统限制，提醒会晚点送达。 */
export async function isIgnoringBatteryOptimizations(): Promise<boolean | null> {
  const plugin = await loadSystemActions();
  if (plugin === null) return null;
  try {
    return (await plugin.isIgnoringBatteryOptimizations()).ignoring === true;
  } catch (cause: unknown) {
    logWarn('permission', '电池优化状态读取失败', { message: nativeErrorMessage(cause) });
    return null;
  }
}

/** 跳系统设置页申请加入电池优化白名单；返回是否已发起跳转。 */
export async function requestIgnoreBatteryOptimizations(): Promise<boolean> {
  const plugin = await loadSystemActions();
  if (plugin === null) return false;
  try {
    const result = await plugin.requestIgnoreBatteryOptimizations();
    logInfo('permission', '已跳转电池优化设置页', {
      requested: result.requested === true,
      ignoring: result.ignoring === true,
    });
    return true;
  } catch (cause: unknown) {
    logWarn('permission', '电池优化设置页跳转失败', { message: nativeErrorMessage(cause) });
    return false;
  }
}

/** 复制文本：剪贴板接口不可用时退回选区复制。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续走选区回退
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const copied = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(area);
    if (!copied) logWarn('link', '选区复制失败', { length: text.length });
    return copied;
  } catch (cause: unknown) {
    logWarn('link', '复制失败', { message: nativeErrorMessage(cause) });
    return false;
  }
}

/** 在资源管理器中打开日志目录；返回目录路径，平台不支持时为 null。 */
export async function openLogDirectory(): Promise<string | null> {
  if (!isDesktopApp()) return null;
  try {
    const dir = await invokeNative<string>('open_log_dir');
    if (dir === undefined) return null;
    logInfo('log', '已打开日志目录', { dir: pathForLog(dir) });
    return dir;
  } catch (cause: unknown) {
    logWarn('log', '日志目录打开失败', { message: nativeErrorMessage(cause) });
    return null;
  }
}

/**
 * 在资源管理器中定位文件或目录（`reveal_path`）。
 *
 * 文件会在所在文件夹里选中，目录直接打开；平台不支持、路径不存在或调用失败返回 false。
 */
export async function revealPath(path: string): Promise<boolean> {
  if (!isDesktopApp()) return false;
  try {
    const shown = await invokeNative<string>('reveal_path', { path });
    if (shown === undefined) return false;
    logInfo('backup', '已在资源管理器中定位', { path: pathForLog(shown) });
    return true;
  } catch (cause: unknown) {
    logWarn('backup', '所在位置打开失败', { path: pathForLog(path), message: nativeErrorMessage(cause) });
    return false;
  }
}

export interface SaveTextResult {
  /** 是否写出成功；用户取消时为 false 且 `cancelled` 为 true */
  ok: boolean;
  cancelled: boolean;
  /** 实际写入的路径，浏览器下载时为 null */
  path: string | null;
  error: string | null;
}

/** 保存文本：桌面端弹系统保存对话框写入所选路径；浏览器与移动端退回浏览器下载。 */
export async function saveTextFile(
  name: string,
  content: string,
  options: { filterName?: string; extension?: string; mime?: string } = {},
): Promise<SaveTextResult> {
  const extension = options.extension ?? 'txt';
  if (isDesktopApp()) {
    try {
      // 由原生弹「另存为」并写入：前端不再把路径交给写文件命令
      const path = await invokeNative<string | null>('save_file', {
        defaultName: name,
        filterName: options.filterName ?? appSystemCopy.file.textFilter,
        extension,
        text: content,
      });
      if (path === null) {
        logDebug('backup', '已取消保存', { name });
        return { ok: false, cancelled: true, path: null, error: null };
      }
      if (path === undefined) throw new Error(appSystemCopy.file.writeUnsupported);
      logInfo('backup', '已写入文件', { path: pathForLog(path), bytes: content.length });
      return { ok: true, cancelled: false, path, error: null };
    } catch (cause: unknown) {
      const message = nativeErrorMessage(cause);
      logError('backup', '文件写入失败', { name, message });
      return { ok: false, cancelled: false, path: null, error: message };
    }
  }
  if (isAndroidApp()) {
    try {
      const path = await writeAndroidFile(name, content);
      logInfo('backup', '已写入文件', { path: pathForLog(path), bytes: content.length });
      return { ok: true, cancelled: false, path, error: null };
    } catch (cause: unknown) {
      const message = nativeErrorMessage(cause);
      logError('backup', '文件写入失败', { name, message });
      return { ok: false, cancelled: false, path: null, error: message };
    }
  }
  try {
    downloadInBrowser(name, content, options.mime);
    logInfo('backup', '已交给浏览器下载', { name, bytes: content.length });
    return { ok: true, cancelled: false, path: null, error: null };
  } catch (cause: unknown) {
    const message = nativeErrorMessage(cause);
    logError('backup', '浏览器下载失败', { name, message });
    return { ok: false, cancelled: false, path: null, error: message };
  }
}

/** 浏览器下载：生成 Blob 并触发一次 a[download]。 */
export function downloadInBrowser(
  name: string,
  content: string | Uint8Array,
  type = 'text/plain',
): void {
  const part: BlobPart = typeof content === 'string' ? content : new Uint8Array(content).buffer;
  const url = URL.createObjectURL(new Blob([part], { type: `${type};charset=utf-8` }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** 保存二进制：桌面端弹系统保存对话框并按 Base64 交原生写盘；浏览器与移动端退回浏览器下载。 */
export async function saveBinaryFile(
  name: string,
  content: Uint8Array,
  options: { filterName?: string; extension?: string } = {},
): Promise<SaveTextResult> {
  const extension = options.extension ?? 'bin';
  if (isDesktopApp()) {
    try {
      const path = await invokeNative<string | null>('save_file', {
        defaultName: name,
        filterName: options.filterName ?? appSystemCopy.file.binaryFilter,
        extension,
        base64: toBase64Bytes(content),
      });
      if (path === null) {
        logDebug('backup', '已取消保存', { name });
        return { ok: false, cancelled: true, path: null, error: null };
      }
      if (path === undefined) throw new Error(appSystemCopy.file.writeUnsupported);
      logInfo('backup', '已写入文件', { path: pathForLog(path), bytes: content.length });
      return { ok: true, cancelled: false, path, error: null };
    } catch (cause: unknown) {
      const message = nativeErrorMessage(cause);
      logError('backup', '文件写入失败', { name, message });
      return { ok: false, cancelled: false, path: null, error: message };
    }
  }
  if (isAndroidApp()) {
    try {
      const path = await writeAndroidFile(name, content);
      logInfo('backup', '已写入文件', { path: pathForLog(path), bytes: content.length });
      return { ok: true, cancelled: false, path, error: null };
    } catch (cause: unknown) {
      const message = nativeErrorMessage(cause);
      logError('backup', '文件写入失败', { name, message });
      return { ok: false, cancelled: false, path: null, error: message };
    }
  }
  try {
    downloadInBrowser(name, content, 'application/octet-stream');
    logInfo('backup', '已交给浏览器下载', { name, bytes: content.length });
    return { ok: true, cancelled: false, path: null, error: null };
  } catch (cause: unknown) {
    const message = nativeErrorMessage(cause);
    logError('backup', '浏览器下载失败', { name, message });
    return { ok: false, cancelled: false, path: null, error: message };
  }
}
