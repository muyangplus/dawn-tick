import { featureVisible } from '../channel.ts';
import { diagnosticsInfoCopy } from '../copy/diagnostics-info.ts';
import { snapshotsCopy } from '../copy/backup-snapshots.ts';
import { freeTimeCopy } from '../copy/free-time.ts';
import { systemCalendarCopy } from '../copy/system-calendar.ts';
import { calendarFeedsCopy } from '../copy/calendar-feeds.ts';
import { canServeMcp, supportsCalendarFeeds } from '../lib/capabilities.ts';
import { systemCalendarAvailable } from '../lib/system-calendar.ts';
import { maintenanceCopy } from '../copy/backup-maintenance.ts';
import { storageCopy } from '../copy/backup-storage.ts';
import { transferCopy } from '../copy/backup-transfer.ts';
import { mcpAccessCopy } from '../copy/mcp-access.ts';
import { mcpCopy } from '../copy/mcp.ts';
import { aboutCopy } from '../copy/settings-about.ts';
import { aiCopy } from '../copy/settings-ai.ts';
import { appearanceCopy } from '../copy/settings-appearance.ts';
import { globalShortcutsCopy } from '../copy/settings-global-shortcuts.ts';
import { settingsPageCopy } from '../copy/settings-page.ts';
import { quietHoursCopy } from '../copy/settings-quiet-hours.ts';
import { remindersCopy } from '../copy/settings-reminders.ts';
import { startupCopy } from '../copy/settings-startup.ts';
import { timeCopy } from '../copy/settings-time.ts';
import { timetableSettingsCopy } from '../copy/settings-timetable.ts';
import { widgetCopy } from '../copy/settings-widget.ts';
import { lanSyncPanelCopy } from '../copy/sync-lan-panel.ts';
import { webdavCopy } from '../copy/sync-webdav.ts';
import { classSessionCopy } from '../copy/class-session.ts';
import { courseManagerCopy } from '../copy/timetable-course-manager.ts';
import { backgroundCopy } from '../copy/timetable-background.ts';
import { overlayCopy } from '../copy/timetable-overlay.ts';
import { periodsCopy } from '../copy/timetable-periods.ts';
import { schoolCopy } from '../copy/timetable-school.ts';
import { updateSettingsCopy } from '../copy/update-settings.ts';
import type { SettingsGroupId } from './settings-groups.ts';
import { canServeLanSync } from '../lan-sync.ts';
import { canConfigureStorage } from '../storage-config.ts';
import {
  canUseGlobalShortcuts,
  canUseWidget,
  hasClassMode,
  hasMobileWidgets,
  isAutoStartSupported,
  canSetSystemAlarm,
  supportsNightlyPreview,
} from '../lib/capabilities.ts';

/** 要打开的一项设置：分组，以及分组内的名称（滚动定位用）。 */
export interface SettingTarget {
  group: string;
  setting?: string | undefined;
}

export interface SettingHit extends SettingTarget {
  label: string;
  /** 所在位置，如「设置 → 提醒设置」 */
  where: string;
}

interface GroupIndex {
  group: string;
  title: string;
  settings: readonly string[];
}

