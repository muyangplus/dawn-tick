// 更新来源：取源、测速与开发者特性。
import { closeUpdatePrompt } from '../src/components/update-prompt.ts';
import { checkForUpdate } from '../src/update.ts';
import { planUpdateDownload } from '../src/lib/update-download.ts';
import { dismissUpdateTask } from '../src/lib/update-task.ts';
import { setAndroidAbiForTests, preferredAndroidAbi } from '../src/lib/android-abi.ts';
import { resetLineList } from '../src/lib/download-line-store.ts';
import { resetLineSpeeds } from '../src/lib/line-speed.ts';
import { appUpdateCopy } from '../src/copy/app-update.ts';
import { appVersion } from '../src/channel.ts';
import { flush, openSettingsGroup, presetJsonResponse, waitFor } from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runUpdateSourceCases(check: Check): Promise<void> {
  const { view, gotoSettings } = await openSession();
  await gotoSettings();
  // —— 双下载源：冒烟构建是开发版，自动与手动选官网都只用 GitHub（全程桩 fetch）；
  //    官网的取源、验签与换线在单测里（update-site.test.ts、line-download.test.ts 等） ——
  resetLineList();
  resetLineSpeeds();
  const realSourceFetch = globalThis.fetch;
  const sourceCalls: string[] = [];
  // 独立 assets 仓库：取源与下载都走 raw，桩按渠道分支给 version.json（v2）与测速用的安装包
  // 版本必须高于当前构建，否则更新检查判定「无更新」不会弹窗（版本号随发布变动，这里按 appVersion 递推）
  const newerVersion = (() => {
    const parts = appVersion().split('.').map((item) => Number(item));
    const major = Number.isFinite(parts[0]) ? parts[0]! : 0;
    const minor = Number.isFinite(parts[1]) ? parts[1]! : 0;
    return `${major}.${minor + 1}.0`;
  })();
  const requestedSite = (urls: readonly string[]): boolean => urls.some((url) => url.includes('muyangplus.top/dl/dawn-tick/'));
  const githubVersionDev = 'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/version.json';
  const githubVersionRelease = 'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/release/version.json';
  const githubWebDev = `https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/DawnTick-${newerVersion}-dev-web.zip`;
  const versionJson = (channel: string, version: string): Record<string, unknown> => {
    const prefix = `DawnTick-${version}-${channel}`;
    return {
      schema: 2,
      channel,
      version,
      tag: channel === 'dev' ? 'dev-latest' : `v${version}`,
      commit: 'abcdef1',
      releasedAt: 1_760_000_000_000,
      notes: `渠道 ${channel} · 来源 ${channel === 'release' ? 'main' : channel} · 提交 abcdef1`,
      files: {
        windowsSetup: { name: `${prefix}-windows-x64-setup.exe`, size: 12, sha256: 'a'.repeat(64) },
        windowsPortable: { name: `${prefix}-windows-x64-portable.zip`, size: 12, sha256: 'b'.repeat(64) },
        android: { name: `${prefix}-android-arm64-v8a.apk`, size: 12, sha256: 'c'.repeat(64) },
        android32: { name: `${prefix}-android-armeabi-v7a.apk`, size: 11, sha256: 'e'.repeat(64) },
        web: { name: `${prefix}-web.zip`, size: 12, sha256: 'd'.repeat(64) },
      },
      checksums: 'SHA256SUMS.txt',
    };
  };
  /** 测速：按 Range 给出 12 字节安装包的一段 */
  const rangeResponse = (init: RequestInit | undefined): Response => {
    const [start = 0, end = 0] = (new Headers(init?.headers).get('range') ?? '').replace('bytes=', '').split('-').map(Number);
    return new Response(new Uint8Array(end - start + 1), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/12` } });
  };
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: (input: unknown, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      sourceCalls.push(url);
      if (url === githubVersionRelease) return Promise.resolve(presetJsonResponse(versionJson('release', newerVersion)));
      if (url === githubVersionDev) return Promise.resolve(presetJsonResponse(versionJson('dev', newerVersion)));
      if (url === githubWebDev) return Promise.resolve(rangeResponse(init));
      return Promise.resolve(presetJsonResponse({}, false, 404));
    },
  });
  try {
    await openSettingsGroup(view.container, '本地存储');
    await openSettingsGroup(view.container, '更新');
    const sourceResultLine = (): string =>
      (view.container.querySelector('[data-role="download-source-result"]')?.textContent ?? '').trim();
    await flush(8);
    check(
      '打开更新分组不自动测速，状态行说明下载前自动测',
      sourceResultLine() === appUpdateCopy.lines.unmeasured && sourceCalls.length === 0,
      `${sourceResultLine()} / ${sourceCalls.join(' / ') || '(无请求)'}`,
    );
    const measureButton = (): HTMLElement | null =>
      view.container.querySelector<HTMLElement>('[data-role="redetect-download-source"]');
    check('来源下方的按钮是「测速」', (measureButton()?.textContent ?? '').trim() === '测速', measureButton()?.textContent ?? '(无)');
    const sourceSelect = view.container.querySelector<HTMLElement>('[aria-label="来源"]');
    sourceSelect?.click();
    await flush(8);
    const sourceOptions = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    const sourceOptionLabels = sourceOptions.map((item) => (item.textContent ?? '').trim());
    check(
      '更新卡的来源可选自动 / 官网 / GitHub，默认自动',
      sourceSelect !== null &&
        (sourceSelect.textContent ?? '').trim() === '自动' &&
        sourceOptionLabels.join('/') === '自动/官网/GitHub',
      `${sourceSelect?.textContent?.trim() ?? '(无)'} / ${sourceOptionLabels.join('/')}`,
    );
    sourceOptions[0]?.click();
    await flush(8);
    // 手动切到官网：开发版仍从 GitHub 检查更新
    if (sourceSelect instanceof window.HTMLElement) sourceSelect.click();
    await flush(8);
    const siteOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
      (item.textContent ?? '').trim() === '官网',
    );
    siteOption?.click();
    await flush(12);
    check(
      '手动选官网后保存选择，还没测速',
      (sourceSelect?.textContent ?? '').trim() === '官网' && sourceResultLine() === appUpdateCopy.lines.unmeasured,
      `${sourceSelect?.textContent?.trim() ?? '(无)'} / ${sourceResultLine()}`,
    );
    sourceCalls.length = 0;
    const checkButton = view.container.querySelector<HTMLElement>('button[aria-label="检查更新"]');
    if (checkButton instanceof window.HTMLElement) checkButton.click();
    await waitFor(() => sourceCalls.includes(githubVersionDev), 40);
    await flush(6);
    const siteCheckCalls = [...sourceCalls];
    check(
      '开发版手动选官网后检查更新读 GitHub 的 dev 清单，不请求官网',
      siteCheckCalls.includes(githubVersionDev) && !requestedSite(siteCheckCalls),
      siteCheckCalls.join(' / ') || '(无请求)',
    );
    const siteDialog = document.querySelector<HTMLElement>('[data-role="update-dialog"]');
    check(
      '更新弹窗显示实际的更新来源 GitHub',
      siteDialog !== null && (siteDialog.textContent ?? '').includes('更新来源 GitHub'),
      (siteDialog?.textContent ?? '').slice(0, 60),
    );
    // 下载 URL 指向同源 raw 文件：清单只有文件名，绝对地址由 assets 仓库分支拼出
    const devStatus = await checkForUpdate({
      channel: 'dev',
      receiveBeta: false,
      currentVersion: '0.0.1',
      source: 'site',
    });
    check(
      '开发版清单的下载 URL 与校验文件都指向 GitHub 的 assets raw',
      devStatus.manifest?.assets?.windows?.url ===
        `https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/DawnTick-${newerVersion}-dev-windows-x64-setup.exe` &&
        devStatus.manifest?.checksumsUrl ===
          'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/SHA256SUMS.txt',
      `${devStatus.manifest?.assets?.windows?.url ?? '(无)'} / ${devStatus.manifest?.checksumsUrl ?? '(无)'}`,
    );
    const defaultAndroidPlan = planUpdateDownload(devStatus.manifest, 'android');
    check(
      '非 Android / 探测不出 ABI 时按 arm64 选 -android-arm64-v8a.apk',
      preferredAndroidAbi() === 'arm64-v8a' &&
        defaultAndroidPlan.kind === 'download' &&
        defaultAndroidPlan.target.url ===
          `https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/DawnTick-${newerVersion}-dev-android-arm64-v8a.apk` &&
        defaultAndroidPlan.target.assetName === `DawnTick-${newerVersion}-dev-android-arm64-v8a.apk`,
      defaultAndroidPlan.kind === 'download' ? defaultAndroidPlan.target.url : '(无 Android 包)',
    );
    try {
      // 桩设备 ABI：v7 设备应当拿 android32 对应的包，下载 URL 与清单包名都指向 -android-armeabi-v7a.apk
      setAndroidAbiForTests('armeabi-v7a');
      const v7Status = await checkForUpdate({
        channel: 'dev',
        receiveBeta: false,
        currentVersion: '0.0.1',
        source: 'site',
      });
      const v7Plan = planUpdateDownload(v7Status.manifest, 'android');
      check(
        'armeabi-v7a 设备选 android32：下载 URL 与包名都指向 -android-armeabi-v7a.apk',
        v7Plan.kind === 'download' &&
          v7Plan.target.url ===
            `https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/dev/DawnTick-${newerVersion}-dev-android-armeabi-v7a.apk` &&
          v7Plan.target.assetName === `DawnTick-${newerVersion}-dev-android-armeabi-v7a.apk`,
        v7Plan.kind === 'download' ? v7Plan.target.url : '(无 Android 包)',
      );
    } finally {
      setAndroidAbiForTests(null);
    }
    closeUpdatePrompt();
    dismissUpdateTask();
    await flush(8);

    // 手动切到 GitHub：检查更新只请求 raw.githubusercontent.com 的 assets 分支
    if (sourceSelect instanceof window.HTMLElement) sourceSelect.click();
    await flush(8);
    const githubOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
      (item.textContent ?? '').trim() === 'GitHub',
    );
    githubOption?.click();
    await flush(12);
    check(
      '网页版来源选 GitHub 也不显示镜像设置',
      (sourceSelect?.textContent ?? '').trim() === 'GitHub' &&
        view.container.querySelector('[data-role="github-mirror-select"]') === null,
      sourceSelect?.textContent?.trim() ?? '(无)',
    );
    sourceCalls.length = 0;
    const checkButtonAgain = view.container.querySelector<HTMLElement>('button[aria-label="检查更新"]');
    if (checkButtonAgain instanceof window.HTMLElement) checkButtonAgain.click();
    await waitFor(() => sourceCalls.includes(githubVersionDev), 40);
    await flush(6);
    const githubCheckCalls = [...sourceCalls];
    check(
      '手动选 GitHub 后检查更新读 raw.githubusercontent.com 的 assets 分支，不请求官网',
      githubCheckCalls.includes(githubVersionDev) && !requestedSite(githubCheckCalls),
      githubCheckCalls.join(' / ') || '(无请求)',
    );
    closeUpdatePrompt();
    dismissUpdateTask();
    await flush(8);

    // 改回自动后测速：读当前渠道 dev 分支的 version.json，再取真实安装包的开头
    if (sourceSelect instanceof window.HTMLElement) sourceSelect.click();
    await flush(8);
    const autoOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
      (item.textContent ?? '').trim() === '自动',
    );
    autoOption?.click();
    await flush(12);
    sourceCalls.length = 0;
    measureButton()?.click();
    await waitFor(() => sourceResultLine().includes('/s'), 60);
    check(
      '「测速」读当前渠道的清单与真实安装包，不从官网取包；Web 端只显示 GitHub 直连的速度',
      (sourceSelect?.textContent ?? '').trim() === '自动' &&
        /^GitHub [\d.]+ [KMG]?B\/s$/.test(sourceResultLine()) &&
        sourceCalls.includes(githubVersionDev) &&
        sourceCalls.includes(githubWebDev) &&
        !requestedSite(sourceCalls),
      `${sourceResultLine()} / ${sourceCalls.join(' / ') || '(无请求)'}`,
    );
  } finally {
    Object.defineProperty(globalThis, 'fetch', { value: realSourceFetch, configurable: true, writable: true });
  }
  // 开发者特性：默认关，打开后诊断入口出现、关掉后又隐藏
  const devSwitch = view.container.querySelector('[aria-label="开发者特性"]');
  check(
    '开发者特性开关默认关闭',
    devSwitch !== null && devSwitch.getAttribute('aria-checked') === 'false',
    devSwitch === null ? '(无开关)' : String(devSwitch.getAttribute('aria-checked')),
  );
  await openSettingsGroup(view.container, '备份与恢复');
  check(
    '关着开发者特性时诊断入口隐藏',
    view.container.querySelector('[aria-label="打开日志文件所在目录"]') === null &&
      !(view.container.textContent ?? '').includes('导出日志'),
    '',
  );
  await openSettingsGroup(view.container, '更新');
  const devSwitchOn = view.container.querySelector('[aria-label="开发者特性"]');
  if (devSwitchOn instanceof window.HTMLElement) devSwitchOn.click();
  await flush(12);
  await openSettingsGroup(view.container, '备份与恢复');
  check(
    '打开开发者特性后诊断入口出现',
    (view.container.textContent ?? '').includes('导出日志'),
    (view.container.textContent ?? '').includes('导出日志') ? '' : '(未出现导出日志)',
  );
  await openSettingsGroup(view.container, '更新');
  const devSwitchBack = view.container.querySelector('[aria-label="开发者特性"]');
  if (devSwitchBack instanceof window.HTMLElement) devSwitchBack.click();
  await flush(12);
  await openSettingsGroup(view.container, '备份与恢复');
  check(
    '再关掉开发者特性后诊断入口恢复隐藏',
    view.container.querySelector('[aria-label="打开日志文件所在目录"]') === null &&
      !(view.container.textContent ?? '').includes('导出日志'),
    '',
  );
}
