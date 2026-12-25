import { useEffect, useState } from 'react';
import { CalendarPlus, Pencil, Trash2 } from 'lucide-react';
import { FEED_ENTRY_LIMIT, formatDateTime, type Storage } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { confirmAction } from '../../components/ui/confirm-dialog.tsx';
import { FormDialog } from '../../components/ui/dialog.tsx';
import { HelpHint } from '../../components/ui/help-hint.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { StatusLine } from '../../components/ui/status-line.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { calendarFeedsCopy as copy } from '../../copy/calendar-feeds.ts';
import { useAction } from '../../lib/action.ts';
import {
  addCalendarFeed,
  editCalendarFeed,
  feedHost,
  readCalendarFeeds,
  refreshCalendarFeeds,
  removeCalendarFeed,
  type CalendarFeed,
} from '../../lib/calendar-feeds.ts';

export interface CalendarFeedsFieldProps {
  storage: Storage;
  timeZone: string;
  /** 订阅有增减或更新后刷新日程 */
  onChanged: () => void;
}

/** 订阅日历：地址列表、添加与立即更新；浏览器里受跨域限制，不显示。 */
export function CalendarFeedsField({ storage, timeZone, onChanged }: CalendarFeedsFieldProps) {
  const [feeds, setFeeds] = useState<CalendarFeed[]>([]);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; url: string; name: string } | null>(null);
  const { busy, run } = useAction();

  useEffect(() => {
    let cancelled = false;
    void readCalendarFeeds(storage).then((next) => {
      if (!cancelled) setFeeds(next);
    });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  async function reload(): Promise<void> {
    setFeeds(await readCalendarFeeds(storage));
    onChanged();
  }

  async function add(): Promise<void> {
    await run({
      scope: 'timetable',
      label: copy.adding,
      logLevel: 'warn',
      fail: { what: copy.addWhat, next: copy.checkNext },
      task: async () => {
        const feed = await addCalendarFeed(storage, { url, name }, { timeZone });
        setUrl('');
        setName('');
        await reload();
        toast.success(copy.added(feed.name, feed.entries.length));
      },
    });
  }

  async function refreshAll(): Promise<void> {
    await run({
      scope: 'timetable',
      label: copy.refreshing,
      fail: { what: copy.refresh, next: copy.retryNext },
      task: async () => {
        const { failed } = await refreshCalendarFeeds(storage, { timeZone, all: true });
        await reload();
        if (failed > 0) toast.error(copy.refreshPartly(failed));
        else toast.success(copy.refreshed);
      },
    });
  }

  async function saveEdit(): Promise<void> {
    if (editing === null) return;
    await run({
      scope: 'timetable',
      label: copy.editing,
      logLevel: 'warn',
      fail: { what: copy.editWhat, next: copy.checkNext },
      task: async () => {
        const feed = await editCalendarFeed(storage, editing.id, editing, { timeZone });
        setEditing(null);
        await reload();
        toast.success(copy.edited(feed.name));
      },
    });
  }

  async function remove(feed: CalendarFeed): Promise<void> {
    await run({
      scope: 'timetable',
      label: copy.removeWhat,
      fail: { what: copy.removeWhat, next: copy.retryNext },
      confirm: () =>
        confirmAction({ title: copy.removeTitle, description: copy.removeDescription(feed.name), confirmLabel: copy.removeConfirm }),
      task: async () => {
        await removeCalendarFeed(storage, feed.id);
        await reload();
      },
    });
  }

  return (
    <div className="flex flex-col gap-3" data-role="calendar-feeds">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-ink">{copy.label}</span>
        <span className="flex items-center gap-1 text-xs text-muted">
          {copy.hint}
          <HelpHint label={copy.label}>{copy.help}</HelpHint>
        </span>
      </div>
      {feeds.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label={copy.label}>
          {feeds.map((feed) => (
            <li key={feed.id} className="flex items-center gap-2" data-role="calendar-feed">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm text-ink">{feed.name}</span>
                <span className="truncate text-xs text-muted" data-role="calendar-feed-host">
                  {feedHost(feed)}
                </span>
                <span className="text-xs text-muted">{copy.status(formatDateTime(feed.updatedAt, timeZone), feed.entries.length)}</span>
                {feed.truncated && <span className="text-xs text-muted">{copy.truncated(FEED_ENTRY_LIMIT)}</span>}
                {feed.unsupported > 0 && <span className="text-xs text-muted">{copy.unsupported(feed.unsupported)}</span>}
                {feed.error !== null && <StatusLine tone="danger">{copy.statusFailed(feed.error)}</StatusLine>}
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label={copy.edit(feed.name)}
                disabled={busy}
                onClick={() => setEditing({ id: feed.id, url: feed.url, name: feed.name })}
              >
                <Pencil className="size-4" aria-hidden />
              </Button>
              <Button size="icon" variant="ghost" aria-label={copy.remove(feed.name)} onClick={() => void remove(feed)}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (url.trim() !== '' && !busy) void add();
        }}
      >
        <Field label={copy.urlLabel}>
          <Input
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-label={copy.urlLabel}
            placeholder={copy.urlPlaceholder}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </Field>
        <Field label={copy.nameLabel}>
          <Input
            aria-label={copy.nameLabel}
            placeholder={copy.namePlaceholder}
            maxLength={40}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={url.trim() === ''} loading={busy}>
            <CalendarPlus className="size-4" aria-hidden />
            {copy.add}
          </Button>
          {feeds.length > 0 && (
            <Button type="button" size="sm" variant="ghost" loading={busy} onClick={() => void refreshAll()}>
              {copy.refresh}
            </Button>
          )}
        </div>
      </form>
      {editing !== null && (
        <FormDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          title={copy.editTitle}
          submitLabel={copy.editSave}
          submitting={busy}
          submitDisabled={editing.url.trim() === ''}
          onSubmit={() => void saveEdit()}
          contentAttrs={{ 'data-role': 'calendar-feed-dialog' }}
        >
          <Field label={copy.editNameLabel}>
            <Input
              placeholder={copy.namePlaceholder}
              maxLength={40}
              value={editing.name}
              onChange={(event) => setEditing({ ...editing, name: event.target.value })}
            />
          </Field>
          <Field label={copy.urlLabel}>
            <Input
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={copy.urlPlaceholder}
              value={editing.url}
              onChange={(event) => setEditing({ ...editing, url: event.target.value })}
            />
          </Field>
        </FormDialog>
      )}
    </div>
  );
}
