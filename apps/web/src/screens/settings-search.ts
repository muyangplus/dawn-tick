import { featureVisible } from '../channel.ts';
import { diagnosticsInfoCopy } from '../copy/diagnostics-info.ts';
import { snapshotsCopy } from '../copy/backup-snapshots.ts';
import { freeTimeCopy } from '../copy/free-time.ts';
import { systemCalendarCopy } from '../copy/system-calendar.ts';
import { calendarFeedsCopy } from '../copy/calendar-feeds.ts';
import { supportsCalendarFeeds } from '../lib/capabilities.ts';
import { systemCalendarAvailable } from '../lib/system-calendar.ts';
import { maintenanceCopy } from '../copy/backup-maintenance.ts';
import { storageCopy } from '../copy/backup-storage.ts';
import { transferCopy } from '../copy/backup-transfer.ts';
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
import { devicesCopy } from '../copy/sync-devices.ts';
import { lanSyncPanelCopy } from '../copy/sync-lan-panel.ts';
import { webdavCopy } from '../copy/sync-webdav.ts';
import { classSessionCopy } from '../copy/class-session.ts';
import { courseManagerCopy } from '../copy/timetable-course-manager.ts';
import { backgroundCopy } from '../copy/timetable-background.ts';
import { overlayCopy } from '../copy/timetable-overlay.ts';
import { periodsCopy } from '../copy/timetable-periods.ts';
import { schoolCopy } from '../copy/timetable-school.ts';
import { updateSettingsCopy } from '../copy/update-settings.ts';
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

/** 要打开的一项设置：页面、分组，以及分组内的名称（滚动定位用）。 */
export interface SettingTarget {
  page: 'settings' | 'devices';
  group: string;
  setting?: string | undefined;
}

export interface SettingHit extends SettingTarget {
  label: string;
  /** 所在位置，如「设置 → 提醒设置」 */
  where: string;
}

interface GroupIndex {
  page: SettingTarget['page'];
  group: string;
  title: string;
  settings: readonly string[];
}

