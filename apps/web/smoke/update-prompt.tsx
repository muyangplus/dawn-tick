// 更新弹窗：版本与菜单、忽略版本、下载安装与后台任务。
import { RELEASES_URL } from '../src/components/app-dialogs.tsx';
import {
  announcePendingUpdate,
  closeUpdatePrompt,
  requestUpdatePrompt,
  unignoreUpdateVersion,
} from '../src/components/update-prompt.ts';
import type { UpdateManifest, UpdateStatus } from '../src/update.ts';
import { sha256Hex, type UpdateDownloadHost } from '../src/lib/update-download.ts';
import { setWindowsInstallKindForTests } from '../src/lib/update-install.ts';
import {
  dismissUpdateTask,
  setUpdateHostFactoryForTests,
  startBackgroundUpdate,
  updateTaskSnapshot,
} from '../src/lib/update-task.ts';
import { lineListSnapshot } from '../src/lib/download-line-store.ts';
import { githubMirrorsOf } from '../src/lib/download-lines.ts';
import { appVersion } from '../src/channel.ts';
import { updateDialogCopy } from '../src/copy/update-dialog.ts';
import { updateTaskCopy } from '../src/copy/update-task.ts';
import { updateSettingsCopy } from '../src/copy/update-settings.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { blurInput, flush, openSettingsGroup, setInputValue, waitFor } from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runUpdatePromptCases(check: Check): Promise<void> {
  const { view, gotoSettings } = await openSession();
  await gotoSettings();
  await openSettingsGroup(view.container, '更新');
  // 更新弹窗：启动自检与手动检查共用同一份数据；发布说明按 Markdown 渲染，复制链接走剪贴板
  const clipboardWrites: string[] = [];
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        clipboardWrites.push(value);
      },
    },
  });
  const releasePrompt: UpdateStatus = {
    available: true,
    error: null,
    feed: 'beta',
    source: 'github',
    current: appVersion(),
    latest: '0.5.0',
    manifest: {
      channel: 'release',
      version: '0.5.0',
      notes:
        '### 更新内容\n\n- 新增 Markdown 发布说明\n- 修复发布页链接\n\n' +
        '**Full Changelog**: https://github.com/muyangplus/dawn-tick/compare/v0.4.1...v0.5.0',
    },
  };
  requestUpdatePrompt(releasePrompt);
  await flush(12);
  const updateDialog = document.querySelector<HTMLElement>('[data-role="update-dialog"]');
  const updateNotes = document.querySelector<HTMLElement>('[data-role="update-notes"]');
  const noteHeading = updateNotes?.querySelector('h3');
  const noteItems = updateNotes?.querySelectorAll('li') ?? [];
  const noteStrong = updateNotes?.querySelector('strong');
  check(
    '更新弹窗渲染 Markdown 标题、列表与 Full Changelog',
    updateDialog !== null &&
      (noteHeading?.textContent ?? '') === '更新内容' &&
      noteItems.length === 2 &&
      (noteStrong?.textContent ?? '') === 'Full Changelog' &&
      updateNotes?.querySelector('a[href*="compare"]') !== null,
    `标题=${noteHeading?.textContent ?? '(无)'} / 列表=${noteItems.length} 项`,
  );
  check(
    '更新弹窗显示版本、当前版本与发布本身的渠道',
    (updateDialog?.textContent ?? '').includes('发现新版本 0.5.0') &&
      (updateDialog?.textContent ?? '').includes(`当前版本 ${appVersion()}`) &&
      (updateDialog?.textContent ?? '').includes('发布渠道 正式版'),
    (updateDialog?.textContent ?? '').slice(0, 48),
  );
  /** 打开更新弹窗的「更多」菜单并点其中一项：主操作之外的动作都收在这里 */
  const clickUpdateMenuItem = async (role: string): Promise<boolean> => {
    document.querySelector<HTMLElement>('[data-role="update-more"]')?.click();
    await flush(2);
    const item = document.querySelector<HTMLElement>(`[data-role="${role}"]`);
    if (item === null) return false;
    item.click();
    await flush(6);
    return true;
  };
  const copyReleaseClicked = await clickUpdateMenuItem('update-copy-link');
  await flush(8);
  check(
    '更新弹窗「更多」里复制下载链接可用',
    copyReleaseClicked &&
      clipboardWrites[0] === RELEASES_URL &&
      (document.body.textContent ?? '').includes('已复制下载链接'),
    `剪贴板=${clipboardWrites[0] ?? '(空)'}`,
  );
  // 头部只留发布说明链接，不再有单独的复制 / 打开发布页按钮
  check(
    '更新弹窗头部只保留「详细说明」文本链接',
    document.querySelector('[data-role="update-notes-link"]') !== null &&
      (document.querySelector('[data-role="update-notes-link"]')?.textContent ?? '').includes('详细说明') &&
      document.querySelector('[data-role="update-release-url"]') === null,
    document.querySelector('[data-role="update-notes-link"]')?.textContent?.trim() ?? '(无)',
  );
  // 「忽略此版本」：记进 app_meta，设置页更新区出现已忽略版本与取消忽略；再弹同一个版本仍可取消忽略
  const ignoreClicked = await clickUpdateMenuItem('update-ignore');
  await flush(12);
  const ignoredLine = view.container.querySelector<HTMLElement>('[data-role="ignored-version"]');
  check(
    '更新弹窗「更多」里可忽略此版本，设置页更新区给出已忽略版本与取消忽略',
    ignoreClicked &&
      document.querySelector('[data-role="update-dialog"]') === null &&
      (ignoredLine?.textContent ?? '').includes('已忽略的版本：0.5.0') &&
      view.container.querySelector('[data-role="unignore-version"]') !== null,
    ignoredLine?.textContent?.trim() ?? '(无)',
  );
  requestUpdatePrompt(releasePrompt);
  await flush(12);
  check(
    '忽略后手动检查仍能打开更新弹窗，并提示可取消忽略',
    (document.querySelector('[data-role="update-ignored"]')?.textContent ?? '').includes(updateDialogCopy.ignoredNote) &&
      document.querySelector('[data-role="update-unignore"]') !== null,
    document.querySelector('[data-role="update-ignored"]')?.textContent?.trim() ?? '(无)',
  );
  const unignoreClicked = await clickUpdateMenuItem('update-unignore');
  await flush(12);
  check(
    '取消忽略后弹窗与设置页都不再显示已忽略版本',
    unignoreClicked &&
      document.querySelector('[data-role="update-ignored"]') === null &&
      view.container.querySelector('[data-role="ignored-version"]') === null,
    view.container.querySelector('[data-role="ignored-version"]')?.textContent?.trim() ?? '(无)',
  );
  closeUpdatePrompt();
  await flush(4);

  // —— 待更新入口：圆点、更新分组里的版本、跨版本的更新内容 ——
  const settingsTabDot = (): Element | null =>
    [...view.container.querySelectorAll('[data-role="bottom-nav"] button')]
      .find((item) => (item.textContent ?? '').includes('设置'))
      ?.querySelector('[data-role="badge-dot"]') ?? null;
  const updateGroupDot = (): Element | null =>
    view.container.querySelector('[data-role="settings-nav-item"][data-group="update"] [data-role="badge-dot"]');
  const pendingLine = (): Element | null => view.container.querySelector('[data-role="update-pending"]');
  /** 比当前版本高 1–3 个次版本，不随版本号变动 */
  const [crossedMajor = 0, crossedMinor = 0] = appVersion().split('.').map(Number);
  const crossed = [3, 2, 1].map((step) => `${crossedMajor}.${crossedMinor + step}.0`);
  const [crossedLatest = '', ...crossedPast] = crossed;
  announcePendingUpdate({
    ...releasePrompt,
    latest: crossedLatest,
    manifest: {
      channel: 'release',
      version: crossedLatest,
      notes: '### 新增\n\n- 甲\n- 乙\n\n### 修复\n\n- 丙',
      history: [...crossedPast, appVersion()].map((version) => ({
        version,
        date: '2026-10-01',
        notes: '### 修复\n\n- 丁',
      })),
    },
  });
  await flush(4);
  check(
    '发现新版本后设置入口与更新分组显示圆点，不弹窗',
    settingsTabDot() !== null &&
      updateGroupDot() !== null &&
      document.querySelector('[data-role="update-dialog"]') === null,
    `入口=${settingsTabDot() !== null} / 分组=${updateGroupDot() !== null}`,
  );
  check(
    '更新分组显示待更新版本',
    (pendingLine()?.textContent ?? '').includes(crossedLatest),
    pendingLine()?.textContent?.trim() ?? '(无)',
  );
  view.container.querySelector<HTMLElement>('[data-role="update-pending-open"]')?.click();
  await flush(12);
  const crossedSections = [
    ...document.querySelectorAll<HTMLDetailsElement>('[data-role="update-dialog"] [data-role="update-notes-section"]'),
  ];
  const crossedSummaries = crossedSections.map(
    (item) => item.querySelector('[data-role="update-notes-summary"]')?.textContent ?? '',
  );
  check(
    '更新弹窗按版本列出更新内容，只展开最新版',
    crossedSections.length === crossed.length &&
      crossed.every((version, index) => crossedSummaries[index]?.startsWith(version)) &&
      crossedSections.every((item, index) => item.open === (index === 0)),
    crossedSections.map((item, index) => `${crossedSummaries[index]}${item.open ? '（展开）' : ''}`).join(' | ') || '(无)',
  );
  check(
    '更新内容的标题行给出各类条目数',
    (crossedSummaries[0] ?? '').includes('新增 2') &&
      (crossedSummaries[0] ?? '').includes('修复 1') &&
      (crossedSummaries[1] ?? '').includes('修复 1'),
    crossedSummaries[0] ?? '(无)',
  );
  const crossedIgnored = await clickUpdateMenuItem('update-ignore');
  await flush(12);
  check(
    '忽略待更新版本后圆点与待更新行消失',
    crossedIgnored && settingsTabDot() === null && updateGroupDot() === null && pendingLine() === null,
    `入口=${settingsTabDot() !== null} / 分组=${updateGroupDot() !== null}`,
  );
  await unignoreUpdateVersion();
  await flush(4);
  check('取消忽略后圆点恢复', settingsTabDot() !== null && pendingLine() !== null, pendingLine()?.textContent?.trim() ?? '(无)');

  // —— I-03：桌面端更新弹窗给出「下载并安装」；下载失败给可读原因并可重试（全程用桩，不真实下载） ——
  const updateTauriInternals = {
    invoke: async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
      if (command === 'plugin:path|resolve_directory') return 'C:\\Users\\tester\\AppData\\Local\\Temp\\';
      if (command === 'stage_update') return { name: String(args?.['name'] ?? ''), sha256: 'a'.repeat(64) };
      if (command === 'run_installer') return String(args?.['name'] ?? '');
      if (command === 'windows_install_kind') return 'installed';
      if (command === 'prepare_portable_update') return 'C:\\Users\\tester\\AppData\\Local\\Temp\\dawn-tick-update-stub.cmd';
      if (command === 'exit_for_update') return null;
      // 桌面更新下载走原生 HTTP（plugin-http）：桩里直接断网，验证失败原因与重试入口
      if (command === 'plugin:http|fetch') throw new Error('offline');
      return undefined;
    },
    transformCallback: () => 0,
  };
  const installUpdateTauriStub = (): void => {
    (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = updateTauriInternals;
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = updateTauriInternals;
  };
  const clearUpdateTauriStub = (): void => {
    delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  };
  installUpdateTauriStub();
  try {
    requestUpdatePrompt({
      available: true,
      error: null,
      feed: 'release',
      source: 'github',
      current: appVersion(),
      latest: '0.5.1',
      manifest: {
        channel: 'release',
        version: '0.5.1',
        checksumsUrl: 'https://example.com/SHA256SUMS.txt',
        assets: {
          windows: {
            url: 'https://example.com/DawnTick-0.5.1-release-windows-x64-setup.exe',
            name: 'DawnTick-0.5.1-release-windows-x64-setup.exe',
            size: 16,
          },
        },
      },
    });
    await flush(12);
    const updatePrimary = document.querySelector<HTMLElement>('[data-role="update-primary"]');
    check(
      '桌面端更新弹窗主操作只保留一个「立即更新」',
      updatePrimary !== null &&
        (updatePrimary.textContent ?? '').trim() === '立即更新' &&
        document.querySelectorAll('[data-role="update-primary"]').length === 1,
      updatePrimary?.textContent?.trim() ?? '(无)',
    );
    const installedKindLine = document.querySelector<HTMLElement>('[data-role="update-install-kind"]');
    check(
      '桌面端更新弹窗显示检测到的「安装版」',
      (installedKindLine?.textContent ?? '').includes('安装版'),
      installedKindLine?.textContent?.trim() ?? '(无)',
    );
    const rollbackButton = view.container.querySelector<HTMLElement>('[data-role="rollback-stable"]');
    check(
      '开发版 + 桌面端给出「回滚到正式版」入口',
      rollbackButton !== null && (rollbackButton.textContent ?? '').includes('回滚到正式版'),
      rollbackButton?.textContent?.trim() ?? '(无)',
    );

    const autoDownloadSwitch = view.container.querySelector<HTMLElement>('[data-role="auto-download-update"]');
    check(
      '桌面安装版显示「自动下载更新」开关，默认开',
      autoDownloadSwitch !== null &&
        (autoDownloadSwitch.matches('[aria-checked="true"]') ||
          autoDownloadSwitch.querySelector('[aria-checked="true"]') !== null),
      autoDownloadSwitch?.outerHTML.slice(0, 160) ?? '(无)',
    );

    // GitHub 镜像：桌面与安卓端来源选 GitHub 时显示；可选自动、直连、线路清单里的镜像或自定义地址，非法地址就地报错且不落库
    const mirrorStore = await openIndexedDbStorage();
    const mirrorSelect = (): HTMLElement | null =>
      view.container.querySelector<HTMLElement>('[data-role="github-mirror-select"]');
    const mirrorChoice = (): string => (mirrorSelect()?.textContent ?? '').trim();
    const mirrorInput = (): HTMLInputElement | null =>
      view.container.querySelector<HTMLInputElement>('[data-role="github-mirror"]');
    const mirrorAlert = (): string =>
      document.getElementById(`${mirrorInput()?.id ?? ''}-error`)?.textContent?.trim() ?? '';
    const storedMirror = async (): Promise<string> => (await mirrorStore.readMeta('github_mirror')) ?? '';
    const mirrorState = async (): Promise<string> =>
      `选中=${mirrorChoice() || '(无)'} 输入框=${mirrorInput()?.value ?? '(无)'} 提示=${mirrorAlert() || '(无)'} 落库=${(await storedMirror()) || '(空)'}`;
    /** 打开下拉点中文字完全一致的一项，等保存与重载结束 */
    const chooseMirror = async (label: string): Promise<boolean> => {
      mirrorSelect()?.click();
      await flush(8);
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (item) => (item.textContent ?? '').trim() === label,
      );
      option?.click();
      await flush(16);
      return option !== undefined;
    };
    const enterMirror = async (value: string): Promise<void> => {
      const box = mirrorInput();
      if (box === null) return;
      setInputValue(box, value);
      await flush(6);
      blurInput(box);
      await flush(16);
    };
    const { githubMirrorAuto, githubMirrorDirect, githubMirrorCustom } = updateSettingsCopy;
    const listed = githubMirrorsOf(lineListSnapshot());
    const firstMirror = listed[0]!;
    const lastMirror = listed.at(-1)!;
    const chooseSource = async (label: string): Promise<void> => {
      view.container.querySelector<HTMLElement>('[data-role="download-source-select"]')?.click();
      await flush(8);
      [...document.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((item) => (item.textContent ?? '').trim() === label)
        ?.click();
      await flush(16);
    };

    const mirrorBySource = [`初始=${mirrorChoice() || '隐藏'}`];
    for (const label of ['官网', '自动', 'GitHub']) {
      await chooseSource(label);
      mirrorBySource.push(`${label}=${mirrorChoice() || '隐藏'}`);
    }
    check(
      '只有来源选 GitHub 时显示镜像项',
      mirrorBySource.join(' ') === `初始=隐藏 官网=隐藏 自动=隐藏 GitHub=${githubMirrorAuto}`,
      mirrorBySource.join(' '),
    );

    mirrorSelect()?.click();
    await flush(8);
    const mirrorOptions = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    const mirrorLabels = mirrorOptions.map((item) => (item.textContent ?? '').trim());
    check(
      '镜像选项为自动、直连、线路清单里的镜像与自定义地址',
      mirrorLabels.join('/') === [githubMirrorAuto, githubMirrorDirect, ...listed.map((mirror) => mirror.name), githubMirrorCustom].join('/'),
      mirrorLabels.join('/'),
    );
    mirrorOptions[0]?.click();
    await flush(16);

    check(
      'GitHub 镜像默认自动，不显示地址输入框',
      mirrorChoice() === githubMirrorAuto && mirrorInput() === null && ['', 'auto'].includes(await storedMirror()),
      await mirrorState(),
    );

    await chooseMirror(githubMirrorCustom);
    check(
      'GitHub 镜像从自动改选「自定义地址」后，输入框留空，没填前不保存',
      mirrorChoice() === githubMirrorCustom &&
        mirrorInput()?.value === '' &&
        (await mirrorStore.readMeta('github_mirror')) === undefined,
      await mirrorState(),
    );

    const pickedListed = await chooseMirror(firstMirror.name);
    check(
      '选内置 GitHub 镜像后直接保存，不显示地址输入框',
      pickedListed &&
        mirrorChoice() === firstMirror.name &&
        mirrorInput() === null &&
        (await storedMirror()) === firstMirror.id,
      await mirrorState(),
    );

    const pickedCustom = await chooseMirror(githubMirrorCustom);
    check(
      'GitHub 镜像从清单里的改选「自定义地址」后，输入框留空，没填前不改已存的',
      pickedCustom && mirrorChoice() === githubMirrorCustom && mirrorInput()?.value === '' && mirrorAlert() === '' && (await storedMirror()) === firstMirror.id,
      await mirrorState(),
    );

    await enterMirror('http://mirror.example.com');
    check(
      'GitHub 镜像填 http 地址时显示错误且不保存',
      mirrorAlert().includes('https://') &&
        mirrorInput()?.value === 'http://mirror.example.com' &&
        (await storedMirror()) === firstMirror.id,
      await mirrorState(),
    );

    await enterMirror('https://mirror.example.com/');
    await waitFor(() => mirrorInput()?.value === 'https://mirror.example.com', 40);
    check(
      'GitHub 镜像填 https 地址后规范化保存，错误消失，仍显示为自定义',
      mirrorChoice() === githubMirrorCustom &&
        mirrorInput()?.value === 'https://mirror.example.com' &&
        mirrorAlert() === '' &&
        (await storedMirror()) === 'https://mirror.example.com',
      await mirrorState(),
    );

    // 输入框卸载时会补存草稿，非法草稿不能盖掉刚选的内置镜像
    await enterMirror('http://draft.example.com');
    const draftKept = mirrorInput()?.value === 'http://draft.example.com' && mirrorAlert() !== '';
    const pickedOverDraft = await chooseMirror(lastMirror.name);
    check(
      '留着非法草稿切到内置 GitHub 镜像，保存的是内置镜像',
      draftKept &&
        pickedOverDraft &&
        mirrorChoice() === lastMirror.name &&
        mirrorInput() === null &&
        (await storedMirror()) === lastMirror.id,
      `草稿=${draftKept} ${await mirrorState()}`,
    );

    // 合法草稿还没离开输入框就改选，同样以改选的为准
    await chooseMirror(githubMirrorCustom);
    const unsavedBox = mirrorInput();
    if (unsavedBox !== null) setInputValue(unsavedBox, 'https://unsaved.example.com');
    await flush(6);
    await chooseMirror(firstMirror.name);
    check(
      '合法草稿未保存时切到内置 GitHub 镜像，保存的是内置镜像',
      unsavedBox !== null && mirrorChoice() === firstMirror.name && (await storedMirror()) === firstMirror.id,
      await mirrorState(),
    );

    const pickedDirect = await chooseMirror(githubMirrorDirect);
    check(
      'GitHub 镜像可选直连',
      pickedDirect && mirrorChoice() === githubMirrorDirect && mirrorInput() === null && (await storedMirror()) === 'direct',
      await mirrorState(),
    );

    const pickedAuto = await chooseMirror(githubMirrorAuto);
    check(
      'GitHub 镜像可改回自动',
      pickedAuto && mirrorChoice() === githubMirrorAuto && mirrorInput() === null && (await storedMirror()) === 'auto',
      await mirrorState(),
    );

    await chooseSource('自动');
    updatePrimary?.click();
    await waitFor(() => updateTaskSnapshot().status === 'failed', 40);
    await flush(6);
    const updateStatus = document.querySelector<HTMLElement>('[data-role="update-status"]');
    check(
      '更新下载失败直接显示原因，重试收在「更多」菜单里',
      updateStatus !== null &&
        (updateStatus.textContent ?? '').includes('下载更新失败') &&
        (updateStatus.textContent ?? '').includes('offline') &&
        document.querySelector('[data-role="update-retry"]') !== null &&
        (document.querySelector('[data-role="update-primary"]')?.textContent ?? '').includes('立即更新'),
      updateStatus?.textContent?.trim() ?? '(无)',
    );

    // —— 默认 1 次点击：下载 → 校验 → 自动交给安装器（假出口，不真实下载） ——
    const autoBytes = new TextEncoder().encode('dawn-tick one-click smoke payload');
    const autoDigest = await sha256Hex(autoBytes);
    const autoCalls: { writes: string[]; installs: string[] } = { writes: [], installs: [] };
    const autoHost: UpdateDownloadHost = {
      fetchImpl: async () =>
        new Response(autoBytes, { status: 200, headers: { 'content-length': String(autoBytes.length) } }),
      readChecksum: async () => `${autoDigest}  DawnTick-0.5.6-release-windows-x64-setup.exe\n`,
      write: async (name) => {
        autoCalls.writes.push(name);
        return `C:\\Temp\\${name}`;
      },
      install: async (path) => {
        autoCalls.installs.push(path);
        return { needsPermission: false };
      },
    };
    setUpdateHostFactoryForTests(() => autoHost);
    setWindowsInstallKindForTests('installed');
    requestUpdatePrompt({
      available: true,
      error: null,
      feed: 'release',
      source: 'github',
      current: appVersion(),
      latest: '0.5.6',
      manifest: {
        channel: 'release',
        version: '0.5.6',
        checksumsUrl: 'https://example.com/SHA256SUMS.txt',
        assets: {
          windows: {
            url: 'https://example.com/DawnTick-0.5.6-release-windows-x64-setup.exe',
            name: 'DawnTick-0.5.6-release-windows-x64-setup.exe',
            size: autoBytes.length,
          },
        },
      },
    });
    await flush(12);
    document.querySelector<HTMLElement>('[data-role="update-primary"]')?.click();
    const oneClickInstalled = await waitFor(() => autoCalls.installs.length === 1, 80);
    await flush(6);
    check(
      '默认 1 次点击：下载校验后自动启动安装器',
      oneClickInstalled &&
        autoCalls.writes[0] === 'DawnTick-update.exe' &&
        updateTaskSnapshot().installed === true &&
        updateTaskSnapshot().status === 'ready',
      `写盘=${autoCalls.writes.join(',') || '(无)'} 安装器=${autoCalls.installs.join(',') || '(无)'}`,
    );
    closeUpdatePrompt();
    dismissUpdateTask();
    await flush(4);

    // 便携版同样 1 次点击：下载 → prepare_portable_update → 退出应用完成替换
    const portableCalls: { writes: string[]; portables: string[]; exits: number } = {
      writes: [],
      portables: [],
      exits: 0,
    };
    const autoPortableHost: UpdateDownloadHost = {
      ...autoHost,
      readChecksum: async () => `${autoDigest}  DawnTick-0.5.7-release-windows-x64-portable.zip\n`,
      write: async (name) => {
        portableCalls.writes.push(name);
        return `C:\\Temp\\${name}`;
      },
      installPortable: async (path) => {
        portableCalls.portables.push(path);
        return 'C:\\Temp\\dawn-tick-update-auto.cmd';
      },
      exitForUpdate: async () => {
        portableCalls.exits += 1;
      },
    };
    setUpdateHostFactoryForTests(() => autoPortableHost);
    setWindowsInstallKindForTests('portable');
    requestUpdatePrompt({
      available: true,
      error: null,
      feed: 'release',
      source: 'github',
      current: appVersion(),
      latest: '0.5.7',
      manifest: {
        channel: 'release',
        version: '0.5.7',
        checksumsUrl: 'https://example.com/SHA256SUMS.txt',
        assets: {
          windows: {
            url: 'https://example.com/DawnTick-0.5.7-release-windows-x64-setup.exe',
            name: 'DawnTick-0.5.7-release-windows-x64-setup.exe',
            size: autoBytes.length,
          },
          windowsPortable: {
            url: 'https://example.com/DawnTick-0.5.7-release-windows-x64-portable.zip',
            name: 'DawnTick-0.5.7-release-windows-x64-portable.zip',
            size: autoBytes.length,
          },
        },
      },
    });
    await flush(12);
    const portablePrimary = document.querySelector<HTMLElement>('[data-role="update-primary"]');
    const portableKindLine = document.querySelector<HTMLElement>('[data-role="update-install-kind"]');
    check(
      '便携版：弹窗标注版本类型，主操作仍是「立即更新」',
      (portableKindLine?.textContent ?? '').includes('便携版') &&
        (portablePrimary?.textContent ?? '').trim() === '立即更新',
      `${portableKindLine?.textContent?.trim() ?? '(无)'} / ${portablePrimary?.textContent?.trim() ?? '(无)'}`,
    );
    portablePrimary?.click();
    const portablePrepared = await waitFor(() => portableCalls.exits === 1, 80);
    await flush(6);
    check(
      '便携版默认 1 次点击：准备替换脚本并退出应用',
      portablePrepared &&
        portableCalls.writes[0] === 'DawnTick-update.zip' &&
        portableCalls.portables[0] === 'C:\\Temp\\DawnTick-update.zip' &&
        updateTaskSnapshot().installed === true,
      `写盘=${portableCalls.writes.join(',') || '(无)'} 脚本=${portableCalls.portables.join(',') || '(无)'} 退出=${portableCalls.exits}`,
    );
    setUpdateHostFactoryForTests(null);
  } finally {
    // 先撤掉桌面桩再关弹窗：关闭会触发一次重渲染，平台判定回到 Web，
    // 否则设置页会停留在「桌面端」渲染结果上，后面的浏览器端断言会误判。
    setUpdateHostFactoryForTests(null);
    clearUpdateTauriStub();
    closeUpdatePrompt();
    setWindowsInstallKindForTests(null);
    await flush(8);
  }

  check('关闭更新弹窗后不再显示', document.querySelector('[data-role="update-dialog"]') === null, '');
  check(
    '浏览器端不提供「回滚到正式版」（只能刷新页面）',
    view.container.querySelector('[data-role="rollback-stable"]') === null,
    view.container.querySelector('[data-role="rollback-stable"]')?.textContent?.trim() ?? '(无)',
  );

  // —— 后台下载：关掉弹窗后设置页仍有同一任务的进度；ready 显示安装/刷新（注入假出口，不真实下载） ——
  const backgroundBytes = new Uint8Array(320 * 1024);
  for (let index = 0; index < backgroundBytes.length; index += 1) backgroundBytes[index] = index % 251;
  const backgroundDigest = await sha256Hex(backgroundBytes);
  const backgroundManifest: UpdateManifest = {
    channel: 'release',
    version: '0.5.3',
    checksumsUrl: 'https://example.com/SHA256SUMS.txt',
    assets: {
      windows: {
        url: 'https://example.com/DawnTick-0.5.3-release-windows-x64-setup.exe',
        name: 'DawnTick-0.5.3-release-windows-x64-setup.exe',
        size: backgroundBytes.length,
      },
    },
  };
  /** 假出口：第一块立刻给，剩下的等冒烟断言完再放行——不靠 sleep 抢时间窗口 */
  let releaseSlowChunk: (() => void) | null = null;
  const slowUpdateHost: UpdateDownloadHost = {
    fetchImpl: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(backgroundBytes.slice(0, 96 * 1024));
            await new Promise<void>((resolve) => {
              releaseSlowChunk = resolve;
            });
            controller.enqueue(backgroundBytes.slice(96 * 1024));
            controller.close();
          },
        }),
        { status: 200, headers: { 'content-length': String(backgroundBytes.length) } },
      ),
    readChecksum: async () => `${backgroundDigest}  DawnTick-0.5.3-release-windows-x64-setup.exe\n`,
    write: async (name) => `C:\\Temp\\${name}`,
    install: async () => ({ needsPermission: false }),
  };
  dismissUpdateTask();
  const backgroundPrompt: UpdateStatus = {
    available: true,
    error: null,
    feed: 'release',
    source: 'site',
    fallbackFrom: 'github',
    current: appVersion(),
    latest: '0.5.3',
    manifest: backgroundManifest,
  };
  void startBackgroundUpdate(backgroundManifest, {
    platform: 'windows',
    installKind: 'installed',
    host: slowUpdateHost,
    source: 'site',
  });
  requestUpdatePrompt(backgroundPrompt);
  await flush(2);
  const dialogProgress = document.querySelector<HTMLElement>(
    '[data-role="update-dialog"] [data-role="update-progress"]',
  );
  const dialogProgressDetail =
    dialogProgress?.querySelector('[data-role="update-progress-detail"]')?.textContent ?? '';
  check(
    '更新弹窗：下载中给出进度、速度与剩余时间',
    dialogProgress !== null && dialogProgressDetail.includes('速度') && dialogProgressDetail.includes('剩余'),
    dialogProgressDetail || '(无)',
  );
  const backgroundClicked = await clickUpdateMenuItem('update-background');
  await flush(2);
  const backgroundTask = view.container.querySelector<HTMLElement>('[data-role="update-task"]');
  const backgroundProgress = backgroundTask?.querySelector<HTMLElement>('[data-role="update-task-progress"]');
  const backgroundDetail = backgroundProgress?.querySelector('[data-role="update-progress-detail"]')?.textContent ?? '';
  check(
    '下载中从「更多」后台下载并关闭：设置页仍显示后台任务与进度（含速度与剩余时间）',
    backgroundClicked &&
      document.querySelector('[data-role="update-dialog"]') === null &&
      updateTaskSnapshot().status === 'downloading' &&
      backgroundTask !== null &&
      backgroundProgress !== null &&
      backgroundDetail.includes('速度') &&
      backgroundDetail.includes('剩余'),
    backgroundDetail || backgroundTask?.textContent?.trim() || '(无)',
  );
  const backgroundSource = backgroundTask?.querySelector('[data-role="update-task-source"]')?.textContent ?? '';
  check('后台任务显示下载来源（官网）', backgroundSource.includes('来源 官网'), backgroundSource || '(无)');
  (releaseSlowChunk as (() => void) | null)?.();
  await flush(8);
  check(
    '后台下载完成后设置页给出「重启并更新」入口',
    updateTaskSnapshot().status === 'ready' &&
      (view.container.querySelector('[data-role="update-task-install"]')?.textContent ?? '').includes('重启并更新'),
    view.container.querySelector('[data-role="update-task-install"]')?.textContent?.trim() ?? '(无)',
  );
  requestUpdatePrompt(backgroundPrompt);
  await flush(2);
  check(
    '再次打开更新弹窗：同一任务已就绪，主按钮变为「重启并更新」',
    (document.querySelector('[data-role="update-primary"]')?.textContent ?? '').includes('重启并更新') &&
      (document.querySelector('[data-role="update-status"]')?.textContent ?? '').includes(updateTaskCopy.installerReady),
    document.querySelector('[data-role="update-primary"]')?.textContent?.trim() ?? '(无)',
  );
  closeUpdatePrompt();
  await flush(2);
  dismissUpdateTask();
  await startBackgroundUpdate(
    { channel: 'release', version: '0.5.4', assets: {} },
    { platform: 'web' },
  );
  await flush(1);
  check(
    'Web 渠道：后台任务就绪后的动作是「刷新页面」',
    updateTaskSnapshot().status === 'ready' &&
      (view.container.querySelector('[data-role="update-task-install"]')?.textContent ?? '').includes('刷新页面'),
    view.container.querySelector('[data-role="update-task-install"]')?.textContent?.trim() ?? '(无)',
  );
  dismissUpdateTask();
  await flush(1);
  check(
    '清理后台任务后设置页不再显示下载进度',
    view.container.querySelector('[data-role="update-task"]') === null,
    view.container.querySelector('[data-role="update-task"]')?.textContent?.trim() ?? '(无)',
  );

  // —— 便携版后台任务：注入带 installPortable / exitForUpdate 的出口，点「更新并退出」只准备脚本 ——
  const portableBytes = new TextEncoder().encode('dawn-tick portable payload');
  const portableDigest = await sha256Hex(portableBytes);
  const portableWrites: string[] = [];
  const portableScripts: string[] = [];
  let portableExits = 0;
  const portableHost: UpdateDownloadHost = {
    fetchImpl: async () =>
      new Response(portableBytes, {
        status: 200,
        headers: { 'content-length': String(portableBytes.length) },
      }),
    readChecksum: async () => `${portableDigest}  DawnTick-0.5.5-release-windows-x64-portable.zip\n`,
    write: async (name) => {
      portableWrites.push(name);
      return `C:\\Temp\\${name}`;
    },
    install: async () => ({ needsPermission: false }),
    installPortable: async (path) => {
      portableScripts.push(path);
      return 'C:\\Temp\\dawn-tick-update-portable.cmd';
    },
    exitForUpdate: async () => {
      portableExits += 1;
    },
  };
  const portableManifest: UpdateManifest = {
    channel: 'release',
    version: '0.5.5',
    checksumsUrl: 'https://example.com/SHA256SUMS.txt',
    assets: {
      windows: {
        url: 'https://example.com/DawnTick-0.5.5-release-windows-x64-setup.exe',
        name: 'DawnTick-0.5.5-release-windows-x64-setup.exe',
        size: portableBytes.length,
      },
      windowsPortable: {
        url: 'https://example.com/DawnTick-0.5.5-release-windows-x64-portable.zip',
        name: 'DawnTick-0.5.5-release-windows-x64-portable.zip',
        size: portableBytes.length,
      },
    },
  };
  dismissUpdateTask();
  await startBackgroundUpdate(portableManifest, {
    platform: 'windows',
    installKind: 'portable',
    host: portableHost,
  });
  await flush(1);
  const portableTask = view.container.querySelector<HTMLElement>('[data-role="update-task"]');
  const portableInstallButton = view.container.querySelector<HTMLElement>('[data-role="update-task-install"]');
  check(
    '便携版后台任务：下 zip 并标注「便携包（退出后替换）」',
    updateTaskSnapshot().status === 'ready' &&
      portableWrites[0] === 'DawnTick-update.zip' &&
      (portableTask?.textContent ?? '').includes('便携包') &&
      (portableTask?.textContent ?? '').includes(updateTaskCopy.portableReady) &&
      (portableInstallButton?.textContent ?? '').includes('更新并退出'),
    `${portableWrites[0] ?? '(无)'} / ${portableInstallButton?.textContent?.trim() ?? '(无)'}`,
  );
  portableInstallButton?.click();
  await flush(8);
  check(
    '便携版：点「更新并退出」准备替换脚本并退出应用',
    portableScripts.length === 1 &&
      portableScripts[0] === 'C:\\Temp\\DawnTick-update.zip' &&
      portableExits === 1 &&
      updateTaskSnapshot().installed === true &&
      updateTaskSnapshot().message === updateTaskCopy.portableApplying,
    `${portableScripts[0] ?? '(无)'} / 退出 ${portableExits}`,
  );
  dismissUpdateTask();
  await flush(1);
}
