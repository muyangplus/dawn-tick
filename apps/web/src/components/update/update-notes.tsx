import { Markdown } from '../ui/markdown.tsx';
import { updateDialogCopy } from '../../copy/update-dialog.ts';
import { groupNotes, type VersionNotes } from '../../lib/update-notes.ts';

/**
 * 各版本的更新内容：按类别分组并计数，最新版展开，其余折叠。
 * 整体限高、自己滚动；折叠的内容仍在 DOM 里。
 */
export function UpdateNotes({ versions, dataRole = 'update-notes' }: { versions: readonly VersionNotes[]; dataRole?: string }) {
  if (versions.length === 0) return null;
  return (
    <div className="flex max-h-80 flex-col gap-2 overflow-y-auto overscroll-contain pr-1" data-role={dataRole}>
      {versions.map((item, index) => (
        <VersionSection key={item.version} item={item} open={index === 0} />
      ))}
    </div>
  );
}

function VersionSection({ item, open }: { item: VersionNotes; open: boolean }) {
  const groups = groupNotes(item.body);
  const counts = groups.flatMap(({ title, count }) =>
    title === null || count === 0 ? [] : [updateDialogCopy.notesCount(title, count)],
  );
  return (
    <details
      className="flex shrink-0 flex-col rounded-md border border-line bg-surface-muted px-3"
      open={open}
      data-role="update-notes-section"
    >
      <summary className="cursor-pointer select-none py-3 text-xs text-muted" data-role="update-notes-summary">
        <span className="tabular text-sm font-semibold text-ink">{item.version}</span>
        {item.date !== null && <span className="tabular ml-2">{item.date}</span>}
        {counts.length > 0 && <span className="ml-2">{counts.join(' · ')}</span>}
      </summary>
      <div className="flex flex-col gap-3 pb-3">
        {groups.map((group, index) => (
          <section key={group.title ?? index} className="flex flex-col gap-1">
            {group.title !== null && <h3 className="text-sm font-semibold text-ink">{group.title}</h3>}
            <Markdown source={group.body} />
          </section>
        ))}
      </div>
    </details>
  );
}
