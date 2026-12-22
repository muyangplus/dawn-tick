import { useEffect, useRef, useState } from 'react';
import { probeAiClient, type AppSettings, type Storage } from '@dawn-tick/core';
import { SettingsSection } from '../../components/settings-section.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Combobox } from '../../components/ui/combobox.tsx';
import { confirmAction } from '../../components/ui/confirm-dialog.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../../components/ui/controls.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { StatusLine, type StatusMessage, type StatusTone } from '../../components/ui/status-line.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { fail } from '../../copy/common.ts';
import { aiCopy as copy } from '../../copy/settings-ai.ts';
import { uiCopy } from '../../copy/ui.ts';
import { useAction } from '../../lib/action.ts';
import { readAiKey, saveAiKey, type AiKeyInfo } from '../../lib/ai-key.ts';
import { AI_PROVIDERS, originOf, providerOf } from '../../lib/ai-providers.ts';
import { loadAiClient, loadAiModels } from '../../lib/ai.ts';
import { isWebApp } from '../../lib/capabilities.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useTextDraft } from '../../lib/use-text-draft.ts';
import { said } from './format.ts';

export interface AiCardProps {
  storage: Storage;
  settings: AppSettings;
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
}

const CUSTOM = 'custom';
/** 模型候选最多列几项：有的服务一次返回几百个 */
const MODEL_OPTION_LIMIT = 50;

interface KeyView {
  text: string;
  tone: StatusTone;
}

function keyStatus(info: AiKeyInfo | null, busy: boolean, saveError: string | null, needsKey: boolean): KeyView {
  if (busy) return { text: copy.keySaving, tone: 'muted' };
  if (saveError !== null) return { text: saveError, tone: 'danger' };
  if (info === null) return { text: copy.keyReading, tone: 'muted' };
  const { secret, foreignOrigin } = info;
  if (secret.state === 'error') return { text: copy.keyDecryptFailed, tone: 'danger' };
  if (foreignOrigin !== null) return { text: copy.keyForeign(foreignOrigin), tone: needsKey ? 'danger' : 'muted' };
  if (secret.state === 'plaintext') {
    return { text: secret.encryptionAvailable ? copy.keyEncryptFailed : copy.keyPlaintext, tone: 'danger' };
  }
  if (secret.state === 'encrypted' || secret.state === 'migrated') return { text: copy.keyEncrypted, tone: 'success' };
  if (!needsKey) return { text: copy.keyOptional, tone: 'muted' };
  return secret.encryptionAvailable ? { text: copy.keyEmpty, tone: 'muted' } : { text: copy.keyNoEncryption, tone: 'danger' };
}

function keyPlaceholder(info: AiKeyInfo | null): string {
  if (info === null) return '';
  const { state } = info.secret;
  if (state === 'error' || info.foreignOrigin !== null) return copy.keyPlaceholderReenter;
  if (state === 'encrypted' || state === 'migrated') return copy.keyPlaceholderEncrypted;
  if (state === 'plaintext') return copy.keyPlaceholderPlaintext;
  return copy.keyPlaceholder;
}

/** 输入的名称放在最前：列表里没有的模型也能直接用；没有输入时列出全部。 */
function modelOptions(models: readonly string[], typed: string): string[] {
  const query = typed.trim().toLowerCase();
  if (query === '' || models.includes(typed.trim())) return models.slice(0, MODEL_OPTION_LIMIT);
  return [typed.trim(), ...models.filter((model) => model.toLowerCase().includes(query)).slice(0, MODEL_OPTION_LIMIT)];
}

/**
 * 设置 → AI：服务商、接口地址、模型与密钥。
 * 密钥与 WebDAV 密码同一套加密存储：只写不回显，离开输入框才保存；清空输入框不会清除已保存的密钥。
 */
