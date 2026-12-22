import {
  BACKUP_MODULES,
  exportBackup,
  parseBackup,
  readSettings,
  summarizeBackup,
  toBase64Utf8,
  fromBase64Utf8,
  type ActiveSemesterChoice,
  type BackupModule,
  type BackupPayload,
  type ImportMode,
  type ImportResult,
  type Storage,
} from '@dawn-tick/core';
import { createSafetySnapshot } from './backup.ts';
import { logDebug, logError, logInfo, logsText, logWarn } from './log.ts';
import {
  BackupCryptoError,
  decryptBackup,
  decryptBackupBytes,
  encryptBackup,
  encryptBackupBytes,
  isEncryptedBackup,
  isEncryptedBackupBytes,
} from './lib/backup-crypto.ts';
import { errorMessage } from './lib/errors.ts';
import { EXPORT_CORRUPT_MESSAGE, reportCorrupt } from './db/corrupt-guard.ts';
import { dayStampUtc } from './lib/dates.ts';
import { saveBinaryFile, saveTextFile } from './system-actions.ts';
import {
  applyBackupPackage,
  buildPackageBytes,
  buildPackageEntries,
  readPackageEntries,
  readPresetExtras,
  type PackageExtras,
} from './package.ts';
import { appBackupCopy } from './copy/app-backup.ts';

export type { PackageExtras } from './package.ts';

/** 数据管理：本地配置数据的导出与导入（JSON / Base64 / 整包 zip）。 */

export type ExportFormat = 'json' | 'base64' | 'zip';

export interface ExportRequest {
  modules: readonly BackupModule[];
  format: ExportFormat;
  /** 整包时一并打包预设快照 */
  bundlePresets: boolean;
  /** 整包时一并打包日志 */
  bundleLogs: boolean;
  /** 用口令加密导出内容；不传表示保持明文（历史行为） */
  password?: string | undefined;
  now?: number;
}

export interface ExportOutcome {
  ok: boolean;
  cancelled: boolean;
  path: string | null;
  error: string | null;
  /** 失败原因是数据库损坏：界面换文案并引导到恢复对话框，不再展示 sqlx 原文 */
  corrupt: boolean;
  /** Base64 格式给界面文本框用的内容 */
  text: string | null;
  /** 实际写出或生成的字节数 */
  bytes: number;
  name: string;
  /** 模块与行数统计，用于界面提示与日志 */
  modules: readonly BackupModule[];
  rows: number;
}

/** 加密文本导出不再伪装成 .json：内容已是信封文本，扩展名跟内容一致。 */
export function exportFileName(format: ExportFormat, now = Date.now(), encrypted = false): string {
  const day = dayStampUtc(now);
  if (format === 'base64') return `DawnTick-backup-${day}.base64.txt`;
  if (format === 'zip') return `DawnTick-backup-${day}.zip`;
  return encrypted ? `DawnTick-backup-${day}.enc.txt` : `DawnTick-backup-${day}.json`;
}

function countRows(payload: BackupPayload): number {
  return Object.values(payload.stores).reduce(
    (total, rows) => total + (Array.isArray(rows) ? rows.length : 0),
    0,
  );
}

/** 导出内容需要加密时套信封；不传口令保持明文。 */
async function sealText(text: string, password: string | undefined): Promise<string> {
  return password === undefined ? text : encryptBackup(text, password);
}

async function sealBytes(bytes: Uint8Array, password: string | undefined): Promise<Uint8Array> {
  return password === undefined ? bytes : encryptBackupBytes(bytes, password);
}

