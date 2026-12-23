import { formatDate, loadSemester, repeatDateAt, setEventDone, type EventRow, type ReminderOccurrence, type Storage } from '@dawn-tick/core';
import { isAndroidApp, isDesktopApp } from './lib/capabilities.ts';
import { errorMessage } from './lib/errors.ts';
import {
  ACTION_KEEP_MS,
  isReminderSuppressed,
  normalizeReminderKind,
  parseReminderAction,
  planReminderAction,
  pruneSuppression,
  reminderActionIds,
  takeDue,
  type DonePlan,
  type MutePlan,
  type ReminderActionTarget,
  type SnoozePlan,
  type Suppression,
} from './lib/reminder-actions.ts';
import { logDebug, logError, logInfo, logTrace, logWarn } from './log.ts';
import { notifyNow, type NotifyPermission } from './notify.ts';
import { toast } from './lib/toast.ts';
import {
  ReminderBridge,
  type ReminderActionPayload,
  type ReminderActionSource,
  type TrayReminder,
} from './reminder-bridge.ts';
import {
  collect,
  hashKey,
  type ClassReminderDefaults,
  type DeliveryItem,
  type SnoozedDelivery,
} from './reminder-collect.ts';
import { createReminderMemory, type ReminderMemory } from './reminder-memory.ts';
import { reminderCopy } from './copy/reminder.ts';

const SCAN_INTERVAL_MS = 30_000;
/** 补投上限：睡眠/休眠唤醒后只补最近这段时间内到点的提醒，避免一次弹出一早上的旧提醒。 */
const CATCH_UP_MS = 5 * 60 * 1000;

/** 通知在系统通知栏里最多留这么久还能认出是哪一次 */
const RECALL_MS = 7 * 24 * 60 * 60 * 1000;

/** 时钟与定时器：默认用全局实现，测试可注入。 */
export interface SchedulerClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const SYSTEM_CLOCK: SchedulerClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/** 调度器用到的平台桥接口：默认 `ReminderBridge`，测试可注入桩。 */
export type ReminderBridgeLike = Pick<
  ReminderBridge,
  | 'connect'
  | 'stop'
  | 'refreshPermission'
  | 'schedule'
  | 'deliver'
  | 'cancel'
  | 'pending'
  | 'pollActions'
  | 'syncTray'
  | 'clearTray'
>;
/** Windows 托盘最多列出几条待提醒；多了菜单过长。 */
const TRAY_LIMIT = 5;

export interface ReminderSchedulerOptions {
  storage: Storage;
  semesterId: string;
  timeZone: string;
  defaults: ClassReminderDefaults;
  /** 未来 7 天待提醒（设置页展示用） */
  onUpcoming: (items: ReminderOccurrence[]) => void;
  /** 原生通知权限状态回读 */
  onPermission: (permission: NotifyPermission) => void;
  clock?: SchedulerClock;
  bridge?: ReminderBridgeLike;
  /** 重建调度器时沿用的状态；不给则从空状态开始 */
  memory?: ReminderMemory;
}

/**
 * 提醒投递与动作执行器（R-07）。
 *
 * 与 React 解耦：`useReminders.ts` 只负责挂载/卸载与把状态抛给界面；
 * 这里持有扫描结果、通知 id 映射、贪睡/勿扰/完成抑制；平台调用统一经
 * `reminder-bridge.ts`，动作语义全部来自 `lib/reminder-actions.ts`。
 */
export class ReminderScheduler {
  private readonly bridge: ReminderBridgeLike;
  private readonly clock: SchedulerClock;
  /** 下个扫描间隔内到点的提醒：按到点时刻单独定时，不等下一轮扫描 */
  private readonly pending = new Map<string, unknown>();
  private readonly memory: ReminderMemory;
  private lastScan: DeliveryItem[] = [];
  private traySignature = '';
  private timer: unknown = null;
  private stopped = false;
  private readonly options: ReminderSchedulerOptions;

