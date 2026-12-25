import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowLeft, ArrowUp, ChevronDown, Plus, Square, X } from 'lucide-react';
import { useAssistant, type Assistant, type AssistantDeps } from '../assistant/use-assistant.ts';
import { assistantPanelCopy as copy } from '../copy/assistant.ts';
import { aiCopy } from '../copy/settings-ai.ts';
import { uiCopy } from '../copy/ui.ts';
import { useAiMissing, type AiMissing } from '../lib/ai-setup.ts';
import { BackScopeContext, useBackHandler, useBackScope } from '../lib/use-back.ts';
import { AssistantChat } from './assistant-chat.tsx';
import { AssistantConversations } from './assistant-conversations.tsx';
import { Button } from './ui/button.tsx';
import { Textarea } from './ui/input.tsx';
import { onToaster } from './ui/toaster.tsx';

export interface AssistantPanelProps extends Omit<AssistantDeps, 'onLeave'> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 宽屏停靠在右侧，与页面并排；窄屏占满全屏 */
  docked: boolean;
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
export function AssistantPanel({ open, onOpenChange, docked, onOpenAiSettings, ...deps }: AssistantPanelProps) {
  const close = (): void => onOpenChange(false);
  /** 停靠时与页面并排，跳转后不必关掉 */
  const leave = (): void => {
    if (!docked) close();
  };
  const assistant = useAssistant({ ...deps, onLeave: leave });
  const missing = useAiMissing(deps.storage, deps.settings);
  const [compose, setCompose] = useState<Compose>(EMPTY_COMPOSE);
  /** 打开前的焦点：关闭后还回去 */
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (open && focused instanceof HTMLElement && focused.closest('[data-role="assistant-panel"]') === null) opener.current = focused;
  }, [open]);
  const Surface = docked ? DockedSurface : FullScreenSurface;
  return (
    <Surface open={open} onClose={close} opener={opener}>
      <AssistantBody
        assistant={assistant}
        missing={missing}
        compose={compose}
        onCompose={setCompose}
        docked={docked}
        onClose={close}
        onOpenAiSettings={() => {
          leave();
          onOpenAiSettings();
        }}
      />
    </Surface>
  );
}

interface SurfaceProps {
  open: boolean;
  onClose: () => void;
  opener: RefObject<HTMLElement | null>;
  children: ReactNode;
}

/** 宽屏右侧栏：不盖住页面，宽度取 `--dt-dock`（底栏与悬浮按钮按它让位）。 */
function DockedSurface({ open, onClose, opener, children }: SurfaceProps) {
  const backScope = useBackScope();
  const back = (): void => {
    if (!backScope.handle()) onClose();
  };
  useBackHandler(open, back);
  useEffect(() => {
    if (!open) return undefined;
    return () => {
      // 焦点已经移到页面别处时不抢回来
      if (document.activeElement === document.body) opener.current?.focus();
    };
  }, [open, opener]);
  if (!open) return null;
  return (
    <aside
      className="dt-rail relative z-30 flex w-[var(--dt-dock)] shrink-0 flex-col border-l border-line"
      aria-label={copy.title}
      data-role="assistant-panel"
      data-container="dock"
      onKeyDown={(event) => {
        // 页面一层的 Esc 不管输入框，焦点在面板里时由这里处理
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
        event.preventDefault();
        back();
      }}
    >
      <BackScopeContext.Provider value={backScope}>{children}</BackScopeContext.Provider>
    </aside>
  );
}

