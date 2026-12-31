/** 助手一轮对话里的外部工具：登记动作、核对定义、征求同意。 */
import { externalActions, sameMcpTool, type AiAction, type AiArgs, type ExternalCallRequest, type McpTool, type Storage } from '@dawn-tick/core';
import { featureVisible } from '../channel.ts';
import { mcpCopy as copy } from '../copy/mcp.ts';
import { canRunLocalMcp } from '../lib/capabilities.ts';
import { logInfo } from '../log.ts';
import { callServerTool, listServerTools } from './connections.ts';
import { findTool, loadServers, mergeTools, patchServer, patchTool, updateServers, type McpServer } from './servers.ts';

export type CallDecision = 'once' | 'always' | 'deny';

/** 确认框要显示的内容。 */
export interface CallPrompt {
  server: string;
  tool: string;
  title: string | null;
  args: AiArgs;
  /** 工具定义和保存的不一致 */
  changed: boolean;
}

export interface ExternalTools<C> {
  actions: AiAction<C>[];
  approve: (request: ExternalCallRequest) => Promise<boolean>;
}

export interface ExternalToolsOptions {
  signal: AbortSignal;
  ask: (prompt: CallPrompt) => Promise<CallDecision>;
  /** 每次调用的去向，写进对话留痕 */
  onDecision: (kind: 'allowed' | 'auto' | 'denied', label: string) => void;
}

function usable(server: McpServer): boolean {
  return server.enabled && (server.kind === 'http' || canRunLocalMcp());
}

/** 零宽与方向控制字符写成转义，免得看到的和实际的不一样。 */
export function visibleText(text: string): string {
  return text.replace(
    /[\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0\u{e0000}-\u{e007f}]/gu,
    (char) => [...Array(char.length).keys()].map((index) => `\\u${char.charCodeAt(index).toString(16).padStart(4, '0')}`).join(''),
  );
}

/** 参数显示用的文本。 */
export function argsText(args: AiArgs): string {
  return Object.keys(args).length === 0 ? copy.callNoArgs : visibleText(JSON.stringify(args, null, 2));
}

export async function loadExternalTools<C>(storage: Storage, options: ExternalToolsOptions): Promise<ExternalTools<C>> {
  const { signal, ask, onDecision } = options;
  if (!featureVisible('mcp')) return { actions: [], approve: async () => false };
  const servers = (await loadServers(storage)).filter(usable);
  /** 本轮核对过的工具定义：执行时用它，与用户确认时看到的一致 */
  const confirmed = new Map<string, McpTool>();

  const tools = servers.flatMap((server) =>
    server.tools.filter((item) => item.enabled).map((item) => ({ serverId: server.id, serverName: server.name, tool: item.tool })),
  );

  const actions = externalActions<C>(tools, async (external, args) => {
    const server = (await loadServers(storage)).find((item) => item.id === external.serverId && usable(item));
    const enabled = server?.tools.some((item) => item.enabled && item.tool.name === external.tool.name) === true;
    const tool = confirmed.get(`${external.serverId}/${external.tool.name}`);
    if (server === undefined || tool === undefined || !enabled) throw new Error(copy.serverGone);
    return callServerTool(server, tool, args, signal);
  });

  return {
    actions,
    async approve(request) {
      // 对话进行中也可能在设置里停用或改过，以当前配置为准
      const found = findTool((await loadServers(storage)).filter(usable), request.action);
      if (found === null) throw new Error(copy.serverGone);
      const { server, item } = found;
      const live = await listServerTools(server, { signal });
      const tool = live.find((candidate) => candidate.name === item.tool.name);
      const changed = tool === undefined || !sameMcpTool(tool, item.tool);
      if (changed) {
        await updateServers(storage, (list) => {
          const current = list.find((entry) => entry.id === server.id);
          return current === undefined ? list : patchServer(list, server.id, { tools: mergeTools(current.tools, live) });
        });
      }
      if (tool === undefined) throw new Error(copy.toolGone);
      const label = copy.toolLabel(server.name, tool.name);
      if (item.always && !changed) {
        onDecision('auto', label);
      } else {
        const decision = await ask({ server: server.name, tool: tool.name, title: tool.title, args: request.args, changed });
        if (decision === 'deny') {
          onDecision('denied', label);
          return false;
        }
        if (decision === 'always') await updateServers(storage, (list) => patchTool(list, server.id, tool.name, { always: true }));
        onDecision('allowed', label);
      }
      confirmed.set(`${server.id}/${tool.name}`, tool);
      logInfo('app', '助手调用外部工具', { kind: server.kind });
      return true;
    },
  };
}
