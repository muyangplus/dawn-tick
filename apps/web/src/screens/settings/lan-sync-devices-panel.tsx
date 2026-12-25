import { useEffect, useMemo, useRef, useState } from 'react';
import type { Storage } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { FormDialog } from '../../components/ui/dialog.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { LAN_SCOPES, type LanScope } from '../../lan-sync-protocol.ts';
import {
  pullFromPeer,
  revokePairing,
  sessionExpired,
} from '../../lan-sync-client.ts';
import {
  formatLanPairingLabel,
  formatLanPairingLastSeen,
  formatLanPairingLastSync,
  LAN_ALIAS_LIMIT,
  lanPairingName,
  markLanPairingSynced,
  pairingSession,
  removeLanPairing,
  renameLanPairing,
  mergeDiscoveredPairings,
  type LanPairing,
} from '../../lan-pairings.ts';
import { createLanPairingStore, updateLanPairings } from '../../lan-sync-pairing-store.ts';
import { probeStoredPairing, type StoredPairProbe } from '../../lan-sync-probe.ts';
import {
  LAN_RECONNECT_TICK_MS,
  discoverPairingAddresses,
  formatLanPairingRetry,
  lanPairingStatusText,
  markLanDiscoveryAttempted,
  reduceLanPairingStatuses,
  shouldProbePairing,
  type LanPairProbe,
  type LanPairingStatuses,
} from '../../lan-sync-reconnect.ts';
import { toast } from '../../components/ui/toaster.tsx';
import { fail } from '../../copy/common.ts';
import { errorMessage } from '../../lib/errors.ts';
import { lanSyncPanelCopy as copy } from '../../copy/sync-lan-panel.ts';
import { HelpLink } from '../../components/help-link.tsx';
import { lanSyncCopy } from '../../copy/sync-lan.ts';

export interface LanSyncDevicesPanelProps {
  storage: Storage;
  /** 新增配对后递增：重新读取列表并立刻探测 */
  revision: number;
  onSettingsReplaced: () => Promise<void>;
  onChanged: () => void;
  /** 状态行 / toast 文案由父组件统一展示 */
  onNote: (text: string) => void;
  /** 探测换新令牌后同步给父组件的当前会话；`pairing` 是换发前的记录 */
  onTokenRefreshed: (pairing: LanPairing, token: string, expiresAt: number) => void;
  /** 离线设备的「重新配对」：父组件把地址填进配对面板并清空旧配对码 */
  onRepair: (pairing: LanPairing) => void;
}

const ALL_SCOPES: readonly LanScope[] = LAN_SCOPES;

function pairingFingerprint(pairings: readonly LanPairing[]): string {
  return JSON.stringify(
    pairings.map((item) => [
      item.id,
      item.deviceId,
      item.name,
      item.alias,
      item.discoveryName,
      item.host,
      item.port,
      item.token,
      item.lastSeen,
      item.lastSyncAt,
    ]),
  );
}

/**
 * 「已配对设备」列表：名称、地址、在线状态、上次同步 / 最近在线、立即同步、
 * 重新配对与移除。
 *
 * 自动重连（`lan-sync-reconnect.ts`）：
 * - 挂载 / 列表变化 / 浏览器 `online` 事件立即探测；之后每 15 秒只检查「谁到点」；
 * - 在线 → 换新令牌、刷新 `lastSeen`；离线 → 30s 起指数退避（上限 5 分钟），
 *   顺带扫 UDP 发现，按设备名找到新端口就原地覆盖地址并立即重试；
 * - 401 → 「配对已失效」，停止自动重试，用户可重新配对或移除。
 */
