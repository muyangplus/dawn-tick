// 备份：导出、加密、保存位置与导入。
import { fromBase64Utf8 } from '@dawn-tick/core';
import { isEncryptedBackup } from '../src/lib/backup-crypto.ts';
import { toastSaved } from '../src/screens/settings/file-export.ts';
import {
  clickByLabel,
  clickByText,
  flush,
  installCanvas2dStub,
  openSettingsGroup,
  setInputValue,
  waitFor,
} from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runBackupTransferCases(check: Check): Promise<void> {
  const { view, gotoSettings } = await openSession();
  await gotoSettings();
  // 导出/导入入口已下沉到「本地存储」分组：先进入该组再点
  await openSettingsGroup(view.container, '本地存储');
  if (clickByText(view.container, '导出备份')) await flush(10);
  check(
    '导出可选模块',
    document.body.textContent?.includes('学期与节次') === true &&
      document.querySelector('input[aria-label="导出 课程与排课"]') !== null &&
      document.querySelector('input[aria-label="导出 提醒"]') !== null,
    '',
  );
  // 整包 zip：可选把预设与日志一起打包，导出格式仍是三选一
  if (clickByLabel(document.body, '导出为 ZIP 整包')) await flush(6);
  check(
    'ZIP 整包 可选打包预设与日志',
    document.querySelector('input[aria-label="整包包含预设"]') !== null &&
      document.querySelector('input[aria-label="整包包含日志文件"]') !== null,
    '',
  );
  // Base64 导出：切到 Base64 文本后生成文本框，内容可解析回备份
  if (clickByLabel(document.body, '导出为 Base64 文本')) await flush(10);
  if (clickByText(document.body, '生成文本')) await flush(14);
  const base64Box = document.querySelector<HTMLTextAreaElement>('[data-role="export-base64"]');
  const base64Text = (base64Box?.value ?? '').trim();
  let base64Ok = false;
  try {
    const parsed = JSON.parse(fromBase64Utf8(base64Text)) as { format?: string };
    base64Ok = parsed.format === 'dawn-tick-backup';
  } catch {
    base64Ok = false;
  }
  check(
    '导出可选 Base64 文本并能在文本框里复制',
    base64Box !== null &&
      base64Text.length > 0 &&
      base64Ok &&
      document.body.textContent?.includes('复制文本') === true,
    `长度 ${base64Text.length}，解析=${base64Ok ? '成功' : '失败'}`,
  );

  // —— 导出加密：勾选后出现口令与确认，warning 说明忘记口令无法恢复 ——
  const encryptionBox = document.querySelector<HTMLInputElement>('input[aria-label="用口令加密"]');
  encryptionBox?.click();
  await flush(6);
  const exportPasswordInput = document.querySelector<HTMLInputElement>('input[aria-label="加密口令"]');
  const exportPasswordConfirm = document.querySelector<HTMLInputElement>('input[aria-label="确认加密口令"]');
  const encryptionWarning = document.querySelector<HTMLElement>('[data-role="export-password-warning"]');
  // 加密范围的长说明收进帮助条目 backup-transfer，这里只留入口
  const encryptionHelp = document.querySelector<HTMLElement>(
    '[data-role="help-link"][data-help-target="backup-transfer"]',
  );
  check(
    '导出可选口令加密并警示忘记口令无法恢复',
    encryptionBox?.checked === true &&
      exportPasswordInput?.type === 'password' &&
      exportPasswordConfirm?.type === 'password' &&
      (encryptionWarning?.textContent ?? '').includes('忘记口令将无法恢复') &&
      encryptionHelp !== null,
    `勾选=${encryptionBox?.checked === true} 警示=${encryptionWarning?.textContent?.trim() ?? '(无)'} 帮助入口=${
      encryptionHelp !== null
    }`,
  );
  if (exportPasswordInput !== null) setInputValue(exportPasswordInput, 'smoke-pass-8');
  if (exportPasswordConfirm !== null) setInputValue(exportPasswordConfirm, 'smoke-pass-8');
  await flush(4);
  const encryptedSubmitted = clickByText(document.body, '生成文本');
  await flush(30);
  const encryptedBox = document.querySelector<HTMLTextAreaElement>('[data-role="export-base64"]');
  const encryptedText = (encryptedBox?.value ?? '').trim();
  check(
    '加密导出生成 DAWNTICK-ENC 信封文本',
    encryptedSubmitted && encryptedText.startsWith('DAWNTICK-ENC 1 ') && isEncryptedBackup(encryptedText),
    `长度 ${encryptedText.length}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);

  // —— I-12：导出成功显示保存路径，并可「打开所在位置」（桌面端用 Tauri 桩） ——
  const tauriCalls: string[] = [];
  const writtenFiles: Array<{ path: string; content: string }> = [];
  const binaryWrites: Array<{ path: string; base64: string }> = [];
  const saveDefaultPaths: string[] = [];
  let lastSaveOptions: Record<string, unknown> | null = null;
  const stubSavePath = 'C:\\Users\\tester\\DawnTick-backup-2026-10-21.json';
  const tauriInternals = {
    invoke: async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
      tauriCalls.push(command);
      // 导出由原生 save_file 弹「另存为」并写入：桩里同时记下对话框参数与写入内容
      if (command === 'save_file') {
        lastSaveOptions = {
          defaultPath: String(args?.['defaultName'] ?? ''),
          filters: [{ name: String(args?.['filterName'] ?? ''), extensions: [String(args?.['extension'] ?? '')] }],
        };
        saveDefaultPaths.push(String(args?.['defaultName'] ?? ''));
        if (typeof args?.['text'] === 'string') {
          writtenFiles.push({ path: stubSavePath, content: String(args['text']) });
        } else {
          binaryWrites.push({ path: stubSavePath, base64: String(args?.['base64'] ?? '') });
        }
        return stubSavePath;
      }
      if (command === 'reveal_path') return String(args?.['path'] ?? '');
      return undefined;
    },
    transformCallback: () => 0,
  };
  const installTauriStub = (): void => {
    (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = tauriInternals;
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = tauriInternals;
  };
  const clearTauriStub = (): void => {
    delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  };
  installTauriStub();
  // 走「本地存储」分组里的「导出备份」→ 对话框 JSON 导出这条真实入口：系统保存对话框与写盘都用桩
  await openSettingsGroup(view.container, '本地存储');
  if (clickByText(view.container, '导出备份')) await flush(10);
  if (clickByLabel(document.body, '导出为 JSON 文件')) await flush(6);
  const exportSubmitted = clickByText(document.body, '导出');
  await flush(24);
  const savedToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
    (item.textContent ?? '').includes('已保存到'),
  );
  const revealSaved =
    savedToast === undefined
      ? undefined
      : [...savedToast.querySelectorAll<HTMLButtonElement>('button')].find(
          (item) => (item.textContent ?? '').trim() === '打开所在位置',
        );
  check(
    '导出成功后 toast 显示保存路径并可打开所在位置',
    exportSubmitted &&
      tauriCalls.includes('save_file') &&
      savedToast !== undefined &&
      (savedToast.textContent ?? '').includes(stubSavePath) &&
      revealSaved !== undefined,
    `写盘=${tauriCalls.includes('save_file') ? '已调用' : '未调用'}；提示=${
      savedToast?.textContent?.trim() ?? '(无)'
    }`,
  );
  revealSaved?.click();
  await flush(8);
  check(
    '「打开所在位置」调用 reveal_path',
    tauriCalls.includes('reveal_path'),
    `原生调用：${[...new Set(tauriCalls)].join('、')}`,
  );

  // —— R-01：设置页导出课表（ICS） ——
  const icsEntry = clickByText(view.container, '导出课表（ICS）');
  await flush(16);
  const icsDialog = document.querySelector<HTMLElement>('[data-role="ics-export-dialog"]');
  const icsDialogText = icsDialog?.textContent ?? '';
  const icsLessonBox = document.querySelector<HTMLInputElement>('input[aria-label="导出 课表"]');
  const icsEventBox = document.querySelector<HTMLInputElement>('input[aria-label="导出 日程"]');
  check(
    '设置页导出课表（ICS）入口按 Q17 展示学期与模块勾选',
    icsEntry &&
      icsDialog !== null &&
      icsDialogText.includes('2026-2027 第一学期') &&
      /课程 \d+ 门/.test(icsDialogText) &&
      /排课 \d+ 条/.test(icsDialogText) &&
      icsLessonBox?.checked === true &&
      icsLessonBox?.disabled === true &&
      icsEventBox?.checked === false &&
      icsEventBox?.disabled === false &&
      icsDialogText.includes('停课不导出'),
    `入口=${icsEntry} 对话框=${icsDialog === null ? '无' : '有'} 课表=${
      icsLessonBox?.checked === true ? '已选' : '未选'
    } 日程=${icsEventBox?.checked === true ? '已选' : '未选'}`,
  );
  // 勾选日程后导出：写入 .ics，沿用「已保存到路径」toast
  icsEventBox?.click();
  await flush(8);
  const icsSubmitted = clickByText(document.body, '导出');
  await flush(24);
  const icsFile = [...writtenFiles].reverse().find((item) => item.content.includes('BEGIN:VCALENDAR'));
  const icsToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
    (item.textContent ?? '').includes('已导出课表（ICS'),
  );
  const icsDefaultPath = String(lastSaveOptions?.['defaultPath'] ?? '');
  check(
    '勾选日程后导出课表（ICS）写入 .ics 并提示保存路径',
    icsSubmitted &&
      icsFile !== undefined &&
      icsFile.content.includes('SUMMARY:高等数学') &&
      icsFile.content.includes('SUMMARY:组会') &&
      /^DawnTick-2026-2027 第一学期-\d{4}-\d{2}-\d{2}\.ics$/.test(icsDefaultPath) &&
      icsToast !== undefined &&
      (icsToast.textContent ?? '').includes(stubSavePath),
    `文件名=${icsDefaultPath || '(无)'} 内容=${icsFile === undefined ? '无' : '已写入'} 提示=${
      icsToast?.textContent?.trim() ?? '(无)'
    }`,
  );

  // —— R-02：设置页导出课表图片（PNG）与课表 PDF ——
  // Canvas 2D 用桩（jsdom 没有），二进制写盘沿用上面的 Tauri 桩，PNG 编码与 PDF 组装走真实实现
  const restoreCanvas = installCanvas2dStub();
  try {
    const pngEntry = view.container.querySelector<HTMLElement>('[data-role="export-timetable-png"]');
    const pdfEntry = view.container.querySelector<HTMLElement>('[data-role="export-timetable-pdf"]');
    const pngBefore = binaryWrites.length;
    pngEntry?.click();
    await waitFor(() => binaryWrites.length > pngBefore, 80);
    await flush(8);
    const pngWrite = binaryWrites[pngBefore];
    const pngToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
      (item.textContent ?? '').includes('已导出课表图片（PNG'),
    );
    const pngPath =
      [...saveDefaultPaths].reverse().find((path) => path.endsWith('.png')) ?? '';
    check(
      '导出课表图片（PNG）按 2x 画布生成并写入 PNG 文件',
      pngEntry !== null &&
        pngWrite !== undefined &&
        pngWrite.base64.startsWith('iVBORw0KGgo') &&
        /^DawnTick-2026-2027 第一学期-\d{4}-\d{2}-\d{2}\.png$/.test(pngPath) &&
        pngToast !== undefined,
      `入口=${pngEntry === null ? '无' : '有'} 文件名=${pngPath || '(无)'} Base64=${pngWrite?.base64.length ?? 0} 字符`,
    );

    const pdfBefore = binaryWrites.length;
    pdfEntry?.click();
    await waitFor(() => binaryWrites.length > pdfBefore, 80);
    await flush(8);
    const pdfWrite = binaryWrites[pdfBefore];
    const pdfToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
      (item.textContent ?? '').includes('已导出课表 PDF'),
    );
    const pdfPath =
      [...saveDefaultPaths].reverse().find((path) => path.endsWith('.pdf')) ?? '';
    check(
      '导出课表 PDF 嵌入 PNG 图像并写入 PDF 文件',
      pdfEntry !== null &&
        pdfWrite !== undefined &&
        pdfWrite.base64.startsWith('JVBERi0xLjQ') &&
        /^DawnTick-2026-2027 第一学期-\d{4}-\d{2}-\d{2}\.pdf$/.test(pdfPath) &&
        pdfToast !== undefined,
      `入口=${pdfEntry === null ? '无' : '有'} 文件名=${pdfPath || '(无)'} Base64=${pdfWrite?.base64.length ?? 0} 字符`,
    );

    // 整学期课表：同一组里的另外两个入口，文件名带「整学期」
    const semesterDone: string[] = [];
    for (const [format, head, done] of [
      ['png', 'iVBORw0KGgo', '已导出整学期课表图片'],
      ['pdf', 'JVBERi0xLjQ', '已导出整学期课表 PDF'],
    ] as const) {
      const before = binaryWrites.length;
      view.container.querySelector<HTMLElement>(`[data-role="export-semester-${format}"]`)?.click();
      await waitFor(() => binaryWrites.length > before, 80);
      await flush(8);
      const name = saveDefaultPaths.at(-1) ?? '';
      const toasted = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].some((item) =>
        (item.textContent ?? '').includes(done),
      );
      const written = binaryWrites[before]?.base64.startsWith(head) === true;
      const named = new RegExp(`^DawnTick-2026-2027 第一学期-整学期-\\d{4}-\\d{2}-\\d{2}\\.${format}$`).test(name);
      semesterDone.push(`${format}:${written && named && toasted ? 'ok' : `写入=${written} 提示=${toasted} 文件名=${name || '(无)'}`}`);
    }
    check('整学期课表导出图片与 PDF，文件名与周课表区分', semesterDone.join() === 'png:ok,pdf:ok', semesterDone.join('；'));
  } finally {
    restoreCanvas();
  }
  clearTauriStub();
  // 没有原生（浏览器下载）时没有本地路径：提示里不出现「打开所在位置」按钮
  toastSaved('无路径保存提示', null);
  await flush(6);
  const plainToast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
    (item.textContent ?? '').includes('无路径保存提示'),
  );
  check(
    '没有原生路径时不显示打开所在位置',
    plainToast !== undefined &&
      ![...plainToast.querySelectorAll('button')].some(
        (item) => (item.textContent ?? '').trim() === '打开所在位置',
      ),
    `提示=${plainToast?.textContent?.trim() ?? '(无)'}`,
  );

  // 导入备份：入口已下沉到「本地存储」，一个入口里既可选文件也可粘贴文本
  await openSettingsGroup(view.container, '本地存储');
  if (clickByLabel(view.container, '导入备份')) await flush(10);
  check(
    '导入备份合并文件与粘贴两种方式',
    document.querySelector('[data-role="import-text"]') !== null &&
      document.body.textContent?.includes('选择备份文件') === true,
    '',
  );
  const importTextBox = document.querySelector<HTMLTextAreaElement>('[data-role="import-text"]');
  if (importTextBox !== null) setInputValue(importTextBox, base64Text);
  await flush(6);
  const pasteParsed = clickByText(document.body, '从文本导入');
  await flush(14);
  check(
    '粘贴 Base64 文本可导入备份',
    pasteParsed &&
      document.body.textContent?.includes('按修改时间合并') === true &&
      document.querySelector('input[aria-label="导入 课程与排课"]') !== null,
    (document.body.textContent ?? '').slice(-60),
  );
  if (clickByText(document.body, '取消')) await flush(6);

  // —— 导入加密备份：先要口令，输错可重试，对口令后照常进入模块选择 ——
  await openSettingsGroup(view.container, '本地存储');
  if (clickByLabel(view.container, '导入备份')) await flush(10);
  const encryptedImportBox = document.querySelector<HTMLTextAreaElement>('[data-role="import-text"]');
  if (encryptedImportBox !== null) setInputValue(encryptedImportBox, encryptedText);
  await flush(6);
  const encryptedImportSubmitted = clickByText(document.body, '从文本导入');
  await flush(20);
  const unlockDialog = document.querySelector<HTMLElement>('[data-role="unlock-backup-dialog"]');
  const unlockInput = document.querySelector<HTMLInputElement>('input[aria-label="备份口令"]');
  check(
    '导入加密备份时提示输入口令',
    encryptedImportSubmitted && unlockDialog !== null && unlockInput?.type === 'password',
    `对话框=${unlockDialog === null ? '无' : '有'}`,
  );
  if (unlockInput !== null) setInputValue(unlockInput, 'wrong-pass-8');
  await flush(4);
  const wrongSubmitted = clickByText(document.body, '解密并导入');
  await flush(30);
  const unlockError = document.querySelector<HTMLElement>(
    '[data-role="unlock-backup-dialog"] [role="alert"]',
  );
  check(
    '错误口令给出可读错误并允许重试',
    wrongSubmitted &&
      document.querySelector('[data-role="unlock-backup-dialog"]') !== null &&
      (unlockError?.textContent ?? '').includes('口令错误') &&
      document.querySelector('input[aria-label="备份口令"]') !== null,
    `错误=${unlockError?.textContent?.trim() ?? '(无)'}`,
  );
  const retryInput = document.querySelector<HTMLInputElement>('input[aria-label="备份口令"]');
  if (retryInput !== null) setInputValue(retryInput, 'smoke-pass-8');
  await flush(4);
  const retrySubmitted = clickByText(document.body, '解密并导入');
  await flush(40);
  check(
    '口令正确后解密并进入导入模块选择',
    retrySubmitted &&
      document.body.textContent?.includes('按修改时间合并') === true &&
      document.querySelector('input[aria-label="导入 课程与排课"]') !== null,
    (document.body.textContent ?? '').slice(-60),
  );
  if (clickByText(document.body, '取消')) await flush(6);
}
