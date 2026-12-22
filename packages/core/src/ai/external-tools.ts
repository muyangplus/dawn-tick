/** 把外部服务（MCP）的工具登记成助手动作：命名、说明与定义指纹。 */
import { defineAction, type AiAction } from './actions.ts';
import type { McpCallResult, McpTool } from './mcp.ts';

/** 一轮对话里最多带给模型的外部工具数：太多会挤占上下文，也会超出部分服务的上限 */
export const EXTERNAL_TOOL_LIMIT = 40;
const NAME_LIMIT = 64;
const DESCRIPTION_LIMIT = 1_000;

export interface ExternalTool {
  /** 服务的短编号：小写字母与数字 */
  serverId: string;
  serverName: string;
  tool: McpTool;
}

function hash(text: string): string {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return value.toString(36);
}

/** 函数名：`ext_<服务>_<工具>`，只留模型接口接受的字符；改动过或过长时带上原名的散列避免撞名。 */
export function externalToolName(serverId: string, toolName: string): string {
  const prefix = `ext_${serverId}_`;
  const clean = toolName.replace(/[^A-Za-z0-9_-]/g, '_');
  if (clean === toolName && prefix.length + clean.length <= NAME_LIMIT) return prefix + clean;
  const suffix = `_${hash(toolName)}`;
  return prefix + clean.slice(0, NAME_LIMIT - prefix.length - suffix.length) + suffix;
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => [key, stable(item)]),
  );
}

/** 工具定义是否与用户当初看到的一致：键顺序不算变化。 */
export function sameMcpTool(left: McpTool, right: McpTool): boolean {
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
}

/** 顶层必须是 object；服务给的其余关键字原样交给模型。 */
function parametersOf(schema: Record<string, unknown>): Record<string, unknown> {
  return { ...schema, type: 'object', properties: schema['properties'] ?? {} };
}

export function externalActions<C>(
  tools: readonly ExternalTool[],
  call: (tool: ExternalTool, args: Readonly<Record<string, unknown>>, context: C) => Promise<McpCallResult>,
): AiAction<C>[] {
  return tools.slice(0, EXTERNAL_TOOL_LIMIT).map((item) =>
    defineAction<C, Readonly<Record<string, unknown>>>({
      name: externalToolName(item.serverId, item.tool.name),
      description: `外部服务「${item.serverName}」：${item.tool.description === '' ? (item.tool.title ?? item.tool.name) : item.tool.description}`.slice(
        0,
        DESCRIPTION_LIMIT,
      ),
      parameters: parametersOf(item.tool.inputSchema),
      risk: 'external',
      parse: (args) => args,
      preview: () => `${item.serverName} · ${item.tool.title ?? item.tool.name}`,
      async run(args, context) {
        const result = await call(item, args, context);
        return { source: `外部服务「${item.serverName}」`, ...(result.isError ? { failed: true } : {}), content: result.text };
      },
    }),
  );
}
