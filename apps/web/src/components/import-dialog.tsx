import type { Storage } from '@dawn-tick/core';
import { Dialog, DialogContent } from './ui/dialog.tsx';
import { ImportFlow } from '../screens/import-flow.tsx';
import type { ImportRequest } from '../app/use-timetable-actions.ts';
import { settingsPageCopy } from '../copy/settings-page.ts';

export interface ImportDialogProps {
  open: boolean;
  /** 这一次打开要带的原文或文件；nonce 变化时从第一步重新开始 */
  request: ImportRequest;
  storage: Storage;
  semesterId: string;
  onClose: () => void;
  /** 选「手动添加」：关掉导入，打开课程表单 */
  onManual: () => void;
  onChanged: () => void;
}

/** 导入课表弹窗：在当前页面上打开，关闭后仍停在原来的页面。 */
export function ImportDialog({ open, request, storage, semesterId, onClose, onManual, onChanged }: ImportDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent title={settingsPageCopy.importDialogTitle} description={settingsPageCopy.importDialogDescription}>
        <ImportFlow
          key={request.nonce}
          storage={storage}
          semesterId={semesterId}
          initialText={request.text}
          initialFile={request.file}
          onManual={() => {
            onClose();
            onManual();
          }}
          onDone={onChanged}
          onClose={() => {
            onClose();
            onChanged();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
