import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { EXTERNAL_TOOL_LIMIT, type Storage } from '@dawn-tick/core';
import { SettingsSection } from '../../components/settings-section.tsx';
import { Button } from '../../components/ui/button.tsx';
import { confirmAction } from '../../components/ui/confirm-dialog.tsx';
import { Checkbox, Select, SelectContent, SelectItem, SelectTrigger, Switch } from '../../components/ui/controls.tsx';
import { FormDialog } from '../../components/ui/dialog.tsx';
import { Field, Input, Textarea } from '../../components/ui/input.tsx';
import { PasswordInput } from '../../components/ui/password-input.tsx';
import { fail } from '../../copy/common.ts';
import { mcpCopy as copy } from '../../copy/mcp.ts';
import { useAction } from '../../lib/action.ts';
import { canRunLocalMcp, isWebApp } from '../../lib/capabilities.ts';
import { errorMessage } from '../../lib/errors.ts';
import { toast } from '../../components/ui/toaster.tsx';
import { secretHint } from '../../mcp/secret-hint.ts';
import { refreshServer, removeServer, saveServer, setServerEnabled } from '../../mcp/save-server.ts';
import { EMPTY_SERVER_FORM, formOf, targetChanged, type ServerForm } from '../../mcp/server-form.ts';
import { loadServers, patchTool, updateServers, type McpServer, type McpServerKind } from '../../mcp/servers.ts';