/** 全部可搜的名称：都取自文案模块，与界面上的字一致；当前平台没有的项不列。 */
function settingsIndex(): GroupIndex[] {
  const { groups } = settingsPageCopy;
  const page = (group: SettingsGroupId, settings: readonly string[]): GroupIndex => ({ group, title: groups[group], settings });
  return [
    page('semesters', [courseManagerCopy.importTitle, courseManagerCopy.title, freeTimeCopy.open]),
    page('reminders', [
      remindersCopy.permissionTitle,
      remindersCopy.classReminderLabel,
      remindersCopy.leadLabel,
      ...(hasClassMode() ? [classSessionCopy.muteLabel, classSessionCopy.progressLabel] : []),
      ...(supportsNightlyPreview() ? [remindersCopy.nightlySwitch] : []),
      ...(canSetSystemAlarm() ? [remindersCopy.alarmSwitch] : []),
      quietHoursCopy.label,
    ]),
    page('appearance', [
      appearanceCopy.themePresetLabel,
      appearanceCopy.uiStyleLabel,
      appearanceCopy.themeModeLabel,
      appearanceCopy.fontSizeLabel,
      appearanceCopy.motionLabel,
      ...(isAutoStartSupported() ? [startupCopy.autoStartLabel, startupCopy.startHiddenLabel] : []),
      ...(canUseGlobalShortcuts() ? [globalShortcutsCopy.enableLabel] : []),
    ]),
    page('timetable', [
      timetableSettingsCopy.viewDaysLabel,
      timetableSettingsCopy.weekStartsTodayLabel,
      timetableSettingsCopy.hideWeekendsLabel,
      timetableSettingsCopy.showOtherWeeksLabel,
      timetableSettingsCopy.showCancelledLabel,
      overlayCopy.label,
      backgroundCopy.label,
    ]),
    page('slots', [periodsCopy.durationLabel, periodsCopy.breakLabel, periodsCopy.presetLabel, schoolCopy.cardTitle]),
    page('widget', [
      ...(hasMobileWidgets() ? [widgetCopy.mobileTitle, widgetCopy.styleLabel, widgetCopy.todoExamsLabel] : []),
      ...(canUseWidget() ? [widgetCopy.floatingTitle, widgetCopy.variantLabel] : []),
      widgetCopy.backgroundLabel,
      widgetCopy.tomorrowLabel,
      widgetCopy.semesterCountdownLabel,
      widgetCopy.holidayCountdownLabel,
    ]),
    page('time', [timeCopy.timeZoneLabel, timeCopy.autoTimeZone, timeCopy.todoSortLabel, timeCopy.autoReviewLabel, ...(systemCalendarAvailable() ? [systemCalendarCopy.label] : []), ...(supportsCalendarFeeds() ? [calendarFeedsCopy.label] : [])]),
    ...(featureVisible('ai')
      ? [
          page('ai', [
            aiCopy.providerLabel,
            aiCopy.baseUrlLabel,
            aiCopy.keyLabel,
            aiCopy.modelLabel,
            ...(featureVisible('mcp') ? [mcpCopy.title] : []),
            ...(featureVisible('mcpAccess') && canServeMcp() ? [mcpAccessCopy.title] : []),
          ]),
        ]
      : []),
    page('storage', [
      ...(canConfigureStorage() ? [storageCopy.customLabel, storageCopy.walLabel] : []),
      transferCopy.exportBackup,
      transferCopy.importBackup,
      transferCopy.exportIcs,
      transferCopy.exportSemesterImageButton,
      transferCopy.exportSemesterPdfButton,
    ]),
    page('backup', [snapshotsCopy.snapshotOnStart, snapshotsCopy.snapshotDaily, snapshotsCopy.keepLabel]),
    page('update', [updateSettingsCopy.checkButton, updateSettingsCopy.autoCheckLabel, updateSettingsCopy.releaseNotesLabel]),
    page('webdav', [webdavCopy.urlLabel, webdavCopy.syncOnStart, webdavCopy.syncDaily, webdavCopy.keepHistory]),
    page('lan', canServeLanSync() ? [lanSyncPanelCopy.discoverTitle, lanSyncPanelCopy.peerLabel] : []),
    page('maintenance', [diagnosticsInfoCopy.copyButton, maintenanceCopy.logTitle, maintenanceCopy.logLevel, maintenanceCopy.checkPreset]),
    page('about', [aboutCopy.helpTitle, aboutCopy.appTitle, aboutCopy.creditsTitle]),
  ];
}

/**
 * 按名称查找设置，不分大小写。
 * 分组标题对上时列出分组本身；名称对上的逐项列出，开头就对上的在前。
 */
export function searchSettings(query: string): SettingHit[] {
  const text = query.trim().toLowerCase();
  if (text === '') return [];
  const hits: SettingHit[] = [];
  for (const { group, title, settings } of settingsIndex()) {
    if (title.toLowerCase().includes(text)) hits.push({ group, label: title, where: settingsPageCopy.pageTitle });
    for (const setting of settings) {
      if (!setting.toLowerCase().includes(text)) continue;
      hits.push({ group, setting, label: setting, where: settingsPageCopy.search.where(settingsPageCopy.pageTitle, title) });
    }
  }
  const rank = (hit: SettingHit): number => (hit.label.toLowerCase().startsWith(text) ? 0 : 1);
  return hits.sort((left, right) => rank(left) - rank(right));
}
