import { useEffect, useState } from 'react';
import { mcpAccessCopy as copy } from '../copy/mcp-access.ts';
import { visibleText } from '../mcp/assistant-tools.ts';
import { decideChanges } from '../mcp-access/service.ts';
import { useAccessState } from '../mcp-access/use-mcp-access.ts';
import { Button } from './ui/button.tsx';
import { Checkbox } from './ui/controls.tsx';
import { Dialog, DialogContent, DialogFooter } from './ui/dialog.tsx';

/** 清单变动后多久才能点允许：免得正要点时混进没看过的改动 */
const SETTLE_MS = 800;

/** 外部 AI 请求修改或删除时的确认框；关闭等于全部拒绝。 */
export function McpAccessDialog() {
  const { waiting } = useAccessState().view;
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const [settledKey, setSettledKey] = useState('');
  const shown = waiting.map((item) => item.id);
  const key = shown.join(',');

  useEffect(() => {
    if (key === '') return undefined;
    const timer = setTimeout(() => setSettledKey(key), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [key]);

  const allowed = shown.filter((id) => !unchecked.has(id));
  const clients = [...new Set(waiting.flatMap((item) => (item.client === null ? [] : [item.client])))];
  const deny = (): void => void decideChanges(shown, []);

  function toggle(id: string): void {
    setUnchecked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <Dialog
      open={waiting.length > 0}
      onOpenChange={(open) => {
        if (!open) deny();
      }}
    >
      <DialogContent
        title={copy.confirmTitle}
        description={copy.confirmDescription}
        data-role="mcp-access-dialog"
        // 突然弹出时，用户可能正在点别处
        onInteractOutside={(event) => event.preventDefault()}
      >
        {clients.length > 0 && <p className="break-all text-xs text-muted">{copy.confirmFrom(clients.map(visibleText))}</p>}
        <ul className="flex flex-col gap-1">
          {waiting.map((item) => {
            const text = visibleText(item.step.preview);
            return (
              <li key={item.id}>
                <label className="flex min-h-tap items-start gap-3 py-2 text-sm text-ink">
                  <Checkbox className="mt-0.5" checked={!unchecked.has(item.id)} aria-label={copy.confirmItemAria(text)} onCheckedChange={() => toggle(item.id)} />
                  <span className="min-w-0 whitespace-pre-wrap break-words">{text}</span>
                </label>
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button type="button" variant="secondary" data-role="mcp-access-deny" onClick={deny}>
            {copy.confirmDeny}
          </Button>
          <Button
            type="button"
            variant="primary"
            data-role="mcp-access-allow"
            disabled={allowed.length === 0 || settledKey !== key}
            onClick={() => void decideChanges(shown, allowed)}
          >
            {copy.confirmAllow}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