/** 导出：按格式写出文件，或在 Base64 格式下只生成文本交给界面。 */
export async function exportConfig(storage: Storage, request: ExportRequest): Promise<ExportOutcome> {
  const now = request.now ?? Date.now();
  const password = request.password;
  const encrypted = password !== undefined;
  const name = exportFileName(request.format, now, encrypted);
  const base: ExportOutcome = {
    ok: false,
    cancelled: false,
    path: null,
    error: null,
    corrupt: false,
    text: null,
    bytes: 0,
    name,
    modules: request.modules,
    rows: 0,
  };
  if (request.modules.length === 0) {
    return { ...base, error: appBackupCopy.export.noModule };
  }
  try {
    const payload = await exportBackup(storage, { modules: request.modules, now });
    const json = JSON.stringify(payload, null, 2);
    const rows = countRows(payload);

    if (request.format === 'base64') {
      const plain = toBase64Utf8(json);
      const text = await sealText(plain, password);
      logInfo('backup', 'Base64 备份文本已生成', {
        encrypted,
        modules: [...request.modules],
        rows,
      });
      return { ...base, ok: true, text, bytes: new TextEncoder().encode(text).length, rows };
    }

    if (request.format === 'zip') {
      const presets = request.bundlePresets ? await readPresetExtras(storage) : undefined;
      const logs = request.bundleLogs ? logsText() : undefined;
      const entries = buildPackageEntries({ backupJson: json, presets, logs });
      const plain = buildPackageBytes({ backupJson: json, presets, logs, now });
      const bytes = await sealBytes(plain, password);
      const saved = await saveBinaryFile(name, bytes, { extension: 'zip', filterName: appBackupCopy.export.zipFilter });
      const outcome = {
        ...base,
        ok: saved.ok,
        cancelled: saved.cancelled,
        path: saved.path,
        error: saved.error,
        bytes: bytes.length,
        rows,
      };
      if (outcome.ok) {
        logInfo('backup', '整包已导出', {
          encrypted,
          modules: [...request.modules],
          rows,
          entries: entries.map((entry) => entry.name),
        });
      } else if (!outcome.cancelled) {
        logError('backup', '整包导出失败', { encrypted, error: outcome.error });
      }
      return outcome;
    }

    const text = await sealText(json, password);
    const saved = await saveTextFile(
      name,
      text,
      encrypted
        ? { extension: 'txt', filterName: appBackupCopy.export.encryptedTextFilter }
        : { extension: 'json', filterName: appBackupCopy.export.jsonFilter },
    );
    const outcome = {
      ...base,
      ok: saved.ok,
      cancelled: saved.cancelled,
      path: saved.path,
      error: saved.error,
      bytes: new TextEncoder().encode(text).length,
      rows,
    };
    if (outcome.ok) {
      logInfo('backup', '备份已导出', {
        encrypted,
        modules: [...request.modules],
        rows,
      });
    } else if (!outcome.cancelled) {
      logError('backup', '备份导出失败', { encrypted, error: outcome.error });
    }
    return outcome;
  } catch (cause: unknown) {
    const error = errorMessage(cause);
    // 损坏：日志保留原始 sqlx 文案，用户可见文案换成恢复引导（对话框由守卫统一弹出）
    if (reportCorrupt(cause, 'backup')) {
      logError('backup', '备份导出失败', {
        encrypted,
        format: request.format,
        error,
        corrupt: true,
      });
      return { ...base, error: EXPORT_CORRUPT_MESSAGE, corrupt: true };
    }
    logError('backup', '备份导出失败', {
      encrypted,
      format: request.format,
      error,
    });
    return { ...base, error };
  }
}

/** 解析粘贴或选入的明文文本：JSON 与 Base64 都接受；加密信封要走异步入口。 */
export function parseImportText(text: string): BackupPayload {
  const trimmed = text.trim();
  if (trimmed === '') throw new Error(appBackupCopy.import.empty);
  if (isEncryptedBackup(trimmed)) {
    throw new BackupCryptoError('password-required', appBackupCopy.import.passwordRequired);
  }
  if (trimmed.startsWith('{')) return parseBackup(trimmed);
  return parseBackup(fromBase64Utf8(trimmed));
}

export interface ImportFileResult {
  payload: BackupPayload | null;
  /** 整包里带的预设与日志；JSON / Base64 输入为 null */
  extras: PackageExtras | null;
  error: string | null;
  /** 内容是加密信封，需要口令；此时 payload、extras 为空 */
  locked: boolean;
}

function lockedResult(): ImportFileResult {
  // error 只给不走口令流程的入口兜底（例如引导页）；设置页看到 locked 会直接弹口令框
  return {
    payload: null,
    extras: null,
    error: appBackupCopy.import.passwordRequired,
    locked: true,
  };
}

function failedResult(error: string): ImportFileResult {
  return { payload: null, extras: null, error, locked: false };
}

/**
 * 读入备份文件：明文按 .zip / 文本分流，加密信封返回 `locked`，
 * 由界面收一次口令后再带 `password` 调用同一函数重试。
 */
