// 用例的起点：每个用例在自己的进程里启动，从同一份种子数据与已打开的应用开始。
import { validatedStorage, writeSettings } from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { NOTICE_DEV } from '../src/components/app-dialogs.tsx';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setLanDiscoveryScannerForTests } from '../src/lan-sync-discovery.ts';
import { setSecretStoreForTests } from '../src/lib/credentials.ts';
import { SEEN_NOTICES_META_KEY } from '../src/lib/meta-keys.ts';
import { flush, mount, openSettingsPage, seed, settingsPanel, waitFor } from './kit.tsx';

/** 平台能力的桩：局域网发现用固定列表，密钥库用可还原的假密文。 */
export function installPlatformStubs(): void {
  setLanDiscoveryScannerForTests(async () => [
    { name: '书房电脑', host: '192.168.1.5', port: 8765, seenAt: Date.now() },
  ]);

  // WebDAV 密码：平台密钥库用确定性桩替代（冒烟只验证信封与界面状态，不做真实密码学）
  setSecretStoreForTests({
    encrypt: async (value: string) => `smoke(${value})`,
    decrypt: async (ciphertext: string) => {
      const matched = /^smoke\((.*)\)$/s.exec(ciphertext);
      if (matched === null) throw new Error('冒烟桩：密文不认识');
      return matched[1] as string;
    },
    isAvailable: async () => true,
  });
}

export interface SeededApp {
  seededMonday: string;
  overdueTodoId: string;
  todayText: string;
  holidayStartText: string;
  holidaySecondText: string;
}

/** 写入种子数据：开发版提示已看过，显示周末，窗口从今天起铺满 7 天。 */
export async function seedForApp(): Promise<SeededApp> {
  const seeded = await seed();
  const storage = validatedStorage(await openIndexedDbStorage());
  await writeSettings(storage, { hideWeekends: false });
  await storage.writeMeta(SEEN_NOTICES_META_KEY, JSON.stringify([NOTICE_DEV]));
  return {
    seededMonday: seeded.monday,
    overdueTodoId: seeded.overdueTodoId,
    todayText: seeded.today,
    holidayStartText: seeded.holidayStart,
    holidaySecondText: seeded.holidaySecond,
  };
}

/** 写入种子数据并打开应用，停在课表页。 */
export async function openSession() {
  const seeded = await seedForApp();
  const view = mount(<App />);
  await flush(20);
  /** 点当前分组里的「复制诊断信息」，返回写进剪贴板的内容；剪贴板用完还原 */
  const copyDiagnostics = async (): Promise<string> => {
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard');
    let copied = '';
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { copied = text; } },
    });
    view.container.querySelector<HTMLElement>('[data-role="copy-diagnostics"]')?.click();
    await waitFor(() => copied !== '');
    await flush(4);
    if (original === undefined) Reflect.deleteProperty(window.navigator, 'clipboard');
    else Object.defineProperty(window.navigator, 'clipboard', original);
    return copied;
  };
  const gotoSettings = async (): Promise<void> => {
    await openSettingsPage(view.container);
  };
  const groupPanelText = (): string => settingsPanel(view.container)?.textContent ?? '';
  const windowNav = (): HTMLElement | null => view.container.querySelector('[data-role="window-nav"]');
  const windowStartOf = (): string => windowNav()?.getAttribute('data-window-start') ?? '(无)';
  return { view, ...seeded, copyDiagnostics, gotoSettings, groupPanelText, windowNav, windowStartOf };
}