/** 全部可搜的名称：都取自文案模块，与界面上的字一致；当前平台没有的项不列。 */
function settingsIndex(): GroupIndex[] {
  const { groups } = settingsPageCopy;
  const page = (group: string, title: string, settings: readonly string[]): GroupIndex => ({ page: 'settings', group, title, settings });
  const device = (group: string, title: string, settings: readonly string[]): GroupIndex => ({ page: 'devices', group, title, settings });
  return [
    page('semesters', groups.semesters, [courseManagerCopy.importTitle, courseManagerCopy.title, freeTimeCopy.open]),
    page('reminders', groups.reminders, [
      remindersCopy.permissionTitle,
      remindersCopy.classReminderLabel,
      remindersCopy.leadLabel,
      ...(hasClassMode() ? [classSessionCopy.muteLabel, classSessionCopy.progressLabel] : []),
      ...(supportsNightlyPreview() ? [remindersCopy.nightlySwitch] : []),
      ...(canSetSystemAlarm() ? [remindersCopy.alarmSwitch] : []),
      quietHoursCopy.label,
    ]),
    page('appearance', groups.appearance, [
      appearanceCopy.themePresetLabel,
      appearanceCopy.uiStyleLabel,
      appearanceCopy.themeModeLabel,
      appearanceCopy.fontSizeLabel,
      appearanceCopy.motionLabel,
      ...(isAutoStartSupported() ? [startupCopy.autoStartLabel, startupCopy.startHiddenLabel] : []),
      ...(canUseGlobalShortcuts() ? [globalShortcutsCopy.enableLabel] : []),
    ]),
    page('timetable', groups.timetable, [
      timetableSettingsCopy.viewDaysLabel,
      timetableSettingsCopy.weekStartsTodayLabel,
      timetableSettingsCopy.hideWeekendsLabel,
      timetableSettingsCopy.showOtherWeeksLabel,
      timetableSettingsCopy.showCancelledLabel,
      overlayCopy.label,
      backgroundCopy.label,
    ]),
    page('slots', groups.slots, [periodsCopy.durationLabel, periodsCopy.breakLabel, periodsCopy.presetLabel, schoolCopy.cardTitle]),
    page('widget', groups.widget, [
      ...(hasMobileWidgets() ? [widgetCopy.mobileTitle] : []),
      ...(canUseWidget() ? [widgetCopy.floatingTitle, widgetCopy.variantLabel] : []),
      widgetCopy.backgroundLabel,
      widgetCopy.tomorrowLabel,
      widgetCopy.semesterCountdownLabel,
      widgetCopy.holidayCountdownLabel,
    ]),
    page('time', groups.time, [timeCopy.timeZoneLabel, timeCopy.autoTimeZone, timeCopy.todoSortLabel, ...(systemCalendarAvailable() ? [systemCalendarCopy.label] : []), ...(supportsCalendarFeeds() ? [calendarFeedsCopy.label] : [])]),
    ...(featureVisible('ai')
      ? [
          page('ai', groups.ai, [
            aiCopy.providerLabel,
            aiCopy.baseUrlLabel,
            aiCopy.keyLabel,
            aiCopy.modelLabel,
            ...(featureVisible('mcp') ? [mcpCopy.title] : []),
          ]),
        ]
      : []),
    device('storage', devicesCopy.groupStorage, [
      ...(canConfigureStorage() ? [storageCopy.customLabel, storageCopy.walLabel] : []),
      transferCopy.exportBackup,
      transferCopy.importBackup,
      transferCopy.exportIcs,
      transferCopy.exportSemesterImageButton,
      transferCopy.exportSemesterPdfButton,
    ]),
    device('backup', devicesCopy.groupBackup, [snapshotsCopy.snapshotOnStart, snapshotsCopy.snapshotDaily, snapshotsCopy.keepLabel]),
    device('update', devicesCopy.groupUpdate, [updateSettingsCopy.checkButton, updateSettingsCopy.autoCheckLabel, updateSettingsCopy.releaseNotesLabel]),
    device('webdav', devicesCopy.groupWebdav, [webdavCopy.urlLabel, webdavCopy.syncOnStart, webdavCopy.syncDaily, webdavCopy.keepHistory]),
    device('lan', devicesCopy.groupLan, [lanSyncPanelCopy.discoverTitle, lanSyncPanelCopy.peerLabel]),
    device('maintenance', devicesCopy.groupMaintenance, [diagnosticsInfoCopy.copyButton, maintenanceCopy.logTitle, maintenanceCopy.logLevel, maintenanceCopy.checkPreset]),
    device('about', devicesCopy.groupAbout, [aboutCopy.helpTitle, aboutCopy.appTitle, aboutCopy.creditsTitle]),
  ];
}

const PAGE_TITLE: Record<SettingTarget['page'], string> = {
  settings: settingsPageCopy.pageTitle,
  devices: devicesCopy.pageTitle,
};

/**
 * 按名称查找设置，不分大小写。
 * 分组标题对上时列出分组本身；名称对上的逐项列出，开头就对上的在前。
 */
export function searchSettings(query: string): SettingHit[] {
  const text = query.trim().toLowerCase();
  if (text === '') return [];
  const hits: SettingHit[] = [];
  for (const { page, group, title, settings } of settingsIndex()) {
    if (title.toLowerCase().includes(text)) hits.push({ page, group, label: title, where: PAGE_TITLE[page] });
    for (const setting of settings) {
      if (!setting.toLowerCase().includes(text)) continue;
      hits.push({ page, group, setting, label: setting, where: settingsPageCopy.search.where(PAGE_TITLE[page], title) });
    }
  }
  const rank = (hit: SettingHit): number => (hit.label.toLowerCase().startsWith(text) ? 0 : 1);
  return hits.sort((left, right) => rank(left) - rank(right));
}
