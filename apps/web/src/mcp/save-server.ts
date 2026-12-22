/** 保存外部服务：先连接取到工具清单，成功才写入配置。 */
import type { Storage } from '@dawn-tick/core';
import { mcpCopy as copy } from '../copy/mcp.ts';
import { sealText } from '../lib/credentials.ts';
import { disconnect, listServerTools } from './connections.ts';
import { formProblem, parseArgs, secretTextOf, targetChanged, type ServerForm } from './server-form.ts';
import { loadServers, mergeTools, newServerId, patchServer, updateServers, type McpServer } from './servers.ts';

export async function saveServer(storage: Storage, form: ServerForm, editingId: string | null, signal?: AbortSignal): Promise<McpServer> {
  const servers = await loadServers(storage);
  const editing = editingId === null ? null : (servers.find((server) => server.id === editingId) ?? null);
  if (editingId !== null && editing === null) throw new Error(copy.serverGone);
  const problem = formProblem(form, servers, editing);
  if (problem !== null) throw new Error(problem);

  const moved = editing !== null && targetChanged(form, editing);
  const secretText = secretTextOf(form);
  const secret = secretText === null ? (editing === null || moved ? '' : editing.secret) : (await sealText(secretText)).value;
  const draft: McpServer = {
    id: editing?.id ?? newServerId(servers),
    name: form.name.trim(),
    kind: form.kind,
    enabled: editing?.enabled ?? true,
    url: form.kind === 'http' ? form.url.trim() : '',
    program: form.kind === 'stdio' ? form.program.trim() : '',
    args: form.kind === 'stdio' ? parseArgs(form.args) : [],
    secret,
    tools: [],
  };
  try {
    const live = await listServerTools(draft, { fresh: true, ...(signal === undefined ? {} : { signal }) });
    signal?.throwIfAborted();
    let saved = draft;
    await updateServers(storage, (list) => {
      const current = list.find((server) => server.id === draft.id);
      saved = { ...draft, tools: mergeTools(moved ? [] : (current?.tools ?? []), live) };
      return current === undefined ? [...list, saved] : patchServer(list, draft.id, saved);
    });
    return saved;
  } catch (error) {
    // 没存成的配置不留连接；原配置下次使用时重新连接
    await disconnect(draft.id);
    throw error;
  }
}

/** 重新取一次工具清单并保存。 */
export async function refreshServer(storage: Storage, server: McpServer, signal?: AbortSignal): Promise<number> {
  const live = await listServerTools(server, { fresh: true, ...(signal === undefined ? {} : { signal }) });
  await updateServers(storage, (list) => {
    const current = list.find((item) => item.id === server.id);
    return current === undefined ? list : patchServer(list, server.id, { tools: mergeTools(current.tools, live) });
  });
  return live.length;
}

export async function removeServer(storage: Storage, id: string): Promise<void> {
  await updateServers(storage, (list) => list.filter((server) => server.id !== id));
  await disconnect(id);
}

export async function setServerEnabled(storage: Storage, id: string, enabled: boolean): Promise<void> {
  await updateServers(storage, (list) => patchServer(list, id, { enabled }));
  if (!enabled) await disconnect(id);
}