export function AiCard({ storage, settings, onPatch }: AiCardProps) {
  const action = useAction();
  const baseUrl = useTextDraft(settings.aiBaseUrl, (aiBaseUrl) => onPatch({ aiBaseUrl }));
  const model = useTextDraft(settings.aiModel, (aiModel) => onPatch({ aiModel }));
  const [status, setStatus] = useState<StatusMessage | null>(null);
  const [models, setModels] = useState<{ origin: string; ids: string[] } | null>(null);
  const [customPicked, setCustomPicked] = useState(false);
  const [keyInfo, setKeyInfo] = useState<AiKeyInfo | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keySaveError, setKeySaveError] = useState<string | null>(null);
  const draftRef = useRef('');
  const baseUrlRef = useRef<HTMLInputElement | null>(null);

  const provider = providerOf(baseUrl.input.value);
  const needsKey = provider?.needsKey ?? true;

  useEffect(() => {
    let alive = true;
    void readAiKey(storage, settings.aiBaseUrl).then((info) => {
      if (alive) setKeyInfo(info);
    });
    return () => {
      alive = false;
    };
  }, [storage, settings.aiBaseUrl]);

  function updateDraft(value: string): void {
    draftRef.current = value;
    setKeyDraft(value);
    setKeySaveError(null);
  }

  async function writeKey(key: string, what: string): Promise<void> {
    setKeyBusy(true);
    setKeySaveError(null);
    const result = await saveAiKey(storage, baseUrl.current(), key);
    if (result.error === null) setKeyInfo(await readAiKey(storage, baseUrl.current()));
    else setKeySaveError(fail(what, result.error, copy.retryLater));
    setKeyBusy(false);
  }

  async function commitKey(): Promise<void> {
    const next = draftRef.current.trim();
    updateDraft('');
    if (next !== '') await writeKey(next, copy.keySaveWhat);
  }

  async function clearKey(): Promise<void> {
    const ok = await confirmAction({
      title: copy.keyClearTitle,
      description: copy.keyClearDescription,
      confirmLabel: copy.keyClear,
      tone: 'danger',
    });
    if (ok) await writeKey('', copy.keyClearWhat);
  }

  function pickProvider(id: string): void {
    setStatus(null);
    const next = AI_PROVIDERS.find((item) => item.id === id);
    setCustomPicked(next === undefined);
    if (next === undefined) {
      if (provider !== null) baseUrl.set('');
      // 选单关闭后焦点会回到触发按钮，等它回去再移到地址框
      setTimeout(() => baseUrlRef.current?.focus(), 0);
    } else if (originOf(next.baseUrl) !== originOf(baseUrl.current())) {
      baseUrl.set(next.baseUrl);
      // 模型名称各家不同，换了服务就要重选
      model.set('');
    }
    void baseUrl.commit().then(() => model.commit());
  }

  /** 先保存没离开输入框的改动，再跑一次可取消的请求；失败时写明原因。 */
  async function request(label: string, what: string, next: string, task: (signal: AbortSignal) => Promise<string>): Promise<void> {
    await baseUrl.commit();
    await model.commit();
    await commitKey();
    setStatus(said(label));
    const failed = (reason: string): void => {
      const message = fail(what, reason, next);
      setStatus({ ...said(message), tone: 'danger' });
      toast.error(message);
    };
    const result = await action.run({
      scope: 'settings',
      label,
      fail: false,
      // 只读：Esc / 返回键可取消，请求一起中止
      cancellable: true,
      task: async (signal) => {
        try {
          const done = await task(signal);
          if (!signal.aborted) setStatus({ ...said(done), tone: 'success' });
        } catch (cause: unknown) {
          if (!signal.aborted) failed(errorMessage(cause));
        }
      },
    });
    if (result.cancelled === true) setStatus(said(uiCopy.back.cancelled));
    // task 内部的失败已就地提示；走到这里的只剩超时
    else if (result.error !== null) failed(result.error);
  }

  const test = (): Promise<void> =>
    request(copy.testing, copy.testWhat, copy.testNext, async (signal) => {
      const probe = await probeAiClient(await loadAiClient(storage), signal);
      if (!signal.aborted) toast.success(copy.testOk);
      return copy.testDetail(probe.tools, probe.streaming);
    });

  const readModels = (): Promise<void> =>
    request(copy.modelsLoading, copy.modelsWhat, copy.modelsNext, async (signal) => {
      const url = baseUrl.current();
      const ids = await loadAiModels(storage, url, signal);
      if (!signal.aborted) setModels({ origin: originOf(url), ids });
      return ids.length === 0 ? copy.modelsEmpty : copy.modelsLoaded(ids.length);
    });

  const keyView = keyStatus(keyInfo, keyBusy, keySaveError, needsKey);
  const hasBaseUrl = baseUrl.input.value.trim() !== '';
  const hasModel = model.input.value.trim() !== '';
  // 换了服务后旧的模型列表不再适用
  const modelIds = models !== null && models.origin === originOf(baseUrl.input.value) ? models.ids : [];
  const providerLabel = provider?.label ?? (hasBaseUrl || customPicked ? copy.providerCustom : copy.providerPlaceholder);

  return (
    <SettingsSection title={copy.serviceTitle} dataRole="ai-settings">
      <p className="text-xs text-muted">{copy.intro}</p>
      {isWebApp() && (
        <p className="text-xs text-muted" data-role="ai-web-note">
          {copy.webNote}
        </p>
      )}
      <Field label={copy.providerLabel}>
        <Select value={provider?.id ?? (hasBaseUrl || customPicked ? CUSTOM : '')} onValueChange={pickProvider}>
          <SelectTrigger aria-label={copy.providerLabel} data-role="ai-provider">
            <span>{providerLabel}</span>
          </SelectTrigger>
          <SelectContent className="overflow-y-auto">
            {AI_PROVIDERS.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.label}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM}>{copy.providerCustom}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label={copy.baseUrlLabel}>
        <Input ref={baseUrlRef} data-role="ai-base-url" inputMode="url" {...baseUrl.input} placeholder={copy.baseUrlPlaceholder} />
      </Field>
      <Field label={copy.keyLabel} hint={needsKey ? copy.keyHint : copy.keyHintOptional}>
        <Input
          data-role="ai-api-key"
          type="password"
          autoComplete="new-password"
          value={keyDraft}
          placeholder={keyPlaceholder(keyInfo)}
          onChange={(event) => updateDraft(event.target.value)}
          onBlur={() => void commitKey()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </Field>
      <StatusLine
        dataRole="ai-key-state"
        tone={keyView.tone}
        action={
          keyInfo !== null &&
          keyInfo.secret.state !== 'empty' && (
            <Button size="sm" variant="ghost" data-role="ai-key-clear" disabled={keyBusy} onClick={() => void clearKey()}>
              {copy.keyClear}
            </Button>
          )
        }
      >
        {keyView.text}
      </StatusLine>
      <Field label={copy.modelLabel}>
        {modelIds.length === 0 ? (
          <Input data-role="ai-model" {...model.input} placeholder={copy.modelPlaceholder} />
        ) : (
          <Combobox
            dataRole="ai-model"
            items={modelOptions(modelIds, model.input.value)}
            keyOf={(id) => id}
            value={model.input.value}
            onValueChange={model.set}
            onSelect={(id) => {
              model.set(id);
              void model.commit();
            }}
            onBlur={() => void model.commit()}
            renderItem={(id) => <span className="truncate">{modelIds.includes(id) ? id : copy.modelTyped(id)}</span>}
            placeholder={copy.modelPlaceholder}
            ariaLabel={copy.modelLabel}
          />
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" data-role="ai-test" loading={action.busy} disabled={!hasBaseUrl || !hasModel} onClick={() => void test()}>
          {copy.testButton}
        </Button>
        <Button size="sm" variant="secondary" data-role="ai-models" disabled={action.busy || !hasBaseUrl} onClick={() => void readModels()}>
          {copy.modelsButton}
        </Button>
      </div>
      {status !== null && (
        <StatusLine dataRole="ai-status" at={status.at} tone={status.tone ?? 'muted'}>
          {status.text}
        </StatusLine>
      )}
    </SettingsSection>
  );
}
