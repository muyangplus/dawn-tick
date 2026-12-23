// 设置 → AI、设置搜索与助手入口的真实渲染用例。
import { useState } from 'react';
import { DEFAULT_SETTINGS, MemoryStorage, validatedStorage, writeSettings, type AppSettings, type Storage } from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { featureVisible } from '../src/channel.ts';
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

type Check = (name: string, ok: boolean, detail?: string) => void;

const DEEPSEEK = 'https://api.deepseek.com';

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
    const storedKey = (): Promise<string | undefined> => storage.readMeta('ai_api_key');

    const emptyState = text('ai-key-state');
    await type('ai-api-key', 'sk-one');
    const saved = await storedKey();
    await type('ai-api-key', 'sk-typo', false);
    await type('ai-api-key', '');
    check(
      'AI 密钥：离开输入框才保存且不回显；输入又删掉不清除已保存的密钥',
      emptyState.includes(aiCopy.keyEmpty) &&
        saved === 'enc:v1:smoke(sk-one)' &&
        (await storedKey()) === saved &&
        text('ai-key-state').includes(aiCopy.keyEncrypted) &&
        (role('ai-api-key') as HTMLInputElement).value === '',
      `状态=${text('ai-key-state')} 落库=${(await storedKey()) ?? '(无)'}`,
    );

    // 换到要求密钥的别家：旧密钥不发，状态与测试都说明
    await type('ai-base-url', 'https://api.openai.com/v1');
    const foreign = text('ai-key-state');
    role('ai-test')?.click();
    await waitFor(() => text('ai-status').includes(DEEPSEEK), 40);
    check(
      'AI 密钥：换了服务后提示密钥属于原来的服务，测试连接不把它发出去',
      foreign.includes(aiCopy.keyForeign(DEEPSEEK)) && text('ai-status').includes(DEEPSEEK) && requests.length === 0,
      `状态=${foreign} 测试=${text('ai-status')} 请求=${requests.length}`,
    );

    // 换到本机服务：不要求密钥，请求不带密钥
    await type('ai-base-url', 'http://localhost:11434/v1');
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

    // 读取模型列表后可以从候选里选，也可以直接用输入的名称
    respond = () => new Response('{"data":[{"id":"qwen3"},{"id":"llama4"}]}', { status: 200 });
    role('ai-models')?.click();
    await waitFor(() => text('ai-status').includes(aiCopy.modelsLoaded(2)), 40);
    const modelInput = role('ai-model');
    modelInput?.focus();
    if (modelInput !== null) setInputValue(modelInput, 'qw');
    await flush(4);
    const options = [...view.container.querySelectorAll<HTMLElement>('[role="option"]')];
    options.find((option) => option.textContent === 'qwen3')?.click();
    await flush(6);
    check(
      'AI 模型：读取列表后按输入筛选，输入的名称排最前，选中即保存',
      requests.at(-1)?.url === 'http://localhost:11434/v1/models' &&
        options.map((option) => option.textContent).join('|') === `${aiCopy.modelTyped('qw')}|qwen3` &&
        latest.aiModel === 'qwen3',
      `候选=${options.map((option) => option.textContent).join('|') || '(无)'} 模型=${latest.aiModel}`,
    );
    respond = () => new Response('', { status: 404 });
    role('ai-models')?.click();
    await waitFor(() => text('ai-status').includes('不提供模型列表'), 40);
    check('AI 模型：服务不提供列表时说明，并提示手动填写', text('ai-status').includes(aiCopy.modelsNext), text('ai-status'));

    // 换服务商：地址跟着换，模型清空重选
    const trigger = role('ai-provider');
    trigger?.focus();
    trigger?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flush(6);
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => (item.textContent ?? '').includes('DeepSeek'));
    option?.focus();
    option?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flush(10);
    check(
      'AI 服务商：选中后填好地址、清空模型；换回原来的服务，已保存的密钥又能用',
      latest.aiBaseUrl === DEEPSEEK && latest.aiModel === '' && text('ai-key-state').includes(aiCopy.keyEncrypted),
      `地址=${latest.aiBaseUrl} 模型=${latest.aiModel || '(空)'} 状态=${text('ai-key-state')}`,
    );

    // 清除密钥要确认
    role('ai-key-clear')?.click();
    await flush(6);
    const asked = (document.body.textContent ?? '').includes(aiCopy.keyClearDescription);
    clickByText(document.body, '取消');
    await flush(6);
    const kept = await storedKey();
    role('ai-key-clear')?.click();
    await flush(6);
    document.querySelector<HTMLElement>('[data-role="confirm-action"]')?.click();
    await flush(8);
    check(
      'AI 密钥：「清除密钥」先确认，取消不清；确认后清掉，按钮收起',
      asked && kept === saved && (await storedKey()) === '' && role('ai-key-clear') === null && text('ai-key-state').includes(aiCopy.keyEmpty),
      `确认=${asked} 取消后=${kept === saved} 清除后=${(await storedKey()) ?? '(无)'}`,
    );
  } finally {
    view.root.unmount();
    view.container.remove();
    globalThis.fetch = realFetch;
    toast.dismiss();
    await flush(4);
  }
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
      const key = `${hit.page}/${hit.group}/${hit.setting ?? ''}`;
      if (found.has(key)) continue;
      found.set(key, hit);
      queue.push(...hit.label);
    }
  }
  return [...found.values()];
}

async function searchCases(check: Check): Promise<void> {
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
    '设置搜索：没有结果时说明；设置页能搜到设备页的项，选中后切页并打开分组',
    none && page() === '设备与同步' && activeGroup() === 'storage',
    `空态=${none} 当前=${page()}/${activeGroup() || '(清单)'}`,
  );
  await toList('设备与同步');
  const cleared = (search() as HTMLInputElement | null)?.value === '';
  await query(timeCopy.autoTimeZone);
  const input = search();
  if (input !== null) pressEnter(input);
  await flush(10);
  check(
    '设置搜索：设备页也能搜，回车打开第一项，用过后输入框清空',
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
    const opened = page() === (hit.page === 'settings' ? '设置' : '设备与同步') && activeGroup() === hit.group;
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
  await timeZoneSwitchCase(check);
  await searchCases(check);
}
