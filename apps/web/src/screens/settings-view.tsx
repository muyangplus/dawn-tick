import { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Bell,
  CalendarClock,
  CalendarDays,
  Clock,
  MonitorSmartphone,
  Palette,
  Sparkles,
} from 'lucide-react';
import type { AppSettings, SemesterRow, Storage, TimeSlotRow } from '@dawn-tick/core';
import { notifyNextStep } from '../notify-state.ts';
import type { ReminderView } from '../useReminders.ts';
import { Button } from '../components/ui/button.tsx';
import { Dialog, DialogContent } from '../components/ui/dialog.tsx';
import { SettingsPane } from '../components/settings-section.tsx';
import { GroupedSettings, type GroupOpenRequest, type SettingsGroup } from '../components/grouped-settings.tsx';
import { HelpNavItem } from '../components/help-nav-item.tsx';
import { PendingRestartBar } from '../components/pending-restart-bar.tsx';
import { ImportFlow } from './import-flow.tsx';
import type { ImportFileSeed } from './import/import-flow-model.ts';
import { useAiMissing } from '../lib/ai-setup.ts';
import { featureVisible } from '../channel.ts';
import { AiCard } from './settings/ai-card.tsx';
import { McpBlock } from './settings/mcp-block.tsx';
import { AppearanceCard } from './settings/appearance-card.tsx';
import { RemindersCard } from './settings/reminders-card.tsx';
import type { SettingTarget } from './settings-search.ts';
import { SemestersCard } from './settings/semesters-card.tsx';
import { SlotsCard } from './settings/slots-card.tsx';
import { TimeCard } from './settings/time-card.tsx';
import { TimetableCard } from './settings/timetable-card.tsx';
import { WidgetCard } from './settings/widget-card.tsx';
import { summarizeSettings } from './settings-group-summaries.ts';
import { useNotifyPermission } from './settings/use-notify-permission.ts';
import { settingsPageCopy } from '../copy/settings-page.ts';

export interface SettingsViewProps {
  storage: Storage;
  userId: string;
  settings: AppSettings;
  semesters: readonly SemesterRow[];
  activeSemesterId: string | null;
  activeStartDate: string;
  totalWeeks: number;
  slots: readonly TimeSlotRow[];
  reminders: ReminderView;
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
  onChanged: () => void;
  /** 课表空态点「导入课表」时递增，用于自动打开导入抽屉 */
  importSignal?: number;
  /** 打开导入抽屉时预填的课表原文（来自 AI 助手） */
  importText?: string | null;
  /** 打开导入抽屉时直接读取的文件（从其他应用分享来） */
  importFile?: ImportFileSeed | null;
  /** 打开请求已处理：上层清掉请求与预填原文，之后再开抽屉不再带上 */
  onImportHandled?: () => void;
  /** 帮助页「去设置」请求：切页后直接打开对应分组 */
  openGroupRequest?: GroupOpenRequest | null;
  /** 设置搜索选中一项：可能在另一页 */
  onOpenSetting: (target: SettingTarget) => void;
  /** 移动端从设置列表进入帮助页 */
  onOpenHelp?: () => void;
}

/**
 * 设置页：分组导航 + 下钻。
 *
 * 七组偏好各自在 `screens/settings/` 下独立成组件，页面只负责把「标题 / 摘要 / 图标 / 内容」
 * 交给 `GroupedSettings`：桌面左列常驻、右列只挂载当前分组；移动端先清单、点进子页再返回。
 * 摘要由纯函数 `summarizeSettings` 统一生成，避免在 JSX 里堆三元。
 * 通知权限状态仍由页面持有，顶部提示条与提醒分组看同一份。
 */
