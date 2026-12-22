import { useState } from 'react';
import { ClipboardCopy } from 'lucide-react';
import type { AppSettings, Storage } from '@dawn-tick/core';
import { diagnosticsInfoCopy as copy } from '../copy/diagnostics-info.ts';
import { collectDiagnosticsInfo } from '../lib/diagnostics-info.ts';
import { copyText } from '../system-actions.ts';
import { Button } from './ui/button.tsx';
import { HelpHint } from './ui/help-hint.tsx';
import { toast } from './ui/toaster.tsx';

/** 一键复制诊断信息：「诊断与维护」和「关于」共用。 */
export function CopyDiagnosticsButton({ storage, settings }: { storage: Storage; settings: AppSettings }) {
  const [busy, setBusy] = useState(false);

  async function copyInfo(): Promise<void> {
    setBusy(true);
    try {
      if (await copyText(await collectDiagnosticsInfo(storage, settings))) toast.success(copy.copied);
      else toast.error(copy.copyFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-1">
      <Button size="sm" variant="secondary" data-role="copy-diagnostics" loading={busy} onClick={() => void copyInfo()}>
        <ClipboardCopy className="size-4" aria-hidden />
        {copy.copyButton}
      </Button>
      <HelpHint label={copy.copyButton}>{copy.copyHelp}</HelpHint>
    </span>
  );
}
