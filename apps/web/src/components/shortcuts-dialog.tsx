import { shortcutsCopy } from '../copy/shortcuts.ts';
import type { GlobalShortcutBinding } from '../lib/global-shortcuts.ts';
import { shortcutGroups } from '../lib/shortcuts.ts';
import { Dialog, DialogContent } from './ui/dialog.tsx';
import { Kbd } from './ui/kbd.tsx';

/** 快捷键弹窗：按 ? 或从侧栏底部打开。 */
export function ShortcutsDialog({
  open,
  onOpenChange,
  global,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 已启用的系统级快捷键 */
  global: readonly GlobalShortcutBinding[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-role="shortcuts-dialog" title={shortcutsCopy.title} description={shortcutsCopy.hint}>
        {shortcutGroups(global).map((group) => (
          <section key={group.title} className="flex flex-col gap-1">
            <h3 className="text-xs font-medium text-muted">{group.title}</h3>
            <dl className="flex flex-col">
              {group.rows.map((row) => (
                <div
                  key={row.label}
                  data-role="shortcut-row"
                  className="flex items-center justify-between gap-3 border-b border-line py-2 last:border-b-0"
                >
                  <dt className="text-sm text-ink">{row.label}</dt>
                  <dd className="flex shrink-0 items-center gap-1">
                    {row.keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  );
}
