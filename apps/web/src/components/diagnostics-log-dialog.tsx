import { useCallback, useEffect, useState } from 'react';
import { clearDiagnosticsLog, collectDiagnosticsLog, webOnlyLog, type DiagnosticsLog } from '../lib/diagnostics-log.ts';
import { copyText } from '../system-actions.ts';
import { isAndroidApp } from '../lib/capabilities.ts';
import { dayStampUtc } from '../lib/dates.ts';
import { shareExportedFile, writeAndroidFile } from '../lib/export-files.ts';
import { logWarn } from '../log.ts';
import { nativeErrorMessage } from '../lib/native.ts';
import { Button } from './ui/button.tsx';
import { Dialog, DialogContent, DialogFooter } from './ui/dialog.tsx';
import { toast } from './ui/toaster.tsx';
import { appDiagnosticsCopy } from '../copy/app-diagnostics.ts';

export interface DiagnosticsLogDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * 诊断日志弹窗：直接查看/复制，不依赖文件系统与分享插件。
 *
 * 安卓上导出文件可能失败；这个弹窗是导出失败时的兜底入口（也可以随时查看）。
 * 启动失败、存储回退时的「打开日志」也开这个弹窗：应用缓存里的文件用户找不到，
 * 安卓另给「分享」，写进缓存后直接交给系统分享面板。
 */
export function DiagnosticsLogDialog({ open, onClose }: DiagnosticsLogDialogProps) {
  const [data, setData] = useState<DiagnosticsLog | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  /** 原生日志是否仍在读取：Web 日志先显示，原生日志到达后合并，避免整页一直「正在读取」 */
  const [nativeLoading, setNativeLoading] = useState(false);

  const reload = useCallback(async (): Promise<void> => {
    setBusy(true);
    setNativeLoading(true);
    try {
      // 先渲染 Web 日志（同步可得），原生读取失败/超时也不会让弹窗空转
      setData(webOnlyLog());
      setCopied(false);
      setData(await collectDiagnosticsLog());
    } finally {
      setBusy(false);
      setNativeLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void reload();
  }, [open, reload]);

  async function copyAll(): Promise<void> {
    if (data === null) return;
    const ok = await copyText(data.text === '' ? appDiagnosticsCopy.emptyClipboard : data.text);
    if (!ok) {
      toast.error(appDiagnosticsCopy.copyFailed);
      return;
    }
    setCopied(true);
    toast.success(appDiagnosticsCopy.copiedToast);
  }

  async function shareAll(): Promise<void> {
    if (data === null) return;
    setSharing(true);
    try {
      const name = `DawnTick-log-${dayStampUtc(Date.now())}.txt`;
      const path = await writeAndroidFile(name, data.text === '' ? appDiagnosticsCopy.emptyClipboard : data.text);
      if (!(await shareExportedFile(path))) toast.error(appDiagnosticsCopy.shareFailed);
    } catch (cause: unknown) {
      logWarn('log', '诊断日志分享失败', { message: nativeErrorMessage(cause) });
      toast.error(appDiagnosticsCopy.shareFailed);
    } finally {
      setSharing(false);
    }
  }

  async function clearAll(): Promise<void> {
    const result = await clearDiagnosticsLog();
    if (result.error !== null) toast.error(appDiagnosticsCopy.clearPartialFailed(result.error));
    else toast.success(appDiagnosticsCopy.clearedToast);
    await reload();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        data-role="diagnostics-log-dialog"
        title={appDiagnosticsCopy.title}
        description={
          nativeLoading
            ? appDiagnosticsCopy.loadingNative
            : data === null
              ? appDiagnosticsCopy.loading
              : appDiagnosticsCopy.lineCount(data.text.split('\n').length)
        }
        className="max-w-3xl"
      >
        <div className="flex flex-col gap-2">
          {data?.nativeError !== null && data?.nativeError !== undefined && (
            <p data-role="diagnostics-log-error" className="text-xs text-danger-strong" role="alert">
              {appDiagnosticsCopy.nativeReadFailed(data.nativeError)}
            </p>
          )}
          {data?.nativePath !== null && data?.nativePath !== undefined && (
            <p className="text-xs text-muted" data-role="diagnostics-log-path">
              {appDiagnosticsCopy.nativePath(data.nativePath)}
            </p>
          )}
          <pre
            data-role="diagnostics-log-text"
            aria-label={appDiagnosticsCopy.contentAria}
            className="max-h-[52vh] min-h-[160px] overflow-auto whitespace-pre-wrap break-all rounded-md border border-line bg-surface-2 p-3 text-[11px] leading-relaxed text-ink"
          >
            {data === null || data.text === '' ? appDiagnosticsCopy.empty : data.text}
          </pre>
        </div>
        <DialogFooter>
          <Button
            size="sm"
            variant="secondary"
            data-role="diagnostics-log-copy"
            onClick={() => void copyAll()}
            disabled={data === null}
          >
            {copied ? appDiagnosticsCopy.copiedButton : appDiagnosticsCopy.copyButton}
          </Button>
          {isAndroidApp() && (
            <Button
              size="sm"
              variant="secondary"
              data-role="diagnostics-log-share"
              loading={sharing}
              onClick={() => void shareAll()}
              disabled={data === null}
            >
              {appDiagnosticsCopy.shareButton}
            </Button>
          )}
          <Button size="sm" variant="ghost" data-role="diagnostics-log-refresh" loading={busy} onClick={() => void reload()}>
            {appDiagnosticsCopy.refreshButton}
          </Button>
          <Button size="sm" variant="ghost" data-role="diagnostics-log-clear" onClick={() => void clearAll()}>
            {appDiagnosticsCopy.clearButton}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>
            {appDiagnosticsCopy.closeButton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
