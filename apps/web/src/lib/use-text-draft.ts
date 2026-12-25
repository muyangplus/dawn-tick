import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { logWarn } from '../log.ts';
import { errorMessage } from './errors.ts';

export interface TextDraft {
  /** 直接展开到 Input 上 */
  input: {
    value: string;
    onChange: (event: ChangeEvent<HTMLInputElement>) => void;
    onBlur: () => void;
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  };
  /** 已保存的值 */
  saved: string;
  /** 由界面改值（如从列表选中），与输入一样要 `commit` 才保存 */
  set: (value: string) => void;
  /** 输入框里最新的值，含未保存的改动；异步流程里也是最新的 */
  current: () => string;
  /** 保存未保存的改动，等正在进行的保存一起完成 */
  commit: () => Promise<void>;
}

/**
 * 设置里的文本框：输入只改本地草稿，离开输入框或回车才保存，避免每敲一个字就写库并重载界面。
 * 页面关闭、切到后台或组件卸载时来不及触发 blur，这里补存一次。
 */
export function useTextDraft(saved: string, save: (value: string) => Promise<void>): TextDraft {
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const valueRef = useRef(saved);
  /** 最近一次交给保存的值；保存还没完成时也以它判断有没有改动 */
  const committedRef = useRef(saved);
  const saveRef = useRef(save);
  const savingRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  useEffect(() => {
    committedRef.current = saved;
    if (draftRef.current === null) valueRef.current = saved;
  }, [saved]);

  const commit = useCallback((): Promise<void> => {
    const next = draftRef.current;
    if (next === null) return savingRef.current;
    draftRef.current = null;
    const settle = (): void => {
      // 保存期间又改了就留着新草稿；否则回到显示已保存的值
      if (draftRef.current === null) setDraft(null);
    };
    const previous = committedRef.current;
    if (next === previous) {
      settle();
      return savingRef.current;
    }
    committedRef.current = next;
    savingRef.current = savingRef.current.then(() => saveRef.current(next)).then(settle, (cause: unknown) => {
      logWarn('settings', '设置保存失败', { message: errorMessage(cause) });
      committedRef.current = previous;
      // 留在输入框里，下次离开时再存
      draftRef.current ??= next;
    });
    return savingRef.current;
  }, []);

  useEffect(() => {
    const flush = (): void => {
      void commit();
    };
    const onHidden = (): void => {
      if (globalThis.document?.visibilityState === 'hidden') flush();
    };
    globalThis.addEventListener?.('pagehide', flush);
    globalThis.document?.addEventListener('visibilitychange', onHidden);
    return () => {
      globalThis.removeEventListener?.('pagehide', flush);
      globalThis.document?.removeEventListener('visibilitychange', onHidden);
      flush();
    };
  }, [commit]);

  const set = useCallback((value: string): void => {
    draftRef.current = value;
    valueRef.current = value;
    setDraft(value);
  }, []);

  return {
    input: {
      value: draft ?? saved,
      onChange: (event) => set(event.target.value),
      onBlur: () => void commit(),
      onKeyDown: (event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      },
    },
    saved,
    set,
    current: () => valueRef.current,
    commit,
  };
}
