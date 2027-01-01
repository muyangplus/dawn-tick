import { useEffect, useRef, useState } from 'react';
import type { Storage } from '@dawn-tick/core';
import { AddActionsProvider, AddFab } from './components/add-menu.tsx';
import { ScheduleFocusContext } from './components/schedule-focus.ts';
import { HelpLinkContext } from './components/help-link.tsx';
import { AdjustDialog } from './components/adjust-dialog.tsx';
import { AppToolbar } from './components/app-toolbar.tsx';
import { AppSidebar, BottomNav, type NavId } from './components/nav.tsx';
import { cn } from './lib/cn.ts';
import type { SettingTarget } from './screens/settings-search.ts';
import { openGroupOf, type GroupOpenRequest } from './components/grouped-settings.tsx';
import { installBackHandlers } from './lib/back-dispatch.ts';
import { useBackHandler, useRootBackHandler } from './lib/use-back.ts';
import { busySnapshot } from './lib/busy.ts';
import { canUseGlobalShortcuts } from './lib/capabilities.ts';
import { globalShortcutBindings } from './lib/global-shortcuts.ts';
import { matchShortcut } from './lib/shortcuts.ts';
import { LessonDetail } from './components/lesson-detail.tsx';
import { SearchDialog } from './components/search-dialog.tsx';
import { ShortcutsDialog } from './components/shortcuts-dialog.tsx';
import { ScanFlow } from './components/scan/scan-flow.tsx';
import { BusyOverlay } from './components/ui/busy-overlay.tsx';
import { AutoReviewBar } from './components/auto-review-bar.tsx';
import { MakeupPromptBar } from './components/makeup-prompt-bar.tsx';
import { NextSemesterBar } from './components/next-semester-bar.tsx';
import { PageSlide } from './components/page-slide.tsx';
import { PendingRestartBar } from './components/pending-restart-bar.tsx';
import { ExternalLinkConfirm } from './components/ui/external-link.tsx';
import { ConfirmDialogHost } from './components/ui/confirm-dialog.tsx';
import { DatabaseCorruptDialog } from './components/database-corrupt-dialog.tsx';
import { DiagnosticsLogDialog } from './components/diagnostics-log-dialog.tsx';
import { Sheet, type FormContainer } from './components/ui/sheet.tsx';
import { toast, Toaster } from './components/ui/toaster.tsx';
import { courseEventsOf } from './lib/course-events.ts';
import { clampDayDate, dayRangeOf, defaultDayDate, stepDay, stepWindow } from './lib/day-nav.ts';
import { isScanAvailable, type ScannedPairRequest } from './lib/scan.ts';
import { connectShareTarget, routeShare, type IncomingShare } from './lib/share-target.ts';
import { connectQuickActions, type QuickAction } from './lib/quick-actions.ts';
import { useBreakpoint, useMediaQuery } from './lib/use-media.ts';
import { useStableHandlers } from './lib/use-stable-handlers.ts';
import { CourseForm } from './screens/course-form.tsx';
import { LessonDetailOpener } from './screens/cards/schedule-cards.tsx';
import { ScheduleView } from './screens/schedule-view.tsx';
import { TodayView } from './screens/today-view.tsx';
import { TodoForm } from './screens/todo-form.tsx';
import { TimetablePage } from './screens/timetable/timetable-page.tsx';
import { WeekView } from './screens/week-view.tsx';
import { storageStatusLabel } from './storage-config.ts';
import { formatWindowRange } from './app/lesson-cell.ts';
import type { LessonCell } from './data.ts';
import { NoticeDialog, RemoteNewerDialog, UpdateDialog } from './components/app-dialogs.tsx';
import { ReleaseNotesDialog } from './components/update/release-notes-dialog.tsx';
import { ErrorScreen, LoadingScreen, StorageFallbackBanner, StorageFallbackFirstRun } from './components/app-screens.tsx';
import { AssistantPanel, HelpView, ImportDialog, Onboarding, SettingsView, preloadViews } from './app/lazy-views.tsx';
import { useAppSession } from './app/use-app-session.ts';
import { useCalendarFeeds } from './app/use-calendar-feeds.ts';
import { useAppEffects } from './app/use-app-effects.ts';
import { useAutoReview } from './app/use-auto-review.ts';
import { useClassSessions } from './app/use-class-sessions.ts';
import { useTrayTooltip } from './app/use-tray-tooltip.ts';
import { useWidgetTodos } from './app/use-widget-todos.ts';
import { hasClassMode } from './lib/capabilities.ts';
import { useUpdateBadge } from './lib/update-badge.ts';
import { fail } from './copy/common.ts';
import { shareTargetCopy } from './copy/share-target.ts';
import { updateNoticeCopy } from './copy/update-notice.ts';
import { useUpdateResume } from './app/use-auto-update.ts';
import { useTimetableActions } from './app/use-timetable-actions.ts';
import { useRecoveryActions } from './app/use-recovery.ts';
import './styles.css';
import { appShellCopy } from './copy/app-shell.ts';
import { transferCopy } from './copy/backup-transfer.ts';
import { courseManagerCopy } from './copy/timetable-course-manager.ts';
import type { AssistantNavTarget } from './assistant/host.ts';
import { featureVisible } from './channel.ts';
import { McpAccessDialog } from './components/mcp-access-dialog.tsx';
import { useMcpAccess } from './mcp-access/use-mcp-access.ts';