export function LanSyncDevicesPanel({
  storage,
  revision,
  onSettingsReplaced,
  onChanged,
  onNote,
  onTokenRefreshed,
  onRepair,
}: LanSyncDevicesPanelProps) {
  const store = useMemo(() => createLanPairingStore(storage), [storage]);
  const [pairings, setPairings] = useState<LanPairing[]>([]);
  const [statuses, setStatuses] = useState<LanPairingStatuses>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ pairing: LanPairing; name: string } | null>(null);
  const pairingsRef = useRef<LanPairing[]>([]);
  const statusesRef = useRef<LanPairingStatuses>({});
  const refreshedRef = useRef(onTokenRefreshed);

  useEffect(() => {
    refreshedRef.current = onTokenRefreshed;
  }, [onTokenRefreshed]);

  useEffect(() => {
    pairingsRef.current = pairings;
  }, [pairings]);

  function commitPairings(next: LanPairing[]): void {
    if (pairingFingerprint(next) === pairingFingerprint(pairingsRef.current)) return;
    pairingsRef.current = next;
    setPairings(next);
  }

  /** 令牌在探测内已写回存储；这里只把它交给父组件的当前会话，面板切换也不能漏。 */
  async function probe(id: string): Promise<StoredPairProbe | null> {
    const outcome = await probeStoredPairing(store, id);
    if (outcome !== null && outcome.probe.state === 'online' && outcome.probe.token !== undefined) {
      refreshedRef.current(outcome.pairing, outcome.probe.token, outcome.probe.expiresAt ?? 0);
    }
    return outcome;
  }

  /** 为离线设备扫一次新地址并写回；返回地址变了的记录 id。 */
  async function rediscover(targets: readonly LanPairing[]): Promise<string[]> {
    const discovery = await discoverPairingAddresses(pairingsRef.current, targets, Date.now());
    if (discovery.updated.length === 0) return [];
    const saved = await updateLanPairings(store, (current) => mergeDiscoveredPairings(current, discovery.updated));
    commitPairings(saved);
    return discovery.updated.map((item) => item.id);
  }

  function commitStatuses(next: LanPairingStatuses): void {
    statusesRef.current = next;
    setStatuses(next);
  }

  // 挂载 / 新配对 / 在线事件 / 每 15 秒：只探测到点记录；离线自动找新端口
  useEffect(() => {
    let cancelled = false;
    let probing = false;

    const runProbes = async (force: boolean): Promise<void> => {
      if (cancelled || probing) return;
      const list = pairingsRef.current;
      const now = Date.now();
      const due = force
        ? list.filter((pairing) => statusesRef.current[pairing.id]?.state !== 'expired')
        : list.filter((pairing) => shouldProbePairing(statusesRef.current[pairing.id], now));
      if (due.length === 0) return;
      probing = true;
      try {
        const results = new Map<string, LanPairProbe>();
        const collect = async (ids: readonly string[]): Promise<void> => {
          for (const outcome of await Promise.all(ids.map(probe))) {
            if (outcome !== null) results.set(outcome.probe.id, outcome.probe);
          }
        };
        await collect(due.map((pairing) => pairing.id));
        if (cancelled) return;
        const offline = due.filter((pairing) => results.get(pairing.id)?.state === 'offline');
        if (offline.length > 0) {
          // 端口可能已经变了：按设备名扫 UDP，找到新地址就原地覆盖并立刻重试
          await collect(await rediscover(offline));
          if (cancelled) return;
        }
        const latest = await store.load();
        if (cancelled) return;
        commitPairings(latest);
        const stamp = Date.now();
        const probes = [...results.values()].filter((item) => latest.some((pairing) => pairing.id === item.id));
        commitStatuses(
          markLanDiscoveryAttempted(
            reduceLanPairingStatuses(statusesRef.current, probes, stamp),
            offline.map((pairing) => pairing.id),
            stamp,
          ),
        );
      } finally {
        probing = false;
      }
    };

    void (async () => {
      const list = await store.load();
      if (cancelled) return;
      commitPairings(list);
      await runProbes(true);
    })();
    const onOnline = (): void => {
      void runProbes(true);
    };
    const timer = window.setInterval(() => {
      void runProbes(false);
    }, LAN_RECONNECT_TICK_MS);
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
    };
  }, [store, revision]);

  async function syncNow(pairing: LanPairing): Promise<void> {
    setBusyId(pairing.id);
    try {
      let outcome = await probe(pairing.id);
      if (outcome?.probe.state === 'offline' && (await rediscover([outcome.pairing])).length > 0) {
        outcome = await probe(pairing.id);
      }
      if (outcome === null) return;
      const { pairing: target, probe: result } = outcome;
      commitStatuses(reduceLanPairingStatuses(statusesRef.current, [result]));
      if (result.state !== 'online') {
        onNote(copy.syncNowOffline(lanPairingName(pairing), result.error ?? lanSyncCopy.unreachable));
        return;
      }
      const session = { ...pairingSession(target), token: result.token ?? target.token };
      if (sessionExpired(session)) {
        onNote(copy.pairingExpired);
        return;
      }
      const pulled = await pullFromPeer(storage, session, ALL_SCOPES);
      if (!pulled.ok) {
        onNote(copy.syncNowFailed(pulled.error ?? copy.unknownReason));
        return;
      }
      commitPairings(await updateLanPairings(store, (current) => markLanPairingSynced(current, target.id)));
      onNote(copy.syncedWith(lanPairingName(pairing), pulled.imported, pulled.skipped));
      await onSettingsReplaced();
      if (pulled.imported > 0) onChanged();
    } finally {
      setBusyId(null);
    }
  }

  async function remove(pairing: LanPairing): Promise<void> {
    setBusyId(pairing.id);
    try {
      // 后台探测可能刚换过令牌：吊销用存储里最新的
      const latest = (await store.load()).find((item) => item.id === pairing.id) ?? pairing;
      const revoked = await revokePairing(pairingSession(latest));
      commitPairings(await updateLanPairings(store, (current) => removeLanPairing(current, pairing.id)));
      const next = { ...statusesRef.current };
      delete next[pairing.id];
      commitStatuses(next);
      onNote(
        revoked.ok
          ? copy.removed(lanPairingName(pairing))
          : copy.removedLocalOnly(lanPairingName(pairing)),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function rename(): Promise<void> {
    if (renaming === null) return;
    const { pairing, name } = renaming;
    try {
      commitPairings(await updateLanPairings(store, (current) => renameLanPairing(current, pairing.id, name)));
      setRenaming(null);
    } catch (cause: unknown) {
      toast.error(fail(copy.renameWhat, errorMessage(cause), copy.renameNext));
    }
  }

  return (
    <div className="flex flex-col gap-1" data-role="lan-paired">
      <span className="text-xs font-medium text-muted">{copy.pairedTitle}</span>
      {pairings.length === 0 ? (
        <span className="text-xs text-muted" data-role="lan-paired-empty">
          {copy.pairedEmpty}
        </span>
      ) : (
        <div className="flex flex-col gap-2" data-role="lan-paired-list">
          {pairings.map((pairing) => {
            const status = statuses[pairing.id];
            const offline = status?.state === 'offline' || status?.state === 'expired';
            return (
              <div
                key={pairing.id}
                className="flex flex-col gap-1 rounded-md border border-line p-2"
                data-role="lan-paired-item"
                data-state={status?.state ?? 'unknown'}
              >
                <span className="text-sm text-ink">{formatLanPairingLabel(pairing)}</span>
                <span className="text-xs text-muted" data-role="lan-paired-state">
                  {lanPairingStatusText(status)}
                </span>
                <span className="text-xs text-muted" data-role="lan-paired-last-sync">
                  {formatLanPairingLastSync(pairing)}
                </span>
                <span className="text-xs text-muted" data-role="lan-paired-last-seen">
                  {formatLanPairingLastSeen(pairing)}
                </span>
                {status?.state === 'offline' && (
                  <span className="text-xs text-muted" data-role="lan-paired-retry">
                    {formatLanPairingRetry(status)}
                  </span>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={copy.syncNowLabel(lanPairingName(pairing))}
                    loading={busyId === pairing.id}
                    disabled={busyId !== null}
                    onClick={() => void syncNow(pairing)}
                  >
                    {copy.syncNowButton}
                  </Button>
                  {offline && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={copy.repairLabel(lanPairingName(pairing))}
                      disabled={busyId !== null}
                      onClick={() => onRepair(pairing)}
                    >
                      {copy.repairButton}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={copy.renameLabel(lanPairingName(pairing))}
                    data-role="lan-paired-rename"
                    disabled={busyId !== null}
                    onClick={() => setRenaming({ pairing, name: lanPairingName(pairing) })}
                  >
                    {copy.renameButton}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={copy.removeLabel(lanPairingName(pairing))}
                    disabled={busyId !== null}
                    onClick={() => void remove(pairing)}
                  >
                    {copy.removeButton}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <HelpLink entryId="lan-paired" />
      {renaming !== null && (
        <FormDialog
          open
          onOpenChange={(open) => {
            if (!open) setRenaming(null);
          }}
          title={copy.renameTitle}
          onSubmit={() => void rename()}
          contentAttrs={{ 'data-role': 'lan-rename-dialog' }}
        >
          <Field label={copy.renameField} hint={copy.renameHint}>
            <Input
              value={renaming.name}
              maxLength={LAN_ALIAS_LIMIT}
              placeholder={renaming.pairing.name}
              onChange={(event) => setRenaming({ ...renaming, name: event.target.value })}
            />
          </Field>
        </FormDialog>
      )}
    </div>
  );
}
