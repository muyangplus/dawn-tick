import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteEvents, reviewRefOf, type AppSettings, type EventRow, type Storage } from '@dawn-tick/core';
import { autoReviewCopy as copy } from '../copy/auto-review.ts';
import type { AppData } from '../data.ts';
import { errorMessage } from '../lib/errors.ts';
import { UNDO_DURATION_MS } from '../lib/undo-delete.ts';
import { toast } from '../lib/toast.ts';
import { logInfo, logWarn } from '../log.ts';
import {
  addDismissed,
  adjustAutoReviews,
  applyAdjustment,
  planAutoReviews,
  readDismissed,
  writeAutoReviews,
  type AutoReviewPlan,
} from '../screens/todo-form/auto-review-model.ts';

export interface AutoReview {
  /** 排好、等用户确认的复习；空数组时不提示 */
  plans: readonly AutoReviewPlan[];
  add: () => Promise<void>;
  /** 只在这次运行里收起 */
  later: () => void;
  dismiss: () => Promise<void>;
}

interface Input {
  /** 只读或未就绪时为 null，停用 */
  storage: Storage | null;
  userId: string;
  mode: AppSettings['autoReview'];
  data: AppData | null;
  onChanged: () => void;
}

/** 清空时用同一个数组：状态没变，不会让整个界面重画一遍 */
const NO_PLANS: readonly AutoReviewPlan[] = [];

/** 有没有要看的：没有考试也没有自动排的复习时，不去读整张表。 */
function relevant(data: AppData): boolean {
  return data.exams.length > 0 || data.todos.some((row) => row.type === 'exam' || reviewRefOf(row.id)?.auto === true);
}

function toastWithUndo(message: string, undo: () => Promise<void>, onUndone: () => void): void {
  toast.success(message, {
    duration: UNDO_DURATION_MS,
    action: {
      label: copy.undo,
      onClick: () =>
        void undo().then(
          () => {
            toast.success(copy.undone);
            onUndone();
          },
          (cause: unknown) => toast.error(copy.undoFailed(errorMessage(cause))),
        ),
    },
  });
}

/** 考试临近时排复习：数据每次载入后，先调整已排的，再给没排过的考试排一份。 */
export function useAutoReview({ storage, userId, mode, data, onChanged }: Input): AutoReview {
  const [plans, setPlans] = useState<readonly AutoReviewPlan[]>(NO_PLANS);
  const [postponed, setPostponed] = useState<ReadonlySet<string>>(new Set());
  const changed = useRef(onChanged);
  changed.current = onChanged;
  /** 检查与写入排队执行，不会同时写两份 */
  const queue = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback((task: () => Promise<void>): Promise<void> => {
    queue.current = queue.current.then(task).catch((cause: unknown) => {
      logWarn('todo', '自动安排复习失败', { error: errorMessage(cause) });
    });
    return queue.current;
  }, []);

  const write = useCallback(
    async (target: Storage, loaded: AppData, next: readonly AutoReviewPlan[]): Promise<void> => {
      if (loaded.semester === null) return;
      const context = { userId, semesterId: loaded.semester.id, timeZone: loaded.timeZone };
      const ids = await writeAutoReviews(target, next, context, Date.now());
      setPlans(NO_PLANS);
      if (ids.length > 0) {
        logInfo('todo', '已自动安排复习', { exams: next.length, count: ids.length });
        toastWithUndo(copy.added(ids.length), () => deleteEvents(target, ids), () => changed.current());
      }
      changed.current();
    },
    [userId],
  );

  useEffect(() => {
    if (storage === null || data === null || data.semester === null || mode === 'off' || !relevant(data)) {
      setPlans(NO_PLANS);
      return undefined;
    }
    let stale = false;
    void enqueue(async () => {
      if (stale) return;
      const now = Date.now();
      const rows = await storage.collection<EventRow>('events').getAll();
      const adjustment = adjustAutoReviews(data, rows, now);
      if (stale) return;
      if (adjustment.updates.length > 0 || adjustment.removals.length > 0) {
        const undo = await applyAdjustment(storage, adjustment, now);
        const moved = adjustment.updates.filter((item) => item.moved).length;
        logInfo('todo', '已调整自动安排的复习', { moved, removed: adjustment.removals.length });
        if (moved > 0 || adjustment.removals.length > 0) {
          toastWithUndo(copy.adjusted(moved, adjustment.removals.length), undo, () => changed.current());
        }
        // 刷新后会再检查一遍，那时才排新的
        changed.current();
        return;
      }
      const next = planAutoReviews(data, rows, now, new Set(await readDismissed(storage)));
      if (stale) return;
      if (mode === 'write' && next.length > 0) await write(storage, data, next);
      else setPlans(next.length === 0 ? NO_PLANS : next);
    });
    return () => {
      stale = true;
    };
  }, [storage, data, mode, enqueue, write]);

  const shown = plans.filter((plan) => !postponed.has(plan.exam.id));
  return {
    plans: shown,
    add: () =>
      enqueue(async () => {
        if (storage === null || data === null) return;
        try {
          await write(storage, data, shown);
        } catch (cause: unknown) {
          toast.error(copy.addFailed(errorMessage(cause)));
          throw cause;
        }
      }),
    later: () => setPostponed((previous) => new Set([...previous, ...shown.map((plan) => plan.exam.id)])),
    dismiss: () =>
      enqueue(async () => {
        if (storage === null) return;
        try {
          await addDismissed(storage, shown.map((plan) => plan.exam.id));
          setPlans(NO_PLANS);
        } catch (cause: unknown) {
          toast.error(copy.dismissFailed(errorMessage(cause)));
          throw cause;
        }
      }),
  };
}
