import { useEffect, useRef, useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import type { Storage } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { Combobox } from '../../components/ui/combobox.tsx';
import { Field } from '../../components/ui/input.tsx';
import { StatusLine } from '../../components/ui/status-line.tsx';
import { fail } from '../../copy/common.ts';
import { aiCopy as copy } from '../../copy/settings-ai.ts';
import { logWarn } from '../../log.ts';
import { originOf } from '../../lib/ai-providers.ts';
import { loadAiModels } from '../../lib/ai.ts';
import { errorMessage } from '../../lib/errors.ts';
import type { TextDraft } from '../../lib/use-text-draft.ts';
import { modelOptions } from './ai-model-options.ts';

const MODELS_TIMEOUT_MS = 20_000;

export interface AiModelFieldProps {
  storage: Storage;
  model: TextDraft;
  /** 地址框里的内容，含没保存的改动 */
  baseUrl: string;
  /** 读取前先保存地址与密钥，返回要请求的地址 */
  prepare: () => Promise<string>;
  /** 密钥变化后的新值：之前的失败原因不再适用 */
  keyRevision: unknown;
}

/** 模型名称：可以直接输入，也可以展开后从服务的模型列表里选；第一次展开时读取列表。 */
export function AiModelField({ storage, model, baseUrl, prepare, keyRevision }: AiModelFieldProps) {
  const [list, setList] = useState<{ origin: string; ids: string[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filtering, setFiltering] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const origin = originOf(baseUrl);

  useEffect(() => {
    setError(null);
    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
      setLoading(false);
    };
  }, [origin]);

  useEffect(() => setError(null), [keyRevision]);

  async function load(): Promise<void> {
    if (requestRef.current !== null) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const url = await prepare();
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(copy.modelsTimeout));
          controller.abort();
        }, MODELS_TIMEOUT_MS);
      });
      const ids = await Promise.race([loadAiModels(storage, url, controller.signal), timeout]);
      if (requestRef.current === controller) setList({ origin: originOf(url), ids });
    } catch (cause: unknown) {
      if (requestRef.current !== controller) return;
      logWarn('settings', '模型列表读取失败', { message: errorMessage(cause) });
      setError(fail(copy.modelsWhat, errorMessage(cause), copy.modelsNext));
    } finally {
      clearTimeout(timer);
      if (requestRef.current === controller) {
        requestRef.current = null;
        setLoading(false);
      }
    }
  }

  // 换了服务后旧的模型列表不再适用
  const loaded = list !== null && list.origin === origin ? list.ids : null;
  const ids = loaded ?? [];
  const value = model.input.value;
  const { items, hidden } = modelOptions(ids, value, filtering);
  const emptyText = loading ? copy.modelsLoading : (error ?? copy.modelsEmpty);

  return (
    <>
      <Field label={copy.modelLabel}>
        <Combobox
          dataRole="ai-model"
          items={items}
          keyOf={(id) => id}
          value={value}
          onValueChange={(next) => {
            setFiltering(true);
            model.set(next);
          }}
          onSelect={(id) => {
            model.set(id);
            void model.commit();
          }}
          onBlur={() => {
            setFiltering(false);
            void model.commit();
          }}
          onEnter={() => void model.commit()}
          freeText
          autoOpen={ids.length > 0}
          onOpenChange={(open) => {
            // 读到列表之前的输入不算筛选
            if (!open || loaded === null) setFiltering(false);
            if (open && loaded === null) void load();
          }}
          toggleAria={copy.modelsToggleAria}
          toggleDisabled={origin === ''}
          renderItem={(id) => (
            <>
              <span className="min-w-0 flex-1 truncate">{ids.includes(id) ? id : copy.modelTyped(id)}</span>
              {id === model.saved && <Check className="size-4 shrink-0 text-primary-strong" role="img" aria-label={copy.modelCurrent} />}
            </>
          )}
          emptyText={emptyText}
          footer={
            <div className="flex min-h-tap items-center justify-between gap-2 px-3 text-xs text-muted">
              <span className="min-w-0">{loading ? copy.modelsLoading : hidden > 0 ? copy.modelsMore(hidden) : ''}</span>
              <Button size="sm" variant="ghost" data-role="ai-models-refresh" disabled={loading || origin === ''} onClick={() => void load()}>
                <RefreshCw className="size-4" aria-hidden />
                {copy.modelsRefresh}
              </Button>
            </div>
          }
          placeholder={copy.modelPlaceholder}
          ariaLabel={copy.modelLabel}
        />
      </Field>
      {error !== null && (
        <StatusLine dataRole="ai-models-state" tone="danger">
          {error}
        </StatusLine>
      )}
    </>
  );
}
