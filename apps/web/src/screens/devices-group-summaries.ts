/**
 * 设置页里存储、同步、更新等分组的摘要行：纯函数，页面只把当前状态传进来。
 *
 * 分组导航里每行只有标题与一行摘要的空间，摘要要回答「现在是什么状态」，
 * 而不是重复标题；因此全部由状态拼出，便于单测，也让页面层不掺文案逻辑。
 */

import { devicesCopy } from '../copy/sync-devices.ts';

/** 原生数据目录：默认位置 / 自定义位置；null 表示当前端读不到（浏览器、安卓）。 */
export type StorageLocationKind = 'default' | 'custom' | null;

export interface DeviceGroupSummaryInput {
  /** 存储类型的可读文案，如 SQLite / 浏览器 IndexedDB */
  storageKind: string;
  /** 原生数据目录类型；null 表示当前端不提供 */
  storageLocation: StorageLocationKind;
  /** 浏览器持久化权限：已授权 / 未授权 / null 未申请或不支持 */
  persistent: boolean | null;
  /** 本机快照份数 */
  snapshotCount: number;
  version: string;
  /** 渠道文案：正式版 / 测试版 / 开发版 */
  channelLabel: string;
  /** WebDAV 地址是否已配置（与 davConfigured 同口径） */
  webdavConfigured: boolean;
  logLevel: string;
  logEnabled: boolean;
}

/** 七个分组各自的清单摘要，键与分组 id 一致。 */
export interface DeviceGroupSummaries {
  storage: string;
  backup: string;
  update: string;
  webdav: string;
  lan: string;
  maintenance: string;
  about: string;
}

/**
 * 存储摘要：原生端优先说数据目录（默认 / 自定义），浏览器端说持久化授权，
 * 两者都拿不到时只留存储类型，避免编造状态。
 */
function storageSummary(input: DeviceGroupSummaryInput): string {
  if (input.storageLocation !== null) {
    return devicesCopy.joined(
      input.storageKind,
      input.storageLocation === 'custom' ? devicesCopy.locationCustom : devicesCopy.locationDefault,
    );
  }
  if (input.persistent !== null) {
    return devicesCopy.joined(input.storageKind, input.persistent ? devicesCopy.persisted : devicesCopy.notPersisted);
  }
  return input.storageKind;
}

/**
 * 局域网配对的令牌只留在组件会话里（离开页面即失效），页面层拿不到「已配对」，
 * 所以这一行给稳定的能力说明，不假装状态。
 */
const LAN_SUMMARY = devicesCopy.lanSummary;

export function deviceGroupSummaries(input: DeviceGroupSummaryInput): DeviceGroupSummaries {
  return {
    storage: storageSummary(input),
    backup:
      input.snapshotCount === 0 ? devicesCopy.noSnapshots : devicesCopy.recentSnapshots(input.snapshotCount),
    update: `${input.version} · ${input.channelLabel}`,
    webdav: input.webdavConfigured ? devicesCopy.webdavConfigured : devicesCopy.webdavNotConfigured,
    lan: LAN_SUMMARY,
    maintenance: devicesCopy.logLevel(input.logLevel, input.logEnabled),
    about: `v${input.version}`,
  };
}
