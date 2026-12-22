import { canConfigureStorage, isDesktopApp } from './lib/capabilities.ts';
import { invokeNative, nativeErrorMessage } from './lib/native.ts';
import { pathForLog } from './lib/log-redact.ts';
import { logError, logInfo, logWarn } from './log.ts';
import { storageCopy } from './copy/backup-storage.ts';

export { canConfigureStorage };

/** 原生存储位置信息（Rust 侧 StorageInfo，camelCase）。 */
export interface StorageInfo {
  /** 本次运行实际在用的数据目录；改了存储位置、尚未重启时与 dir 不同（旧版桌面壳不返回） */
  activeDir?: string;
  /** 重启后使用的数据目录；没改过位置时就是当前目录 */
  dir: string;
  /** 没设置自定义位置时使用的目录 */
  defaultDir: string;
  /** 已保存的自定义位置（原样，便于回填输入框） */
  customPath: string;
  /** 便携版：exe 同目录 */
  portable: boolean;
  /** 引导文件路径 */
  configFile: string;
  /** 数据目录当前是否可写 */
  writable: boolean;
  /** 自定义位置不可用时的提示 */
  fallbackReason: string | null;
  dbFile: string;
  dbExists: boolean;
  dbBytes: number;
  /** 数据库旁边的 -wal / -shm / -journal 文件 */
  sidecars: string[];
  logDir: string;
  /** 目标位置已有数据库、还没选怎么处理：此时什么都没保存 */
  needsChoice: boolean;
}

/** 目标位置已有数据库时的处理：直接用它，或改名留存后换成当前数据。 */
export type ExistingDatabaseChoice = 'use' | 'replace';

/** 存储状态行上的回退标记：设备页把它拼在真实存储类型后面。 */
export const STORAGE_FALLBACK_LABEL = storageCopy.fallbackLabel;

/** 设置/设备页的存储类型文案：回退时一定要让用户看出「现在不是原生库」。 */
export function storageStatusLabel(label: string, fallback: boolean): string {
  return fallback ? `${label} · ${STORAGE_FALLBACK_LABEL}` : label;
}

export async function readStorageInfo(): Promise<StorageInfo | null> {
  if (!canConfigureStorage()) return null;
  try {
    return (await invokeNative<StorageInfo>('storage_info')) ?? null;
  } catch (cause: unknown) {
    logWarn('storage', '存储位置读取失败', { message: nativeErrorMessage(cause) });
    return null;
  }
}

export interface StoragePathResult {
  info: StorageInfo | null;
  error: string | null;
}

/**
 * 保存自定义存储位置；传空字符串表示恢复默认。数据在重启时、打开数据库之前搬过去。
 * 目标已有数据库且没给 `existing` 时不保存，返回的 `info.needsChoice` 为真。
 */
export async function saveStoragePath(path: string, existing?: ExistingDatabaseChoice): Promise<StoragePathResult> {
  if (!canConfigureStorage()) return { info: null, error: storageCopy.unsupported };
  try {
    const info = await invokeNative<StorageInfo>('set_storage_path', { path, existing: existing ?? null });
    if (info === undefined) return { info: null, error: storageCopy.unsupported };
    if (info.needsChoice) logInfo('storage', '目标位置已有数据库，等待选择', { dir: pathForLog(info.dir) });
    else logInfo('storage', '存储位置已保存', { dir: pathForLog(info.dir), existing: existing ?? null });
    return { info, error: null };
  } catch (cause: unknown) {
    const message = nativeErrorMessage(cause);
    logError('storage', '存储位置保存失败', { path: pathForLog(path), message });
    return { info: null, error: message };
  }
}

export async function openDataDirectory(): Promise<string | null> {
  if (!canConfigureStorage()) return null;
  try {
    return (await invokeNative<string>('open_data_dir')) ?? null;
  } catch (cause: unknown) {
    logWarn('storage', '数据目录打开失败', { message: nativeErrorMessage(cause) });
    return null;
  }
}

export async function relaunchApplication(): Promise<boolean> {
  if (!canConfigureStorage()) return false;
  try {
    await invokeNative('relaunch_app');
    logInfo('storage', '已请求重启应用');
    return true;
  } catch (cause: unknown) {
    logWarn('storage', '应用重启失败', { message: nativeErrorMessage(cause) });
    return false;
  }
}

/** 托盘状态（`tray_status`）：与存储位置、重启同属桌面壳环境诊断，视图只拿结果不碰原生命令。 */
export interface TrayStatus {
  created: boolean;
  detail: string;
}

export interface TrayStatusResult {
  status: TrayStatus | null;
  error: string | null;
}

export async function readTrayStatus(): Promise<TrayStatusResult> {
  if (!isDesktopApp()) return { status: null, error: storageCopy.noTray };
  try {
    const status = await invokeNative<TrayStatus>('tray_status');
    return { status: status ?? null, error: status === undefined ? storageCopy.noTray : null };
  } catch (cause: unknown) {
    const message = nativeErrorMessage(cause);
    logWarn('app', '托盘状态读取失败', { message });
    return { status: null, error: message };
  }
}
