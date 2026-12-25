import { useEffect, useRef, useState } from 'react';
import { probeAiClient, type AppSettings, type Storage } from '@dawn-tick/core';
import { SettingsSection } from '../../components/settings-section.tsx';
import { Button } from '../../components/ui/button.tsx';
import { confirmAction } from '../../components/ui/confirm-dialog.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../../components/ui/controls.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { PasswordInput } from '../../components/ui/password-input.tsx';
import { StatusLine, type StatusMessage, type StatusTone } from '../../components/ui/status-line.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { fail } from '../../copy/common.ts';
import { aiCopy as copy } from '../../copy/settings-ai.ts';
import { uiCopy } from '../../copy/ui.ts';
import { useAction } from '../../lib/action.ts';
import { readAiKey, saveAiKey, type AiKeyInfo } from '../../lib/ai-key.ts';
import { AI_PROVIDERS, originOf, providerOf } from '../../lib/ai-providers.ts';
import { forgetAiService, listAiServices, onAiKeyChange, switchAiService, type SavedAiService } from '../../lib/ai-services.ts';
import { loadAiClient } from '../../lib/ai.ts';
import { isWebApp } from '../../lib/capabilities.ts';
import { errorMessage } from '../../lib/errors.ts';
import { secretTail } from '../../lib/secret-tail.ts';
import { useTextDraft } from '../../lib/use-text-draft.ts';
import { logWarn } from '../../log.ts';
import { AiModelField } from './ai-model-field.tsx';
import { said } from './format.ts';

export interface AiCardProps {
  storage: Storage;
  settings: AppSettings;
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
}

const CUSTOM = 'custom';

