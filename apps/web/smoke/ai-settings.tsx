// 设置 → AI、设置搜索与助手入口的真实渲染用例。
import { useState } from 'react';
import { DEFAULT_SETTINGS, MemoryStorage, validatedStorage, writeSettings, type AppSettings, type Storage } from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { featureVisible } from '../src/channel.ts';
import { Combobox } from '../src/components/ui/combobox.tsx';
import { ConfirmDialogHost } from '../src/components/ui/confirm-dialog.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { aiCopy } from '../src/copy/settings-ai.ts';
import { settingsPageCopy } from '../src/copy/settings-page.ts';
import { timeCopy } from '../src/copy/settings-time.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { AiCard } from '../src/screens/settings/ai-card.tsx';
import { TimeCard } from '../src/screens/settings/time-card.tsx';
import { searchSettings, type SettingHit } from '../src/screens/settings-search.ts';
import { blurInput, clickByText, flush, mount, pressEnter, setInputValue, waitFor } from './kit.tsx';
import { seedForApp } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DEEPSEEK = 'https://api.deepseek.com';
const OPENAI = 'https://api.openai.com';
const OLLAMA = 'http://localhost:11434';
const CUSTOM = 'https://ai.example.com';
const KEY = 'sk-deepseek-0001';
const CUSTOM_KEY = 'sk-example-0002';

