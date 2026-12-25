import { useState } from 'react';
import {
  CalendarDays,
  CircleHelp,
  ListChecks,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Keyboard,
  Sparkles,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { BadgeDot } from './ui/badge-dot.tsx';
import { cn } from '../lib/cn.ts';
import { isCollapsed, rememberCollapsed } from '../lib/collapse-store.ts';
import { pageShortcut } from '../lib/shortcuts.ts';
import { appShellCopy } from '../copy/app-shell.ts';
import { shortcutsCopy } from '../copy/shortcuts.ts';
import { Kbd } from './ui/kbd.tsx';

export type NavId = 'timetable' | 'schedule' | 'settings' | 'help';

export interface NavItem {
  id: NavId;
  label: string;
  icon: LucideIcon;
}

/**
 * 桌面侧栏：存储、同步、更新与关于都在「设置」里；
 * 移动端从设置列表进入帮助（底栏不占位）。
 */
export const DESKTOP_NAV: readonly NavItem[] = [
  { id: 'timetable', label: appShellCopy.nav.timetable, icon: CalendarDays },
  { id: 'schedule', label: appShellCopy.nav.schedule, icon: ListChecks },
  { id: 'settings', label: appShellCopy.nav.settings, icon: Settings },
  { id: 'help', label: appShellCopy.nav.help, icon: CircleHelp },
];

/** 需要圆点的入口 → 读屏文字 */
export type NavBadges = Partial<Record<NavId, string>>;

/** 移动端底栏只放三个主页面，帮助从设置列表或顶部「?」进入。 */
export const MOBILE_NAV: readonly NavItem[] = DESKTOP_NAV.filter((item) => item.id !== 'help');

export function AppSidebar({
  current,
  onSelect,
  appName,
  subtitle,
  onAssistant,
  assistantOpen = false,
  tight = false,
  onShortcuts,
  badges = {},
}: {
  current: NavId;
  onSelect: (id: NavId) => void;
  appName: string;
  subtitle: string;
  /** 打开或收起 AI 助手；null 表示当前渠道不提供 */
  onAssistant: (() => void) | null;
  assistantOpen?: boolean;
  /** 横向空间不够：临时按折叠显示，不改用户的选择 */
  tight?: boolean;
  onShortcuts: () => void;
  badges?: NavBadges;
}) {
  // 折叠状态按设备记在本地，不进数据库与同步
  const [folded, setFolded] = useState(() => isCollapsed('sidebar'));
  const collapsed = folded || tight;
  const toggle = (): void => {
    const next = !folded;
    setFolded(next);
    rememberCollapsed('sidebar', next);
  };
  return (
    <aside
      className={cn(
        'flex shrink-0 flex-col gap-4 dt-rail border-r border-line p-2 transition-[width] duration-150',
        collapsed ? 'w-16 items-center' : 'w-60 p-4',
      )}
      data-role="app-sidebar"
      data-collapsed={collapsed ? 'true' : 'false'}
    >
      <div className={cn('flex w-full items-center gap-2', collapsed && 'flex-col')}>
        {!collapsed && (
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-base font-semibold text-ink">{appName}</span>
            <span className="truncate text-xs text-muted">{subtitle}</span>
          </div>
        )}
        {!tight && (
          <button
            type="button"
            aria-label={collapsed ? appShellCopy.nav.expandSidebar : appShellCopy.nav.collapseSidebar}
            aria-expanded={!collapsed}
            onClick={toggle}
            className="dt-nav-item flex size-tap shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-muted"
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" aria-hidden />
            ) : (
              <PanelLeftClose className="size-4" aria-hidden />
            )}
          </button>
        )}
      </div>
      <nav className={cn('flex w-full flex-col gap-1', collapsed && 'items-center')} aria-label={appShellCopy.nav.mainAria}>
        {DESKTOP_NAV.map((item) => {
          const Icon = item.icon;
          const active = item.id === current;
          const badge = badges[item.id];
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active}
              aria-label={!collapsed ? undefined : badge === undefined ? item.label : appShellCopy.nav.withBadge(item.label, badge)}
              aria-keyshortcuts={pageShortcut(item.id)}
              onClick={() => onSelect(item.id)}
              className={cn(
                'dt-nav-item relative flex min-h-tap items-center gap-3 rounded-md px-3 text-sm',
                collapsed && 'w-11 justify-center px-0',
                active ? 'dt-selected' : 'text-ink hover:bg-surface-muted',
              )}
            >
              <Icon className="size-4" aria-hidden />
              {!collapsed && item.label}
              {badge !== undefined && <BadgeDot label={badge} className={collapsed ? 'absolute right-2 top-2' : 'ml-auto'} />}
            </button>
          );
        })}
        {onAssistant !== null && (
          <button
            type="button"
            data-role="open-assistant"
            aria-label={collapsed ? appShellCopy.nav.assistant : undefined}
            aria-expanded={assistantOpen}
            onClick={onAssistant}
            className={cn(
              'dt-nav-item flex min-h-tap items-center gap-3 rounded-md px-3 text-sm text-ink hover:bg-surface-muted',
              collapsed && 'w-11 justify-center px-0',
            )}
          >
            <Sparkles className="size-4" aria-hidden />
            {!collapsed && appShellCopy.nav.assistant}
          </button>
        )}
      </nav>
      {!collapsed && (
        <button
          type="button"
          data-role="open-shortcuts"
          aria-label={shortcutsCopy.openAria}
          aria-keyshortcuts="?"
          onClick={onShortcuts}
          className="dt-nav-item mt-auto flex min-h-tap items-center gap-2 rounded-md px-3 text-xs text-muted hover:bg-surface-muted"
        >
          <Keyboard className="size-4" aria-hidden />
          <span className="flex-1 text-left">{shortcutsCopy.title}</span>
          <Kbd>?</Kbd>
        </button>
      )}
    </aside>
  );
}

export function BottomNav({
  current,
  onSelect,
  badges = {},
}: {
  current: NavId;
  onSelect: (id: NavId) => void;
  badges?: NavBadges;
}) {
  const currentIndex = MOBILE_NAV.findIndex((item) => item.id === current);
  return (
    <nav
      className="fixed bottom-0 left-0 right-[var(--dt-dock)] z-30 flex h-[calc(var(--dt-bottom-nav)+env(safe-area-inset-bottom))] dt-rail dt-rail-floating border-t border-line pb-[env(safe-area-inset-bottom)]"
      aria-label={appShellCopy.nav.mainAria}
      data-role="bottom-nav"
    >
      {/* 各项等宽，按序号平移一格；帮助页不在底栏，指示条隐去 */}
      <span
        aria-hidden
        className={cn('dt-slider absolute left-0 top-0.5 flex justify-center', currentIndex === -1 && 'opacity-0')}
        style={{ width: `${100 / MOBILE_NAV.length}%`, transform: `translateX(${Math.max(0, currentIndex) * 100}%)` }}
      >
        <span className="h-[3px] w-7 rounded-full bg-primary-strong" />
      </span>
      {MOBILE_NAV.map((item) => {
        const Icon = item.icon;
        const active = item.id === current;
        const badge = badges[item.id];
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active}
            onClick={() => onSelect(item.id)}
            className={cn(
              'dt-nav-bottom flex min-h-tap flex-1 flex-col items-center justify-center gap-0.5 py-2 text-2xs',
              active ? 'font-semibold text-primary-strong' : 'text-muted',
            )}
          >
            <span className="relative">
              <Icon className="size-5" aria-hidden />
              {badge !== undefined && <BadgeDot label={badge} className="absolute -right-1.5 -top-0.5" />}
            </span>
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}