const hostOf = (origin: string): string => origin.replace(/^https?:\/\//, '');

interface KeyView {
  text: string;
  tone: StatusTone;
}

function keyStatus(info: AiKeyInfo | null, busy: boolean, saveError: string | null, needsKey: boolean): KeyView {
  if (busy) return { text: copy.keySaving, tone: 'muted' };
  if (saveError !== null) return { text: saveError, tone: 'danger' };
  if (info === null) return { text: copy.keyReading, tone: 'muted' };
  const { secret } = info;
  const tail = secretTail(secret.password);
  const withTail = (text: string): string => (tail === null ? text : copy.keyWithTail(text, tail));
  if (secret.state === 'error') return { text: copy.keyDecryptFailed, tone: 'danger' };
  if (secret.state === 'plaintext') {
    return { text: withTail(secret.encryptionAvailable ? copy.keyEncryptFailed : copy.keyPlaintext), tone: 'danger' };
  }
  if (secret.state === 'encrypted' || secret.state === 'migrated') return { text: withTail(copy.keyEncrypted), tone: 'success' };
  if (!needsKey) return { text: copy.keyOptional, tone: 'muted' };
  return secret.encryptionAvailable ? { text: copy.keyEmpty, tone: 'muted' } : { text: copy.keyNoEncryption, tone: 'danger' };
}

function keyPlaceholder(info: AiKeyInfo | null): string {
  if (info === null) return '';
  const { state, password } = info.secret;
  if (state === 'error') return copy.keyPlaceholderReenter;
  if (state !== 'empty') {
    const tail = secretTail(password);
    return tail === null ? copy.keyPlaceholderSaved : copy.keyPlaceholderTail(tail);
  }
  return copy.keyPlaceholder;
}

/**
 * 设置 → AI：服务商、接口地址、模型与密钥。
 * 每个服务的模型与密钥各存一份，换回来时直接可用。
 * 密钥与 WebDAV 密码同一套加密存储：只显示末 4 位，离开输入框才保存；清空输入框不会清除已保存的密钥。
 */
export function AiCard({ storage, settings, onPatch }: AiCardProps) {
  const action = useAction();
  const baseUrl = useTextDraft(settings.aiBaseUrl, (aiBaseUrl) => onPatch({ aiBaseUrl }));
  const model = useTextDraft(settings.aiModel, (aiModel) => onPatch({ aiModel }));
  const [status, setStatus] = useState<StatusMessage | null>(null);
  const [services, setServices] = useState<SavedAiService[]>([]);
  const [customPicked, setCustomPicked] = useState(false);
  const [keyInfo, setKeyInfo] = useState<AiKeyInfo | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keySaveError, setKeySaveError] = useState<string | null>(null);
  const draftRef = useRef('');
  const switchRef = useRef(0);
  const baseUrlRef = useRef<HTMLInputElement | null>(null);

  const provider = providerOf(baseUrl.input.value);
  const needsKey = provider?.needsKey ?? true;

  useEffect(() => {
    let alive = true;
    const read = async (): Promise<void> => {
      const info = await readAiKey(storage, settings.aiBaseUrl);
      // 在密钥之后读：旧版保存的密钥这时才归入服务
      const saved = await listAiServices(storage).catch(() => []);
      if (!alive) return;
      setKeyInfo(info);
      setServices(saved);
    };
    void read();
    const off = onAiKeyChange(() => void read());
    return () => {
      alive = false;
      off();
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

  /** 换到另一个服务：先记下现在的，再填上那个服务上次的配置。 */
  async function moveTo(url: string): Promise<void> {
    const turn = ++switchRef.current;
    const saved = await switchAiService(storage, {
      from: { baseUrl: baseUrl.current(), model: model.current() },
      to: url,
      typed: false,
    }).catch(switchFailed);
    // 等待期间又换了一次，以后一次为准
    if (turn !== switchRef.current) return;
    baseUrl.set(saved?.baseUrl ?? url);
    // 模型名称各家不同，没用过的服务要重选
    model.set(saved?.model ?? '');
    await baseUrl.commit();
    await model.commit();
  }

  function switchFailed(cause: unknown): null {
    logWarn('settings', '读取保存的 AI 服务失败', { message: errorMessage(cause) });
    return null;
  }

  function pickProvider(id: string): void {
    setStatus(null);
    setCustomPicked(id === CUSTOM);
    if (id === CUSTOM) {
      void moveTo('');
      // 选单关闭后焦点会回到触发按钮，等它回去再移到地址框
      setTimeout(() => baseUrlRef.current?.focus(), 0);
      return;
    }
    const next = AI_PROVIDERS.find((item) => item.id === id)?.baseUrl ?? services.find((item) => item.origin === id)?.baseUrl;
    if (next !== undefined && originOf(next) !== originOf(baseUrl.current())) void moveTo(next);
  }

  /** 直接改地址也算换服务；新服务没有保存过模型时保留现在的。 */
  async function commitBaseUrl(): Promise<void> {
    const from = settings.aiBaseUrl;
    const to = baseUrl.current();
    await baseUrl.commit();
    if (originOf(from) === originOf(to)) return;
    const saved = await switchAiService(storage, { from: { baseUrl: from, model: model.current() }, to, typed: true }).catch(switchFailed);
    if (saved === null || saved.model === '' || baseUrl.current() !== to) return;
    model.set(saved.model);
    await model.commit();
  }

  async function forgetService(): Promise<void> {
    const url = baseUrl.current();
    const ok = await confirmAction({
      title: copy.serviceForgetTitle,
      description: copy.serviceForgetDescription(hostOf(originOf(url))),
      confirmLabel: copy.serviceForget,
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await forgetAiService(storage, url);
    } catch (cause: unknown) {
      toast.error(fail(copy.serviceForgetWhat, errorMessage(cause), copy.retryLater));
      return;
    }
    setStatus(null);
    baseUrl.set('');
    model.set('');
    await baseUrl.commit();
    await model.commit();
  }

  /** 先保存没离开输入框的改动；返回要请求的地址。 */
  async function saveDrafts(): Promise<string> {
    await commitBaseUrl();
    await model.commit();
    await commitKey();
    return baseUrl.current();
  }

  /** 跑一次可取消的测试请求；失败时写明原因。 */
  async function test(): Promise<void> {
    await saveDrafts();
    setStatus(said(copy.testing));
    const failed = (reason: string): void => {
      const message = fail(copy.testWhat, reason, copy.testNext);
      setStatus({ ...said(message), tone: 'danger' });
      toast.error(message);
    };
    const result = await action.run({
      scope: 'settings',
      label: copy.testing,
      fail: false,
      // 只读：Esc / 返回键可取消，请求一起中止
      cancellable: true,
      task: async (signal) => {
        try {
          const probe = await probeAiClient(await loadAiClient(storage), signal);
          if (signal.aborted) return;
          toast.success(copy.testOk);
          setStatus({ ...said(copy.testDetail(probe.tools, probe.streaming)), tone: 'success' });
        } catch (cause: unknown) {
          if (!signal.aborted) failed(errorMessage(cause));
        }
      },
    });
    if (result.cancelled === true) setStatus(said(uiCopy.back.cancelled));
    // task 内部的失败已就地提示；走到这里的只剩超时
    else if (result.error !== null) failed(result.error);
  }

  const keyView = keyStatus(keyInfo, keyBusy, keySaveError, needsKey);
  const hasBaseUrl = baseUrl.input.value.trim() !== '';
  const hasModel = model.input.value.trim() !== '';
  const origin = originOf(baseUrl.input.value);
  const customServices = services.filter((item) => providerOf(item.baseUrl) === null);
  const savedCustom = customServices.find((item) => item.origin === origin);
  const custom = hasBaseUrl || customPicked;
  const providerValue = provider?.id ?? savedCustom?.origin ?? (custom ? CUSTOM : '');
  const providerLabel = provider?.label ?? (savedCustom !== undefined ? hostOf(origin) : custom ? copy.providerCustom : copy.providerPlaceholder);
  const savedNote = (saved: SavedAiService | undefined) =>
    saved?.hasKey === true && <span className="ml-2 text-xs font-normal text-muted">{copy.providerKeySaved}</span>;

  return (
    <SettingsSection title={copy.serviceTitle} dataRole="ai-settings">
      <p className="text-xs text-muted">{copy.intro}</p>
      {isWebApp() && (
        <p className="text-xs text-muted" data-role="ai-web-note">
          {copy.webNote}
        </p>
      )}
      <Field label={copy.providerLabel}>
        <Select value={providerValue} onValueChange={pickProvider}>
          <SelectTrigger aria-label={copy.providerLabel} data-role="ai-provider">
            <span>{providerLabel}</span>
          </SelectTrigger>
          <SelectContent className="overflow-y-auto">
            {AI_PROVIDERS.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.label}
                {savedNote(services.find((saved) => saved.origin === originOf(item.baseUrl)))}
              </SelectItem>
            ))}
            {customServices.map((item) => (
              <SelectItem key={item.origin} value={item.origin}>
                {hostOf(item.origin)}
                {savedNote(item)}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM}>{copy.providerCustom}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label={copy.baseUrlLabel}>
        <Input ref={baseUrlRef} data-role="ai-base-url" inputMode="url" {...baseUrl.input} onBlur={() => void commitBaseUrl()} placeholder={copy.baseUrlPlaceholder} />
      </Field>
      {savedCustom !== undefined && (
        <Button size="sm" variant="ghost" className="self-start" data-role="ai-service-forget" disabled={keyBusy} onClick={() => void forgetService()}>
          {copy.serviceForget}
        </Button>
      )}
      <Field label={copy.keyLabel} hint={needsKey ? copy.keyHint : copy.keyHintOptional}>
        <PasswordInput
          data-role="ai-api-key"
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
      <AiModelField storage={storage} model={model} baseUrl={baseUrl.input.value} prepare={saveDrafts} keyRevision={keyInfo?.usable} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" data-role="ai-test" loading={action.busy} disabled={!hasBaseUrl || !hasModel} onClick={() => void test()}>
          {copy.testButton}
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
