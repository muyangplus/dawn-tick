// 冒烟的用例表。每个用例在独立的进程里运行，互不共用存储、界面与模块状态，顺序不影响结果。
import type { SmokeResult } from './kit.tsx';
import { installPlatformStubs } from './session.tsx';
import { runReminderActionsCases } from './reminder-actions.tsx';
import { runFirstRunCases } from './first-run.tsx';
import { runTimetableWindowCases } from './timetable-window.tsx';
import { runTimetableSelectCases } from './timetable-select.tsx';
import { runScheduleTimelineCases } from './schedule-timeline.tsx';
import { runSettingsHelpCases } from './settings-help.tsx';
import { runPresetUpdateCases } from './preset-update.tsx';
import { runSearchCases } from './search.tsx';
import { runImportWizardCases } from './import-wizard.tsx';
import { runSemesterSettingsCases } from './semester-settings.tsx';
import { runUpdateSourceCases } from './update-source.tsx';
import { runSettingsDisplayCases } from './settings-display.tsx';
import { runUpdatePromptCases } from './update-prompt.tsx';
import { runSettingsMiscCases } from './settings-misc.tsx';
import { runLanSyncCases } from './lan-sync.tsx';
import { runBackupTransferCases } from './backup-transfer.tsx';
import { runPeriodSettingsCases } from './period-settings.tsx';
import { runOnboardingCases } from './onboarding.tsx';
import { runMiniWindowCases } from './mini-window.tsx';
import { runImportDialogCases } from './import-dialog.tsx';
import { runStorageRecoveryCases } from './storage-recovery.tsx';
import { runDesktopLayoutCases } from './desktop-layout.tsx';
import { runHelpCases } from './help.tsx';
import { runBackNavigationCases } from './back-navigation.tsx';
import { runAssistantPanelCases } from './assistant-panel.tsx';
import { runAiTimeoutCases } from './ai-timeout.tsx';
import { runReminderSettingsCases } from './reminder-cases.tsx';
import { runRegressions } from './regressions.tsx';
import { runCourseEventCases } from './course-events.tsx';
import { runWeeklyHomeworkCases } from './weekly-homework.tsx';
import { runTimelineBatchCases } from './timeline-batch.tsx';
import { runDailyRepeatCases } from './daily-repeat.tsx';
import { runAiSettingsCases } from './ai-settings.tsx';
import { runAssistantCases } from './assistant.tsx';
import { runFreeTimeCases } from './free-time.tsx';
import { runMonthCalendarCases } from './month-calendar.tsx';
import { runNextSemesterCases } from './next-semester.tsx';
import { runTimetableOverlayCases } from './timetable-overlay.tsx';
import { runTimetableBackgroundCases } from './timetable-background.tsx';
import { runShareTargetCases } from './share-target.tsx';
import { runImportAdaptCases } from './import-adapt.tsx';
import { runAiEventImageCases } from './ai-event-image.tsx';
import { runQuickAddCases } from './quick-add.tsx';
import { runExamImportCases } from './exam-import.tsx';
import { runSystemCalendarCases } from './system-calendar.tsx';
import { runNavigationCases } from './navigation.tsx';
import { runCalendarFeedCases } from './calendar-feeds.tsx';
import { runMcpAccessCases } from './mcp-access.tsx';
import { runUiStyleCases } from './ui-style.tsx';
import { runAutoReviewCases } from './auto-review.tsx';
import { runWeekViewCases } from './week-view.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

/** 键是命令行里指定用例时用的名字，与文件名一致。 */
const CASES: Record<string, (check: Check) => Promise<void>> = {
  'reminder-actions': runReminderActionsCases,
  'first-run': runFirstRunCases,
  'timetable-window': runTimetableWindowCases,
  'timetable-select': runTimetableSelectCases,
  'schedule-timeline': runScheduleTimelineCases,
  'settings-help': runSettingsHelpCases,
  'preset-update': runPresetUpdateCases,
  'search': runSearchCases,
  'import-wizard': runImportWizardCases,
  'semester-settings': runSemesterSettingsCases,
  'update-source': runUpdateSourceCases,
  'settings-display': runSettingsDisplayCases,
  'update-prompt': runUpdatePromptCases,
  'settings-misc': runSettingsMiscCases,
  'lan-sync': runLanSyncCases,
  'backup-transfer': runBackupTransferCases,
  'period-settings': runPeriodSettingsCases,
  'onboarding': runOnboardingCases,
  'mini-window': runMiniWindowCases,
  'import-dialog': runImportDialogCases,
  'storage-recovery': runStorageRecoveryCases,
  'desktop-layout': runDesktopLayoutCases,
  'help': runHelpCases,
  'back-navigation': runBackNavigationCases,
  'assistant-panel': runAssistantPanelCases,
  'ai-timeout': runAiTimeoutCases,
  'reminder-cases': runReminderSettingsCases,
  'regressions': runRegressions,
  'course-events': runCourseEventCases,
  'weekly-homework': runWeeklyHomeworkCases,
  'timeline-batch': runTimelineBatchCases,
  'daily-repeat': runDailyRepeatCases,
  'ai-settings': runAiSettingsCases,
  'assistant': runAssistantCases,
  'free-time': runFreeTimeCases,
  'month-calendar': runMonthCalendarCases,
  'next-semester': runNextSemesterCases,
  'timetable-overlay': runTimetableOverlayCases,
  'timetable-background': runTimetableBackgroundCases,
  'share-target': runShareTargetCases,
  'import-adapt': runImportAdaptCases,
  'ai-event-image': runAiEventImageCases,
  'quick-add': runQuickAddCases,
  'exam-import': runExamImportCases,
  'system-calendar': runSystemCalendarCases,
  'navigation': runNavigationCases,
  'calendar-feeds': runCalendarFeedCases,
  'mcp-access': runMcpAccessCases,
  'ui-style': runUiStyleCases,
  'auto-review': runAutoReviewCases,
  'week-view': runWeekViewCases,
};

export const SMOKE_CASES = Object.keys(CASES);

/** results 由调用方传入：中途抛错时已收集的断言不丢失。 */
export async function runSmokeCase(name: string, results: SmokeResult[]): Promise<void> {
  const run = CASES[name];
  if (run === undefined) throw new Error(`没有这个用例：${name}`);
  installPlatformStubs();
  await run((title, ok, detail = '') => {
    results.push({ name: title, ok, detail });
  });
}
