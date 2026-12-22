import { useEffect, useRef, useState, type RefObject } from 'react';
import { MessagesSquare, Plus } from 'lucide-react';
import { useAssistant, type Assistant, type AssistantDeps } from '../assistant/use-assistant.ts';
import { assistantPanelCopy as copy } from '../copy/assistant.ts';
import { aiCopy } from '../copy/settings-ai.ts';
import { useAiMissing, type AiMissing } from '../lib/ai-setup.ts';
import { AssistantChat } from './assistant-chat.tsx';
import { AssistantConversations } from './assistant-conversations.tsx';
import { Button } from './ui/button.tsx';
import { Textarea } from './ui/input.tsx';
import { Sheet } from './ui/sheet.tsx';

export interface AssistantPanelProps extends AssistantDeps {
  open: boolean;
  side: 'bottom' | 'right';
  onOpenAiSettings: () => void;
}

/** 正在写的话；`editing` 是要修改后重发的那一句 */
interface Compose {
  text: string;
  editing: number | null;
}

const EMPTY_COMPOSE: Compose = { text: '', editing: null };

/**
 * AI 助手面板：对话存在本机（关掉应用再开还在），回复流式显示，计划跟在产出它的那一轮后面，
 * 勾选后按顺序执行，执行前自动做快照。对话流程在 `assistant/use-assistant.ts`，这里只管布局与输入。
 */
export function AssistantPanel({ open, side, onOpenAiSettings, ...deps }: AssistantPanelProps) {
  const assistant = useAssistant(deps);
  const missing = useAiMissing(deps.storage, deps.settings);
  const [compose, setCompose] = useState<Compose>(EMPTY_COMPOSE);
  return (
    <Sheet
      open={open}
      onOpenChange={deps.onOpenChange}
      side={side}
      title={copy.title}
      description={copy.description}
      className={side === 'bottom' ? 'h-[85vh]' : ''}
      bodyClassName="flex flex-col gap-3 overflow-hidden"
      contentAttrs={{ 'data-role': 'assistant-panel' }}
    >
      <AssistantBody
        assistant={assistant}
        missing={missing}
        compose={compose}
        onCompose={setCompose}
        autoFocus={side === 'right'}
        onOpenAiSettings={() => {
          deps.onOpenChange(false);
          onOpenAiSettings();
        }}
      />
    </Sheet>
  );
}

interface AssistantBodyProps {
  assistant: Assistant;
  missing: readonly AiMissing[];
  compose: Compose;
  onCompose: (compose: Compose) => void;
  /** 桌面打开面板后直接能输入；手机上会弹出键盘，不自动聚焦 */
  autoFocus: boolean;
  onOpenAiSettings: () => void;
}

function AssistantBody({ assistant, missing, compose, onCompose, autoFocus, onOpenAiSettings }: AssistantBodyProps) {
  const { conversations, executing } = assistant;
  const [listing, setListing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const active = conversations.items.find((item) => item.id === conversations.activeId);

  useEffect(() => {
    if (autoFocus && !listing) inputRef.current?.focus();
  }, [autoFocus, listing]);

  /** 离开当前对话：先停下正在进行的回复，写了一半的修改也不带走。 */
  function leave(): void {
    assistant.stop();
    if (compose.editing !== null) onCompose(EMPTY_COMPOSE);
  }

  if (listing) {
    return (
      <AssistantConversations
        items={conversations.items}
        activeId={conversations.activeId}
        onOpen={(id) => {
          if (id !== conversations.activeId) {
            leave();
            void conversations.open(id);
          }
          setListing(false);
        }}
        onRename={conversations.rename}
        onRemove={(id) => {
          if (id === conversations.activeId) leave();
          conversations.remove(id);
        }}
        onClose={() => setListing(false)}
      />
    );
  }

  return (
    <>
      <div className="flex items-center gap-2" data-role="assistant-bar">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="min-w-0 flex-1 justify-start"
          data-role="assistant-list"
          aria-label={copy.conversations}
          disabled={executing}
          onClick={() => setListing(true)}
        >
          <MessagesSquare className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{active === undefined || active.title === '' ? copy.untitled : active.title}</span>
        </Button>
        {conversations.activeId !== null && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-role="assistant-new"
            disabled={executing}
            onClick={() => {
              leave();
              conversations.startNew();
              if (autoFocus) inputRef.current?.focus();
            }}
          >
            <Plus className="size-4" aria-hidden />
            {copy.clear}
          </Button>
        )}
      </div>
      <AssistantChat
        assistant={assistant}
        onEdit={(entry) => {
          onCompose({ text: entry.text, editing: entry.id });
          inputRef.current?.focus();
        }}
      />
      {missing.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3" data-role="assistant-not-configured">
          <p className="min-w-0 flex-1 text-sm text-muted">{copy.notConfigured(missing.map((item) => aiCopy.missingItem[item]))}</p>
          <Button type="button" size="sm" variant="primary" onClick={onOpenAiSettings}>
            {copy.openAiSettings}
          </Button>
        </div>
      ) : (
        <Composer assistant={assistant} compose={compose} onCompose={onCompose} inputRef={inputRef} />
      )}
    </>
  );
}

function Composer({
  assistant,
  compose,
  onCompose,
  inputRef,
}: Pick<AssistantBodyProps, 'assistant' | 'compose' | 'onCompose'> & { inputRef: RefObject<HTMLTextAreaElement | null> }) {
  const { busy, executing, conversations } = assistant;

  function submit(): void {
    const { text, editing } = compose;
    void assistant.send(text, { ...(editing === null ? {} : { from: editing }), onSent: () => onCompose(EMPTY_COMPOSE) });
  }

  return (
    <form
      className="flex flex-col gap-2 px-1 pb-1"
      data-role="assistant-composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {compose.editing !== null && (
        <div className="flex items-center gap-2 text-xs text-muted" data-role="assistant-editing">
          <span className="min-w-0 flex-1">{copy.editing}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => onCompose(EMPTY_COMPOSE)}>
            {copy.editCancel}
          </Button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <Textarea
          ref={inputRef}
          rows={2}
          className="max-h-40 min-h-16 resize-none"
          aria-label={copy.inputLabel}
          placeholder={copy.inputPlaceholder}
          value={compose.text}
          data-role="assistant-input"
          onChange={(event) => onCompose({ ...compose, text: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        {busy ? (
          <Button type="button" size="sm" variant="secondary" className="shrink-0" data-role="assistant-stop" onClick={assistant.stop}>
            {copy.stop}
          </Button>
        ) : (
          <Button
            type="submit"
            size="sm"
            variant="primary"
            className="shrink-0"
            data-role="assistant-send"
            disabled={compose.text.trim() === '' || !conversations.hydrated || executing}
          >
            {copy.send}
          </Button>
        )}
      </div>
    </form>
  );
}