/** 设置 → AI 里的外部服务清单：添加、启停、挑选工具、删除。 */
export function McpBlock({ storage }: { storage: Storage }) {
  const action = useAction();
  const [servers, setServers] = useState<McpServer[]>([]);
  /** 打开的表单：'new' 为添加，其余为正在修改的服务 */
  const [editing, setEditing] = useState<McpServer | 'new' | null>(null);

  /** 各服务已保存机密的辨认字样 */
  const [hints, setHints] = useState<ReadonlyMap<string, string>>(new Map());

  const reload = useCallback(async () => setServers(await loadServers(storage)), [storage]);

  useEffect(() => {
    let alive = true;
    void loadServers(storage).then((list) => {
      if (alive) setServers(list);
    });
    return () => {
      alive = false;
    };
  }, [storage]);

  useEffect(() => {
    let alive = true;
    void Promise.all(servers.map(async (server) => [server.id, await secretHint(server)] as const)).then((pairs) => {
      if (alive) setHints(new Map(pairs.flatMap(([id, hint]) => (hint === null ? [] : [[id, hint] as const]))));
    });
    return () => {
      alive = false;
    };
  }, [servers]);

  /** 改配置：失败时提示，界面始终以存储为准。 */
  async function change(task: () => Promise<unknown>, what: string = copy.updateWhat): Promise<void> {
    try {
      await task();
    } catch (error) {
      toast.error(fail(what, errorMessage(error)));
    }
    await reload();
  }

  async function refresh(server: McpServer): Promise<void> {
    const result = await action.run({
      scope: 'settings',
      label: copy.connecting,
      fail: { what: copy.connectWhat },
      logLevel: 'warn',
      cancellable: true,
      task: (signal) => refreshServer(storage, server, signal),
    });
    if (result.value !== undefined) toast.success(copy.connected(server.name, result.value));
    await reload();
  }

  async function remove(server: McpServer): Promise<void> {
    const ok = await confirmAction({
      title: copy.removeTitle,
      description: copy.removeDescription(server.name),
      confirmLabel: copy.removeConfirm,
      tone: 'danger',
    });
    if (ok) await change(() => removeServer(storage, server.id), copy.removeWhat);
  }

  const enabledTools = servers.filter((server) => server.enabled).flatMap((server) => server.tools.filter((item) => item.enabled)).length;

  return (
    <SettingsSection title={copy.title} dataRole="mcp-settings">
      <p className="text-xs text-muted">{copy.intro}</p>
      {isWebApp() && <p className="text-xs text-muted">{copy.webNote}</p>}
      {servers.length === 0 && <p className="text-xs text-muted">{copy.empty}</p>}
      {servers.map((server) => (
        <div key={server.id} className="flex flex-col gap-2 rounded-md border border-line p-3" data-role="mcp-server">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-sm text-ink">{server.name}</span>
              <span className="truncate text-xs text-muted">
                {copy.kind[server.kind]} · {copy.toolCount(server.tools.filter((item) => item.enabled).length, server.tools.length)}
              </span>
              <span className="break-all text-xs text-muted">
                {server.kind === 'http' ? server.url : [server.program, ...server.args].join(' ')}
              </span>
              {hints.has(server.id) && (
                <span className="break-all text-xs text-muted" data-role="mcp-secret-hint">
                  {hints.get(server.id)}
                </span>
              )}
            </div>
            <Switch
              checked={server.enabled}
              aria-label={copy.enableAria(server.name)}
              onCheckedChange={(enabled) => void change(() => setServerEnabled(storage, server.id, enabled))}
            />
          </div>
          {server.tools.length > 0 && (
            <details className="group">
              <summary className="flex min-h-tap cursor-pointer list-none items-center gap-1 text-sm text-ink">
                <ChevronDown className="size-4 text-muted group-open:rotate-180" aria-hidden />
                {copy.toolsToggle}
              </summary>
              <ul className="flex flex-col gap-3 py-2">
                {server.tools.map(({ tool, enabled, always }) => (
                  <li key={tool.name} className="flex items-start gap-3" data-role="mcp-tool">
                    <Checkbox
                      className="mt-0.5"
                      checked={enabled}
                      aria-label={copy.toolAria(tool.name)}
                      onCheckedChange={(next) =>
                        void change(() => updateServers(storage, (list) => patchTool(list, server.id, tool.name, { enabled: next === true })))
                      }
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="break-all text-sm text-ink">{tool.name}</span>
                      {tool.description !== '' && <span className="line-clamp-3 text-xs text-muted">{tool.description}</span>}
                      {always && (
                        <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                          {copy.alwaysAllowed}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void change(() => updateServers(storage, (list) => patchTool(list, server.id, tool.name, { always: false })))}
                          >
                            {copy.askAlways}
                          </Button>
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={action.busy} onClick={() => void refresh(server)}>
              {copy.refresh}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(server)}>
              {copy.edit}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void remove(server)}>
              {copy.remove}
            </Button>
          </div>
        </div>
      ))}
      {enabledTools > EXTERNAL_TOOL_LIMIT && <p className="text-xs text-danger-strong">{copy.toolLimit(EXTERNAL_TOOL_LIMIT)}</p>}
      <Button size="sm" variant="secondary" className="self-start" data-role="mcp-add" onClick={() => setEditing('new')}>
        {copy.add}
      </Button>
      {editing !== null && (
        <ServerDialog
          key={editing === 'new' ? 'new' : editing.id}
          storage={storage}
          server={editing === 'new' ? null : editing}
          savedHint={editing === 'new' ? null : (hints.get(editing.id) ?? null)}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            toast.success(copy.connected(saved.name, saved.tools.length));
            void reload();
          }}
        />
      )}
    </SettingsSection>
  );
}

interface ServerDialogProps {
  storage: Storage;
  server: McpServer | null;
  /** 已保存机密的辨认字样 */
  savedHint: string | null;
  onClose: () => void;
  onSaved: (server: McpServer) => void;
}

function ServerDialog({ storage, server, savedHint, onClose, onSaved }: ServerDialogProps) {
  const action = useAction();
  const [form, setForm] = useState<ServerForm>(() => (server === null ? EMPTY_SERVER_FORM : formOf(server)));
  const [error, setError] = useState<string | null>(null);
  const patch = (next: Partial<ServerForm>): void => {
    setForm((current) => ({ ...current, ...next }));
    setError(null);
  };
  const local = form.kind === 'stdio';
  /** 目标没变才沿用已保存的机密 */
  const hasSecret = server !== null && server.secret !== '' && !targetChanged(form, server);

  async function submit(): Promise<void> {
    const result = await action.run({
      scope: 'settings',
      label: copy.connecting,
      fail: false,
      logLevel: 'warn',
      cancellable: true,
      task: (signal) => saveServer(storage, form, server?.id ?? null, signal),
    });
    if (result.value !== undefined) onSaved(result.value);
    else if (result.error !== null) setError(fail(copy.connectWhat, result.error));
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={server === null ? copy.dialogAdd : copy.dialogEdit}
      onSubmit={() => void submit()}
      submitLabel={copy.save}
      submitting={action.busy}
      contentAttrs={{ 'data-role': 'mcp-dialog' }}
    >
      {canRunLocalMcp() && server === null && (
        <Field label={copy.kindLabel}>
          <Select value={form.kind} onValueChange={(kind) => patch({ kind: kind as McpServerKind, secret: '' })}>
            <SelectTrigger aria-label={copy.kindLabel}>{copy.kind[form.kind]}</SelectTrigger>
            <SelectContent>
              <SelectItem value="http">{copy.kind.http}</SelectItem>
              <SelectItem value="stdio">{copy.kind.stdio}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      )}
      <Field label={copy.nameLabel}>
        <Input data-role="mcp-name" value={form.name} placeholder={copy.namePlaceholder} onChange={(event) => patch({ name: event.target.value })} />
      </Field>
      {local ? (
        <>
          <p className="text-xs text-danger-strong">{copy.programWarning}</p>
          <Field label={copy.programLabel} hint={copy.programHint}>
            <Input data-role="mcp-program" value={form.program} onChange={(event) => patch({ program: event.target.value })} />
          </Field>
          <Field label={copy.argsLabel} hint={copy.argsHint}>
            <Textarea data-role="mcp-args" value={form.args} onChange={(event) => patch({ args: event.target.value })} />
          </Field>
          <Field label={copy.envLabel} hint={copy.envHint}>
            <Textarea
              data-role="mcp-env"
              value={form.secret}
              placeholder={hasSecret ? copy.secretKeep : ''}
              onChange={(event) => patch({ secret: event.target.value })}
            />
          </Field>
        </>
      ) : (
        <>
          <Field label={copy.urlLabel}>
            <Input data-role="mcp-url" value={form.url} placeholder={copy.urlPlaceholder} onChange={(event) => patch({ url: event.target.value })} />
          </Field>
          <Field label={copy.tokenLabel} hint={copy.tokenHint}>
            <PasswordInput
              data-role="mcp-token"
              value={form.secret}
              placeholder={hasSecret ? copy.secretKeep : ''}
              onChange={(event) => patch({ secret: event.target.value })}
            />
          </Field>
        </>
      )}
      {hasSecret && savedHint !== null && (
        <span className="break-all text-xs text-muted" data-role="mcp-secret-saved">
          {savedHint}
        </span>
      )}
      {hasSecret && (
        <label className="flex min-h-tap items-center gap-3 text-sm text-ink">
          <Checkbox checked={form.clearSecret} onCheckedChange={(next) => patch({ clearSecret: next === true })} />
          {copy.secretClear}
        </label>
      )}
      {error !== null && (
        <p role="alert" className="text-xs text-danger-strong" data-role="mcp-error">
          {error}
        </p>
      )}
    </FormDialog>
  );
}
