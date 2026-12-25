/** 已保存的机密用什么字样辨认：令牌显示末 4 位，环境变量只列名称。 */
import { mcpCopy as copy } from '../copy/mcp.ts';
import { revealSecret } from '../lib/credentials.ts';
import { secretTail } from '../lib/secret-tail.ts';
import type { McpServer } from './servers.ts';

/** 没有机密返回 null；解不开时返回可读说明，不抛出。 */
export async function secretHint(server: Pick<McpServer, 'kind' | 'secret'>): Promise<string | null> {
  if (server.secret === '') return null;
  try {
    const text = await revealSecret(server.secret);
    if (server.kind === 'http') {
      const tail = secretTail(text);
      return tail === null ? copy.tokenSaved : copy.tokenTail(tail);
    }
    const names = Object.keys(JSON.parse(text) as Record<string, string>);
    return names.length === 0 ? null : copy.envNames(names);
  } catch {
    return copy.secretUnreadable;
  }
}
