// 设置页：关于、近期更新、数字框与 WebDAV。
import { validatedStorage, readSettings } from '@dawn-tick/core';
import { appVersion } from '../src/channel.ts';
import { updateSettingsCopy } from '../src/copy/update-settings.ts';
import { diagnosticsInfoCopy } from '../src/copy/diagnostics-info.ts';
import { uiCopy } from '../src/copy/ui.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { blurInput, clickByText, flush, openSettingsGroup, setInputValue } from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runSettingsMiscCases(check: Check): Promise<void> {
  const { view, gotoSettings, copyDiagnostics } = await openSession();
  await gotoSettings();
  // 关于卡片：帮助与反馈（置顶）、应用与版本、致谢与第三方声明
  await openSettingsGroup(view.container, '关于');
  const helpBlock = view.container.querySelector('[data-role="about-help"]');
  const appBlock = view.container.querySelector('[data-role="about-app"]');
  const creditsBlock = view.container.querySelector('[data-role="about-credits"]');
  check(
    '关于卡片：帮助与反馈置顶并给出仓库入口',
    helpBlock !== null &&
      (helpBlock.textContent ?? '').includes('帮助与反馈') &&
      (helpBlock.textContent ?? '').includes('缺少学校适配？提交学校信息') &&
      view.container.querySelector('[data-role="issues-link"]') !== null &&
      (view.container.querySelector('[data-role="readme-link"]')?.getAttribute('href') ?? '').includes('#readme') &&
      (appBlock === null ||
        (helpBlock.compareDocumentPosition(appBlock) & window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
    (helpBlock?.textContent ?? '').slice(0, 60),
  );
  const newIssueLink = helpBlock?.querySelector('[data-role="new-issue-link"]') ?? null;
  check(
    '关于卡片：「反馈问题」打开 GitHub 模板选择页',
    (newIssueLink?.getAttribute('href') ?? '').endsWith('/issues/new/choose'),
    newIssueLink?.getAttribute('href') ?? '(无)',
  );
  const aboutInfo = await copyDiagnostics();
  check('关于可复制诊断信息', aboutInfo.startsWith(diagnosticsInfoCopy.heading), aboutInfo.slice(0, 40) || '(空)');
  const creditItems = [...(creditsBlock?.querySelectorAll('li') ?? [])].map((item) => item.textContent ?? '');
  check(
    '关于卡片：应用与版本 + 致谢与第三方声明',
    appBlock !== null &&
      (appBlock.textContent ?? '').includes('版本') &&
      (appBlock.textContent ?? '').includes('Apache-2.0') &&
      creditsBlock !== null &&
      creditItems.length >= 10 &&
      creditItems.some((item) => /react/i.test(item) && item.includes('MIT')) &&
      creditItems.some((item) => item.includes('tauri')) &&
      (creditsBlock.querySelector('summary')?.textContent ?? '').includes('展开依赖与许可证'),
    `依赖 ${creditItems.length} 项：${creditItems.slice(0, 3).join(' / ')}`,
  );
  // 近期更新：CHANGELOG 构建时内联，弹窗按版本倒序列出，离线也能看
  view.container.querySelector<HTMLElement>('[data-role="recent-updates-open"]')?.click();
  await flush(8);
  const recentDialog = document.querySelector<HTMLElement>('[data-role="recent-updates-dialog"]');
  const recentItems = [...(recentDialog?.querySelectorAll('[data-role="recent-update-item"]') ?? [])];
  check(
    '关于：近期更新弹窗列出最近几个版本的变更',
    recentDialog !== null &&
      recentItems.length >= 2 &&
      /v\d+\.\d+\.\d+/.test(recentItems[0]?.textContent ?? '') &&
      (recentItems[0]?.textContent ?? '').includes(`v${appVersion()}`) &&
      recentItems.every((item) => /v\d+\.\d+\.\d+/.test(item.textContent ?? '')),
    `版本 ${recentItems.map((item) => item.textContent?.slice(0, 12)).join(' / ')}`,
  );
  if (recentDialog !== null && clickByText(recentDialog, updateSettingsCopy.recentClose)) await flush(6);
  check('近期更新弹窗可以关闭', document.querySelector('[data-role="recent-updates-dialog"]') === null, '');

  await openSettingsGroup(view.container, '本地存储');
  check(
    '网页版不显示存储位置与日志模式开关',
    view.container.querySelector('[data-role="storage-location"]') === null &&
      view.container.querySelector('[data-role="wal-setting"]') === null &&
      (view.container.textContent ?? '').includes('本地存储：'),
    '',
  );
  await openSettingsGroup(view.container, '备份与恢复');
  check(
    '数据页有自动快照开关、保留份数与快照列表',
    view.container.querySelector('[data-role="backup-settings"]') !== null &&
      view.container.querySelector('[role="switch"][aria-label="自动快照"]') !== null &&
      view.container.querySelector('[role="switch"][aria-label="启动时快照"]') !== null &&
      view.container.querySelector('[data-role="backup-keep"]') !== null &&
      view.container.querySelector('[data-role="backup-kind"]')?.textContent?.includes('JSON 快照') === true &&
      (view.container.querySelector('[data-role="snapshot-plain"]')?.textContent ?? '').includes('快照不加密') &&
      view.container.querySelector('[data-role="snapshot-list"], [data-role="snapshot-empty"]') !== null,
    (view.container.querySelector('[data-role="backup-settings"]')?.textContent ?? '').slice(0, 80),
  );

  // 数字框：清空时不改设置，没填完就离开则恢复原值
  const keepInput = view.container.querySelector<HTMLInputElement>('[data-role="backup-keep"]');
  const keepStorage = validatedStorage(await openIndexedDbStorage());
  const keepBefore = (await readSettings(keepStorage)).backupKeep;
  const keepShown = keepInput?.value ?? '';
  let keepCleared = '(无)';
  if (keepInput !== null) {
    setInputValue(keepInput, '');
    await flush(8);
    keepCleared = keepInput.value;
  }
  const keepWhileEmpty = (await readSettings(keepStorage)).backupKeep;
  if (keepInput !== null) {
    blurInput(keepInput);
    await flush(8);
  }
  const keepAfterBlur = (await readSettings(keepStorage)).backupKeep;
  check(
    '备份份数可以清空，清空时设置不变，失焦后恢复原值',
    keepShown === String(keepBefore) &&
      keepCleared === '' &&
      keepWhileEmpty === keepBefore &&
      keepInput?.value === keepShown &&
      keepAfterBlur === keepBefore,
    `原值=${keepShown} 清空后=${keepCleared || '(空)'} 失焦后=${keepInput?.value ?? '(无)'} 设置=${keepBefore}/${keepWhileEmpty}/${keepAfterBlur}`,
  );

  // —— P1-05 反馈双轨：动作结果走 toast，持续状态走带时间的 live region 状态行 ——
  if (clickByText(view.container, '新建快照')) await flush(18);
  const snapshotStatus = view.container.querySelector<HTMLElement>('[data-role="snapshot-message"]');
  check(
    '备份结果进 live region 状态行并带操作时间',
    snapshotStatus !== null &&
      snapshotStatus.getAttribute('role') === 'status' &&
      snapshotStatus.getAttribute('aria-live') === 'polite' &&
      (snapshotStatus.textContent ?? '').includes('已备份') &&
      (snapshotStatus.textContent ?? '').includes('·'),
    snapshotStatus?.textContent?.trim() ?? '(无)',
  );
  check(
    '备份成功的动作结果同时有 toast',
    (document.body.textContent ?? '').includes('已新建快照'),
    (document.body.textContent ?? '').slice(-120),
  );

  await openSettingsGroup(view.container, 'WebDAV 同步');
  check(
    '数据页有 WebDAV 地址、用户名密码与上传下载入口',
    view.container.querySelector('[data-role="webdav-settings"]') !== null &&
      view.container.querySelector('[data-role="webdav-url"]') !== null &&
      view.container.querySelector('[data-role="webdav-user"]') !== null &&
      view.container.querySelector('[data-role="webdav-password"]')?.getAttribute('type') === 'password' &&
      view.container.querySelector('button[aria-label="测试 WebDAV 连接"]')?.hasAttribute('disabled') === true &&
      view.container.querySelector('button[aria-label="上传到 WebDAV"]') !== null &&
      view.container.querySelector('button[aria-label="从 WebDAV 下载"]') !== null,
    '',
  );

  // 密码只写不回显：输入后离开输入框即加密保存，状态行显示「已加密保存」，落库是 enc:v1 信封
  const passwordInput = view.container.querySelector<HTMLInputElement>('[data-role="webdav-password"]');
  if (passwordInput !== null) {
    setInputValue(passwordInput, 'dav-secret');
    await flush(6);
    blurInput(passwordInput);
    await flush(16);
  }
  const passwordStorage = validatedStorage(await openIndexedDbStorage());
  const storedPassword = (await passwordStorage.readMeta('webdav_password')) ?? '';
  const passwordStateLine = view.container.querySelector('[data-role="webdav-password-state"]');
  check(
    'WebDAV 密码加密保存且不回显',
    passwordInput !== null &&
      (passwordStateLine?.textContent ?? '').includes('已加密保存') &&
      passwordInput.value === '' &&
      storedPassword.startsWith('enc:v1:'),
    `状态=${passwordStateLine?.textContent?.trim() ?? '(无)'} 落库=${storedPassword.slice(0, 20)}`,
  );

  // 较长的密码带末 4 位供辨认；输入时可以点「眼睛」查看
  const longPassword = 'dav-long-secret-7Kq9';
  const eyeButton = (label: string): HTMLElement | null =>
    passwordInput?.parentElement?.querySelector<HTMLElement>(`button[aria-label="${label}"]`) ?? null;
  const eyeWhenEmpty = eyeButton(uiCopy.password.showAria) !== null;
  const passwordTypes: string[] = [];
  if (passwordInput !== null) {
    setInputValue(passwordInput, longPassword);
    await flush(4);
    passwordTypes.push(passwordInput.type);
    eyeButton(uiCopy.password.showAria)?.click();
    await flush(4);
    passwordTypes.push(passwordInput.type);
    eyeButton(uiCopy.password.hideAria)?.click();
    await flush(4);
    passwordTypes.push(passwordInput.type);
  }
  check(
    '输入 WebDAV 密码时可以切换显示内容',
    !eyeWhenEmpty && passwordTypes.join() === 'password,text,password' && passwordInput?.value === longPassword,
    `类型=${passwordTypes.join(' → ') || '(无)'}`,
  );
  if (passwordInput !== null) {
    blurInput(passwordInput);
    await flush(16);
  }
  const passwordStateText = passwordStateLine?.textContent?.trim() ?? '';
  check(
    '较长的 WebDAV 密码只显示末 4 位',
    passwordInput?.value === '' &&
      passwordStateText.includes('7Kq9') &&
      passwordInput.placeholder.includes('7Kq9') &&
      !(view.container.querySelector('[data-role="webdav-settings"]')?.outerHTML ?? longPassword).includes('secret-7Kq9'),
    `状态=${passwordStateText || '(无)'} 占位=${passwordInput?.placeholder ?? '(无)'}`,
  );
  // 换回短密码，后面的检查照旧
  if (passwordInput !== null) {
    setInputValue(passwordInput, 'dav-secret');
    await flush(6);
    blurInput(passwordInput);
    await flush(16);
  }
}
