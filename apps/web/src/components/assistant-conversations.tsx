import { useState } from 'react';
import { ChevronLeft, Pencil, Trash2 } from 'lucide-react';
import type { ConversationItem } from '../assistant/chat-store.ts';
import { assistantPanelCopy as copy } from '../copy/assistant.ts';
import { cn } from '../lib/cn.ts';
import { useBackHandler } from '../lib/use-back.ts';
import { Button } from './ui/button.tsx';
import { confirmAction } from './ui/confirm-dialog.tsx';
import { Input } from './ui/input.tsx';

export interface AssistantConversationsProps {
  items: readonly ConversationItem[];
  activeId: string | null;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}

/** 对话列表：切换、重命名、删除。 */
export function AssistantConversations({ items, activeId, onOpen, onRename, onRemove, onClose }: AssistantConversationsProps) {
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  useBackHandler(true, () => (renaming === null ? onClose() : setRenaming(null)));

  async function remove(item: ConversationItem): Promise<void> {
    const ok = await confirmAction({
      title: copy.removeTitle,
      description: copy.removeDescription(item.title === '' ? copy.untitled : item.title),
      confirmLabel: copy.remove,
    });
    if (ok) onRemove(item.id);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-role="assistant-conversations">
      <Button type="button" size="sm" variant="ghost" className="self-start" data-role="assistant-conversations-back" onClick={onClose}>
        <ChevronLeft className="size-4" aria-hidden />
        {copy.conversationsBack}
      </Button>
      {items.length === 0 && <p className="text-sm text-muted">{copy.conversationsEmpty}</p>}
      <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain" aria-label={copy.conversations}>
        {items.map((item) => {
          const title = item.title === '' ? copy.untitled : item.title;
          if (renaming?.id === item.id) {
            return (
              <li key={item.id}>
                <form
                  className="flex items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    onRename(item.id, renaming.title);
                    setRenaming(null);
                  }}
                >
                  <Input
                    autoFocus
                    aria-label={copy.renameLabel}
                    data-role="assistant-rename-input"
                    maxLength={60}
                    value={renaming.title}
                    onChange={(event) => setRenaming({ id: item.id, title: event.target.value })}
                  />
                  <Button type="submit" size="sm" variant="primary" disabled={renaming.title.trim() === ''}>
                    {copy.renameSave}
                  </Button>
                </form>
              </li>
            );
          }
          return (
            <li key={item.id} className="flex items-center" data-role="assistant-conversation" data-active={item.id === activeId}>
              <button
                type="button"
                aria-current={item.id === activeId ? 'true' : undefined}
                className={cn(
                  'dt-nav-item flex min-h-tap min-w-0 flex-1 items-center rounded-md px-3 text-left text-sm text-ink hover:bg-surface-muted',
                  item.id === activeId && 'bg-surface-muted font-medium text-primary-strong',
                )}
                onClick={() => onOpen(item.id)}
              >
                <span className="truncate">{title}</span>
              </button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={copy.itemAction(copy.rename, title)}
                data-role="assistant-rename"
                onClick={() => setRenaming({ id: item.id, title: item.title })}
              >
                <Pencil className="size-4" aria-hidden />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={copy.itemAction(copy.remove, title)}
                data-role="assistant-remove"
                onClick={() => void remove(item)}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
