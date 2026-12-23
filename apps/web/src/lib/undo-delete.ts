import { restoreRemoved, type RemovedRow, type Storage } from '@dawn-tick/core';
import { undoCopy } from '../copy/undo.ts';
import { logError, logInfo } from '../log.ts';
import { errorMessage } from './errors.ts';
import { toast } from './toast.ts';

/** 撤销按钮停留的时长 */
export const UNDO_DURATION_MS = 8_000;

/** 恢复刚删的行并刷新界面；失败时保留撤销按钮，可以再点。 */
export async function undoDelete(
  storage: Storage,
  removed: readonly RemovedRow[],
  onRestored: () => void,
): Promise<boolean> {
  try {
    const count = await restoreRemoved(storage, removed);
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
      action: { label: undoCopy.button, onClick: () => void undoDelete(storage, removed, onRestored) },
    });
    return false;
  }
}

/** 删除成功的提示，带「撤销」按钮。`removed` 是删除时用 `WriteOptions.removed` 收集的行。 */
export function toastDeleted(
  message: string,
  input: { storage: Storage; removed: readonly RemovedRow[]; onRestored: () => void },
): void {
  toast.success(message, {
    duration: UNDO_DURATION_MS,
    action: { label: undoCopy.button, onClick: () => void undoDelete(input.storage, input.removed, input.onRestored) },
  });
}