  constructor(options: ReminderSchedulerOptions) {
    this.options = options;
    this.clock = options.clock ?? SYSTEM_CLOCK;
    this.bridge = options.bridge ?? new ReminderBridge();
    this.memory = options.memory ?? createReminderMemory();
  }

  async start(): Promise<void> {
    const permission = await this.bridge.connect((payload, source) => {
      void this.applyAction(payload, source);
    });
    if (permission === 'granted') this.options.onPermission('granted');
    else if (permission === 'denied') {
      this.options.onPermission('denied');
      logWarn('reminder', '通知权限未授予');
    }
    if (this.stopped) return;
    await this.tickSafely();
    if (this.stopped) return;
    this.timer = this.clock.setInterval(() => {
      void this.tickSafely();
    }, SCAN_INTERVAL_MS);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) this.clock.clearInterval(this.timer);
    for (const handle of this.pending.values()) this.clock.clearTimeout(handle);
    this.pending.clear();
    this.bridge.stop();
  }

  /** 供测试驱动：立即执行一轮扫描。 */
  async scanNow(): Promise<void> {
    await this.tickSafely();
  }

  /** 通知权限回读：只报告，不弹系统弹窗；没有原生插件时返回 null。 */
  async refreshPermission(): Promise<NotifyPermission | null> {
    return this.bridge.refreshPermission();
  }

  private async tickSafely(): Promise<void> {
    try {
      await this.tick();
    } catch (cause: unknown) {
      logWarn('reminder', '提醒扫描失败', { message: errorMessage(cause) });
    }
  }

  private suppression(now: number): Suppression {
    const next = pruneSuppression({ mutes: this.memory.mutes, done: this.memory.doneRecords }, now);
    this.memory.mutes = [...next.mutes];
    this.memory.doneRecords = [...next.done];
    return next;
  }

  private pruneRefs(now: number): void {
    const cutoff = now - ACTION_KEEP_MS;
    for (const [key, item] of this.memory.deliveries) {
      if (item.triggerAt < cutoff) this.memory.deliveries.delete(key);
    }
    for (const [key, item] of this.memory.trayPinned) {
      if (item.triggerAt < cutoff) this.memory.trayPinned.delete(key);
    }
    for (const [key, triggerAt] of this.memory.handled) if (triggerAt < cutoff) this.memory.handled.delete(key);
    this.memory.snoozes = this.memory.snoozes.filter((item) => item.triggerAt >= cutoff);
  }

  private async syncTray(): Promise<void> {
    if (!isDesktopApp()) return;
    const merged = new Map<string, DeliveryItem>();
    for (const item of this.memory.trayPinned.values()) merged.set(item.key, item);
    for (const item of this.lastScan) if (!merged.has(item.key)) merged.set(item.key, item);
    const items: TrayReminder[] = [...merged.values()]
      .filter((item) => reminderActionIds(item.kind).length > 0)
      .slice(0, TRAY_LIMIT)
      .map((item) => ({ id: item.key, title: item.title, kind: item.kind }));
    const signature = JSON.stringify(items);
    if (signature === this.traySignature) return;
    this.traySignature = signature;
    await this.bridge.syncTray(items);
  }

  private async applySnooze(
    plan: SnoozePlan,
    entry: DeliveryItem | undefined,
    notificationId: number,
  ): Promise<void> {
    if (entry !== undefined) {
      const next = { ...entry, triggerAt: plan.triggerAt };
      this.memory.deliveries.set(entry.key, next);
      this.memory.trayPinned.set(entry.key, next);
    }
    // Android 的贪睡已由原生广播按同一 id 重排，这里不再 schedule（避免覆盖原生标题），只记下以免对账撤销
    if (isAndroidApp()) this.memory.nativeSnoozes.set(notificationId, plan.triggerAt);
    if (isDesktopApp()) {
      const snoozed: SnoozedDelivery = {
        key: entry?.key ?? plan.id,
        notificationId,
        kind: plan.kind,
        targetId: plan.targetId,
        title: entry?.title ?? reminderCopy.defaultTitle,
        detail: entry?.detail ?? '',
        triggerAt: plan.triggerAt,
      };
      this.memory.snoozes = [...this.memory.snoozes.filter((item) => item.key !== snoozed.key), snoozed];
      await this.syncTray();
    }
    toast.success(reminderCopy.snoozed(plan.minutes));
    logInfo('reminder', '提醒已贪睡', { id: plan.id, nextTriggerAt: plan.triggerAt });
  }

  private async applyMute(plan: MutePlan, source: ReminderActionSource): Promise<void> {
    this.memory.mutes = [
      ...this.memory.mutes.filter((record) => record.targetId !== plan.targetId),
      { targetId: plan.targetId, until: plan.until },
    ];
    for (const item of [...this.memory.deliveries.values()]) {
      if (item.targetId !== plan.targetId || item.triggerAt >= plan.until) continue;
      this.memory.handled.delete(item.key);
      this.memory.deliveries.delete(item.key);
      this.memory.trayPinned.delete(item.key);
      await this.bridge.cancel(item.notificationId);
    }
    this.memory.snoozes = this.memory.snoozes.filter(
      (item) => item.targetId !== plan.targetId || item.triggerAt >= plan.until,
    );
    if (source === 'desktop') await this.bridge.clearTray(plan.id);
    await this.syncTray();
    toast.success(reminderCopy.muted(plan.minutes));
    logInfo('reminder', '提醒已勿扰', { targetId: plan.targetId, until: plan.until });
  }

  private async applyDone(plan: DonePlan, source: ReminderActionSource): Promise<void> {
    if (plan.write.eventId.length === 0) {
      logError('reminder', '提醒动作缺少条目 id', { id: plan.id });
      toast.error(reminderCopy.doneMissingTarget);
      return;
    }
    try {
      // 和日程卡片上的「完成」同一套写入，重复条目只标这一次
      const { eventId, startsAt } = plan.write;
      const { storage, semesterId, timeZone } = this.options;
      // 周次按学期时区算，显示时区可能差一天
      const semester = await loadSemester(storage, semesterId);
      const zone = semester?.time_zone ?? timeZone;
      const row = await storage.collection<EventRow>('events').get(eventId);
      const date =
        startsAt === null ? null : row === undefined ? formatDate(startsAt, zone) : repeatDateAt(row, startsAt, semester, zone);
      await setEventDone(storage, eventId, true, date);
    } catch (cause: unknown) {
      logError('reminder', '完成状态写回失败', {
        eventId: plan.write.eventId,
        message: errorMessage(cause),
      });
      toast.error(reminderCopy.doneFailed);
      return;
    }
    this.memory.doneRecords = [
      ...this.memory.doneRecords.filter((record) => record.targetId !== plan.targetId),
      { targetId: plan.targetId, until: plan.suppressUntil, startsAt: plan.write.startsAt },
    ];
    for (const item of [...this.memory.deliveries.values()]) {
      if (item.targetId !== plan.targetId) continue;
      if (plan.write.startsAt !== null && item.startsAt !== plan.write.startsAt) continue;
      this.memory.deliveries.delete(item.key);
      this.memory.trayPinned.delete(item.key);
      await this.bridge.cancel(item.notificationId);
    }
    if (source === 'desktop') await this.bridge.clearTray(plan.id);
    await this.syncTray();
    toast.success(reminderCopy.doneToast);
    logInfo('reminder', '提醒条目已标记完成', { eventId: plan.write.eventId, id: plan.id });
  }

  private async applyAction(payload: ReminderActionPayload, source: ReminderActionSource): Promise<void> {
    try {
      const action = parseReminderAction(payload.action);
      if (action === null) {
        logWarn('reminder', '提醒动作未知', { action: payload.action });
        return;
      }
      const entry =
        source === 'android'
          ? [...this.memory.deliveries.values()].find((item) => item.notificationId === Number(payload.id))
          : this.memory.deliveries.get(String(payload.id));
      const kind = entry?.kind ?? normalizeReminderKind(payload.kind) ?? 'class';
      const targetId = entry?.targetId ?? payload.targetId ?? '';
      const now = this.clock.now();
      const startsAt = entry?.startsAt ?? (action === 'done' ? await this.startsAtOf(payload, source, now) : undefined);
      const target: ReminderActionTarget = {
        id: entry?.key ?? String(payload.id),
        kind,
        targetId,
        triggerAt: entry?.triggerAt ?? now,
        ...(startsAt === undefined ? {} : { startsAt }),
      };
      const plan = planReminderAction(target, action, now, this.options.timeZone);
      if (plan === null) {
        logWarn('reminder', '提醒动作不适用', { action: payload.action, kind });
        if (source === 'desktop') await this.bridge.clearTray(String(payload.id));
        return;
      }
      if (plan.action === 'snooze') {
        // 冷启动时还没扫描出条目：安卓的 payload.id 就是通知 id，桌面的是 key
        const notificationId =
          entry?.notificationId ?? (source === 'android' ? Number(payload.id) : hashKey(String(payload.id)));
        await this.applySnooze(plan, entry, notificationId);
      }
      else if (plan.action === 'mute') await this.applyMute(plan, source);
      else await this.applyDone(plan, source);
    } catch (cause: unknown) {
      logError('reminder', '提醒动作处理失败', {
        action: payload.action,
        message: errorMessage(cause),
      });
      toast.error(reminderCopy.actionFailed);
    }
  }

  /** 冷启动后点「完成」，内存里没有这次投递：按同样的规则重算近期提醒，用 id 找回是哪一次。 */
  private async startsAtOf(
    payload: ReminderActionPayload,
    source: ReminderActionSource,
    now: number,
  ): Promise<number | undefined> {
    const { storage, semesterId, timeZone, defaults } = this.options;
    const recent = await collect(storage, semesterId, timeZone, defaults, { now, since: now - RECALL_MS });
    return recent.find((item) =>
      source === 'android' ? item.notificationId === Number(payload.id) : item.key === String(payload.id),
    )?.startsAt;
  }

  private isHandled(item: DeliveryItem): boolean {
    return this.memory.handled.get(item.key) === item.triggerAt;
  }

  private async deliverOnce(item: DeliveryItem): Promise<void> {
    if (this.stopped || this.isHandled(item)) return;
    if (isReminderSuppressed(item, this.suppression(this.clock.now()))) return;
    this.memory.handled.set(item.key, item.triggerAt);
    this.memory.trayPinned.set(item.key, item);
    try {
      await this.bridge.deliver(item);
    } catch (cause: unknown) {
      logError('reminder', '提醒投递失败', { title: item.title, message: errorMessage(cause) });
      return;
    }
    logInfo('reminder', '提醒已投递', { title: item.title, kind: item.kind, triggerAt: item.triggerAt });
    await this.syncTray();
  }

  /**
   * Android：以原生持久化为准对账。只动未到点的排定——已展示的通知与原生贪睡不碰；
   * 扫描结果里没有（删课、改时间、关提醒、被勿扰）或时刻变了的撤销，缺的补排。
   */
  private async reconcileNative(now: number): Promise<void> {
    const native = await this.bridge.pending();
    if (native === null) return;
    for (const [id, until] of this.memory.nativeSnoozes) if (until <= now) this.memory.nativeSnoozes.delete(id);
    const desired = new Map<number, DeliveryItem>();
    for (const item of this.lastScan) if (item.triggerAt > now) desired.set(item.notificationId, item);
    let cancelled = 0;
    let scheduled = 0;
    for (const [id, { at, snoozed }] of native) {
      if (at <= now || snoozed || this.memory.nativeSnoozes.has(id)) continue;
      const want = desired.get(id);
      if (want !== undefined && want.triggerAt === at) continue;
      if (want === undefined) {
        await this.bridge.cancel(id);
        cancelled += 1;
      }
    }
    for (const [id, item] of desired) {
      const current = native.get(id);
      if (current?.at === item.triggerAt || this.memory.nativeSnoozes.has(id)) continue;
      if (current !== undefined && current.snoozed && current.at > now) continue;
      if (await this.bridge.schedule(item)) scheduled += 1;
    }
    if (cancelled > 0 || scheduled > 0) logDebug('reminder', '原生排定已对账', { cancelled, scheduled });
  }

  private async tick(): Promise<void> {
    const now = this.clock.now();
    // Android 由原生闹钟按同一 id 投递，补投会让同一条再响一次；其它平台补上两轮扫描之间到点的提醒
    const since = isAndroidApp()
      ? undefined
      : Math.max(this.memory.lastScanAt ?? now - SCAN_INTERVAL_MS, now - CATCH_UP_MS);
    const items = await collect(
      this.options.storage,
      this.options.semesterId,
      this.options.timeZone,
      this.options.defaults,
      since === undefined ? { now } : { now, since },
    );
    if (this.stopped) return;
    this.options.onUpcoming(
      items.flatMap((item) => (item.triggerAt >= now && item.occurrence !== null ? [item.occurrence] : [])),
    );
    const state = this.suppression(now);
    this.lastScan = items.filter((item) => !isReminderSuppressed(item, state));
    this.pruneRefs(now);

    // 贪睡队列到点再投递；Android 由原生闹钟负责，这里只兜底其它平台
    if (!isAndroidApp()) {
      const { due, rest } = takeDue(this.memory.snoozes, now);
      this.memory.snoozes = rest;
      for (const item of due) {
        await notifyNow(item.title, item.detail);
        logInfo('reminder', '贪睡提醒已再次投递', { key: item.key, title: item.title });
      }
    }

    // 本轮结果里已不存在（删除、改时间、被抑制）的定时投递要撤掉
    const current = new Set(this.lastScan.map((item) => item.key));
    for (const [key, handle] of this.pending) {
      if (current.has(key)) continue;
      this.clock.clearTimeout(handle);
      this.pending.delete(key);
    }

    for (const item of this.lastScan) {
      this.memory.deliveries.set(item.key, item);
      if (this.isHandled(item)) continue;
      if (item.triggerAt <= now) {
        // Android 到点由原生闹钟投递，页面不再重复弹
        if (isAndroidApp()) this.memory.handled.set(item.key, item.triggerAt);
        else await this.deliverOnce(item);
        continue;
      }
      // Android 的未来提醒统一由下方对账排定（覆盖完整前瞻窗口，应用关闭后也能按时响）
      if (isAndroidApp()) continue;
      if (item.triggerAt - now <= SCAN_INTERVAL_MS && !this.pending.has(item.key)) {
        const handle = this.clock.setTimeout(() => {
          this.pending.delete(item.key);
          void this.deliverOnce(item);
        }, item.triggerAt - now);
        this.pending.set(item.key, handle);
      }
    }

    // 本轮投递到一半就被停掉时不推进，剩下的由接手的调度器补投
    if (this.stopped) return;
    this.memory.lastScanAt = now;

    await this.syncTray();
    if (isAndroidApp()) {
      // 先取回离线期间的动作（贪睡会改原生排定），再对账
      for (const payload of await this.bridge.pollActions()) {
        await this.applyAction(payload, 'android');
      }
      await this.reconcileNative(now);
    }
    logTrace('reminder', '提醒扫描', {
      upcoming: items.length,
      enabled: this.options.defaults.enabled,
      minutes: this.options.defaults.minutes,
      next: items[0] === undefined ? null : { title: items[0].title, triggerAt: items[0].triggerAt },
    });
  }
}
