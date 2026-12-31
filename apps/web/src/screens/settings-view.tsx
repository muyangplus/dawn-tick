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
import { SettingsPane } from '../components/settings-section.tsx';
import { GroupedSettings, type GroupOpenRequest, type SettingsGroup } from '../components/grouped-settings.tsx';
import { HelpNavItem } from '../components/help-nav-item.tsx';
import { PendingRestartBar } from '../components/pending-restart-bar.tsx';
import { useAiMissing } from '../lib/ai-setup.ts';
import { featureVisible } from '../channel.ts';
import { canServeMcp } from '../lib/capabilities.ts';
import { AiCard } from './settings/ai-card.tsx';
import { McpAccessBlock } from './settings/mcp-access-block.tsx';
import { McpBlock } from './settings/mcp-block.tsx';
import { AppearanceCard } from './settings/appearance-card.tsx';
import { RemindersCard } from './settings/reminders-card.tsx';
import type { SettingTarget } from './settings-search.ts';
import { SETTINGS_SECTIONS, type SettingsGroupId } from './settings-groups.ts';
import { useDataGroups, type DataGroupsInput } from './settings/use-data-groups.tsx';
import { SemestersCard } from './settings/semesters-card.tsx';
import { SlotsCard } from './settings/slots-card.tsx';
import { TimeCard } from './settings/time-card.tsx';
import { TimetableCard } from './settings/timetable-card.tsx';
import { WidgetCard } from './settings/widget-card.tsx';
import { summarizeSettings } from './settings-group-summaries.ts';
import { useNotifyPermission } from './settings/use-notify-permission.ts';
import { settingsPageCopy } from '../copy/settings-page.ts';

export interface SettingsViewProps extends Omit<DataGroupsInput, 'storage' | 'settings' | 'onPatch' | 'onChanged'> {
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
  /** 帮助页「去设置」等请求：打开对应分组 */
  openGroupRequest?: GroupOpenRequest | null;
  /** 设置搜索选中一项 */
  onOpenSetting: (target: SettingTarget) => void;
  /** 移动端从设置列表进入帮助页 */
  onOpenHelp?: () => void;
}

/**
 * 设置页：分组导航 + 下钻。
 *
 * 各组在 `screens/settings/` 下独立成组件，存储与同步类的组由 `useDataGroups` 提供，页面只负责把「标题 / 摘要 / 图标 / 内容」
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
  openGroupRequest = null,
  onOpenSetting,
  onOpenHelp,
  ...dataInput
}: SettingsViewProps) {
  /** 通知权限：顶部提示条与提醒分组共用同一份 */
  const notify = useNotifyPermission(storage, reminders.request);
  const aiMissing = useAiMissing(storage, settings);
  const summaries = summarizeSettings({ settings, semesters, activeSemesterId, slots, aiMissing });

  const data = useDataGroups({ storage, settings, onPatch, onChanged, ...dataInput });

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
                {featureVisible('mcpAccess') && canServeMcp() && <McpAccessBlock />}
              </SettingsPane>
            ),
          },
        ]
      : []),
    ...data.groups,
  ];
  const sections = SETTINGS_SECTIONS.map((section) => ({
    id: section.id,
    title: section.title,
    groups: section.groups.flatMap((id: SettingsGroupId) => groups.filter((group) => group.id === id)),
  }));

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
        sections={sections}
        openRequest={openGroupRequest}
        onOpenSetting={onOpenSetting}
        extraNav={onOpenHelp === undefined ? undefined : <HelpNavItem onOpenHelp={onOpenHelp} />}
      />

      {data.dialogs}
    </div>
  );
}
