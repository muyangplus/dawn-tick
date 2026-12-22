import { useCallback, useEffect, useRef, useState } from 'react';
import type { Storage } from '@dawn-tick/core';
import { logWarn } from '../log.ts';
import { errorMessage } from '../lib/errors.ts';
import {
  EMPTY_CHAT,
  EMPTY_INDEX,
  deleteConversation,
  loadConversation,
  loadIndex,
  removeItem,
  renameItem,
  saveConversation,
  saveIndex,
  touchItem,
  type ConversationIndex,
  type ConversationItem,
  type StoredChat,
} from './chat-store.ts';
import { resumeInterrupted, titleOf } from './panel-model.ts';

export type Chat = Omit<StoredChat, 'version'>;

export interface Conversations {
  /** 存档已读回；读回之前不能发送，免得和存档里的对话混在一起 */
  hydrated: boolean;
  chat: Chat;
  items: readonly ConversationItem[];
  activeId: string | null;
  /** 最新的对话：异步流程里读它，不读渲染时的快照 */
  current: () => Chat;
  /** 改动当前对话并保存 */
  commit: (update: (chat: Chat) => Chat) => void;
  startNew: () => void;
  open: (id: string) => Promise<void>;
  rename: (id: string, title: string) => void;
  remove: (id: string) => void;
}

function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** 多段对话的读写：界面只面对当前这一段，切换与保存按先后排队，不会互相覆盖。 */
export function useConversations(storage: Storage): Conversations {
  const [hydrated, setHydrated] = useState(false);
  const [chat, setChat] = useState<Chat>(EMPTY_CHAT);
  const [index, setIndex] = useState<ConversationIndex>(EMPTY_INDEX);
  const chatRef = useRef<Chat>(EMPTY_CHAT);
  const indexRef = useRef<ConversationIndex>(EMPTY_INDEX);
  /** 每次切换加一：读回时对不上，说明期间又切走过 */
  const shown = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const enqueue = useCallback((task: () => Promise<void>): Promise<void> => {
    queue.current = queue.current.then(task).catch((error: unknown) => {
      logWarn('app', '助手对话读写失败', { message: errorMessage(error) });
    });
    return queue.current;
  }, []);

  const show = useCallback((next: Chat): void => {
    chatRef.current = next;
    setChat(next);
  }, []);

  const applyIndex = useCallback(
    (next: ConversationIndex): void => {
      indexRef.current = next;
      setIndex(next);
      void enqueue(async () => {
        const saved = await saveIndex(storage, next);
        // 超出上限的已删掉；期间又有改动时以新的为准
        if (indexRef.current === next && saved.items.length !== next.items.length) {
          indexRef.current = saved;
          setIndex(saved);
        }
      });
    },
    [enqueue, storage],
  );

  useEffect(() => {
    let cancelled = false;
    setHydrated(false);
    void enqueue(async () => {
      const loaded = await loadIndex(storage, newId(), Date.now());
      const active = loaded.activeId === null ? EMPTY_CHAT : await loadConversation(storage, loaded.activeId);
      if (cancelled) return;
      indexRef.current = loaded;
      setIndex(loaded);
      show(resumeInterrupted(active));
    }).then(() => {
      if (!cancelled) setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [enqueue, show, storage]);

  const commit = useCallback(
    (update: (chat: Chat) => Chat): void => {
      const next = update(chatRef.current);
      if (next === chatRef.current) return;
      show(next);
      const id = indexRef.current.activeId ?? newId();
      applyIndex(touchItem(indexRef.current, { id, title: titleOf(next.entries), updatedAt: Date.now() }));
      void enqueue(() => saveConversation(storage, id, next));
    },
    [applyIndex, enqueue, show, storage],
  );

  const startNew = useCallback((): void => {
    if (indexRef.current.activeId === null) return;
    shown.current += 1;
    show(EMPTY_CHAT);
    setHydrated(true);
    applyIndex({ ...indexRef.current, activeId: null });
  }, [applyIndex, show]);

  const open = useCallback(
    async (id: string): Promise<void> => {
      if (indexRef.current.activeId === id) return;
      shown.current += 1;
      const request = shown.current;
      applyIndex({ ...indexRef.current, activeId: id });
      show(EMPTY_CHAT);
      setHydrated(false);
      await enqueue(async () => {
        const loaded = await loadConversation(storage, id);
        if (shown.current === request) show(resumeInterrupted(loaded));
      });
      // 读的时候又切走了：是否读回由后一次切换决定
      if (shown.current === request) setHydrated(true);
    },
    [applyIndex, enqueue, show, storage],
  );

  const rename = useCallback(
    (id: string, title: string): void => applyIndex(renameItem(indexRef.current, id, title)),
    [applyIndex],
  );

  const remove = useCallback(
    (id: string): void => {
      if (indexRef.current.activeId === id) {
        shown.current += 1;
        show(EMPTY_CHAT);
        setHydrated(true);
      }
      applyIndex(removeItem(indexRef.current, id));
      void enqueue(() => deleteConversation(storage, id));
    },
    [applyIndex, enqueue, show, storage],
  );

  return {
    hydrated,
    chat,
    items: index.items,
    activeId: index.activeId,
    current: () => chatRef.current,
    commit,
    startNew,
    open,
    rename,
    remove,
  };
}
