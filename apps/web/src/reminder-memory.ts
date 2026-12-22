import type { DoneRecord, MuteRecord } from './lib/reminder-actions.ts';
import type { DeliveryItem, SnoozedDelivery } from './reminder-collect.ts';

/**
 * 提醒调度的运行时状态。
 *
 * 换学期、改提前量或勿扰时段都会重建调度器；这份状态放在调度器之外传给下一个实例，
 * 未到点的贪睡、勿扰与完成抑制、已投递记录不随重建丢失。只在内存里，重启应用后清空。
 */
export interface ReminderMemory {
  /** 已投递的提醒：key → 当时的触发时刻；时刻变了（改提前量、改时间）按新提醒处理 */
  handled: Map<string, number>;
  /** 上一轮成功扫描的时刻；两轮之间到点的提醒由下一轮补投 */
  lastScanAt: number | null;
  /** Android 原生贪睡：通知 id → 再次提醒时刻；对账时不撤销 */
  nativeSnoozes: Map<number, number>;
  deliveries: Map<string, DeliveryItem>;
  trayPinned: Map<string, DeliveryItem>;
  snoozes: SnoozedDelivery[];
  mutes: MuteRecord[];
  doneRecords: DoneRecord[];
}

export function createReminderMemory(): ReminderMemory {
  return {
    handled: new Map(),
    lastScanAt: null,
    nativeSnoozes: new Map(),
    deliveries: new Map(),
    trayPinned: new Map(),
    snoozes: [],
    mutes: [],
    doneRecords: [],
  };
}
