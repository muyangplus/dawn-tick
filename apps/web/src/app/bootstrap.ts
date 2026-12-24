import {
  DEFAULT_SETTINGS,
  isValidTimeZone,
  readSettings,
  writeSettings,
  type AppSettings,
  type Storage,
} from '@dawn-tick/core';
import { openStorage } from '../db/platform.ts';
import { corruptMessage, isCorruptDatabase } from '../db/health.ts';
import { isFallbackStorage, readOnlyStorage } from '../db/fallback.ts';
import { fail, type Failure } from '../lib/fail.ts';
import { TIME_ZONE_ALIGNED_META_KEY } from '../lib/meta-keys.ts';
import {
  attachLogStorage,
  defaultLogLevel,
  describeError,
  loadLogs,
  logDebug,
  logError,
  logInfo,
  type LogScope,
  logWarn,
} from '../log.ts';
import { CHANNEL } from '../channel.ts';
import { applyCachedPreset } from '../preset-update.ts';
import { applyTheme } from '../theme.ts';
import { maybeAutoBackup, takeRecoveryNotice } from '../backup.ts';
import { maybeAutoSync } from '../webdav.ts';
import { textForLog } from '../lib/log-redact.ts';
import { appRecoveryCopy } from '../copy/app-recovery.ts';

/** 启动失败：区分损坏（走备份恢复）与其它（重试/日志），文案统一由 fail() 生成。 */
export interface BootFailure {
  kind: 'corrupt' | 'other';
  failure: Failure;
}

/** 启动阶段：只用于失败时定位是哪一步没有完成 */
interface BootStage {
  scope: LogScope;
  label: string;
}

/** 每天备份的检查间隔：够短能补上当天的份，又不至于频繁查目录 */
const DAILY_BACKUP_CHECK_MS = 10 * 60 * 1000;

export interface BootstrapHooks {
  /** 存储与设置就绪（主题已应用）：调用方在这里写 App 状态 */
  onReady: (ready: {
    storage: Storage;
    settings: AppSettings;
    /** 原生库打不开，改用浏览器存储：界面一律只读 */
    readOnly: boolean;
    resolvedMode: 'light' | 'dark';
  }) => void;
  /** 载入首屏数据 */
  loadData: (storage: Storage, settings: AppSettings) => Promise<void>;
  /** 启动阶段的提示（例如备份恢复完成） */
  onNotice?: (message: string) => void;
  /** 远端备份比本机新：交给界面弹窗，不静默覆盖 */
  onRemoteNewer?: (info: { name: string; detail: string | null }) => void;
  /** 持久化申请结果 */
  onPersistent?: (granted: boolean) => void;
  /** 组件已卸载：返回 true 时停止后续副作用 */
  isCancelled?: () => boolean;
}

export type BootstrapResult = { ok: true } | { ok: false; error: BootFailure };

/**
 * 一次性启动编排：打开存储 → 挂日志 → 套用预设 → 对齐时区与日志级别 →
 * 主题 → 恢复提示 → 自动备份/同步 → 载入首屏数据 → 申请持久化。
 *
 * 顺序即启动契约：后面每一步都依赖前面已就绪的状态；失败按阶段归一成错误页文案。
 */
