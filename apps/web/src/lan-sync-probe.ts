import { updateLanPairings, type LanPairingStore } from './lan-sync-pairing-store.ts';
import { applyLanPairProbes, probeLanPairing, type LanPairProbe } from './lan-sync-reconnect.ts';
import type { LanPairing } from './lan-pairings.ts';

/**
 * 局域网同步：对已保存配对的探测，换到的新令牌在探测结束前写回存储。
 *
 * 每次探测都会让服务端换令牌：并发各探各的，或晚到的结果盖掉更新的令牌，都会让本机留下
 * 已作废的令牌。所以同一条配对同时只有一次探测，后来者等同一个结果；令牌从存储里取最新的。
 */

export interface StoredPairProbe {
  /** 探测时用的记录；令牌是换发前的 */
  pairing: LanPairing;
  probe: LanPairProbe;
}

const inFlight = new Map<string, Promise<StoredPairProbe | null>>();

/** 探测一条已保存的配对；记录已被移除时返回 null。 */
export function probeStoredPairing(store: LanPairingStore, id: string): Promise<StoredPairProbe | null> {
  const running = inFlight.get(id);
  if (running !== undefined) return running;
  const task = runProbe(store, id).finally(() => {
    inFlight.delete(id);
  });
  inFlight.set(id, task);
  return task;
}

async function runProbe(store: LanPairingStore, id: string): Promise<StoredPairProbe | null> {
  const pairing = (await store.load()).find((item) => item.id === id);
  if (pairing === undefined) return null;
  const probe = await probeLanPairing(pairing);
  if (probe.state === 'online') {
    // 探测期间被移除的记录不会写回
    await updateLanPairings(store, (current) => applyLanPairProbes(current, [probe]));
  }
  return { pairing, probe };
}
