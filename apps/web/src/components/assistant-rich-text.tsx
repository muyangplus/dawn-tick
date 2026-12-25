import { useMemo } from 'react';
import { parseRichText, type RichBlock, type RichInline } from '../assistant/rich-text.ts';
import { ExternalLink } from './ui/external-link.tsx';

function Inlines({ inlines }: { inlines: readonly RichInline[] }) {
  return (
    <>
      {inlines.map((inline, index) =>
        inline.kind === 'bold' ? (
          <strong key={index} className="font-semibold">
            {inline.text}
          </strong>
        ) : inline.kind === 'code' ? (
          <code key={index} className="rounded bg-surface-muted px-1 font-mono text-[0.9em]">
            {inline.text}
          </code>
        ) : inline.kind === 'link' ? (
          <ExternalLink key={index} href={inline.href} className="break-all text-primary-strong underline">
            {inline.text}
          </ExternalLink>
        ) : (
          <span key={index}>{inline.text}</span>
        ),
      )}
    </>
  );
}

function Block({ block }: { block: RichBlock }) {
  switch (block.kind) {
    case 'paragraph':
      return (
        <p className="whitespace-pre-wrap break-words">
          <Inlines inlines={block.inlines} />
        </p>
      );
    case 'code':
      return (
        <pre className="overflow-x-auto rounded-md bg-surface-muted p-2 font-mono text-xs" tabIndex={0}>
          {block.text}
        </pre>
      );
    case 'table':
      return (
        <div className="overflow-x-auto" tabIndex={0}>
          <table className="border-collapse text-left text-xs">
            <thead>
              <tr>
                {block.header.map((cell, index) => (
                  <th key={index} scope="col" className="whitespace-nowrap border border-line-strong px-2 py-1 font-semibold">
                    <Inlines inlines={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index} className="min-w-16 border border-line-strong px-2 py-1 align-top">
                      <Inlines inlines={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'list': {
      const List = block.ordered ? 'ol' : 'ul';
      return (
        <List className={block.ordered ? 'list-decimal pl-5' : 'list-disc pl-5'}>
          {block.items.map((item, index) => (
            <li key={index} className="break-words">
              <Inlines inlines={item} />
            </li>
          ))}
        </List>
      );
    }
  }
}

/** 助手回复的排版。 */
export function AssistantRichText({ text }: { text: string }) {
  const blocks = useMemo(() => parseRichText(text), [text]);
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-role="assistant-rich-text">
      {blocks.map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  );
}
