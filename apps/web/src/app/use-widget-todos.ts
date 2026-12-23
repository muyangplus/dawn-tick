import { useEffect, useRef } from 'react';
import type { Storage } from '@dawn-tick/core';
import { hasMobileWidgets } from '../lib/capabilities.ts';
import { connectWidgetTodos } from '../lib/widget-todos.ts';

/** 把安卓待办小组件里的勾选写回数据库；`writable` 为 false（临时库或数据库损坏）时先不取，留到下次。 */
export function useWidgetTodos(storage: Storage | null, writable: boolean, refresh: () => void): void {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!hasMobileWidgets() || storage === null || !writable) return undefined;
    return connectWidgetTodos(storage, () => refreshRef.current());
  }, [storage, writable]);
}
