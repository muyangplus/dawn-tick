import { SCHEMA_VERSION_KEY, type AppSettings, type Storage } from '@dawn-tick/core';
import { CHANNEL, CHANNEL_LABEL, appVersion } from '../channel.ts';
import { diagnosticsInfoCopy as copy } from '../copy/diagnostics-info.ts';
import { appShellCopy } from '../copy/app-shell.ts';
import { appearanceCopy } from '../copy/settings-appearance.ts';
import { detectPlatform } from '../platform-detect.ts';
import { resolvePresetSource } from '../preset-update.ts';
import { formatLogTimestamp, logEntries, logWarn, type LogEntry } from '../log.ts';
import { errorMessage } from './errors.ts';
import { textForLog } from './log-redact.ts';

/** 最近的错误与警告最多带几条。 */
export const RECENT_PROBLEM_LIMIT = 10;

/**
 * 日志条目转一行：只取消息与失败原因，其余 detail 不带。
 * 这段文本会贴到公开的 issue，链接与用户目录都要脱敏。
 */
export function problemLine(entry: LogEntry): string {
  const reason = entry.detail?.['message'] ?? entry.detail?.['error'];
  const tail = typeof reason === 'string' && reason !== '' ? `（${reason}）` : '';
  return `${formatLogTimestamp(entry.at)} [${entry.level}] ${entry.scope}: ${textForLog(`${entry.message}${tail}`)}`.replace(/\s*\n\s*/g, ' ');
}

export function recentProblems(entries: readonly LogEntry[]): string[] {
  return entries
    .filter((entry) => entry.level === 'error' || entry.level === 'warn')
    .slice(-RECENT_PROBLEM_LIMIT)
    .map(problemLine);
}

async function readOr(what: string, read: () => Promise<string | undefined>): Promise<string> {
  try {
    return (await read()) ?? copy.unknown;
  } catch (cause: unknown) {
    logWarn('log', '诊断信息读取失败', { what, message: errorMessage(cause) });
    return copy.unknown;
  }
}

/** 收集诊断信息：某一项读不到时写「未知」，其余照常。 */
export async function collectDiagnosticsInfo(storage: Storage, settings: AppSettings): Promise<string> {
  const [schema, preset] = await Promise.all([
    readOr('schema', () => storage.readMeta(SCHEMA_VERSION_KEY)),
    readOr('preset', async () => (await resolvePresetSource(storage)).version),
  ]);
  const page = globalThis.window as Window | undefined;
  const resolved = globalThis.document?.documentElement.dataset['theme'] === 'dark' ? 'dark' : 'light';
  const facts: Array<[label: string, value: string]> = [
    [copy.version, copy.versionValue(appVersion(), CHANNEL_LABEL[CHANNEL])],
    [copy.platform, copy.platformName[detectPlatform()]],
    [copy.userAgent, globalThis.navigator?.userAgent ?? copy.unknown],
    [copy.language, globalThis.navigator?.language ?? copy.unknown],
    [copy.timeZone, copy.timeZoneValue(settings.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone)],
    [
      copy.screen,
      page === undefined ? copy.unknown : copy.screenValue(page.innerWidth, page.innerHeight, page.devicePixelRatio),
    ],
    [
      copy.theme,
      copy.themeValue(
        appearanceCopy.themePreset[settings.themePreset],
        appearanceCopy.themeMode[settings.theme],
        appearanceCopy.themeMode[resolved],
      ),
    ],
    [copy.storage, appShellCopy.storageKind[storage.kind]],
    // IndexedDB 不走 SQL 迁移，没有这个版本号
    ...(storage.kind === 'indexeddb' ? [] : [[copy.schema, schema] satisfies [string, string]]),
    [copy.preset, preset],
    [copy.downloadSource, settings.downloadSource],
    [copy.log, copy.logValue(settings.logEnabled, settings.logLevel)],
    [copy.generatedAt, formatLogTimestamp(Date.now())],
  ];
  const problems = recentProblems(logEntries());
  return [
    copy.heading,
    ...facts.map(([label, value]) => copy.line(label, value)),
    '',
    copy.line(copy.recent, problems.length === 0 ? copy.noRecent : ''),
    ...problems,
  ].join('\n');
}
