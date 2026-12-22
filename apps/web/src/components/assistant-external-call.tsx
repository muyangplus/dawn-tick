import { mcpCopy as copy } from '../copy/mcp.ts';
import { argsText, type CallDecision, type CallPrompt } from '../mcp/assistant-tools.ts';
import { Button } from './ui/button.tsx';

/** 助手调用外部工具前的确认：写明服务、工具与要发送的完整参数。 */
export function AssistantExternalCall({ prompt, onDecide }: { prompt: CallPrompt; onDecide: (decision: CallDecision) => void }) {
  return (
    <section
      className="flex flex-col gap-2 self-stretch rounded-md border border-line-strong p-3 text-sm text-ink"
      data-role="assistant-external-call"
      aria-label={copy.callTitle}
    >
      <h3 className="font-medium">{copy.callTitle}</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted">{copy.callServer}</dt>
        <dd className="break-all">{prompt.server}</dd>
        <dt className="text-muted">{copy.callTool}</dt>
        <dd className="break-all">{prompt.title === null ? prompt.tool : copy.callToolTitled(prompt.tool, prompt.title)}</dd>
      </dl>
      <span className="text-xs text-muted">{copy.callArgs}</span>
      <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-muted p-2 text-xs" tabIndex={0}>
        {argsText(prompt.args)}
      </pre>
      {prompt.changed && <p className="text-xs text-danger-strong">{copy.callChanged}</p>}
      <p className="text-xs text-muted">{copy.callIrreversible}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="primary" data-role="external-allow" onClick={() => onDecide('once')}>
          {copy.callAllow}
        </Button>
        <Button type="button" size="sm" variant="secondary" data-role="external-always" onClick={() => onDecide('always')}>
          {copy.callAlways}
        </Button>
        <Button type="button" size="sm" variant="ghost" data-role="external-deny" onClick={() => onDecide('deny')}>
          {copy.callDeny}
        </Button>
      </div>
    </section>
  );
}
