import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { AppSettings, Storage } from '@dawn-tick/core';
import { createAssistantHost } from '../assistant/host-impl.ts';
import { createSnapshot, pruneSnapshots } from '../backup.ts';
import { featureVisible } from '../channel.ts';
import { mcpAccessCopy } from '../copy/mcp-access.ts';
import { errorMessage } from '../lib/errors.ts';
import { logWarn } from '../log.ts';
import { visibleText } from '../mcp/assistant-tools.ts';
import { notifyNow } from '../notify.ts';
import { platformBridge } from './bridge.ts';
import { accessState, connectAccess, subscribeAccess, type AccessState } from './service.ts';

/** 窗口可见时先等用户一会儿再答复，多数情况下 AI 能直接拿到结果。 */
const WAIT_MS = 20_000;

export interface McpAccessDeps {
  /** 能正常读写时的存储；没就绪或只读时为 null */
  storage: Storage | null;
  userId: string;
  settings: AppSettings;
  timeZone: string;
  onDataChanged: () => void;
}

export function useAccessState(): AccessState {
  return useSyncExternalStore(subscribeAccess, accessState, accessState);
}

/** 应用根节点调用一次：存储就绪后接上外部 AI 访问。 */
export function useMcpAccess(deps: McpAccessDeps): void {
  const { storage, userId } = deps;
  const latest = useRef(deps);
  latest.current = deps;

  useEffect(() => {
    const bridge = platformBridge();
    if (storage === null || bridge === null || !featureVisible('mcpAccess')) return undefined;
    const unavailable = (): never => {
      throw new Error(mcpAccessCopy.unsupported);
    };
    const host = createAssistantHost({
      storage,
      userId,
      settings: () => latest.current.settings,
      // 对外的工具不含设置与界面操作
      patchSettings: async () => unavailable(),
      reloadSettings: async () => unavailable(),
      onDataChanged: () => latest.current.onDataChanged(),
      navigate: unavailable,
      openImport: unavailable,
    });
    return connectAccess({
      storage,
      bridge,
      context: () => ({ storage, userId, now: () => Date.now(), timeZone: latest.current.timeZone, host }),
      canWrite: () => latest.current.storage === storage,
      async snapshot() {
        if ((await createSnapshot(storage)) === null) return false;
        await pruneSnapshots(storage, latest.current.settings.backupKeep);
        return true;
      },
      onDataChanged: () => latest.current.onDataChanged(),
      onWaiting: (change) => {
        if (!document.hidden && document.hasFocus()) return;
        void notifyNow(mcpAccessCopy.notifyTitle, visibleText(change.step.preview)).catch((error: unknown) =>
          logWarn('app', '外部 AI 改动通知发送失败', { message: errorMessage(error) }),
        );
      },
      // 窗口隐藏时定时器会被系统放慢，不等，直接答复「等待确认」
      waitMs: () => (document.hidden ? 0 : WAIT_MS),
    });
  }, [storage, userId]);
}
