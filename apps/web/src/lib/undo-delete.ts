import { restoreRemoved, type RemovedRow, type Storage } from '@dawn-tick/core';
import { undoCopy } from '../copy/undo.ts';
import { logError, logInfo } from '../log.ts';
import { errorMessage } from './errors.ts';
import { toast } from './toast.ts';

/** 撤销按钮停留的时长 */
export const UNDO_DURATION_MS = 8_000;

/** 恢复刚删的行并刷新界面；失败时保留撤销按钮，可以再点。 */
export function undoDelete(storage: Storage, removed: readonly RemovedRow[], onRestored: () => void): Promise<boolean> {
  return runUndo(() => restoreRemoved(storage, removed), onRestored);
}

/** `restore` 返回恢复的条数，0 表示已没有可恢复的内容。 */
async function runUndo(restore: () => Promise<number>, onRestored: () => void): Promise<boolean> {
  try {
    const count = await restore();
    logInfo('storage', '已撤销删除', { rows: count });
    onRestored();
    if (count > 0) toast.success(undoCopy.restored);
    else toast.error(undoCopy.gone);
    return true;
  } catch (cause: unknown) {
    const message = errorMessage(cause);
    logError('storage', '撤销删除失败', { message });
    toast.error(undoCopy.failed(message), {
      duration: UNDO_DURATION_MS,
      action: { label: undoCopy.button, onClick: () => void runUndo(restore, onRestored) },
    });
    return false;
  }
}

/** 删除成功的提示，带「撤销」按钮。`removed` 是删除时用 `WriteOptions.removed` 收集的行。 */
export function toastDeleted(
  message: string,
  input: { storage: Storage; removed: readonly RemovedRow[]; onRestored: () => void },
): void {
  toastUndoable(message, () => restoreRemoved(input.storage, input.removed), input.onRestored);
}

/** 带「撤销」按钮的成功提示；恢复方式由调用方给出。 */
export function toastUndoable(message: string, restore: () => Promise<number>, onRestored: () => void): void {
  toast.success(message, {
    duration: UNDO_DURATION_MS,
    action: { label: undoCopy.button, onClick: () => void runUndo(restore, onRestored) },
  });
}
