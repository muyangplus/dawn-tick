import { useMemo } from 'react';
import { ExternalLink as LinkIcon } from 'lucide-react';
import { noteLinks, noteParts } from '../lib/note-links.ts';
import { noteCopy } from '../copy/note.ts';
import { ExternalLink } from './ui/external-link.tsx';

/** 备注正文：其中的网页地址可以点开。 */
export function NoteText({ note }: { note: string }) {
  const parts = useMemo(() => noteParts(note), [note]);
  return (
    <p className="whitespace-pre-wrap break-words text-xs text-muted" data-role="note-text">
      {parts.map((part, index) =>
        part.kind === 'link' ? (
          <ExternalLink key={index} href={part.href} dataRole="note-link" className="break-all text-primary-strong underline">
            {part.text}
          </ExternalLink>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}

/** 备注还在输入框里时，地址单独列在下面。 */
export function NoteLinkList({ note }: { note: string }) {
  const links = useMemo(() => noteLinks(note), [note]);
  if (links.length === 0) return null;
  return (
    <ul className="flex flex-col" aria-label={noteCopy.linksAria} data-role="note-links">
      {links.map((href) => (
        <li key={href}>
          <ExternalLink
            href={href}
            dataRole="note-link"
            className="flex min-h-tap items-center gap-2 text-xs text-primary-strong underline"
          >
            <LinkIcon className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-all">{href}</span>
          </ExternalLink>
        </li>
      ))}
    </ul>
  );
}
