import { useState } from 'react';
import { SettingsSection } from '../../components/settings-section.tsx';
import { Button } from '../../components/ui/button.tsx';
import { confirmAction } from '../../components/ui/confirm-dialog.tsx';
import { Switch } from '../../components/ui/controls.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { StatusLine, statusTime } from '../../components/ui/status-line.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { fail } from '../../copy/common.ts';
import { mcpAccessCopy as copy } from '../../copy/mcp-access.ts';
import { isAndroidApp } from '../../lib/capabilities.ts';
import { errorMessage } from '../../lib/errors.ts';
import { visibleText } from '../../mcp/assistant-tools.ts';
import { accessToken, accessUrl, claudeCodeCommand, claudeDesktopConfig, isValidPort } from '../../mcp-access/config.ts';
import { rotateAccessToken, updateAccess } from '../../mcp-access/service.ts';
import { useAccessState } from '../../mcp-access/use-mcp-access.ts';
import { copyText } from '../../system-actions.ts';

const LOG_SHOWN = 10;

/** 设置 → AI 里的外部 AI 访问：开关、局域网、端口、复制配置与访问记录。 */
export function McpAccessBlock() {
  const { config, listen, starting, error, view } = useAccessState();
  const [busy, setBusy] = useState(false);
  const [portDraft, setPortDraft] = useState<string | null>(null);
  const [portError, setPortError] = useState<string | null>(null);
  const android = isAndroidApp();
  const lanHost = listen?.lanHost ?? null;
  const program = listen?.program ?? null;

  async function change(task: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    try {
      await task();
      return true;
    } catch (cause) {
      toast.error(fail(copy.changeWhat, errorMessage(cause)));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function toggle(enabled: boolean): Promise<void> {
    if (enabled) {
      const ok = await confirmAction({
        title: copy.enableTitle,
        description: android || config.lan ? copy.enableLanDescription : copy.enableDescription,
        confirmLabel: copy.enableConfirm,
      });
      if (!ok) return;
    }
    await change(() => updateAccess({ enabled }));
  }

  async function toggleLan(lan: boolean): Promise<void> {
    if (lan && !(await confirmAction({ title: copy.lanTitle, description: copy.lanDescription, confirmLabel: copy.lanConfirm }))) return;
    await change(() => updateAccess({ lan }));
  }

  async function commitPort(): Promise<void> {
    if (portDraft === null) return;
    const port = Number(portDraft.trim());
    if (!isValidPort(port)) {
      setPortError(copy.portInvalid);
      return;
    }
    if (port !== config.port) await change(() => updateAccess({ port }));
    setPortDraft(null);
  }

  async function rotate(): Promise<void> {
    const ok = await confirmAction({ title: copy.rotateTitle, description: copy.rotateDescription, confirmLabel: copy.rotateConfirm, tone: 'danger' });
    if (ok && (await change(rotateAccessToken))) toast.success(copy.rotated);
  }

  async function copyWith(build: (token: string) => string): Promise<void> {
    try {
      if (await copyText(build(await accessToken(config)))) toast.success(copy.copied);
    } catch (cause) {
      toast.error(fail(copy.copyFailed, errorMessage(cause)));
    }
  }

  const status = starting
    ? { tone: 'muted' as const, text: copy.starting }
    : error !== null
      ? { tone: 'danger' as const, text: fail(copy.startFailed, error) }
      : { tone: 'success' as const, text: copy.listening(view.calls) };

  return (
    <SettingsSection title={copy.title} dataRole="mcp-access-settings">
      <p className="text-xs text-muted">{copy.intro}</p>
      <label className="flex min-h-tap items-center justify-between gap-3 text-sm text-ink">
        {copy.enable}
        <Switch checked={config.enabled} disabled={busy} aria-label={copy.enable} data-role="mcp-access-enable" onCheckedChange={(next) => void toggle(next)} />
      </label>
      {config.enabled && (
        <>
          <StatusLine dataRole="mcp-access-status" tone={status.tone}>
            {status.text}
          </StatusLine>
          <p className="text-xs text-muted">{android ? copy.foregroundNote : copy.runningNote}</p>
          {!android && (
            <label className="flex min-h-tap items-center justify-between gap-3 text-sm text-ink">
              {copy.lan}
              <Switch checked={config.lan} disabled={busy} aria-label={copy.lan} data-role="mcp-access-lan" onCheckedChange={(next) => void toggleLan(next)} />
            </label>
          )}
          <Field label={copy.port} hint={copy.portHint}>
            <Input
              data-role="mcp-access-port"
              inputMode="numeric"
              value={portDraft ?? String(config.port)}
              disabled={busy}
              onChange={(event) => {
                setPortDraft(event.target.value);
                setPortError(null);
              }}
              onBlur={() => void commitPort()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
            />
          </Field>
          {portError !== null && (
            <p role="alert" className="text-xs text-danger-strong">
              {portError}
            </p>
          )}
          {listen !== null && (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                {!android && (
                  <>
                    <dt className="text-muted">{copy.localAddress}</dt>
                    <dd className="break-all text-ink">{accessUrl('127.0.0.1', listen.port)}</dd>
                  </>
                )}
                {(android || config.lan) && (
                  <>
                    <dt className="text-muted">{copy.lanAddress}</dt>
                    <dd className="break-all text-ink">{lanHost === null ? copy.noLanAddress : accessUrl(lanHost, listen.port)}</dd>
                  </>
                )}
              </dl>
              <div className="flex flex-wrap gap-2">
                {program !== null && (
                  <Button
                    size="sm"
                    variant="secondary"
                    data-role="mcp-access-copy-desktop"
                    onClick={() => void copyWith((token) => claudeDesktopConfig(program, accessUrl('127.0.0.1', listen.port), token))}
                  >
                    {copy.copyDesktop}
                  </Button>
                )}
                {!android && (
                  <Button
                    size="sm"
                    variant="secondary"
                    data-role="mcp-access-copy-command"
                    onClick={() => void copyWith((token) => claudeCodeCommand(accessUrl('127.0.0.1', listen.port), token))}
                  >
                    {copy.copyCommand}
                  </Button>
                )}
                {lanHost !== null && (
                  <Button
                    size="sm"
                    variant="secondary"
                    data-role="mcp-access-copy-lan"
                    onClick={() => void copyWith((token) => claudeCodeCommand(accessUrl(lanHost, listen.port), token))}
                  >
                    {copy.copyLanCommand}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => void copyWith((token) => token)}>
                  {copy.copyToken}
                </Button>
              </div>
            </>
          )}
          <Button size="sm" variant="ghost" className="self-start" disabled={busy} data-role="mcp-access-rotate" onClick={() => void rotate()}>
            {copy.rotate}
          </Button>
          <h4 className="text-sm text-ink">{copy.logTitle}</h4>
          {view.log.length === 0 ? (
            <p className="text-xs text-muted">{copy.logEmpty}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-xs text-muted" data-role="mcp-access-log">
              {view.log.slice(0, LOG_SHOWN).map((entry) => (
                <li key={entry.id} className="break-words">
                  {statusTime(entry.at)} {copy.logKind[entry.kind]} · {visibleText(entry.text)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </SettingsSection>
  );
}