export async function runBootstrap(hooks: BootstrapHooks): Promise<BootstrapResult> {
  let stage: BootStage = { scope: 'storage', label: appRecoveryCopy.stage.storage };
  try {
    const opened = await openStorage();
    /** 临时回退：原生库打不开，改用浏览器存储；按 Q5 只读，启动阶段也不写任何数据 */
    const readOnly = isFallbackStorage(opened);
    stage = { scope: 'app', label: appRecoveryCopy.stage.data };
    // 回退期间连日志也不写临时库：只留在内存与原生日志里
    attachLogStorage(readOnly ? readOnlyStorage(opened) : opened);
    await loadLogs();
    // 预设只在启动时套用一次：缓存版本高于内置且正文合法才切换，运行时不替换。
    if (readOnly) {
      logDebug('storage', '只读回退中，跳过启动预设写入', { kind: opened.kind });
    } else {
      try {
        const preset = await applyCachedPreset(opened);
        logDebug('preset', '启动预设已套用', {
          version: preset.version,
          source: preset.applied ? 'cached' : 'builtin',
          applied: preset.applied,
          ...(preset.reason === undefined ? {} : { reason: preset.reason }),
        });
      } catch (cause: unknown) {
        const message = describeError(cause);
        logWarn('preset', '缓存预设套用失败，改用内置预设', { message });
      }
    }
    // 首次启动按系统时区对齐一次；之后完全以用户选择为准（默认上海）
    const aligned = await opened.readMeta(TIME_ZONE_ALIGNED_META_KEY);
    let loaded = await readSettings(opened);
    if (!readOnly && (aligned === undefined || aligned === null || aligned === '')) {
      const systemZone =
        typeof Intl === 'object' && typeof Intl.DateTimeFormat === 'function'
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : '';
      if (systemZone.length > 0 && isValidTimeZone(systemZone) && systemZone !== loaded.timeZone) {
        loaded = await writeSettings(opened, { timeZone: systemZone });
        logInfo('settings', '首次启动已对齐系统时区', { from: DEFAULT_SETTINGS.timeZone, to: systemZone });
      }
      await opened.writeMeta(TIME_ZONE_ALIGNED_META_KEY, '1');
    }
    // 日志级别默认随渠道定：dev 最详细，其余 info（只写一次，之后跟随用户选择）
    const storedLogLevel = await opened.readMeta('log_level');
    if (!readOnly && (storedLogLevel === undefined || storedLogLevel === null || storedLogLevel === '')) {
      loaded = await writeSettings(opened, { logLevel: defaultLogLevel(CHANNEL) });
      logDebug('settings', '日志级别已初始化', { level: loaded.logLevel, channel: CHANNEL });
    }
    if (hooks.isCancelled?.() === true) return { ok: true };
    const resolvedMode = applyTheme(loaded.themePreset, loaded.theme, loaded.uiStyle);
    hooks.onReady({ storage: opened, settings: loaded, readOnly, resolvedMode });
    logInfo('app', '启动完成', {
      kind: opened.kind,
      fallback: readOnly,
      theme: loaded.themePreset,
      mode: loaded.theme,
    });
    const recovered = await takeRecoveryNotice();
    if (recovered !== null) hooks.onNotice?.(recovered);
    await hooks.loadData(opened, loaded);
    // 备份要整库读写，放到首屏之后；仍排在自动同步之前
    if (readOnly) {
      logDebug('storage', '只读回退中，跳过自动备份与自动同步', { kind: opened.kind });
    } else {
      const snapshot = await maybeAutoBackup(opened, loaded, { startup: true });
      if (snapshot !== null) {
        logDebug('backup', '启动自动备份完成', { name: snapshot.id, kind: snapshot.kind, bytes: snapshot.bytes });
      }
    }
    // WebDAV 走网络：放到首屏之后在后台跑，服务器慢或连不上都不挡住课表
    if (!readOnly) {
      void maybeAutoSync(opened, loaded, { startup: true })
        .then((sync) => {
          if (hooks.isCancelled?.() === true) return;
          if (sync.action === 'remote-newer') {
            hooks.onRemoteNewer?.({ name: sync.name, detail: sync.detail });
          } else if (sync.action === 'uploaded') {
            logInfo('sync', '启动自动同步已上传', { name: sync.name });
          } else if (sync.action === 'error') {
            logWarn('sync', '启动自动同步失败', { detail: textForLog(sync.detail ?? '') });
          }
        })
        .catch((cause: unknown) => logWarn('sync', '启动自动同步失败', { detail: textForLog(describeError(cause)) }));
    }
    const manager = globalThis.navigator?.storage;
    if (manager !== undefined && typeof manager.persist === 'function') {
      const granted = await manager.persist();
      hooks.onPersistent?.(granted);
      logDebug('storage', '持久化存储申请已返回', { granted });
    }
    return { ok: true };
  } catch (cause: unknown) {
    const message = describeError(cause);
    if (isCorruptDatabase(cause)) {
      logError('storage', '数据库损坏，数据未载入', { message });
      return {
        ok: false,
        error: {
          kind: 'corrupt',
          failure: fail(appRecoveryCopy.bootFailed.corrupt.what, corruptMessage(), appRecoveryCopy.bootFailed.corrupt.next),
        },
      };
    }
    logError(stage.scope, '启动阶段失败', { stage: stage.label, message });
    return {
      ok: false,
      error: {
        kind: 'other',
        failure: fail(
          appRecoveryCopy.bootFailed.other.what,
          appRecoveryCopy.bootFailed.other.reason(stage.label),
          appRecoveryCopy.bootFailed.other.next,
        ),
      },
    };
  }
}

export interface DailyMaintenance {
  /** 停止定时检查（组件卸载时调用） */
  stop: () => void;
}

/**
 * 每天一次自动备份与自动同步：应用一直开着时也要能补上当天那次。
 * 临时回退（只读）期间不启动。
 */
export function startDailyMaintenance(input: {
  storage: Storage;
  settings: AppSettings;
  onRemoteNewer: (info: { name: string; detail: string | null }) => void;
}): DailyMaintenance {
  const timer = globalThis.setInterval(() => {
    void maybeAutoBackup(input.storage, input.settings, { startup: false }).then((snapshot) => {
      if (snapshot !== null) {
        logDebug('backup', '每日自动备份完成', { name: snapshot.id, kind: snapshot.kind, bytes: snapshot.bytes });
      }
    }).catch((cause: unknown) => logWarn('backup', '每日自动备份失败', { message: describeError(cause) }));
    void maybeAutoSync(input.storage, input.settings, { startup: false }).then((outcome) => {
      if (outcome.action === 'remote-newer') {
        input.onRemoteNewer({ name: outcome.name, detail: outcome.detail });
      } else if (outcome.action === 'uploaded') {
        logInfo('sync', '每日自动同步已上传', { name: outcome.name });
      } else if (outcome.action === 'error') {
        logWarn('sync', '每日自动同步失败', { detail: textForLog(outcome.detail ?? '') });
      }
    }).catch((cause: unknown) => logWarn('sync', '每日自动同步失败', { detail: textForLog(describeError(cause)) }));
  }, DAILY_BACKUP_CHECK_MS);
  return {
    stop: () => globalThis.clearInterval(timer),
  };
}
