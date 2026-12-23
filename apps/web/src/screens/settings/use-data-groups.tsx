import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Archive,
  Cloud,
  Database,
  Info,
  RefreshCw,
  Wifi,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { AppSettings, Storage } from '@dawn-tick/core';
import { CHANNEL, CHANNEL_LABEL, appVersion } from '../../channel.ts';
import { SettingsPane } from '../../components/settings-section.tsx';
import type { SettingsGroup } from '../../components/grouped-settings.tsx';
import { canConfigureStorage, readStorageInfo } from '../../storage-config.ts';
import { davConfigured } from '../../webdav.ts';
import type { ScannedPairRequest } from '../../lib/scan.ts';
import { AboutCard } from './about-card.tsx';
import { BackupCard } from './backup-card.tsx';
import { LanSyncBlock } from './lan-sync-block.tsx';
import { MaintenanceCard } from './maintenance-card.tsx';
import { StorageCard } from './storage-card.tsx';
import { ExportDialog, IcsExportDialog, ImportDialog } from './transfer-dialogs.tsx';
import { UpdateCard } from './update-card.tsx';
import { useSnapshots } from './use-snapshots.ts';
import { useUpdateCheck } from './use-update-check.ts';
import { WebdavBlock } from './webdav-block.tsx';
import {
  deviceGroupSummaries,
  type DeviceGroupSummaries,
  type StorageLocationKind,
} from '../devices-group-summaries.ts';
import { updateNoticeCopy } from '../../copy/update-notice.ts';
import { useUpdateBadge } from '../../lib/update-badge.ts';
import { settingsPageCopy } from '../../copy/settings-page.ts';

export interface DataGroupsInput {
  storage: Storage;
  settings: AppSettings;
  /** 浏览器持久化权限：已申请 / 已授权 / 未授权 */
  persistent: boolean | null;
  /** 存储类型的可读文案，如 IndexedDB / SQLite */
  storageKind: string;
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
  onChanged: () => void;
  /** 从库外写入设置后（如 WebDAV 只应用设置）重新读取设置并热加载 */
  onSettingsReplaced: () => Promise<void>;
  /** 通用扫一扫交来的配对请求：打开「局域网同步」后自动配对一次 */
  pendingPair?: ScannedPairRequest | null;
  onPendingPairHandled?: () => void;
  /** 从其他应用分享来的备份或课表分享文件 */
  incomingFile?: File | null;
  onIncomingFileHandled?: () => void;
}

/** 存储、同步、更新等分组的图标 */
const GROUP_ICONS = {
  storage: Database,
  backup: Archive,
  update: RefreshCw,
  webdav: Cloud,
  lan: Wifi,
  maintenance: Wrench,
  about: Info,
} satisfies Record<keyof DeviceGroupSummaries, LucideIcon>;

/**
 * 设置页里存储、备份、同步、更新、诊断与关于这几组的内容，以及它们共用的状态。
 *
 * 导出 / 导入 / ICS 对话框、版本检查、快照版本号与数据目录留在这里，切换分组时不丢；
 * `dialogs` 由设置页挂在分组导航之外，分组卸载后对话框仍在。
 */
export function useDataGroups({
  storage,
  settings,
  persistent,
  storageKind,
  onPatch,
  onChanged,
  onSettingsReplaced,
  pendingPair = null,
  onPendingPairHandled,
  incomingFile = null,
  onIncomingFileHandled,
}: DataGroupsInput): { groups: SettingsGroup[]; dialogs: ReactNode } {
  /** 版本检查由「更新」组使用，页面只持有同一份进行中状态 */
  const update = useUpdateCheck(settings);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [icsOpen, setIcsOpen] = useState(false);
  /** WebDAV 下载前会建快照：递增版本号让备份组重读列表 */
  const [snapshotsRevision, setSnapshotsRevision] = useState(0);
  const refreshSnapshots = useCallback(async (): Promise<void> => {
    setSnapshotsRevision((value) => value + 1);
  }, []);
  /** 清单摘要里的快照份数；分组内容里的备份卡另有自己的列表状态 */
  const snapshots = useSnapshots(storage, snapshotsRevision);
  /** 原生端数据目录类型；浏览器 / 安卓读不到时保持 null */
  const [storageLocation, setStorageLocation] = useState<StorageLocationKind>(null);

  useEffect(() => {
    if (!canConfigureStorage()) return;
    let cancelled = false;
    void (async () => {
      const info = await readStorageInfo();
      if (cancelled || info === null) return;
      setStorageLocation(info.customPath === '' ? 'default' : 'custom');
    })();
    return () => {
      cancelled = true;
    };
  }, [storage]);

  const summaries = deviceGroupSummaries({
    storageKind,
    storageLocation,
    persistent,
    snapshotCount: snapshots.snapshots.length,
    version: appVersion(),
    channelLabel: CHANNEL_LABEL[CHANNEL],
    webdavConfigured: davConfigured(settings),
    logLevel: settings.logLevel,
    logEnabled: settings.logEnabled,
  });

  const contents: Record<keyof DeviceGroupSummaries, ReactNode> = {
    storage: (
      <StorageCard
        storage={storage}
        settings={settings}
        persistent={persistent}
        storageKind={storageKind}
        onPatch={onPatch}
        onOpenExport={() => setExportOpen(true)}
        onOpenImport={() => setImportOpen(true)}
        onOpenIcs={() => setIcsOpen(true)}
      />
    ),

    backup: (
      <BackupCard
        storage={storage}
        settings={settings}
        onPatch={onPatch}
        onChanged={onChanged}
        snapshotsRevision={snapshotsRevision}
      />
    ),

    update: <UpdateCard storage={storage} settings={settings} onPatch={onPatch} update={update} />,

    webdav: (
      <WebdavBlock
        storage={storage}
        settings={settings}
        onPatch={onPatch}
        onChanged={onChanged}
        onSettingsReplaced={onSettingsReplaced}
        onSnapshotsChanged={refreshSnapshots}
      />
    ),

    lan: (
      <LanSyncBlock
        storage={storage}
        onSettingsReplaced={onSettingsReplaced}
        onChanged={onChanged}
        pendingPair={pendingPair}
        onPendingPairHandled={onPendingPairHandled}
      />
    ),

    maintenance: <MaintenanceCard storage={storage} settings={settings} onPatch={onPatch} />,

    about: <AboutCard storage={storage} settings={settings} />,
  };

  const pendingVersion = useUpdateBadge();
  const groups: SettingsGroup[] = (Object.keys(GROUP_ICONS) as Array<keyof DeviceGroupSummaries>).map((id) => ({
    id,
    title: settingsPageCopy.groups[id],
    icon: GROUP_ICONS[id],
    summary: summaries[id],
    badge: id === 'update' && pendingVersion !== null ? updateNoticeCopy.badge : undefined,
    content: <SettingsPane>{contents[id]}</SettingsPane>,
  }));

  const dialogs = (
    <>
      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} storage={storage} />
      <IcsExportDialog open={icsOpen} onOpenChange={setIcsOpen} storage={storage} />
      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        storage={storage}
        onChanged={onChanged}
        incoming={incomingFile}
        onIncomingHandled={onIncomingFileHandled}
      />
    </>
  );
  return { groups, dialogs };
}
