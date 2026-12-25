import { CalendarRange, ChevronLeft, ChevronRight, CircleHelp, Search, Sparkles } from 'lucide-react';
import { dayOfWeek, WEEKDAY_LABELS, type SemesterRow } from '@dawn-tick/core';
import { AddMenuButton, type AddActionHandlers } from './add-menu.tsx';
import { ScanEntryButton } from './scan/scan-entry-button.tsx';
import { Button } from './ui/button.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/controls.tsx';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx';
import { cn } from '../lib/cn.ts';
import { appShellCopy } from '../copy/app-shell.ts';

/** 周模式的翻页信息：第几周、本周是第几周、首/末周时翻不动。 */
export interface WeekNavProps {
  viewWeek: number;
  currentWeek: number;
  /** 第 1 周不能再往前、最后一周不能再往后（与日模式同一份边界判定） */
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

/** 日模式的翻页信息：查看的日期与能否前后翻。 */
export interface DayNavProps {
  date: string;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

export interface AppToolbarProps {
  semester: SemesterRow;
  semesters: readonly SemesterRow[];
  onSelectSemester: (id: string) => void;
  /** 学期菜单末尾的「管理学期与课程」 */
  onManageSemesters: () => void;
  mode: 'week' | 'today';
  onModeChange: (mode: 'week' | 'today') => void;
  week: WeekNavProps;
  day: DayNavProps;
  /** 回到今天：周模式回默认起点，日模式回今天 */
  onToday: () => void;
  onSearch: () => void;
  /** 打开帮助页：主界面顶部工具区常驻「?」入口 */
  onHelp: () => void;
  /** 统一「＋」菜单的四类动作：桌面端是主按钮 + 下拉 */
  addActions: AddActionHandlers;
  /** 通用扫一扫入口；null / 缺省表示当前平台不显示（仅 Android 原生） */
  onScan?: (() => void) | null;
  /** 手机上打开 AI 助手；桌面入口在侧栏。null 表示当前渠道不提供 */
  onAssistant?: (() => void) | null;
  assistantOpen?: boolean;
  compact: boolean;
}

/** 学期菜单里「管理学期与课程」一项的值，不与学期 id 冲突 */
const MANAGE_VALUE = '__manage__';

/** 日模式的日期文案：10/19 周一。 */
function dayLabel(date: string): string {
  const [, month, day] = date.split('-');
  return `${Number(month)}/${Number(day)} ${WEEKDAY_LABELS[dayOfWeek(date) - 1] ?? ''}`;
}

export function AppToolbar({
  semester,
  semesters,
  onSelectSemester,
  onManageSemesters,
  mode,
  onModeChange,
  week,
  day,
  onToday,
  onSearch,
  onHelp,
  addActions,
  onScan = null,
  onAssistant = null,
  assistantOpen = false,
  compact,
}: AppToolbarProps) {
  const actions = (
    <div className={cn('ml-auto flex items-center', compact ? 'tablet:order-last' : 'gap-2')}>
      {compact && onAssistant !== null && (
        <Button variant="ghost" size="icon" aria-label={appShellCopy.toolbar.assistantAria} aria-expanded={assistantOpen} data-role="open-assistant" onClick={onAssistant}>
          <Sparkles className="size-4" aria-hidden />
        </Button>
      )}
      {onScan !== null && <ScanEntryButton onScan={onScan} />}
      <Button variant="ghost" size="icon" aria-label={appShellCopy.toolbar.helpAria} data-role="open-help" onClick={onHelp}>
        <CircleHelp className="size-4" aria-hidden />
      </Button>
      <Button variant="ghost" size="icon" aria-label={appShellCopy.toolbar.searchAria} aria-keyshortcuts="/" onClick={onSearch}>
        <Search className="size-4" aria-hidden />
      </Button>
      {!compact && <AddMenuButton actions={addActions} />}
    </div>
  );
  return (
    <header className="dt-bar flex flex-wrap items-center gap-x-2 px-3 pt-2 tablet:px-4">
      <Select value={semester.id} onValueChange={(value) => (value === MANAGE_VALUE ? onManageSemesters() : onSelectSemester(value))}>
        <SelectTrigger aria-label={appShellCopy.toolbar.semesterAria} className={compact ? 'w-auto max-w-52 border-transparent bg-transparent px-1 text-base font-semibold' : 'w-44'}>
          <span className="truncate">{semester.name}</span>
        </SelectTrigger>
        <SelectContent>
          {semesters.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.name}
            </SelectItem>
          ))}
          <SelectItem value={MANAGE_VALUE}>{appShellCopy.toolbar.manageSemesters}</SelectItem>
        </SelectContent>
      </Select>

      {/* 手机分两行：学期与工具在上，翻页与周日切换在下 */}
      {compact && actions}
      <div className={cn('flex flex-wrap items-center gap-1', compact && 'w-full tablet:w-auto tablet:flex-1')}>
        {mode === 'week' ? (
          <div className="flex items-center gap-1" data-role="week-nav">
            <Button variant="ghost" size="icon" aria-label={appShellCopy.toolbar.prevWindowAria} disabled={!week.canPrev} onClick={week.onPrev}>
              <ChevronLeft className="size-4" aria-hidden />
            </Button>
            <span className="tabular min-w-16 text-center text-sm text-ink">
              {appShellCopy.toolbar.weekLabel(week.viewWeek)}
              {week.viewWeek === week.currentWeek && <span className="text-xs text-muted">{appShellCopy.toolbar.currentWeekSuffix}</span>}
            </span>
            <Button variant="ghost" size="icon" aria-label={appShellCopy.toolbar.nextWindowAria} disabled={!week.canNext} onClick={week.onNext}>
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-1" data-role="day-nav">
            <Button variant="ghost" size="icon" aria-label={appShellCopy.toolbar.prevDayAria} disabled={!day.canPrev} onClick={day.onPrev}>
              <ChevronLeft className="size-4" aria-hidden />
            </Button>
            <span className="tabular min-w-24 text-center text-sm text-ink" data-role="day-date">
              {dayLabel(day.date)}
            </span>
            <Button variant="ghost" size="icon" aria-label={appShellCopy.toolbar.nextDayAria} disabled={!day.canNext} onClick={day.onNext}>
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          </div>
        )}

        <Button variant="ghost" size={compact ? 'icon' : 'sm'} aria-label={appShellCopy.toolbar.todayAria} onClick={onToday}>
          <CalendarRange className="size-4" aria-hidden />
          {!compact && appShellCopy.toolbar.todayButton}
        </Button>

        <Tabs className={cn(compact && 'ml-auto')} value={mode} onValueChange={(value) => onModeChange(value as 'week' | 'today')}>
          <TabsList>
            <TabsTrigger value="week">{appShellCopy.toolbar.weekTab}</TabsTrigger>
            <TabsTrigger value="today">{appShellCopy.toolbar.dayTab}</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      {!compact && actions}
    </header>
  );
}