/** 窄屏全屏页。 */
function FullScreenSurface({ open, onClose, opener, children }: SurfaceProps) {
  const backScope = useBackScope();
  const content = useRef<HTMLDivElement | null>(null);
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          ref={content}
          aria-describedby={undefined}
          className="dt-screen fixed inset-0 z-50 flex flex-col bg-surface pb-[env(safe-area-inset-bottom)] text-ink outline-none"
          data-role="assistant-panel"
          data-container="screen"
          onOpenAutoFocus={(event) => {
            // 不聚焦输入框，免得一打开就弹出键盘
            event.preventDefault();
            content.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
          onInteractOutside={(event) => {
            if (onToaster(event.detail.originalEvent.target)) event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            if (backScope.handle()) event.preventDefault();
          }}
        >
          <BackScopeContext.Provider value={backScope}>{children}</BackScopeContext.Provider>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

interface AssistantBodyProps {
  assistant: Assistant;
  missing: readonly AiMissing[];
  compose: Compose;
  onCompose: (compose: Compose) => void;
  docked: boolean;
  onClose: () => void;
  onOpenAiSettings: () => void;
}

function AssistantBody({ assistant, missing, compose, onCompose, docked, onClose, onOpenAiSettings }: AssistantBodyProps) {
  const { conversations, executing } = assistant;
  const [listing, setListing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const active = conversations.items.find((item) => item.id === conversations.activeId);

  // 停靠时打开后直接能输入
  useEffect(() => {
    if (docked && !listing) inputRef.current?.focus();
  }, [docked, listing]);

  /** 离开当前对话：先停下正在进行的回复，写了一半的修改也不带走。 */
  function leave(): void {
    assistant.stop();
    if (compose.editing !== null) onCompose(EMPTY_COMPOSE);
  }

  if (listing) {
    return (
      <>
        <PanelHeader
          docked={docked}
          onClose={onClose}
          back={{ label: copy.conversationsBack, role: 'assistant-conversations-back', onClick: () => setListing(false) }}
          title={copy.conversations}
        />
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
      </>
    );
  }

  return (
    <>
      <PanelHeader
        docked={docked}
        onClose={onClose}
        back={docked ? null : { label: uiCopy.dialog.closeAria, role: 'assistant-close', onClick: onClose }}
        title={copy.title}
        subtitle={
          // 点击区铺满标题两行
          <button
            type="button"
            className="flex max-w-full items-center gap-1 rounded-md text-xs text-muted after:absolute after:inset-0 after:rounded-md hover:text-ink focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary-strong disabled:opacity-50"
            data-role="assistant-list"
            aria-label={copy.conversations}
            disabled={executing}
            onClick={() => setListing(true)}
          >
            <span className="truncate">{active === undefined || active.title === '' ? copy.untitled : active.title}</span>
            <ChevronDown className="size-3.5 shrink-0" aria-hidden />
          </button>
        }
        actions={
          conversations.activeId !== null && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              title={copy.clear}
              data-role="assistant-new"
              disabled={executing}
              onClick={() => {
                leave();
                conversations.startNew();
                if (docked) inputRef.current?.focus();
              }}
            >
              <Plus className="size-5" aria-hidden />
              <span className="sr-only">{copy.clear}</span>
            </Button>
          )
        }
      />
      <AssistantChat
        assistant={assistant}
        onEdit={(entry) => {
          onCompose({ text: entry.text, editing: entry.id });
          inputRef.current?.focus();
        }}
      />
      {missing.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-line p-4" data-role="assistant-not-configured">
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

interface PanelHeaderProps {
  docked: boolean;
  onClose: () => void;
  back: { label: string; role: string; onClick: () => void } | null;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}

function PanelHeader({ docked, onClose, back, title, subtitle, actions }: PanelHeaderProps) {
  const titleClass = 'truncate text-base font-semibold text-ink';
  return (
    <header className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5" data-role="assistant-bar">
      {back !== null && (
        <Button type="button" size="icon" variant="ghost" aria-label={back.label} data-role={back.role} onClick={back.onClick}>
          <ArrowLeft className="size-5" aria-hidden />
        </Button>
      )}
      <div className="relative flex min-h-tap min-w-0 flex-1 flex-col items-start justify-center px-2">
        {docked ? <h2 className={titleClass}>{title}</h2> : <DialogPrimitive.Title className={titleClass}>{title}</DialogPrimitive.Title>}
        {subtitle}
      </div>
      {actions}
      {docked && (
        <Button type="button" size="icon" variant="ghost" aria-label={uiCopy.dialog.closeAria} data-role="assistant-close" onClick={onClose}>
          <X className="size-5" aria-hidden />
        </Button>
      )}
    </header>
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
      className="flex shrink-0 flex-col gap-2 px-3 pb-3 pt-1"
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
      <div className="flex items-end gap-1 rounded-lg border border-line-strong bg-surface p-1 focus-within:border-primary-strong focus-within:ring-1 focus-within:ring-primary-strong">
        <Textarea
          ref={inputRef}
          rows={1}
          className="field-sizing-content max-h-40 min-h-tap resize-none border-0 bg-transparent py-3 focus-visible:ring-0 focus-visible:ring-offset-0"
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
          <Button type="button" size="icon" variant="secondary" className="rounded-full" title={copy.stop} data-role="assistant-stop" onClick={assistant.stop}>
            <Square className="size-4 fill-current" aria-hidden />
            <span className="sr-only">{copy.stop}</span>
          </Button>
        ) : (
          <Button
            type="submit"
            size="icon"
            variant="primary"
            className="rounded-full"
            title={copy.send}
            data-role="assistant-send"
            disabled={compose.text.trim() === '' || !conversations.hydrated || executing}
          >
            <ArrowUp className="size-5" aria-hidden />
            <span className="sr-only">{copy.send}</span>
          </Button>
        )}
      </div>
    </form>
  );
}