// 冒烟测试与外部入口沿用 App.tsx 的导出：加载页的阈值与组件仍是同一份实现
export { LOADING_SLOW_MS, LoadingScreen, ErrorScreen, StorageFallbackBanner } from './components/app-screens.tsx';

const USER_ID = 'u1';

const STORAGE_LABEL: Record<Storage['kind'], string> = appShellCopy.storageKind;

/**
 * 应用壳：只做壳——启动、路由、窗口与弹窗挂载。
 *
 * - 数据与导航状态在 `useAppSession`，视图动作在 `useTimetableActions`；
 * - 启动编排在 `app/bootstrap.ts`，只读弹窗在 `components/app-dialogs.tsx`；
 * - 出错时的恢复动作在 `useRecoveryActions`。
 */
export function App() {
  const session = useAppSession();
  const { storage, settings, data } = session;
  const [view, setView] = useState<NavId>('timetable');
  /** 帮助页「去设置」：切页后把目标分组交给设置页打开（nonce 保证重复点同一目标也生效） */
  const [groupJump, setGroupJump] = useState<GroupOpenRequest | null>(null);
  const groupJumpSeq = useRef(0);
  const openSetting = (target: SettingTarget): void => {
    groupJumpSeq.current += 1;
    setGroupJump({ id: target.group, nonce: groupJumpSeq.current, setting: target.setting });
    setView('settings');
  };
  /** 界面上的「查看帮助」：切到帮助页并展开对应条目（nonce 保证重复点同一条目也重新定位） */
  const [helpFocus, setHelpFocus] = useState<{ id: string; nonce: number } | null>(null);
  /** 帮助页从哪来：Esc / 返回键回到那一页（设置页还回到原来的分组） */
  const [helpReturn, setHelpReturn] = useState<{ page: NavId; group: string | null } | null>(null);
  const enterHelp = (): void => {
    if (view !== 'help') {
      setHelpReturn({ page: view, group: view === 'settings' ? openGroupOf(view) : null });
    }
    setView('help');
  };
  const openPage = useRef<(page: NavId) => void>(setView);
  openPage.current = (page) => (page === 'help' ? enterHelp() : setView(page));
  const openHelpEntry = (entryId: string): void => {
    actions.closeImport();
    groupJumpSeq.current += 1;
    setHelpFocus({ id: entryId, nonce: groupJumpSeq.current });
    enterHelp();
  };
  const actions = useTimetableActions({ session, onNavigate: setView });
  /** 助手的界面跳转：页面、设置/设备分组，或课表的某天 / 某一屏 */
  const navigateForAssistant = (target: AssistantNavTarget): void => {
    if (target.kind === 'page') {
      setView(target.page);
    } else if (target.kind === 'settings') {
      if (target.group === null) setView(target.kind);
      else openSetting({ group: target.group });
    } else {
      setView('timetable');
      if (target.mode === 'day') {
        session.setMode('today');
        session.setDayDate(target.date);
      } else {
        session.setMode('week');
        session.setWindowStart(target.date);
      }
    }
  };
  const effects = useAppEffects({ storage, screenStorage: session.uiStorage, settings, data });
  useClassSessions(data, settings, session.fallback);
  useTrayTooltip(data);
  useCalendarFeeds(session.fallback || session.corrupt ? null : session.storage, data?.timeZone ?? settings.timeZone, session.refresh);
  useWidgetTodos(session.storage, !session.fallback && !session.corrupt, session.refresh);
  const autoReview = useAutoReview({
    storage: session.fallback || session.corrupt ? null : session.storage,
    userId: USER_ID,
    mode: settings.autoReview,
    data,
    onChanged: session.refresh,
  });
  useMcpAccess({
    storage: session.fallback || session.corrupt || data === null ? null : session.storage,
    userId: USER_ID,
    settings,
    timeZone: data?.timeZone ?? settings.timeZone,
    onDataChanged: session.refresh,
  });
  useUpdateResume({ storage: session.uiStorage, view, onResume: setView });
  const navBadges = useUpdateBadge() === null ? {} : { settings: updateNoticeCopy.badge };
  const recovery = useRecoveryActions({ fallback: session.fallback });
  /** 恢复入口（错误页、首次回退页、回退警告条）的「打开日志」：直接看日志，不落文件 */
  const [logDialogOpen, setLogDialogOpen] = useState(false);
  const logDialog = <DiagnosticsLogDialog open={logDialogOpen} onClose={() => setLogDialogOpen(false)} />;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const breakpoint = useBreakpoint();
  const isDesktop = breakpoint === 'desktop';
  /** 通用扫一扫：打开相机、结果面板与「扫到配对信息后跳到局域网同步」的跨页状态 */
  const [scanOpen, setScanOpen] = useState(false);
  const [pendingPair, setPendingPair] = useState<ScannedPairRequest | null>(null);
  const pairRequestId = useRef(0);
  /** 高频短表单的容器：与底部导航同口径，非桌面（手机/平板）用底部 Sheet，桌面仍是居中 Dialog */
  const formContainer: FormContainer = isDesktop ? 'dialog' : 'sheet';
  /** 设置类页面没有要添加的内容，不显示「＋」 */
  const showFab = !isDesktop && view !== 'settings';
  /** ≥1440 才把课程详情并排成第三栏；1024–1439 用右侧覆盖层，避免把课表列宽压到不可读 */
  const wideEnoughForSidePanel = useMediaQuery('(min-width: 1440px)');
  /** AI 助手：≥900 停靠在右侧与页面并排，更窄时占满全屏 */
  const assistantDocks = useMediaQuery('(min-width: 900px)');
  const assistantDocked = assistantDocks && actions.assistantOpen;
  /** 助手停靠时右侧已被占用，课程详情改用覆盖层 */
  const detailDocked = isDesktop && wideEnoughForSidePanel && !assistantDocked;
  const toggleAssistant = featureVisible('ai') ? () => actions.setAssistantOpen(!actions.assistantOpen) : null;
  /** 课表页的日模式：←/→ 翻一天，顶部换日期翻页 */
  const dayMode = view === 'timetable' && session.mode === 'today';
  /** 上一屏是不是日程页：用于离开日程时把查看日期收回今天 */
  const leftSchedule = useRef(false);

  useEffect(() => {
    // 帮助页「去设置」只对这一次停留生效：离开那一页才清掉，目标页首次打开要先加载代码，不能提前清
    setGroupJump((current) => (view === 'settings' ? current : null));
    // 离开帮助页后清掉定位：再从导航进帮助页时不自动展开
    if (view !== 'help') {
      setHelpFocus(null);
      setHelpReturn(null);
    }
    // 切页时收起课程详情：桌面侧栏不跨页常驻
    actions.closeDetail();
    // 离开日程页回到今天：再进日程默认看今天（搜索命中是从别的页直接带着日期进来，不受影响）
    if (leftSchedule.current && view !== 'schedule') {
      actions.setScheduleDate(null);
      actions.setFocusEventId(null);
    }
    leftSchedule.current = view === 'schedule';
    // 只在切页时动：动作对象每次渲染都会重建，不能进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
        target !== null &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable === true)
      ) {
        return;
      }
      // 标签页、单选组等控件已经用掉的方向键不再当快捷键
      if (event.defaultPrevented) return;
      const action = matchShortcut(event);
      if (action === null || busySnapshot() !== null) return;
      // 弹窗打开时背景不动：/ 不叠第二层搜索、←/→ 与 T 不翻背景
      // Esc 归 `lib/back-dispatch.ts` 统一处理
      if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]') !== null) return;
      // ←/→ 与 T 只管课表：在其他页按下不能悄悄翻动它
      if (view !== 'timetable' && (action.kind === 'prev' || action.kind === 'next' || action.kind === 'today')) return;
      // 日模式 ←/→ 翻一天；周模式平移一屏（设置里的天数）。T 回到今天
      if (action.kind === 'prev') {
        if (dayMode) session.stepDayBy(-1);
        else session.shiftWindow(-settings.viewDays);
      } else if (action.kind === 'next') {
        if (dayMode) session.stepDayBy(1);
        else session.shiftWindow(settings.viewDays);
      } else if (action.kind === 'today') session.backToToday();
      else {
        event.preventDefault();
        if (action.kind === 'search') actions.setSearchOpen(true);
        else if (action.kind === 'shortcuts') setShortcutsOpen(true);
        else openPage.current(action.page);
      }
    };
    globalThis.addEventListener('keydown', onKeyDown);
    return () => globalThis.removeEventListener('keydown', onKeyDown);
  }, [
    settings.viewDays,
    view,
    dayMode,
    // 这些命令都是 useCallback 化的稳定引用：翻页能力变了才重装监听
    session.stepDayBy,
    session.shiftWindow,
    session.backToToday,
    actions.setSearchOpen,
  ]);

  useEffect(() => installBackHandlers(), []);

  /** 首屏出来后，空闲时取回其余界面的代码 */
  const ready = data !== null;
  useEffect(() => (ready ? preloadViews({ assistant: featureVisible('ai') }) : undefined), [ready]);
  /** 应用外的快捷入口：学期就绪后才接收，冷启动时点的入口由原生侧留着 */
  const runQuickAction = (action: QuickAction): void => {
    if (action === 'today') {
      setView('timetable');
      session.setMode('today');
      session.setDayDate(null);
    } else if (action === 'todo') {
      // 表单已打开时不重开，避免清掉正在填的内容
      if (!actions.todoFormOpen) actions.addActions.todo();
    } else if (isScanAvailable()) {
      setScanOpen(true);
    }
  };
  const quickActionRef = useRef(runQuickAction);
  quickActionRef.current = runQuickAction;
  const canRunQuickAction = data !== null && data.semester !== null;
  useEffect(
    () => (canRunQuickAction ? connectQuickActions((action) => quickActionRef.current(action)) : undefined),
    [canRunQuickAction],
  );
  /** 从其他应用分享来的内容：各入口自己有预览或确认，这里只负责送过去 */
  const [incomingBackup, setIncomingBackup] = useState<File | null>(null);
  const openShare = async (share: IncomingShare): Promise<void> => {
    if (!session.guardWrite(shareTargetCopy.what)) return;
    // 正在填的表单不能被顶掉
    if (actions.todoFormOpen || actions.courseFormOpen || actions.adjustOpen) {
      toast.error(shareTargetCopy.busy);
      return;
    }
    const route = await routeShare(share, { ai: featureVisible('ai') });
    switch (route.to) {
      case 'schedule-text':
        actions.openImportWithText(route.text);
        break;
      case 'schedule-file':
        actions.openImportWithFile({ source: 'file', file: route.file });
        break;
      case 'schedule-image':
        actions.openImportWithFile({ source: 'image', file: route.file });
        break;
      case 'backup':
        setIncomingBackup(route.file);
        openSetting({ group: 'storage' });
        break;
      case 'event':
        actions.openTodoWithText(route.text);
        break;
      case 'unsupported':
        toast.error(fail(shareTargetCopy.what, route.reason, shareTargetCopy.unsupportedNext));
        break;
    }
  };
  const openShareRef = useRef(openShare);
  openShareRef.current = openShare;
  useEffect(
    () =>
      canRunQuickAction
        ? connectShareTarget({
            onShare: (share) => void openShareRef.current(share),
            onError: (reason) => toast.error(fail(shareTargetCopy.what, reason, shareTargetCopy.retryNext)),
          })
        : undefined,
    [canRunQuickAction],
  );
  /** 助手面板第一次打开才挂载，之后常驻：关掉再开保留没发出的话 */
  const assistantUsed = useRef(false);
  if (actions.assistantOpen) assistantUsed.current = true;
  // 桌面侧栏里的课程详情：Esc 关掉；移动端详情在 Sheet 里，由弹窗自己关
  useBackHandler(actions.detail !== null, actions.closeDetail);
  // 最外一级：帮助页回来源，其他页回课表；在课表页时不登记，安卓退到后台
  useRootBackHandler(view !== 'timetable', () => {
    const back = view === 'help' ? helpReturn : null;
    if (back === null || back.page === 'help') {
      setView('timetable');
    } else if (back.group !== null && back.page === 'settings') {
      openSetting({ group: back.group });
    } else {
      setView(back.page);
    }
  });

  /** 翻页时先改窗口、数据随后才到：回调引用不变，周视图不必跟着空画一遍 */
  const weekHandlers = useStableHandlers({
    onImport: actions.openImport,
    onAddCourse: actions.addActions.course,
    onRestore: () => openSetting({ group: 'storage', setting: transferCopy.importBackup }),
    onSelectLesson: (cell: LessonCell) => void actions.openLesson(cell),
    onMoveLesson: (cell: LessonCell, date: string, period: number) => actions.openAdjustForDrop(cell, date, period),
    onQuickCreate: actions.openQuickCreate,
    onPrevWindow: () => session.shiftWindow(-settings.viewDays),
    onNextWindow: () => session.shiftWindow(settings.viewDays),
  });

  if (session.error !== null) {
    return (
      <>
        <ErrorScreen
          kind={session.error.kind}
          failure={session.error.failure}
          onRetry={session.retryBoot}
          onRestore={() => void recovery.restoreFromBackup()}
          onOpenBackupDir={() => void recovery.openBackupDirectory()}
          onOpenLogs={() => setLogDialogOpen(true)}
        />
        {logDialog}
        <Toaster mode={session.resolvedMode} />
        <DatabaseCorruptDialog />
      </>
    );
  }

  if (storage === null || data === null) {
    return (
      <>
        <LoadingScreen />
        <DatabaseCorruptDialog />
      </>
    );
  }

  /** 存储就绪后各屏共用：回退时是只读包装，写操作会统一被拒绝 */
  const screenStorage = session.uiStorage ?? storage;

  if (data.semester === null && session.fallback) {
    // 首次使用就回退：只读下建不了学期，引导页的按钮全会被拒，改给原因与出路
    return (
      <>
        <StorageFallbackFirstRun
          onRetry={() => void recovery.retryStorage()}
          onOpenLogs={() => setLogDialogOpen(true)}
        />
        {logDialog}
        <Toaster mode={session.resolvedMode} />
        <DatabaseCorruptDialog />
      </>
    );
  }

  if (data.semester === null) {
    return (
      <>
        <Onboarding
          storage={screenStorage}
          userId={USER_ID}
          timeZone={settings.timeZone}
          onDone={() => {
            void (async () => {
              await session.reload(storage, settings, null);
              setView('timetable');
            })();
          }}
        />
        <Toaster mode={session.resolvedMode} />
        {/* 外部链接确认弹窗在引导页也要挂上，否则「请求适配 / 提交学校信息」点了没反应 */}
        <ExternalLinkConfirm />
        <ConfirmDialogHost />
        <BusyOverlay />
        <DatabaseCorruptDialog />
      </>
    );
  }

  const semester = data.semester;
  /** 日模式显示的日期：默认今天（开「不显示周末」时顺延到下一个工作日），夹在学期内 */
  const dayRange = dayRangeOf(semester);
  const viewDay = clampDayDate(session.dayDate ?? defaultDayDate(data.today, settings.hideWeekends, data.makeupDays), dayRange);
  const dayStepOptions = { hideWeekends: settings.hideWeekends, range: dayRange, makeupDays: data.makeupDays };
  const canPrevDay = stepDay(viewDay, -1, dayStepOptions) !== null;
  const canNextDay = stepDay(viewDay, 1, dayStepOptions) !== null;
  // 周模式与日模式同一份边界口径：第 1 周与最后一周的 ‹ › 置灰（Q6：停在学期边界）
  const weekStepOptions = { days: settings.viewDays, range: dayRange, hideWeekends: settings.hideWeekends };
  const canPrevWeek = stepWindow(data.windowStart, -1, weekStepOptions) !== null;
  const canNextWeek = stepWindow(data.windowStart, 1, weekStepOptions) !== null;

  // 视图进入过渡：key 随 view 变化，切页时容器重建，动画才会重新触发；
  // `data-motion=off` 由 styles.css 的停用规则压到 1ms。
  const content = (
    <div key={view} className="dt-view-enter" data-role="view-root">
      {view === 'timetable' && (
        <TimetablePage storage={screenStorage} data={data}>
          {({ overlay, background }) => (
            <PageSlide scope={session.mode} date={session.mode === 'week' ? data.windowStart : viewDay}>
              {session.mode === 'week' ? (
                <WeekView
                  data={data}
                  overlay={overlay}
                  background={background}
                  showOtherWeeks={settings.showOtherWeeks}
                  showCancelled={settings.showCancelled}
                  compact={!isDesktop}
                  fontSize={settings.fontSize}
                  {...weekHandlers}
                />
              ) : (
                <TodayView
                  data={data}
                  overlay={overlay}
                  date={viewDay}
                  isToday={viewDay === data.today}
                  onOpenWeek={() => session.setMode('week')}
                  onSelectLesson={actions.openLessonFromDay}
                />
              )}
            </PageSlide>
          )}
        </TimetablePage>
      )}
      {view === 'schedule' && (
        <AddActionsProvider actions={actions.addActions}>
          <LessonDetailOpener.Provider value={(target) => void actions.openLessonFromSchedule(target)}>
            <ScheduleFocusContext.Provider value={actions.focusEventId}>
              <ScheduleView
                data={data}
                storage={screenStorage}
                onChanged={session.refresh}
                viewDate={actions.scheduleDate ?? data.today}
                onViewDateChange={(date) => {
                  actions.setScheduleDate(date);
                  actions.setFocusEventId(null);
                }}
                onAddTodo={actions.addActions.todo}
                onAddExam={actions.addActions.exam}
                onSearch={() => actions.setSearchOpen(true)}
                onOpenEvent={actions.openEvent}
                tomorrowPreview={settings.tomorrowPreview}
                semesterCountdown={settings.semesterCountdown}
                holidayCountdown={settings.holidayCountdown}
              />
            </ScheduleFocusContext.Provider>
          </LessonDetailOpener.Provider>
        </AddActionsProvider>
      )}
      {view === 'settings' && (
        <SettingsView
          storage={screenStorage}
          userId={USER_ID}
          settings={settings}
          semesters={[data.semester, ...data.semesters.filter((item) => item.id !== data.semester?.id)]}
          activeSemesterId={data.semester.id}
          activeStartDate={data.semester.start_date}
          totalWeeks={data.semester.total_weeks}
          slots={data.slots}
          reminders={session.reminders}
          onPatch={session.patch}
          onChanged={session.refresh}
          persistent={session.persistent}
          storageKind={storageStatusLabel(STORAGE_LABEL[storage.kind], session.fallback)}
          onSettingsReplaced={session.reloadSettings}
          pendingPair={pendingPair}
          onPendingPairHandled={() => setPendingPair(null)}
          incomingFile={incomingBackup}
          onIncomingFileHandled={() => setIncomingBackup(null)}
          openGroupRequest={groupJump}
          onOpenSetting={openSetting}
          onOpenHelp={enterHelp}
        />
      )}
      {view === 'help' && (
        <HelpView key={helpFocus?.nonce ?? 0} onOpenGroup={openSetting} focusEntryId={helpFocus?.id ?? null} />
      )}
    </div>
  );

  // 桌面侧栏与移动端 Sheet 共用同一份课程详情内容
  const detail = actions.detail;
  const detailPanel =
    detail === null ? null : (
      <LessonDetail
        storage={screenStorage}
        userId={USER_ID}
        cell={detail.cell}
        detail={detail.detail}
        onChanged={session.refresh}
        onClose={actions.closeDetail}
        onEditCourse={actions.openCourseById}
        onAdjust={(cell) => actions.openAdjustForLesson(cell, detail.date)}
        adjustment={
          detail.cell.adjustId === undefined
            ? null
            : (data.reschedules.find((row) => row.id === detail.cell.adjustId) ?? null)
        }
        onEditAdjust={actions.openAdjustEdit}
        mute={
          hasClassMode() && settings.classMute
            ? {
                excluded: settings.classMuteExcluded,
                onChange: (classMuteExcluded) => session.patch({ classMuteExcluded }),
              }
            : undefined
        }
        events={courseEventsOf(data, detail.cell.courseId, Date.now())}
        onOpenEvent={actions.openEvent}
        onAddEvent={(kind) => actions.addCourseEvent(detail.cell.courseId, kind)}
      />
    );

  return (
    // 外壳钉在视口上，主区自己滚动；不依赖 dvh 重新计算高度。
    <div className={cn('dt-backdrop fixed inset-0 flex overflow-hidden bg-page text-ink', assistantDocked && 'dt-docked')} data-role="app-shell">
      {isDesktop && (
        <AppSidebar
          badges={navBadges}
          current={view}
          onSelect={(id) => openPage.current(id)}
          onShortcuts={() => setShortcutsOpen(true)}
          appName={appShellCopy.appName}
          subtitle={appShellCopy.sidebarSubtitle(data.semester.name, data.week)}
          onAssistant={toggleAssistant}
          assistantOpen={actions.assistantOpen}
          // 停靠后主区太窄：临时折叠侧栏
          tight={assistantDocked && !wideEnoughForSidePanel}
        />
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {session.fallback && (
          <StorageFallbackBanner
            onRetry={() => void recovery.retryStorage()}
            onOpenLogs={() => setLogDialogOpen(true)}
          />
        )}
        {/* 周次标签给的是窗口起点所在周；上面挂窗口覆盖的日期区间，供自检与读屏 */}
        {view === 'timetable' && (
          <div
            data-role="window-nav"
            data-window-start={data.windowStart}
            data-window-days={data.windowDates.length}
            data-window-range={formatWindowRange(data)}
            data-window-week={data.viewWeek}
            data-window-spans-weeks={data.windowSpansWeeks ? 'true' : 'false'}
            aria-label={appShellCopy.windowAria(formatWindowRange(data), data.viewWeek)}
          >
            <AppToolbar
              semester={data.semester}
              semesters={[data.semester, ...data.semesters.filter((item) => item.id !== data.semester?.id)]}
              onSelectSemester={(id) => void session.switchSemester(id)}
              onManageSemesters={() => openSetting({ group: 'semesters', setting: courseManagerCopy.title })}
              mode={session.mode}
              onModeChange={session.setMode}
              week={{
                viewWeek: data.viewWeek,
                currentWeek: data.week,
                canPrev: canPrevWeek,
                canNext: canNextWeek,
                onPrev: () => session.shiftWindow(-settings.viewDays),
                onNext: () => session.shiftWindow(settings.viewDays),
              }}
              day={{
                date: viewDay,
                canPrev: canPrevDay,
                canNext: canNextDay,
                onPrev: () => session.stepDayBy(-1),
                onNext: () => session.stepDayBy(1),
              }}
              onToday={session.backToToday}
              onSearch={() => actions.setSearchOpen(true)}
              onHelp={enterHelp}
              addActions={actions.addActions}
              onScan={isScanAvailable() ? () => setScanOpen(true) : null}
              onAssistant={toggleAssistant}
              assistantOpen={actions.assistantOpen}
              compact={!isDesktop}
            />
          </div>
        )}
        {/* 待重启状态只在设置页显示在页内顶部，其余页面统一挂在主壳；两处不重复 */}
        {view !== 'settings' && (
          <div className="empty:hidden px-3 pt-3 desktop:px-4">
            <PendingRestartBar compact />
          </div>
        )}
        {/* 切页时只藏不卸载：「稍后」要在这次运行里一直有效 */}
        <div className="flex flex-col gap-2 empty:hidden px-3 pt-3 desktop:px-4" hidden={view !== 'timetable' && view !== 'schedule'}>
          <MakeupPromptBar storage={screenStorage} data={data} onChanged={session.refresh} />
          <AutoReviewBar review={autoReview} today={data.today} timeZone={data.timeZone} />
          <NextSemesterBar
            storage={screenStorage}
            userId={USER_ID}
            settings={settings}
            data={data}
            onCreated={() => {
              session.backToToday();
              // 等数据换到新学期再开导入，否则会写进旧学期
              void session.reload(storage, settings, null).then(actions.openImport);
            }}
          />
        </div>
        <main
          className={cn(
            'min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-3 tablet:p-4 desktop:pb-4',
            showFab
              ? 'pb-[calc(var(--dt-bottom-nav)+env(safe-area-inset-bottom)+var(--dt-bottom-fab)+var(--spacing-2))] tablet:pb-[calc(var(--dt-bottom-nav)+env(safe-area-inset-bottom)+var(--dt-bottom-fab)+var(--spacing-2))]'
              : 'pb-[calc(var(--dt-bottom-nav)+env(safe-area-inset-bottom)+var(--spacing-3))] tablet:pb-[calc(var(--dt-bottom-nav)+env(safe-area-inset-bottom)+var(--spacing-3))]',
          )}
          data-role="app-main"
          onClick={(event) => {
            // 点主区空白处收起课程详情；卡片、按钮等子元素点击不受影响
            if (event.target === event.currentTarget) actions.closeDetail();
          }}
        >
          <HelpLinkContext.Provider value={openHelpEntry}>
            {content}
            {/* 挂在这里才能用「查看帮助」；换页不重建，导入做到一半不会丢 */}
            {actions.importRequest !== null && (
              <ImportDialog
                open={actions.importOpen}
                request={actions.importRequest}
                storage={screenStorage}
                semesterId={semester.id}
                onClose={actions.closeImport}
                onManual={actions.addActions.course}
                onChanged={session.refresh}
              />
            )}
          </HelpLinkContext.Provider>
        </main>
      </div>

      {detailDocked && detail !== null && (
        <aside className="w-96 shrink-0 overflow-y-auto border-l border-line bg-surface p-4" aria-label={appShellCopy.courseDetailTitle}>
          {detailPanel}
        </aside>
      )}

      {featureVisible('ai') && assistantUsed.current && (
        <AssistantPanel
          open={actions.assistantOpen}
          onOpenChange={actions.setAssistantOpen}
          docked={assistantDocks}
          storage={screenStorage}
          userId={USER_ID}
          settings={settings}
          data={data}
          guardWrite={session.guardWrite}
          patchSettings={session.patch}
          reloadSettings={session.reloadSettings}
          onDataChanged={session.refresh}
          navigate={navigateForAssistant}
          openImport={actions.openImportWithText}
          onOpenAiSettings={() => openSetting({ group: 'ai' })}
        />
      )}

      {!isDesktop && <BottomNav current={view} onSelect={setView} badges={navBadges} />}

      {showFab && <AddFab actions={actions.addActions} />}

      <Sheet
        open={detail !== null && !detailDocked}
        onOpenChange={(open) => {
          if (!open) actions.closeDetail();
        }}
        side={isDesktop || breakpoint === 'tablet' ? 'right' : 'bottom'}
        title={appShellCopy.courseDetailTitle}
      >
        {detailPanel}
      </Sheet>

      {/* 全仓唯一的调课弹窗：课程详情与拖拽落点都打开它（日程页自己的入口在 ScheduleView 内） */}
      <AdjustDialog
        open={actions.adjustOpen}
        onOpenChange={actions.setAdjustOpen}
        storage={screenStorage}
        data={data}
        target={actions.adjust}
        onChanged={session.refresh}
        container={formContainer}
      />

      <SearchDialog
        open={actions.searchOpen}
        onOpenChange={actions.setSearchOpen}
        storage={screenStorage}
        semesterId={data.semester.id}
        onPick={(hit) => void actions.pickSearchHit(hit)}
      />

      <ShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        global={canUseGlobalShortcuts() ? globalShortcutBindings(settings) : []}
      />

      {/* 通用扫一扫：配对信息转交局域网同步，其它文本留在结果面板 */}
      <ScanFlow
        open={scanOpen}
        onOpenChange={setScanOpen}
        onPair={(payload) => {
          pairRequestId.current += 1;
          setPendingPair({ id: pairRequestId.current, payload });
          openSetting({ group: 'lan' });
        }}
      />

      <CourseForm
        open={actions.courseFormOpen}
        onOpenChange={actions.setCourseFormOpen}
        storage={screenStorage}
        semesterId={data.semester.id}
        semesterStart={data.semester.start_date}
        totalWeeks={data.semester.total_weeks}
        preset={settings.themePreset}
        slots={data.slots}
        onCreated={session.refresh}
        course={actions.editingCourse}
        presetDraft={actions.quickCreate}
        container={formContainer}
      />

      <TodoForm
        open={actions.todoFormOpen}
        onOpenChange={actions.setTodoFormOpen}
        storage={screenStorage}
        userId={USER_ID}
        semesterId={data.semester.id}
        semester={data.semester}
        timeZone={data.timeZone}
        kind={actions.eventFormKind}
        defaultDate={view === 'schedule' ? (actions.scheduleDate ?? data.today) : dayMode ? viewDay : data.today}
        courseId={actions.eventFormCourseId}
        courses={data.courses.map((course) => ({ id: course.id, name: course.name }))}
        slots={data.slots}
        editing={actions.editingEvent}
        editingDate={actions.editingDate}
        planData={data}
        editingSteps={data.steps.get(actions.editingEvent?.id ?? '') ?? []}
        sharedText={actions.todoFormText}
        onCreated={session.refresh}
        container={formContainer}
      />

      {/* 三个只读弹窗：渠道提示、发现新版本、远端有较新的备份 */}
      <NoticeDialog notice={effects.notice} onDismiss={effects.dismissNotice} />
      <UpdateDialog info={effects.updateInfo} onClose={effects.closeUpdate} />
      <ReleaseNotesDialog
        notes={effects.releaseNotes}
        onClose={effects.closeReleaseNotes}
        onDisable={() => {
          effects.closeReleaseNotes();
          void session.patch({ releaseNotesOnUpdate: false });
        }}
      />
      <RemoteNewerDialog
        info={session.remoteNewer}
        onClose={() => session.setRemoteNewer(null)}
        onApply={(mode) => void session.applyRemote(mode)}
      />

      {logDialog}
      <Toaster mode={session.resolvedMode} />
      <ExternalLinkConfirm />
      <McpAccessDialog />
      <ConfirmDialogHost />
      <BusyOverlay />
      <DatabaseCorruptDialog />
    </div>
  );
}
