// 局域网同步：配对、发现、重连、网络空态与扫一扫。
import { validatedStorage } from '@dawn-tick/core';
import { lanSyncCopy } from '../src/copy/sync-lan.ts';
import { lanSyncPanelCopy } from '../src/copy/sync-lan-panel.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { LAN_PAIRINGS_META_KEY } from '../src/lib/meta-keys.ts';
import { setLanDiscoveryScannerForTests } from '../src/lan-sync-discovery.ts';
import { formatPairPayload } from '../src/lan-pair-payload.ts';
import { setPairScannerForTests } from '../src/lan-pair-scan.ts';
import { LanSyncBlock } from '../src/screens/settings/lan-sync-block.tsx';
import { LanSyncServerPanel } from '../src/screens/settings/lan-sync-server-panel.tsx';
import {
  defaultLanNetwork,
  formatLanNetworkLine,
  readLanNetworks,
  readStoredLanHost,
  resolveLanHost,
  saveStoredLanHost,
  setLanNetworkListerForTests,
  sortLanNetworks,
  type LanHostStorage,
  type LanNetwork,
} from '../src/lan-sync-network.ts';
import {
  clickByLabel,
  clickByText,
  flush,
  installLanDesktop,
  mount,
  activeSettingsGroup,
  openSettingsPage,
  openSettingsGroup,
  pointerEvent,
  waitFor,
} from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runLanSyncCases(check: Check): Promise<void> {
  const { view, gotoSettings } = await openSession();
  await gotoSettings();
  await openSettingsGroup(view.container, '局域网同步');
  const lanBrowserBlock = view.container.querySelector<HTMLElement>('[data-role="lan-sync"]');
  check(
    '网页版的局域网同步只有说明与帮助入口',
    lanBrowserBlock?.querySelector('[data-role="lan-sync-server-hint"]')?.textContent === lanSyncPanelCopy.browserUnsupported &&
      [...lanBrowserBlock.querySelectorAll('button, input, a')].map((item) => item.getAttribute('data-help-target')).join() === 'lan-web',
    (lanBrowserBlock?.textContent ?? '(无)').slice(0, 60),
  );
  // 配对面板只在桌面与安卓显示：装成桌面端，重新进入这一组
  let uninstallLanDesktop = installLanDesktop();
  await openSettingsPage(view.container);
  await openSettingsGroup(view.container, '局域网同步');
  check(
    '设置页有局域网同步：对方地址、配对码与范围勾选',
    view.container.querySelector('[data-role="lan-sync"]') !== null &&
      [...view.container.querySelectorAll('h2')].some((title) => title.textContent === '局域网同步') &&
      view.container.querySelector('[data-role="lan-sync-peer"]') !== null &&
      view.container.querySelector('[data-role="lan-sync-pair-code"]') !== null &&
      view.container.querySelector('input[aria-label="同步 课表"]') !== null &&
      view.container.querySelector('input[aria-label="同步 待办"]') !== null &&
      view.container.querySelector('input[aria-label="同步 设置"]') !== null &&
      view.container.querySelector('button[aria-label="从对方拉取"]')?.hasAttribute('disabled') === true &&
      view.container.querySelector('button[aria-label="推送到对方"]')?.hasAttribute('disabled') === true,
    (view.container.querySelector('[data-role="lan-sync"]')?.textContent ?? '').slice(0, 60),
  );
  check(
    '桌面端的局域网同步有开启配对，不显示网页版的说明',
    view.container.querySelector('[data-role="lan-sync-server"]') !== null &&
      view.container.querySelector('[data-role="lan-sync-server-hint"]') === null,
    '',
  );
  // —— 多网络识别：候选排序 / 默认选择 / 切换地址（纯逻辑，不依赖真实网卡） ——
  const networkCandidates: LanNetwork[] = [
    { name: 'Tailscale', address: '192.168.9.9', isLan: true, kind: 'vpn', preferred: 0 },
    { name: '以太网', address: '10.0.0.8', isLan: true, kind: 'ethernet', preferred: 1 },
    { name: 'WLAN', address: '192.168.1.23', isLan: true, kind: 'wifi', preferred: 0 },
    { name: 'VMnet8', address: '172.20.9.1', isLan: true, kind: 'vpn', preferred: 2 },
  ];
  const networkOrder = sortLanNetworks(networkCandidates).map((item) => item.address);
  const smokeHostStore = new Map<string, string>();
  const smokeHostStorage: LanHostStorage = {
    getItem: (key) => smokeHostStore.get(key) ?? null,
    setItem: (key, value) => {
      smokeHostStore.set(key, value);
    },
    removeItem: (key) => {
      smokeHostStore.delete(key);
    },
  };
  saveStoredLanHost('10.0.0.8', smokeHostStorage);
  const defaultNetwork = defaultLanNetwork(networkCandidates);
  check(
    '多网络识别：优先 192.168 局域网并降级 VPN，切换地址写入 dt.lan.host',
    defaultNetwork?.address === '192.168.1.23' &&
      networkOrder.join(',') === '192.168.1.23,10.0.0.8,192.168.9.9,172.20.9.1' &&
      formatLanNetworkLine(defaultNetwork).startsWith('网络：192.168.1.23 · Wi-Fi') &&
      readStoredLanHost(smokeHostStorage) === '10.0.0.8' &&
      resolveLanHost(networkCandidates, '10.0.0.8') === '10.0.0.8',
    `${networkOrder.join(' → ')} / ${readStoredLanHost(smokeHostStorage) ?? '(无)'}`,
  );
  // —— 局域网同步二期：发现设备 / 同步前预览 / 自动同步 ——
  check(
    '设置页有「发现设备」与「同步前预览」入口',
    (view.container.querySelector('[data-role="lan-sync-discovery"]')?.textContent ?? '').includes('发现设备') &&
      view.container.querySelector('button[aria-label="发现设备"]')?.hasAttribute('disabled') === false &&
      // 同步前预览的说明收进帮助条目 lan-paired，界面只留「查看帮助」入口
      view.container.querySelector('[data-role="help-link"][data-help-target="lan-paired"]') !== null,
    view.container.querySelector('[data-role="help-link"][data-help-target="lan-paired"]') === null
      ? '(无预览帮助入口)'
      : '',
  );
  if (clickByLabel(view.container, '发现设备')) await flush(12);
  const discoveredPeer = view.container.querySelector<HTMLElement>('[data-role="lan-sync-peers"] button');
  check(
    '发现设备列表显示「设备名 · IP」',
    discoveredPeer !== null && (discoveredPeer.textContent ?? '').trim() === '书房电脑 · 192.168.1.5:8765',
    (discoveredPeer?.textContent ?? '(无发现结果)').trim(),
  );
  discoveredPeer?.click();
  await flush(6);
  const filledPeer = view.container.querySelector<HTMLInputElement>('[data-role="lan-sync-peer"]');
  check(
    '点击发现结果填入对方地址',
    filledPeer?.value === '192.168.1.5:8765',
    filledPeer?.value ?? '(未填入)',
  );
  const autoSwitch = view.container.querySelector<HTMLElement>('[data-role="lan-sync-auto"]');
  check('设置页有自动同步开关', autoSwitch !== null, '');
  for (let attempt = 0; attempt < 3 && autoSwitch?.getAttribute('aria-checked') !== 'true'; attempt += 1) {
    autoSwitch?.click();
    await flush(6);
  }
  await flush(6);
  const autoFrequency = view.container.querySelector<HTMLElement>('[aria-label="自动同步频率"]');
  if (autoFrequency !== null) {
    autoFrequency.dispatchEvent(pointerEvent('pointerdown', { pointerId: 21, button: 0 }));
    autoFrequency.click();
  }
  await flush(10);
  const autoOptions = [...document.querySelectorAll('[role="option"]')].map((item) =>
    (item.textContent ?? '').trim(),
  );
  check(
    '打开自动同步后可选「每次启动 / 每 30 分钟」',
    autoSwitch?.getAttribute('aria-checked') === 'true' &&
      autoFrequency !== null &&
      (autoOptions.includes('每次启动') || (autoFrequency.textContent ?? '').includes('每次启动')) &&
      (autoOptions.includes('每 30 分钟') || (view.container.textContent ?? '').includes('每 30 分钟')),
    `${autoSwitch?.getAttribute('aria-checked') ?? '(无开关)'} / ${autoOptions.join(' / ') || autoFrequency?.textContent?.trim() || '(无频率选择)'}`,
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);

  // —— 局域网同步三期：安卓扫码桩 → 自动填入并配对 → 已配对列表 → 移除 ——
  const lanScanText = formatPairPayload({
    host: '192.168.1.5',
    port: 8765,
    code: '123456',
    name: '书房电脑',
  });
  setPairScannerForTests({ scan: async () => lanScanText, available: true });
  const originalLanFetch = globalThis.fetch;
  const pairingToken = 'a'.repeat(32);
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.pathname === '/pair' && method === 'POST') {
      return new Response(
        JSON.stringify({ token: pairingToken, expiresAt: Date.now() + 180 * 24 * 60 * 60_000, schemaVersion: 1 }),
        { status: 200 },
      );
    }
    if (url.pathname === '/pair/refresh') {
      return new Response(
        JSON.stringify({ token: 'b'.repeat(32), expiresAt: Date.now() + 180 * 24 * 60 * 60_000, schemaVersion: 1 }),
        { status: 200 },
      );
    }
    if (url.pathname === '/pair/revoke') {
      return new Response(JSON.stringify({ revoked: true, schemaVersion: 1 }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const lanStorage = validatedStorage(await openIndexedDbStorage());
  // 桌面端的配对记录存在 app_meta
  const savedLanPairings = async (): Promise<string> => (await lanStorage.readMeta(LAN_PAIRINGS_META_KEY)) ?? '';
  const saveLanPairings = (records: readonly object[]): Promise<void> =>
    lanStorage.writeMeta(LAN_PAIRINGS_META_KEY, JSON.stringify(records));
  await saveLanPairings([]);
  const lanView = mount(
    <LanSyncBlock storage={lanStorage} onSettingsReplaced={async () => {}} onChanged={() => {}} />,
  );
  await flush(10);
  check(
    'HelpLink：脱离 App 单独挂载时不渲染「查看帮助」入口',
    lanView.container.querySelector('[data-role="help-link"]') === null,
    '',
  );
  const scanButton = lanView.container.querySelector<HTMLElement>('button[aria-label="扫码配对"]');
  check(
    'Android 扫码桩：配对区出现「扫码配对」按钮',
    scanButton !== null,
    scanButton?.textContent?.trim() ?? '(无按钮)',
  );
  scanButton?.click();
  const pairedShown = await waitFor(
    () => lanView.container.querySelector('[data-role="lan-paired-item"]') !== null,
    60,
  );
  const pairedItem = lanView.container.querySelector<HTMLElement>('[data-role="lan-paired-item"]');
  const lanPeerField = lanView.container.querySelector<HTMLInputElement>('[data-role="lan-sync-peer"]');
  const lanCodeField = lanView.container.querySelector<HTMLInputElement>('[data-role="lan-sync-pair-code"]');
  const storedPairings = await savedLanPairings();
  check(
    '扫码后自动填入地址与配对码并发起配对，已配对列表出现设备',
    pairedShown &&
      lanPeerField?.value === '192.168.1.5:8765' &&
      lanCodeField?.value === '123456' &&
      (pairedItem?.textContent ?? '').includes('书房电脑') &&
      storedPairings.includes('192.168.1.5') &&
      storedPairings.includes('书房电脑'),
    `列表=${(pairedItem?.textContent ?? '(无)').slice(0, 60)}`,
  );
  const removePairing = [...lanView.container.querySelectorAll<HTMLElement>('button')].find((item) =>
    (item.getAttribute('aria-label') ?? '').startsWith('移除配对'),
  );
  removePairing?.click();
  const pairingRemoved = await waitFor(
    () =>
      lanView.container.querySelector('[data-role="lan-paired-item"]') === null &&
      lanView.container.querySelector('[data-role="lan-paired-empty"]') !== null,
    60,
  );
  check(
    '已配对设备可移除，移除后列表回到空状态',
    pairingRemoved && !(await savedLanPairings()).includes('192.168.1.5'),
    removePairing?.getAttribute('aria-label') ?? '(无移除按钮)',
  );
  lanView.root.unmount();
  globalThis.fetch = originalLanFetch;
  setPairScannerForTests(null);
  await saveLanPairings([]);

  // —— 局域网同步：持久化配对 → 换 IP / 换端口靠 UDP 发现自动重连、离线退避 ——
  const lanOldHost = '192.168.1.9';
  const lanOldPort = 37993;
  const lanNewPort = 38739;
  const lanPairingRecord = {
    id: 'peer-smoke',
    deviceId: 'pc-smoke',
    name: 'Windows 电脑',
    discoveryName: '书房电脑',
    host: lanOldHost,
    port: lanOldPort,
    token: 'a'.repeat(32),
    pairedAt: Date.now() - 7 * 24 * 60 * 60_000,
    lastSeen: null,
    lastSyncAt: null,
  };
  const lanOldRequests: string[] = [];
  let lanRecoveredView: ReturnType<typeof mount> | null = null;
  try {
    await saveLanPairings([lanPairingRecord]);
    setLanDiscoveryScannerForTests(async () => [
      { name: '书房电脑', host: '10.0.0.8', port: lanNewPort, deviceId: 'pc-smoke', seenAt: Date.now() },
    ]);
    globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      if (url.host === `${lanOldHost}:${lanOldPort}`) lanOldRequests.push(url.pathname);
      if (url.pathname === '/ping') {
        if (url.host === `${lanOldHost}:${lanOldPort}`) {
          throw new Error('由于目标计算机积极拒绝 (os error 10061)');
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.pathname === '/pair/refresh') {
        return new Response(
          JSON.stringify({ token: 'c'.repeat(32), expiresAt: Date.now() + 86_400_000, schemaVersion: 1 }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const view = mount(
      <LanSyncBlock storage={lanStorage} onSettingsReplaced={async () => {}} onChanged={() => {}} />,
    );
    lanRecoveredView = view;
    const lanRecovered = await waitFor(
      () => view.container.querySelector('[data-role="lan-paired-item"]')?.getAttribute('data-state') === 'online',
      80,
    );
    // 状态先变、记录后写：等新地址落库
    for (let round = 0; round < 40 && !(await savedLanPairings()).includes('c'.repeat(32)); round += 1) await flush(1);
    const recoveredRecord = (JSON.parse((await savedLanPairings()) || '[]') as {
      id?: string;
      deviceId?: string;
      name?: string;
      discoveryName?: string;
      host?: string;
      port?: number;
      token?: string;
    }[])[0];
    check(
      '保存的配对换 IP/端口后：UDP 发现同一 deviceId，地址静默更新且只保留一条记录',
      lanRecovered &&
        recoveredRecord?.id === 'peer-smoke' &&
        recoveredRecord?.deviceId === 'pc-smoke' &&
        recoveredRecord?.name === 'Windows 电脑' &&
        recoveredRecord?.discoveryName === '书房电脑' &&
        recoveredRecord?.host === '10.0.0.8' &&
        recoveredRecord?.port === lanNewPort &&
        recoveredRecord?.token === 'c'.repeat(32) &&
        (view.container.querySelectorAll('[data-role="lan-paired-item"]').length ?? 0) === 1 &&
        (view.container.querySelector('[data-role="lan-paired-state"]')?.textContent ?? '').includes(
          '在线',
        ),
      `存储=${JSON.stringify(recoveredRecord)} 旧地址请求=${lanOldRequests.join(',')}`,
    );
  } finally {
    lanRecoveredView?.root.unmount();
    globalThis.fetch = originalLanFetch;
    setLanDiscoveryScannerForTests(null);
    await saveLanPairings([]);
  }

  // 发现不到新地址：显示离线 + 退避提示，提供「重新配对 / 移除」，且不对旧地址反复重试
  const lanOfflineRecord = {
    ...lanPairingRecord,
    deviceId: 'pc-offline',
    id: 'peer-offline',
    name: '客厅电脑',
    discoveryName: null,
  };
  const lanOfflineRequests: string[] = [];
  let lanOfflineView: ReturnType<typeof mount> | null = null;
  try {
    await saveLanPairings([lanOfflineRecord]);
    setLanDiscoveryScannerForTests(async () => []);
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      // 只统计旧地址：上一个场景卸载时可能还有发往新地址的在途探测
      if (url.host === `${lanOldHost}:${lanOldPort}`) {
        lanOfflineRequests.push(`${url.host}${url.pathname}`);
      }
      throw new Error('由于目标计算机积极拒绝 (os error 10061)');
    }) as typeof fetch;
    const view = mount(
      <LanSyncBlock storage={lanStorage} onSettingsReplaced={async () => {}} onChanged={() => {}} />,
    );
    lanOfflineView = view;
    const lanOfflineShown = await waitFor(
      () =>
        view.container
          .querySelector('[data-role="lan-paired-state"]')
          ?.textContent?.includes('离线（端口可能已变化）') === true,
      80,
    );
    const repairButton = view.container.querySelector<HTMLElement>('button[aria-label^="重新配对"]');
    const removeButton = view.container.querySelector<HTMLElement>('button[aria-label^="移除配对"]');
    await flush(20);
    const offlineAttempts = [...lanOfflineRequests];
    await flush(30);
    const stillOffline = view.container.querySelector('[data-role="lan-paired-item"]');
    check(
      '离线设备显示「离线（端口可能已变化）」与重新配对/移除，重连失败不无限刷旧地址',
      lanOfflineShown &&
        (stillOffline?.textContent ?? '').includes('请让对方重新开启配对或重新扫码') &&
        repairButton !== null &&
        removeButton !== null &&
        lanOfflineRequests.length === offlineAttempts.length &&
        offlineAttempts.length <= 2,
      `状态=${stillOffline?.textContent?.trim().slice(0, 60) ?? '(无)'} 旧地址请求=${lanOfflineRequests.join(',') || '(无)'}`,
    );
    repairButton?.click();
    await flush(6);
    const repairedPeer = view.container.querySelector<HTMLInputElement>('[data-role="lan-sync-peer"]');
    check(
      '离线设备点「重新配对」把最近地址填回配对面板，等待新配对码',
      repairedPeer?.value === `${lanOldHost}:${lanOldPort}` &&
        (view.container.querySelector('[data-role="lan-sync-pair-code"]') as HTMLInputElement | null)
          ?.value === '',
      repairedPeer?.value ?? '(未填入)',
    );
  } finally {
    lanOfflineView?.root.unmount();
    globalThis.fetch = originalLanFetch;
    setLanDiscoveryScannerForTests(null);
    await saveLanPairings([]);
  }

  // 先离开设置页，让分组在桥还在时注销监听
  if (clickByText(view.container, '课表')) await flush(12);
  uninstallLanDesktop();

  // —— Android 网络空态：原生 status 区分「Wi-Fi 无 IPv4」/「只有移动数据」/ 其它 ——
  const wifiNoIpv4Status = {
    wifi: true,
    ethernet: false,
    mobile: false,
    vpn: false,
    ipv4Count: 0,
    interfaceSummary: 'wlan0(up,1 个地址); rmnet0(up,2 个地址)',
  };
  setLanNetworkListerForTests(async () => ({ networks: [], status: wifiNoIpv4Status }));
  let emptyDiagnosticsCopied = 0;
  try {
    const wifiStatusResult = await readLanNetworks();
    check(
      'readLanNetworks 解析原生 status：空候选 + 已连接 Wi-Fi',
      wifiStatusResult.networks.length === 0 &&
        wifiStatusResult.error === null &&
        wifiStatusResult.status?.wifi === true &&
        wifiStatusResult.status?.ipv4Count === 0,
      `status=${JSON.stringify(wifiStatusResult.status)}`,
    );
    const wifiEmptyView = mount(
      <LanSyncServerPanel
        server={null}
        pairing={null}
        tokens={[]}
        networks={[]}
        selectedHost={null}
        alwaysShowNetwork
        networkStatus={wifiStatusResult.status}
        failed={false}
        busy={false}
        deviceName="测试手机"
        onStart={() => {}}
        onStop={() => {}}
        onNewCode={() => {}}
        onChangeNetwork={() => {}}
        onRefreshNetworks={() => {}}
        onCopyDiagnostics={() => {
          emptyDiagnosticsCopied += 1;
        }}
        onCopy={() => {}}
      />,
    );
    await flush(6);
    const wifiEmpty = wifiEmptyView.container.querySelector('[data-role="lan-sync-network-empty"]');
    const copyDiagnostics = wifiEmptyView.container.querySelector<HTMLElement>(
      'button[aria-label="复制诊断信息"]',
    );
    copyDiagnostics?.click();
    await flush(4);
    check(
      'Android 空态：已连接 Wi-Fi 但没有 IPv4 时提示重新连接 Wi-Fi',
      (wifiEmpty?.textContent ?? '').includes(lanSyncCopy.networkWifiNoIpv4),
      wifiEmpty?.textContent?.trim() ?? '(无空态)',
    );
    check(
      '空态旁「复制诊断信息」按钮可点击',
      copyDiagnostics !== null && emptyDiagnosticsCopied === 1,
      `按钮=${copyDiagnostics !== null} 复制次数=${emptyDiagnosticsCopied}`,
    );
    wifiEmptyView.root.unmount();
  } finally {
    setLanNetworkListerForTests(null);
  }

  const mobileOnlyStatus = {
    wifi: false,
    ethernet: false,
    mobile: true,
    vpn: false,
    ipv4Count: 0,
    interfaceSummary: 'rmnet0(up,2 个地址)',
  };
  setLanNetworkListerForTests(async () => ({ networks: [], status: mobileOnlyStatus }));
  try {
    const mobileResult = await readLanNetworks();
    check(
      'readLanNetworks 解析原生 status：只有移动数据',
      mobileResult.status?.wifi === false && mobileResult.status?.mobile === true,
      `status=${JSON.stringify(mobileResult.status)}`,
    );
    const mobileEmptyView = mount(
      <LanSyncServerPanel
        server={null}
        pairing={null}
        tokens={[]}
        networks={[]}
        selectedHost={null}
        alwaysShowNetwork
        networkStatus={mobileResult.status}
        failed={false}
        busy={false}
        deviceName="测试手机"
        onStart={() => {}}
        onStop={() => {}}
        onNewCode={() => {}}
        onChangeNetwork={() => {}}
        onRefreshNetworks={() => {}}
        onCopyDiagnostics={() => {}}
        onCopy={() => {}}
      />,
    );
    await flush(6);
    const mobileEmpty = mobileEmptyView.container.querySelector('[data-role="lan-sync-network-empty"]');
    check(
      'Android 空态：只有移动数据时提示先连同一 Wi-Fi',
      (mobileEmpty?.textContent ?? '').includes(lanSyncCopy.networkMobileOnly),
      mobileEmpty?.textContent?.trim() ?? '(无空态)',
    );
    mobileEmptyView.root.unmount();
  } finally {
    setLanNetworkListerForTests(null);
  }

  // 其它状态（无 Wi-Fi / 有线 / 移动数据，只有 VPN 或没有网卡）：原文案 + 诊断信息 + 刷新
  let fallbackRefreshed = false;
  const fallbackEmptyView = mount(
    <LanSyncServerPanel
      server={null}
      pairing={null}
      tokens={[]}
      networks={[]}
      selectedHost={null}
      alwaysShowNetwork
      networkStatus={{
        wifi: false,
        ethernet: false,
        mobile: false,
        vpn: false,
        ipv4Count: 0,
        interfaceSummary: '0 块网卡',
      }}
      failed={false}
      busy={false}
      deviceName="测试手机"
      onStart={() => {}}
      onStop={() => {}}
      onNewCode={() => {}}
      onChangeNetwork={() => {}}
      onRefreshNetworks={() => {
        fallbackRefreshed = true;
      }}
      onCopyDiagnostics={() => {}}
      onCopy={() => {}}
    />,
  );
  await flush(6);
  const fallbackEmpty = fallbackEmptyView.container.querySelector('[data-role="lan-sync-network-empty"]');
  const fallbackDiagnostics = fallbackEmptyView.container.querySelector(
    '[data-role="lan-sync-network-diagnostics"]',
  );
  fallbackEmptyView.container
    .querySelector<HTMLElement>('button[aria-label="刷新本机网络"]')
    ?.click();
  await flush(4);
  check(
    'Android 空态：其它状态保留原文案并附诊断信息与刷新',
    (fallbackEmpty?.textContent ?? '').includes('未发现局域网地址') &&
      (fallbackDiagnostics?.textContent ?? '').includes('诊断信息：0 块网卡') &&
      fallbackRefreshed,
    `空态=${fallbackEmpty?.textContent?.trim() ?? '(无)'} 诊断=${fallbackDiagnostics?.textContent?.trim() ?? '(无)'} 刷新=${fallbackRefreshed}`,
  );
  fallbackEmptyView.root.unmount();

  // —— Android 网络行：没有候选也显示空态与刷新；多候选可切换并触发重启 ——
  let networkRefreshed = false;
  let networkPicked = '';
  const emptyNetworkView = mount(
    <LanSyncServerPanel
      server={null}
      pairing={null}
      tokens={[]}
      networks={[]}
      selectedHost={null}
      alwaysShowNetwork
      failed={false}
      busy={false}
      deviceName="测试手机"
      onStart={() => {}}
      onStop={() => {}}
      onNewCode={() => {}}
      onChangeNetwork={() => {}}
      onRefreshNetworks={() => {
        networkRefreshed = true;
      }}
      onCopy={() => {}}
    />,
  );
  await flush(6);
  const emptyNetwork = emptyNetworkView.container.querySelector('[data-role="lan-sync-network-empty"]');
  const refreshNetwork = emptyNetworkView.container.querySelector<HTMLElement>(
    'button[aria-label="刷新本机网络"]',
  );
  refreshNetwork?.click();
  await flush(4);
  check(
    'Android 网络行始终显示：无候选给空态文案与刷新按钮',
    emptyNetwork !== null &&
      (emptyNetwork.textContent ?? '').includes('未发现局域网地址') &&
      (emptyNetwork.textContent ?? '').includes('Wi-Fi/热点') &&
      refreshNetwork !== null &&
      networkRefreshed,
    emptyNetwork?.textContent?.trim() ?? '(无空态)',
  );
  emptyNetworkView.root.unmount();

  const networkOptions: LanNetwork[] = [
    { name: 'WLAN', address: '192.168.1.23', isLan: true, kind: 'wifi', preferred: 0 },
    { name: '以太网', address: '10.0.0.8', isLan: true, kind: 'ethernet', preferred: 1 },
  ];
  let optionsRefreshed = false;
  const switchNetworkView = mount(
    <LanSyncServerPanel
      server={null}
      pairing={null}
      tokens={[]}
      networks={networkOptions}
      selectedHost="192.168.1.23"
      alwaysShowNetwork
      networkStatus={{ wifi: true, ethernet: true, mobile: false, vpn: false, ipv4Count: 2, interfaceSummary: 'wlan0(up,1 个地址); eth0(up,1 个地址)' }}
      failed={false}
      busy={false}
      deviceName="测试手机"
      onStart={() => {}}
      onStop={() => {}}
      onNewCode={() => {}}
      onChangeNetwork={(address) => {
        networkPicked = address;
      }}
      onRefreshNetworks={() => {
        optionsRefreshed = true;
      }}
      onCopy={() => {}}
    />,
  );
  await flush(6);
  const networkTrigger = switchNetworkView.container.querySelector<HTMLElement>(
    '[data-role="lan-sync-network-select"]',
  );
  networkTrigger?.dispatchEvent(pointerEvent('pointerdown', { pointerId: 91, button: 0 }));
  networkTrigger?.click();
  await flush(10);
  const networkOptionLabels = [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((item) =>
    (item.textContent ?? '').trim(),
  );
  const ethernetOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
    (item.textContent ?? '').includes('10.0.0.8'),
  );
  ethernetOption?.click();
  await flush(8);
  switchNetworkView.container
    .querySelector<HTMLElement>('button[aria-label="刷新本机网络"]')
    ?.click();
  await flush(4);
  check(
    'Android 网络下拉可看到多块网卡并切换地址',
    networkTrigger !== null &&
      networkOptionLabels.some((label) => label.includes('192.168.1.23 · Wi-Fi')) &&
      networkOptionLabels.some((label) => label.includes('10.0.0.8 · 有线网络')) &&
      networkPicked === '10.0.0.8' &&
      optionsRefreshed,
    `候选=${networkOptionLabels.join(' / ') || '(无)'} 选择=${networkPicked || '(无)'} 刷新=${optionsRefreshed}`,
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(4);
  switchNetworkView.root.unmount();

  // —— 通用扫一扫：主界面入口 → 扫到配对信息 → 跳到局域网同步并自动配对 ——
  await saveLanPairings([]);
  const universalPairText = formatPairPayload({
    host: '192.168.1.77',
    port: 8765,
    code: '222222',
    name: '扫码电脑',
  });
  const universalToken = 'c'.repeat(32);
  const originalUniversalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.pathname === '/ping') return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (url.pathname === '/pair' && method === 'POST') {
      return new Response(
        JSON.stringify({ token: universalToken, expiresAt: Date.now() + 180 * 24 * 60 * 60_000, schemaVersion: 1 }),
        { status: 200 },
      );
    }
    if (url.pathname === '/pair/refresh') {
      return new Response(
        JSON.stringify({ token: universalToken, expiresAt: Date.now() + 180 * 24 * 60 * 60_000, schemaVersion: 1 }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  // 工具栏在重新渲染时才看有没有扫码能力：先离开课表页，再装桩
  await gotoSettings();
  setPairScannerForTests({ scan: async () => universalPairText, available: true });
  uninstallLanDesktop = installLanDesktop();
  if (clickByText(view.container, '课表')) await flush(12);
  const universalScanButton = view.container.querySelector<HTMLElement>('button[aria-label="扫一扫"]');
  check(
    '通用扫一扫入口：Android 顶部工具区出现「扫一扫」图标按钮',
    universalScanButton !== null && universalScanButton.getAttribute('data-role') === 'scan-entry',
    universalScanButton?.getAttribute('aria-label') ?? '(无入口)',
  );
  universalScanButton?.click();
  const universalPaired = await waitFor(
    () => view.container.querySelector('[data-role="lan-paired-item"]') !== null,
    80,
  );
  const universalPeer = view.container.querySelector<HTMLInputElement>('[data-role="lan-sync-peer"]');
  const universalCode = view.container.querySelector<HTMLInputElement>('[data-role="lan-sync-pair-code"]');
  const universalPairedItem = view.container.querySelector<HTMLElement>('[data-role="lan-paired-item"]');
  const universalPairings = await savedLanPairings();
  check(
    '扫一扫识别配对信息：跳到设置「局域网同步」并自动填入 / 配对',
    universalPaired &&
      activeSettingsGroup(view.container) === 'lan' &&
      universalPeer?.value === '192.168.1.77:8765' &&
      universalCode?.value === '222222' &&
      (universalPairedItem?.textContent ?? '').includes('扫码电脑') &&
      universalPairings.includes('192.168.1.77'),
    `组=${activeSettingsGroup(view.container)} 地址=${universalPeer?.value ?? '(无)'} 列表=${(universalPairedItem?.textContent ?? '(无)').slice(0, 50)}`,
  );

  // 普通文本：进入结果面板，显示内容与复制按钮；未知 scheme 带说明
  if (clickByText(view.container, '课表')) await flush(12);
  setPairScannerForTests({ scan: async () => 'tel:10086', available: true });
  view.container.querySelector<HTMLElement>('button[aria-label="扫一扫"]')?.click();
  const scanResultShown = await waitFor(
    () => document.querySelector('[data-role="scan-result-text"]') !== null,
    60,
  );
  const scanResultText = document.querySelector<HTMLElement>('[data-role="scan-result-text"]');
  const scanResultNote = document.querySelector<HTMLElement>('[data-role="scan-result-note"]');
  const copyScanButton = document.querySelector<HTMLElement>('button[aria-label="复制扫码内容"]');
  check(
    '扫一扫识别普通文本：结果面板显示内容、复制与未知 scheme 说明',
    scanResultShown &&
      (scanResultText?.textContent ?? '').trim() === 'tel:10086' &&
      (scanResultNote?.textContent ?? '').includes('暂不支持 tel://') &&
      copyScanButton !== null,
    `内容=${scanResultText?.textContent?.trim() ?? '(无)'} 说明=${scanResultNote?.textContent?.trim() ?? '(无)'}`,
  );
  document
    .querySelector<HTMLElement>('button[aria-label="关闭扫码结果"]')
    ?.click();
  await flush(6);
  // 先离开设置页，让分组在桥还在时注销监听
  if (clickByText(view.container, '课表')) await flush(12);
  uninstallLanDesktop();
  globalThis.fetch = originalUniversalFetch;
  setPairScannerForTests(null);
  await saveLanPairings([]);
  await openSettingsPage(view.container);
  check(
    'Web / 桌面不显示通用扫一扫入口',
    view.container.querySelector('button[aria-label="扫一扫"]') === null,
    '',
  );

  const mainPadding = (): string => view.container.querySelector('[data-role="app-main"]')?.className ?? '';
  const hasFab = (): boolean => view.container.querySelector('button[aria-label="添加"]') !== null;
  check(
    '设置页没有「＋」：主区底部只按底部栏留白',
    mainPadding().includes('--dt-bottom-nav') && !mainPadding().includes('--dt-bottom-fab') && !hasFab(),
    `「＋」=${hasFab()}`,
  );
  if (clickByText(view.container, '课表')) await flush(12);
  check(
    '主区底部留白按底部栏与悬浮按钮高度计算',
    mainPadding().includes('--dt-bottom-nav') && mainPadding().includes('--dt-bottom-fab') && hasFab(),
    `「＋」=${hasFab()}`,
  );
  await openSettingsPage(view.container);
}