export async function readImportFile(file: File, password?: string): Promise<ImportFileResult> {
  try {
    if (file.name.toLowerCase().endsWith('.zip')) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isEncryptedBackupBytes(bytes)) {
        if (password === undefined) {
          logDebug('backup', '整包已加密，等待口令', { name: file.name });
          return lockedResult();
        }
        const plain = await decryptBackupBytes(bytes, password);
        const { payload, extras } = await readPackageEntries(plain);
        logDebug('backup', '加密整包已读取', {
          name: file.name,
          presets: extras.presets.snapshot !== null || extras.presets.content !== null,
          logs: extras.logs !== null,
        });
        return { payload, extras, error: null, locked: false };
      }
      const { payload, extras } = await readPackageEntries(bytes);
      logDebug('backup', '整包已读取', {
        name: file.name,
        presets: extras.presets.snapshot !== null || extras.presets.content !== null,
        logs: extras.logs !== null,
      });
      return { payload, extras, error: null, locked: false };
    }
    const text = await file.text();
    if (isEncryptedBackup(text)) {
      if (password === undefined) {
        logDebug('backup', '备份文件已加密，等待口令', { name: file.name });
        return lockedResult();
      }
      const payload = parseImportText(await decryptBackup(text, password));
      logDebug('backup', '加密备份文件已解密', { name: file.name });
      return { payload, extras: null, error: null, locked: false };
    }
    return { payload: parseImportText(text), extras: null, error: null, locked: false };
  } catch (cause: unknown) {
    const error = errorMessage(cause);
    logWarn('backup', '备份文件读取失败', { name: file.name, error });
    return failedResult(error);
  }
}

/** 粘贴文本的导入入口：先识别加密信封，再解析 JSON / Base64。 */
export async function importPastedText(
  text: string,
  password?: string,
): Promise<ImportFileResult> {
  const trimmed = text.trim();
  if (trimmed === '') return failedResult(appBackupCopy.import.empty);
  if (!isEncryptedBackup(trimmed)) {
    try {
      return { payload: parseImportText(trimmed), extras: null, error: null, locked: false };
    } catch (cause: unknown) {
      return failedResult(errorMessage(cause));
    }
  }
  if (password === undefined) return lockedResult();
  try {
    // 解密出的内容可能是 JSON，也可能是 Base64（加密前是哪种就还是哪种）
    const payload = parseImportText(await decryptBackup(trimmed, password));
    logDebug('backup', '粘贴的备份文本已解密');
    return { payload, extras: null, error: null, locked: false };
  } catch (cause: unknown) {
    const error = errorMessage(cause);
    logWarn('backup', '备份文本解密失败', { error });
    return failedResult(error);
  }
}

/** 备份里有内容的模块，供导入界面默认勾选。 */
export function presentModules(payload: BackupPayload): BackupModule[] {
  const present = summarizeBackup(payload)
    .filter((item) => item.rows > 0)
    .map((item) => item.module);
  return present.length > 0 ? present : [...BACKUP_MODULES];
}

export interface ImportConfigResult extends ImportResult {
  /** 整包里带了预设且已写回 */
  presets: boolean;
  /** 整包里带了日志但未覆盖本机日志 */
  logsSkipped: boolean;
}

export async function importConfig(
  storage: Storage,
  payload: BackupPayload,
  options: {
    modules: readonly BackupModule[];
    mode: ImportMode;
    extras?: PackageExtras | null;
    activeSemester?: ActiveSemesterChoice;
  },
): Promise<ImportConfigResult> {
  // 清空后导入无法回退：先留一份当前状态，留不下来就不清空
  if (options.mode === 'clear') {
    await createSafetySnapshot(storage, (await readSettings(storage)).backupKeep);
  }
  const result = await applyBackupPackage(storage, payload, options);
  const presets = result.presets;
  const extras = options.extras ?? null;
  const logsSkipped = extras !== null && extras.logs !== null;
  logInfo('backup', '备份已导入', {
    mode: options.mode,
    modules: [...options.modules],
    imported: result.imported,
    skipped: result.skipped,
    removed: result.removed,
    presets,
    logsSkipped,
  });
  return { ...result, presets, logsSkipped };
}

export function importResultText(
  result: ImportResult & { presets?: boolean; logsSkipped?: boolean },
  mode: ImportMode,
): string {
  const head =
    mode === 'skip'
      ? appBackupCopy.import.mode.skip
      : mode === 'overwrite'
        ? appBackupCopy.import.mode.overwrite
        : mode === 'clear'
          ? appBackupCopy.import.mode.clear
          : appBackupCopy.import.mode.merge;
  return appBackupCopy.import.result(head, result, {
    presets: result.presets === true,
    logsSkipped: result.logsSkipped === true,
  });
}
