/** 添加与修改外部服务的表单：回填、校验、转成配置。机密只写不回显。 */
import { mcpUrlProblem } from '@dawn-tick/core';
import { mcpCopy as copy } from '../copy/mcp.ts';
import type { McpServer, McpServerKind } from './servers.ts';

export interface ServerForm {
  kind: McpServerKind;
  name: string;
  url: string;
  program: string;
  /** 每行一个参数 */
  args: string;
  /** 访问令牌，或每行一个 `名称=值` 的环境变量 */
  secret: string;
  /** 清除已保存的机密 */
  clearSecret: boolean;
}

export const EMPTY_SERVER_FORM: ServerForm = { kind: 'http', name: '', url: '', program: '', args: '', secret: '', clearSecret: false };

const NAME_LIMIT = 30;

export function formOf(server: McpServer): ServerForm {
  return {
    kind: server.kind,
    name: server.name,
    url: server.url,
    program: server.program,
    args: server.args.join('\n'),
    secret: '',
    clearSecret: false,
  };
}

function lines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() !== '');
}

export function parseArgs(text: string): string[] {
  return lines(text).map((line) => line.trim());
}

/** 环境变量文本转对象；格式不对时抛可读错误。 */
export function parseEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (line.trim() === '') continue;
    const match = /^\s*([A-Za-z_][A-Za-z0-9_()]*)=(.*)$/.exec(line);
    // 报错只说行号：整行都可能是误粘贴的密钥
    if (match === null) throw new Error(copy.envInvalid(index + 1));
    env[match[1] as string] = match[2] as string;
  }
  return env;
}

/** 要保存的机密明文；null 表示沿用已保存的。 */
export function secretTextOf(form: ServerForm): string | null {
  if (form.secret.trim() === '') return form.clearSecret ? '' : null;
  return form.kind === 'http' ? form.secret.trim() : JSON.stringify(parseEnv(form.secret));
}

/** 表单有什么问题；可以保存时返回 null。`editing` 为正在修改的服务。 */
export function formProblem(form: ServerForm, servers: readonly McpServer[], editing: McpServer | null): string | null {
  const name = form.name.trim();
  if (name === '') return copy.nameMissing;
  if (name.length > NAME_LIMIT) return copy.nameTooLong;
  if (servers.some((server) => server.id !== editing?.id && server.name === name)) return copy.nameTaken;
  if (form.kind === 'http') {
    const keepsSecret = editing !== null && editing.secret !== '' && !form.clearSecret && !targetChanged(form, editing);
    return mcpUrlProblem(form.url, form.secret.trim() !== '' || keepsSecret);
  }
  if (form.program.trim() === '') return copy.programMissing;
  try {
    parseEnv(form.secret);
  } catch (error) {
    return (error as Error).message;
  }
  return null;
}

/** 换了连接目标（地址、程序或参数）：旧目标的「不再询问」与机密不能带过去。 */
export function targetChanged(form: ServerForm, server: McpServer): boolean {
  if (form.kind !== server.kind) return true;
  if (form.kind === 'http') return form.url.trim() !== server.url;
  return form.program.trim() !== server.program || parseArgs(form.args).join('\n') !== server.args.join('\n');
}