export function SettingsView({
  storage,
  userId,
  settings,
  semesters,
  activeSemesterId,
  activeStartDate,
  totalWeeks,
  slots,
  reminders,
  onPatch,
  onChanged,
  importSignal = 0,
  importText = null,
  importFile = null,
  onImportHandled,
  openGroupRequest = null,
  onOpenSetting,
  onOpenHelp,
}: SettingsViewProps) {
  /** 外部请求（课表空态、助手）打开的导入抽屉 */
  const [importDrawerOpen, setImportDrawerOpen] = useState(false);
  /** 这一次打开抽屉预填的原文：只在助手发起的那次打开时带上 */
  const [importDialogText, setImportDialogText] = useState<string | null>(null);
  const [importDialogFile, setImportDialogFile] = useState<ImportFileSeed | null>(null);
  /** 抽屉已打开时又来一次请求：换 key 重新开始，不沿用上一份的步骤 */
  const [importDialogRun, setImportDialogRun] = useState(0);

  useEffect(() => {
    if (importSignal <= 0) return;
    setImportDialogText(importText);
    setImportDialogFile(importFile);
    setImportDialogRun((value) => value + 1);
    setImportDrawerOpen(true);
    // 请求用过即清：从别的页面切回设置页时不再自动弹出导入抽屉
    onImportHandled?.();
    // 只响应打开请求；原文与回调随请求一起读
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importSignal]);

  /** 通知权限：顶部提示条与提醒分组共用同一份 */
  const notify = useNotifyPermission(storage, reminders.request);
  const aiMissing = useAiMissing(storage, settings);
  const summaries = summarizeSettings({ settings, semesters, activeSemesterId, slots, aiMissing });

  const groups: SettingsGroup[] = [
    {
      id: 'semesters',
      title: settingsPageCopy.groups.semesters,
      summary: summaries.semesters,
      icon: BadgeCheck,
      content: (
        <SettingsPane>
          <SemestersCard
            storage={storage}
            userId={userId}
            settings={settings}
            semesters={semesters}
            activeSemesterId={activeSemesterId}
            activeStartDate={activeStartDate}
            totalWeeks={totalWeeks}
            slots={slots}
            onChanged={onChanged}
          />
        </SettingsPane>
      ),
    },
    {
      id: 'reminders',
      title: settingsPageCopy.groups.reminders,
      summary: summaries.reminders,
      icon: Bell,
      content: (
        <SettingsPane>
          <RemindersCard settings={settings} onPatch={onPatch} reminders={reminders} notify={notify} />
        </SettingsPane>
      ),
    },
    {
      id: 'appearance',
      title: settingsPageCopy.groups.appearance,
      summary: summaries.appearance,
      icon: Palette,
      content: (
        <SettingsPane>
          <AppearanceCard settings={settings} onPatch={onPatch} />
        </SettingsPane>
      ),
    },
    {
      id: 'timetable',
      title: settingsPageCopy.groups.timetable,
      summary: summaries.timetable,
      icon: CalendarDays,
      content: (
        <SettingsPane>
          <TimetableCard
            settings={settings}
            onPatch={onPatch}
            storage={storage}
            semesters={semesters}
            activeSemesterId={activeSemesterId}
          />
        </SettingsPane>
      ),
    },
    {
      id: 'slots',
      title: settingsPageCopy.groups.slots,
      summary: summaries.slots,
      icon: CalendarClock,
      content: (
        <SettingsPane>
          <SlotsCard storage={storage} semesterId={activeSemesterId ?? ''} onChanged={onChanged} />
        </SettingsPane>
      ),
    },
    {
      id: 'widget',
      title: settingsPageCopy.groups.widget,
      summary: summaries.widget,
      icon: MonitorSmartphone,
      content: (
        <SettingsPane>
          <WidgetCard settings={settings} onPatch={onPatch} />
        </SettingsPane>
      ),
    },
    {
      id: 'time',
      title: settingsPageCopy.groups.time,
      summary: summaries.time,
      icon: Clock,
      content: (
        <SettingsPane>
          <TimeCard
            settings={settings}
            onPatch={onPatch}
            storage={storage}
            semesterId={activeSemesterId}
            onChanged={onChanged}
          />
        </SettingsPane>
      ),
    },
    ...(featureVisible('ai')
      ? [
          {
            id: 'ai',
            title: settingsPageCopy.groups.ai,
            summary: summaries.ai,
            icon: Sparkles,
            content: (
              <SettingsPane>
                <AiCard storage={storage} settings={settings} onPatch={onPatch} />
                {featureVisible('mcp') && <McpBlock storage={storage} />}
              </SettingsPane>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-3">
      {/* 待重启与通知权限异常都只在设置页顶部呈现一次，各分组不再重复 */}
      <PendingRestartBar />
      {notify.abnormal && (
        <div
          data-role="notify-banner"
          className="flex flex-wrap items-center gap-2 rounded-md border border-danger-strong/40 bg-danger-strong/10 px-3 py-2 text-xs text-danger-strong"
        >
          <span className="min-w-0 break-words">{settingsPageCopy.notifyBanner}</span>
          <Button
            size="sm"
            variant="secondary"
            aria-label={notifyNextStep(notify.view)}
            onClick={() => void notify.act(notify.view.action ?? 'request')}
          >
            {notifyNextStep(notify.view)}
          </Button>
        </div>
      )}
      <GroupedSettings
        memoryKey="settings"
        pageTitle={settingsPageCopy.pageTitle}
        ariaLabel={settingsPageCopy.groupsAriaLabel}
        groups={groups}
        openRequest={openGroupRequest}
        onOpenSetting={onOpenSetting}
        extraNav={onOpenHelp === undefined ? undefined : <HelpNavItem onOpenHelp={onOpenHelp} />}
      />

      <Dialog open={importDrawerOpen} onOpenChange={setImportDrawerOpen}>
        <DialogContent
          title={settingsPageCopy.importDialogTitle}
          description={settingsPageCopy.importDialogDescription}
        >
          <ImportFlow
            key={importDialogRun}
            storage={storage}
            semesterId={activeSemesterId ?? ''}
            initialText={importDialogText}
            initialFile={importDialogFile}
            onManual={() => setImportDrawerOpen(false)}
            onDone={onChanged}
            onClose={() => {
              setImportDrawerOpen(false);
              onChanged();
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