async function aiCardCases(check: Check): Promise<void> {
  const storage: Storage = validatedStorage(new MemoryStorage());
  await writeSettings(storage, { aiBaseUrl: DEEPSEEK, aiModel: 'deepseek-chat' });
  let latest: AppSettings = { ...DEFAULT_SETTINGS, aiBaseUrl: DEEPSEEK, aiModel: 'deepseek-chat' };
  function Host() {
    const [settings, setSettings] = useState(latest);
    return (
      <>
        <AiCard
          storage={storage}
          settings={settings}
          onPatch={async (patch) => {
            await writeSettings(storage, patch);
            latest = { ...latest, ...patch };
            setSettings(latest);
          }}
        />
        <ConfirmDialogHost />
      </>
    );
  }
  const requests: Array<{ url: string; auth: string | undefined }> = [];
  let respond: (url: string) => Response = () => new Response('', { status: 500 });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string> }) => {
    requests.push({ url, auth: init.headers['Authorization'] });
    return respond(url);
  }) as unknown as typeof fetch;

  const view = mount(<Host />);
  try {
    await flush(8);
    const role = (name: string): HTMLElement | null => view.container.querySelector<HTMLElement>(`[data-role="${name}"]`);
    const text = (name: string): string => role(name)?.textContent ?? '';
    const type = async (name: string, value: string, leave = true): Promise<void> => {
      const input = role(name);
      if (input === null) return;
      setInputValue(input, value);
      await flush(2);
      if (leave) blurInput(input);
      await flush(6);
    };
    const value = (name: string): string => (role(name) as HTMLInputElement | null)?.value ?? '';
    const placeholder = (): string => (role('ai-api-key') as HTMLInputElement | null)?.placeholder ?? '';
    const storedKey = async (origin: string): Promise<string | undefined> => {
      const raw = (await storage.readMeta('ai_services_v1')) ?? '{}';
      return (JSON.parse(raw) as { services?: Record<string, { secret: string }> }).services?.[origin]?.secret;
    };
    const arrow = (): HTMLButtonElement | null => view.container.querySelector(`[aria-label="${aiCopy.modelsToggleAria}"]`);
    const modelNames = (): string[] =>
      [...view.container.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => option.textContent ?? '');
    const expanded = (): boolean => role('ai-model')?.getAttribute('aria-expanded') === 'true';
    const key = (target: HTMLElement | null | undefined, name: string): void =>
      void target?.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    /** 展开服务商选单，返回选项。 */
    const openProviders = async (): Promise<HTMLElement[]> => {
      role('ai-provider')?.focus();
      key(role('ai-provider'), 'Enter');
      await flush(6);
      return [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    };
    const pickProvider = async (label: string): Promise<string> => {
      const option = (await openProviders()).find((item) => (item.textContent ?? '').includes(label));
      option?.focus();
      key(option, 'Enter');
      await flush(12);
      return option?.textContent ?? '(无)';
    };

    const emptyState = text('ai-key-state');
    await type('ai-api-key', KEY);
    const saved = await storedKey(DEEPSEEK);
    await type('ai-api-key', 'sk-typo', false);
    await type('ai-api-key', '');
    check(
      'AI 密钥：离开输入框才保存，状态与占位符只显示末 4 位；输入又删掉不清除已保存的密钥',
      emptyState.includes(aiCopy.keyEmpty) &&
        saved === `enc:v1:smoke(${KEY})` &&
        (await storedKey(DEEPSEEK)) === saved &&
        text('ai-key-state').includes(aiCopy.keyWithTail(aiCopy.keyEncrypted, '0001')) &&
        placeholder() === aiCopy.keyPlaceholderTail('0001') &&
        value('ai-api-key') === '' &&
        !view.container.innerHTML.includes(KEY),
      `状态=${text('ai-key-state')} 占位=${placeholder()} 落库=${(await storedKey(DEEPSEEK)) ?? '(无)'}`,
    );

    // 换到要求密钥的别家：旧密钥不发，状态与测试都说明
    await type('ai-base-url', `${OPENAI}/v1`);
    const other = text('ai-key-state');
    role('ai-test')?.click();
    await waitFor(() => text('ai-status').includes(aiCopy.keyMissing), 40);
    check(
      'AI 密钥：换了服务后显示未保存，测试连接说明缺密钥，不把原来的发出去',
      other.includes(aiCopy.keyEmpty) && !other.includes('0001') && text('ai-status').includes(aiCopy.keyMissing) && requests.length === 0,
      `状态=${other} 测试=${text('ai-status')} 请求=${requests.length}`,
    );

    // 太短的密钥不显示末尾；保存它不影响另一家
    await type('ai-api-key', 'sk-short');
    check(
      'AI 密钥：太短时不显示末尾，各服务分开保存',
      text('ai-key-state').includes(aiCopy.keyEncrypted) &&
        !text('ai-key-state').includes('hort') &&
        placeholder() === aiCopy.keyPlaceholderSaved &&
        (await storedKey(OPENAI)) === 'enc:v1:smoke(sk-short)' &&
        (await storedKey(DEEPSEEK)) === saved,
      `状态=${text('ai-key-state')} 占位=${placeholder()}`,
    );

    // 换到本机服务：不要求密钥，请求不带密钥
    await type('ai-base-url', `${OLLAMA}/v1`);
    respond = () =>
      new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: '1', function: { name: 'ping', arguments: '{}' } }] } }] })}\n\ndata: [DONE]\n\n`,
        { status: 200 },
      );
    role('ai-test')?.click();
    await waitFor(() => text('ai-status').includes(aiCopy.testOk), 40);
    check(
      'AI 测试连接：本机服务没有密钥也能测，写明函数调用与逐字显示是否可用，旧密钥不外发',
      text('ai-status').includes(aiCopy.testDetail(true, true)) && requests.length === 1 && requests[0]?.auth === undefined,
      `${text('ai-status')} 授权头=${requests[0]?.auth ?? '(无)'}`,
    );

    // 读取失败：说明原因，仍可手动填写
    respond = () => new Response('', { status: 404 });
    arrow()?.click();
    await waitFor(() => text('ai-models-state') !== '', 40);
    const failure = text('ai-models-state');
    arrow()?.click();
    await flush(2);
    await type('ai-model', 'my-model');
    check(
      'AI 模型：服务不提供列表时说明，并提示手动填写，填写后照常保存',
      failure.includes('不提供模型列表') && failure.includes(aiCopy.modelsNext) && latest.aiModel === 'my-model',
      `${failure || '(无说明)'} 模型=${latest.aiModel}`,
    );

    // 输入不读列表；点箭头才读，读完列出全部
    respond = () => new Response('{"data":[{"id":"qwen3"},{"id":"llama4"}]}', { status: 200 });
    const before = requests.length;
    role('ai-model')?.focus();
    await type('ai-model', 'llama4');
    const quiet = requests.length === before && !expanded();
    arrow()?.click();
    await waitFor(() => modelNames().length > 0 && !(view.container.textContent ?? '').includes(aiCopy.modelsLoading), 40);
    await flush(4);
    const listed = modelNames();
    check(
      'AI 模型：没读过列表时输入不发请求；点箭头读取并列出全部，当前模型排最前，之前的失败说明收起',
      quiet &&
        requests.length === before + 1 &&
        requests.at(-1)?.url === `${OLLAMA}/v1/models` &&
        expanded() &&
        listed.join('|') === 'llama4|qwen3' &&
        role('ai-models-state') === null,
      `输入时未请求=${quiet} 请求=${requests.length - before} 候选=${listed.join('|') || '(无)'}`,
    );

    role('ai-model')?.focus();
    await type('ai-model', 'qw', false);
    const options = [...view.container.querySelectorAll<HTMLElement>('[role="option"]')];
    options.find((option) => option.textContent === 'qwen3')?.click();
    await flush(6);
    check(
      'AI 模型：读取后按输入筛选，输入的名称排最前，选中即保存并收起，不重复读取',
      options.map((option) => option.textContent).join('|') === `${aiCopy.modelTyped('qw')}|qwen3` &&
        latest.aiModel === 'qwen3' &&
        !expanded() &&
        requests.length === before + 1,
      `候选=${options.map((option) => option.textContent).join('|') || '(无)'} 模型=${latest.aiModel}`,
    );

    // 列表里没有的模型：聚焦后直接回车不改动
    await type('ai-model', 'my-model');
    role('ai-model')?.blur();
    role('ai-model')?.focus();
    await flush(4);
    const reopened = expanded();
    key(role('ai-model'), 'Enter');
    await flush(6);
    check(
      'AI 模型：列表里没有的模型，聚焦展开后直接按回车不会换成别的',
      reopened && latest.aiModel === 'my-model',
      `展开=${reopened} 模型=${latest.aiModel}`,
    );
    if (role('ai-model') !== null) blurInput(role('ai-model') as HTMLElement);
    await flush(4);

    // 换服务商：第一次用的要重选模型，换回来时模型与密钥都恢复
    await pickProvider('Kimi');
    const fresh = `${latest.aiBaseUrl}/${latest.aiModel}`;
    await type('ai-model', 'kimi-latest');
    const picked = await pickProvider('DeepSeek');
    const restored = { url: latest.aiBaseUrl, model: latest.aiModel, state: text('ai-key-state') };
    await pickProvider('Kimi');
    check(
      'AI 服务商：没用过的清空模型，换回用过的恢复模型与密钥，选单标出已存密钥',
      fresh === 'https://api.moonshot.cn/v1/' &&
        picked.includes(aiCopy.providerKeySaved) &&
        restored.url === DEEPSEEK &&
        restored.model === 'deepseek-chat' &&
        restored.state.includes(aiCopy.keyWithTail(aiCopy.keyEncrypted, '0001')) &&
        latest.aiModel === 'kimi-latest' &&
        text('ai-key-state').includes(aiCopy.keyEmpty),
      `新=${fresh} 换回=${JSON.stringify(restored)} 再换=${latest.aiModel}`,
    );

    // 自定义地址：保存过后进选单，能换回来，也能移除
    await pickProvider(aiCopy.providerCustom);
    const cleared = latest.aiBaseUrl === '' && latest.aiModel === '' && role('ai-service-forget') === null;
    await type('ai-base-url', `${CUSTOM}/v1`);
    await type('ai-api-key', CUSTOM_KEY);
    await type('ai-model', 'example-1');
    await pickProvider('DeepSeek');
    const noForget = role('ai-service-forget') === null;
    await pickProvider('ai.example.com');
    check(
      'AI 服务商：保存过的自定义地址出现在选单里，换回来恢复地址、模型与密钥',
      cleared &&
        noForget &&
        latest.aiBaseUrl === `${CUSTOM}/v1` &&
        latest.aiModel === 'example-1' &&
        text('ai-key-state').includes('0002') &&
        text('ai-provider').includes('ai.example.com'),
      `清空=${cleared} 地址=${latest.aiBaseUrl} 模型=${latest.aiModel} 状态=${text('ai-key-state')}`,
    );

    role('ai-service-forget')?.click();
    await flush(6);
    const forgetAsked = (document.body.textContent ?? '').includes(aiCopy.serviceForgetDescription('ai.example.com'));
    clickByText(document.body, '取消');
    await flush(6);
    const forgetKept = (await storedKey(CUSTOM)) === `enc:v1:smoke(${CUSTOM_KEY})` && latest.aiBaseUrl === `${CUSTOM}/v1`;
    role('ai-service-forget')?.click();
    await flush(6);
    document.querySelector<HTMLElement>('[data-role="confirm-action"]')?.click();
    await flush(10);
    const forgotten = (await storedKey(CUSTOM)) === undefined && latest.aiBaseUrl === '' && latest.aiModel === '';
    const left = (await openProviders()).map((item) => item.textContent ?? '');
    key(document.activeElement as HTMLElement | null, 'Escape');
    await flush(6);
    check(
      'AI 服务商：移除自定义服务先确认，取消不删；确认后连密钥删除、清空表单并从选单消失，别家的还在',
      forgetAsked &&
        forgetKept &&
        forgotten &&
        role('ai-service-forget') === null &&
        left.length > 0 &&
        !left.some((item) => item.includes('ai.example.com')) &&
        (await storedKey(DEEPSEEK)) === saved,
      `确认=${forgetAsked} 取消保留=${forgetKept} 已删=${forgotten} 选单=${left.join('|')}`,
    );

    // 清除密钥要确认，只清当前服务
    await pickProvider('DeepSeek');
    role('ai-key-clear')?.click();
    await flush(6);
    const asked = (document.body.textContent ?? '').includes(aiCopy.keyClearDescription);
    clickByText(document.body, '取消');
    await flush(6);
    const kept = await storedKey(DEEPSEEK);
    role('ai-key-clear')?.click();
    await flush(6);
    document.querySelector<HTMLElement>('[data-role="confirm-action"]')?.click();
    await flush(8);
    check(
      'AI 密钥：「清除密钥」先确认，取消不清；确认后只清当前服务，按钮收起',
      asked &&
        kept === saved &&
        (await storedKey(DEEPSEEK)) === '' &&
        (await storedKey(OPENAI)) === 'enc:v1:smoke(sk-short)' &&
        role('ai-key-clear') === null &&
        text('ai-key-state').includes(aiCopy.keyEmpty),
      `确认=${asked} 取消后=${kept === saved} 清除后=${(await storedKey(DEEPSEEK)) ?? '(无)'}`,
    );
  } finally {
    view.root.unmount();
    view.container.remove();
    globalThis.fetch = realFetch;
    toast.dismiss();
    await flush(4);
  }
}

/** 可搜索下拉框的默认用法：没有箭头与底栏，聚焦或输入即展开。 */
async function comboboxCase(check: Check): Promise<void> {
  const picked: string[] = [];
  function Host() {
    const [value, setValue] = useState('');
    return (
      <Combobox
        items={['甲一', '甲二', '乙一'].filter((item) => item.includes(value))}
        keyOf={(item) => item}
        value={value}
        onValueChange={setValue}
        onSelect={(item) => void picked.push(item)}
        ariaLabel="测试"
      />
    );
  }
  const view = mount(<Host />);
  await flush(2);
  const input = view.container.querySelector<HTMLInputElement>('input') as HTMLInputElement;
  const shown = (): string => [...view.container.querySelectorAll('[role="option"]')].map((item) => item.textContent).join('|');
  const press = async (key: string): Promise<void> => {
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await flush(2);
  };
  const plain = shown() === '' && view.container.querySelector('button') === null;
  input.focus();
  await flush(2);
  const focused = shown();
  await press('Escape');
  const escaped = shown();
  setInputValue(input, '甲');
  await flush(2);
  const typed = shown();
  await press('ArrowDown');
  await press('Enter');
  check(
    '可搜索下拉框：默认聚焦与输入都展开，Esc 收起，方向键与回车选中',
    plain && focused === '甲一|甲二|乙一' && escaped === '' && typed === '甲一|甲二' && picked.join() === '甲二' && shown() === '',
    `聚焦=${focused} Esc=${escaped || '(收起)'} 输入=${typed} 选中=${picked.join()}`,
  );
  view.root.unmount();
  view.container.remove();
}

async function timeZoneSwitchCase(check: Check): Promise<void> {
  const patches: Array<Partial<AppSettings>> = [];
  const view = mount(
    <TimeCard
      onChanged={() => undefined}
      settings={{ ...DEFAULT_SETTINGS, autoTimeZone: false }}
      onPatch={async (patch) => void patches.push(patch)}
      storage={validatedStorage(new MemoryStorage())}
      semesterId={null}
    />,
  );
  await flush(4);
  const control = view.container.querySelector<HTMLElement>(`[role="switch"][aria-label="${timeCopy.autoTimeZone}"]`);
  const off = control?.getAttribute('aria-checked');
  control?.click();
  await flush(4);
  check(
    '「时区跟随设备」是开关，切换后保存',
    off === 'false' && JSON.stringify(patches) === '[{"autoTimeZone":true}]' && view.container.querySelector('input[type="checkbox"]:not([aria-hidden])') === null,
    `开关=${off ?? '(无)'} 保存=${JSON.stringify(patches)}`,
  );
  view.root.unmount();
  view.container.remove();
}

/** 全部可搜的设置项：从几个常见字出发，用搜到的名称里的字继续搜，直到没有新的。 */
function allHits(): SettingHit[] {
  const found = new Map<string, SettingHit>();
  const queue = [...'设时导a'];
  const tried = new Set<string>();
  for (let word = queue.shift(); word !== undefined; word = queue.shift()) {
    if (tried.has(word)) continue;
    tried.add(word);
    for (const hit of searchSettings(word)) {
      const key = `${hit.group}/${hit.setting ?? ''}`;
      if (found.has(key)) continue;
      found.set(key, hit);
      queue.push(...hit.label);
    }
  }
  return [...found.values()];
}

async function searchCases(check: Check): Promise<void> {
  await seedForApp();
  const app = mount(<App />);
  await flush(24);
  if (clickByText(document.body, updateDialogCopy.noticeDevContinue) || clickByText(document.body, updateDialogCopy.noticeBetaContinue)) {
    await flush(8);
  }
  const root = app.container;

  if (featureVisible('ai')) {
    const entry = root.querySelector<HTMLElement>('[data-role="open-assistant"]');
    entry?.click();
    await flush(10);
    check(
      '手机工具栏有 AI 助手入口，点击打开面板',
      entry !== null && (entry.getAttribute('aria-label') ?? '') !== '' && document.querySelector('[data-role="assistant-panel"]') !== null,
      entry === null ? '(无入口)' : '',
    );
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(8);
  }

  const search = (): HTMLElement | null => root.querySelector<HTMLElement>('[data-role="settings-search"]');
  const results = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[data-role="settings-search-hit"]')];
  const activeGroup = (): string => {
    const nav = root.querySelector<HTMLElement>('nav:has([data-role="settings-search"])');
    // 窄屏进了分组时清单藏起
    if (nav === null || !nav.classList.contains('hidden')) return '';
    return root.querySelector<HTMLElement>('[data-role="settings-nav-item"][aria-current="page"]')?.dataset['group'] ?? '';
  };
  const page = (): string => (root.querySelector('[data-role="bottom-nav"] button[aria-current="true"]')?.textContent ?? '').trim();
  const query = async (text: string): Promise<void> => {
    const input = search();
    if (input !== null) setInputValue(input, text);
    await flush(3);
  };
  const toList = async (title: string): Promise<void> => {
    clickByText(root, title);
    await flush(4);
    root.querySelector<HTMLElement>('[data-role="settings-nav-back"]')?.click();
    await flush(3);
  };

  await toList('设置');
  await query('没有这一项');
  const none = (root.textContent ?? '').includes(settingsPageCopy.search.empty) && results().length === 0;
  await query('导出备份');
  results()[0]?.click();
  await flush(10);
  check(
    '设置搜索：没有结果时说明；能搜到存储与同步类的项，选中后打开分组',
    none && page() === '设置' && activeGroup() === 'storage',
    `空态=${none} 当前=${page()}/${activeGroup() || '(清单)'}`,
  );
  await toList('设置');
  const cleared = (search() as HTMLInputElement | null)?.value === '';
  await query(timeCopy.autoTimeZone);
  const input = search();
  if (input !== null) pressEnter(input);
  await flush(10);
  check(
    '设置搜索：回到清单后再搜，回车打开第一项，用过后输入框清空',
    cleared && page() === '设置' && activeGroup() === 'time',
    `清空=${cleared} 当前=${page()}/${activeGroup() || '(清单)'}`,
  );

  // 逐项打开：分组对得上，且名称能在分组里找到并滚动到眼前
  const proto = window.Element.prototype;
  const realScroll = proto.scrollIntoView;
  // 标题后面可能跟着数量或格式说明（各在自己的标签里），只取节点自己的文字
  const ownText = (node: Element): string =>
    [...node.childNodes]
      .filter((child) => child.nodeType === 3)
      .map((child) => child.textContent ?? '')
      .join('')
      .trim();
  let revealed: string[] = [];
  proto.scrollIntoView = function (this: Element) {
    revealed.push(ownText(this));
  };
  const unopened: string[] = [];
  const missed: string[] = [];
  const hits = allHits();
  for (const hit of hits) {
    await toList('设置');
    await query(hit.label);
    revealed = [];
    results()
      .find((node) => node.textContent === `${hit.label}${hit.where}`)
      ?.click();
    await flush(6);
    const opened = page() === '设置' && activeGroup() === hit.group;
    if (!opened) unopened.push(`${hit.where}/${hit.label}`);
    if (hit.setting === undefined || revealed.includes(hit.setting)) continue;
    const shown = [...root.querySelectorAll('section *')].filter((node) => ownText(node) === hit.setting);
    missed.push(`${hit.where}/${hit.label}（滚动到 ${revealed.join('|') || '无'}；界面上是 ${shown.map((node) => node.tagName.toLowerCase()).join('>') || '无'}）`);
  }
  proto.scrollIntoView = realScroll;
  check('设置搜索：每一项都能打开对应分组', hits.length > 30 && unopened.length === 0, `共 ${hits.length} 项；${unopened.join('、') || '全部打开'}`);
  check('设置搜索：打开分组后滚动到同名的那一项', hits.length > 30 && missed.length === 0, missed.join('、') || '全部找到');
  app.root.unmount();
  app.container.remove();
}

export async function runAiSettingsCases(check: Check): Promise<void> {
  await aiCardCases(check);
  await comboboxCase(check);
  await timeZoneSwitchCase(check);
  await searchCases(check);
}
