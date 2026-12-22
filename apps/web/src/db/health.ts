import { detectPlatform, type Platform } from '../platform-detect.ts';
import { errorMessage } from '../lib/errors.ts';
import { appRecoveryCopy } from '../copy/app-recovery.ts';

/** SQLite 的损坏报错都带这些字样。 */
const CORRUPT_MARKERS = ['malformed', 'corrupt', 'not a database', 'unsupported file format'];

/** 主结果码：SQLITE_CORRUPT 与 SQLITE_NOTADB。 */
const CORRUPT_CODES = new Set([11, 26]);

/** 报错里的 `code: N` 可能是扩展码（如 267 = 11 | 1 << 8），低 8 位才是主结果码。 */
function hasCorruptCode(message: string): boolean {
  return [...message.matchAll(/\bcode:\s*(\d+)/g)].some((match) => CORRUPT_CODES.has(Number(match[1]) & 0xff));
}

/** 是否属于数据库损坏：界面据此换文案，并且不再回退到 IndexedDB。 */
export function isCorruptDatabase(cause: unknown): boolean {
  const message = errorMessage(cause);
  const lower = message.toLowerCase();
  return CORRUPT_MARKERS.some((marker) => lower.includes(marker)) || hasCorruptCode(lower);
}

/**
 * 是否属于「旧库缺 `_sqlx_migrations`」：桌面插件在 `load` 内先跑 Rust 迁移，
 * 旧库会从 001 重跑并在建 `users` 时撞上「表已存在」。
 * 判据取 sqlx 的迁移前缀 + SQLite 的 existing 报错 + users 表名，避免误伤其它迁移失败。
 */
export function isMissingSqlxMigrations(cause: unknown): boolean {
  const message = errorMessage(cause);
  const lower = message.toLowerCase();
  return (
    lower.includes('while executing migration') &&
    lower.includes('already exists') &&
    lower.includes('users')
  );
}

/** 损坏时的界面文案：事实 + 下一步。 */
export function corruptMessage(platform: Platform = detectPlatform()): string {
  return platform === 'tauri'
    ? appRecoveryCopy.corrupt.reasonDesktop
    : appRecoveryCopy.corrupt.reasonOther;
}
