// 导入弹窗：完整流程与只看冲突项。
import { App } from '../src/App.tsx';
import { featureVisible } from '../src/channel.ts';
import { importImageCopy } from '../src/copy/import-image.ts';
import {
  clickByLabel,
  clickByText,
  clickByTextStart,
  clickContentBack,
  flush,
  mount,
  openSettingsGroup,
  PAGE_MIXED_DUPLICATE_SAMPLE,
  PAGE_NO_DUPLICATE_SAMPLE,
  PAGE_SAMPLE,
  setInputValue,
  waitFor,
} from './kit.tsx';
import { seedForApp } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runImportDialogCases(check: Check): Promise<void> {
  await seedForApp();
  // P0-05：独立挂一个 App，完整走一遍导入，验证步骤标签与「完成」收起导入区
  {
    const importApp = mount(<App />);
    await flush(12);
    clickByText(importApp.container, '设置');
    await flush(12);
    await openSettingsGroup(importApp.container, '学期与课程');
    const importSummary = importApp.container.querySelector<HTMLElement>('[aria-label="导入课表"]');
    importSummary?.click();
    await flush(10);
    const importStepText = importApp.container.querySelector('[aria-label="导入步骤"]')?.textContent ?? '';
    check(
      '导入步骤第 4 步叫完成',
      importStepText.includes('选择方式') &&
        importStepText.includes('获取课表') &&
        importStepText.includes('预览') &&
        importStepText.includes('完成') &&
        !importStepText.includes('确认'),
      importStepText,
    );
    const compactStepBefore =
      importApp.container.querySelector('[data-role="step-compact"]')?.textContent?.trim() ?? '';
    check(
      '窄屏步骤收成「第 1/4 步 · 选择方式」',
      compactStepBefore.includes('第 1/4 步') && compactStepBefore.includes('选择方式'),
      compactStepBefore,
    );
    const channelCards = [...importApp.container.querySelectorAll<HTMLElement>('[data-role="channel-card"]')];
    check(
      '导入入口列清三个渠道',
      channelCards.length === 3 &&
        ['paste', 'window', 'manual'].every((id) =>
          channelCards.some((card) => card.getAttribute('data-channel') === id),
        ) &&
        channelCards.every(
          (card) => (card.textContent ?? '').includes('适用：') && (card.textContent ?? '').includes('产出：'),
        ),
      channelCards.map((card) => card.getAttribute('data-channel') ?? '?').join(' / '),
    );
    if (clickByTextStart(importApp.container, '粘贴文本')) await flush(10);
    const compactStepAfter =
      importApp.container.querySelector('[data-role="step-compact"]')?.textContent?.trim() ?? '';
    check(
      '窄屏步骤在第二屏显示「第 2/4 步 · 获取课表」',
      compactStepAfter.includes('第 2/4 步') && compactStepAfter.includes('获取课表'),
      compactStepAfter,
    );
    const pasteTabs = importApp.container.querySelector('[data-role="paste-source-tabs"]');
    check(
      '粘贴渠道内分「粘贴网页课表 / 选择文件」两种取材',
      pasteTabs !== null &&
        (pasteTabs.textContent ?? '').includes('粘贴网页课表') &&
        (pasteTabs.textContent ?? '').includes('选择文件'),
      '',
    );
    if (clickByText(importApp.container, '选择文件')) await flush(8);
    const fileBox = importApp.container.querySelector<HTMLInputElement>('input[aria-label="选择课表文件"]');
    check(
      '文件取材接受 CSV / Excel / ICS',
      fileBox !== null &&
        fileBox.accept.includes('.csv') &&
        fileBox.accept.includes('.xlsx') &&
        fileBox.accept.includes('.ics'),
      fileBox?.accept ?? '(无)',
    );
    const imageTabOpened = clickByText(importApp.container, importImageCopy.tab);
    if (imageTabOpened) await flush(8);
    const imageInput = importApp.container.querySelector<HTMLInputElement>('[data-role="import-image-file"]');
    if (imageInput !== null) {
      Object.defineProperty(imageInput, 'files', {
        value: [new window.File(['课程'], '课表.txt', { type: 'text/plain' })],
        configurable: true,
      });
      imageInput.dispatchEvent(new window.Event('change', { bubbles: true }));
      await flush(6);
    }
    const imageError = importApp.container.querySelector('[data-role="import-image-error"]')?.textContent?.trim() ?? '';
    check(
      featureVisible('ai') ? '截图识别页签：选了非图片文件就地报错，不出现预览与识别按钮' : 'AI 隐藏的渠道不出现截图识别页签',
      featureVisible('ai')
        ? imageInput !== null &&
            imageError.includes(importImageCopy.notImage) &&
            imageError.includes(importImageCopy.readNext) &&
            importApp.container.querySelector('[data-role="import-image-preview"], [data-role="import-image-recognize"]') === null
        : !imageTabOpened,
      `页签=${imageTabOpened} 报错=${imageError || '(无)'}`,
    );
    if (clickByText(importApp.container, '粘贴网页课表')) await flush(8);
    const importPaste = importApp.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="粘贴课表页面内容"]',
    );
    const importAiButton = importApp.container.querySelector<HTMLButtonElement>('[data-role="import-ai"]');
    check(
      featureVisible('ai') ? '粘贴步骤出现「用 AI 识别」，未粘贴时禁用' : 'AI 隐藏的渠道粘贴步骤不出现「用 AI 识别」',
      featureVisible('ai')
        ? importAiButton !== null && (importAiButton.textContent ?? '').includes('用 AI 识别') && importAiButton.disabled
        : importAiButton === null,
      importAiButton === null ? '(无按钮)' : `disabled=${importAiButton.disabled}`,
    );

    // P2-02：识别失败就地给出手动映射入口，点了会展开并把焦点放到表头行
    if (importPaste instanceof window.HTMLTextAreaElement) {
      setInputValue(
        importPaste,
        '<html><body><p>没有可识别的课表</p><table>' +
          '<tr><th>学号</th><th>姓名</th></tr><tr><td>2026001</td><td>张三</td></tr>' +
          '</table></body></html>',
      );
      await flush(6);
      if (clickByText(importApp.container, '识别并预览')) await flush(22);
    }
    const failureBlock = importApp.container.querySelector('[data-role="import-recognize-error"]');
    const manualButton = [
      ...(failureBlock?.querySelectorAll<HTMLButtonElement>('button') ?? []),
    ].find((item) => (item.textContent ?? '').trim() === '改用手动指定表格');
    check(
      '识别失败就地出现手动指定表格入口',
      failureBlock !== null &&
        (failureBlock.textContent ?? '').includes('识别失败') &&
        manualButton !== undefined,
      failureBlock?.textContent?.trim() ?? '(无)',
    );

    // 识别诊断：失败时默认展开，摘要给出表格数与疑似课表数
    const diagToggle = importApp.container.querySelector<HTMLElement>(
      '[data-role="import-diagnostics-toggle"]',
    );
    const diagMetric = (key: string): string =>
      importApp.container.querySelector(`[data-role="import-diagnostics-summary"] [data-metric="${key}"]`)
        ?.textContent?.trim() ?? '(无)';
    check(
      '识别失败默认展开「查看识别诊断」',
      diagToggle !== null &&
        (diagToggle.textContent ?? '').includes('查看识别诊断') &&
        diagToggle.getAttribute('aria-expanded') === 'true' &&
        diagMetric('tables') === '1' &&
        diagMetric('kbTables') === '0',
      `表格数=${diagMetric('tables')} 疑似课表=${diagMetric('kbTables')} 展开=${diagToggle?.getAttribute('aria-expanded') ?? '(无)'}`,
    );

    const diagClipboard: string[] = [];
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          diagClipboard.push(value);
        },
      },
    });
    if (clickByText(importApp.container, '复制诊断信息')) await flush(8);
    const copiedDiagnostics = diagClipboard[0] ?? '';
    check(
      '复制诊断信息写入剪贴板（含版本、来源与样例行）',
      copiedDiagnostics.includes('DawnTick 导入识别诊断') &&
        copiedDiagnostics.includes('应用版本：') &&
        copiedDiagnostics.includes('导入来源：粘贴网页课表') &&
        copiedDiagnostics.includes('页面诊断 JSON') &&
        copiedDiagnostics.includes('表格数：1') &&
        copiedDiagnostics.includes('前 3 行样例') &&
        !copiedDiagnostics.includes('?'),
      copiedDiagnostics.slice(0, 60),
    );

    manualButton?.click();
    await flush(10);
    const mappingSheet = document.querySelector('[data-role="manual-mapping"]');
    const headerRowBox = mappingSheet?.querySelector<HTMLInputElement>('input[aria-label="表头行"]');
    check(
      '识别失败打开手动映射抽屉并聚焦表头行',
      mappingSheet !== null &&
        mappingSheet.getAttribute('data-container') === 'sheet' &&
        headerRowBox !== null &&
        document.activeElement === headerRowBox,
      `sheet=${mappingSheet === null ? '无' : '有'} focus=${
        document.activeElement instanceof window.HTMLInputElement
          ? document.activeElement.getAttribute('aria-label')
          : '(非输入框)'
      }`,
    );
    if (clickByLabel(document.body, '关闭手动映射')) await flush(8);

    if (importPaste instanceof window.HTMLTextAreaElement) {
      setInputValue(importPaste, PAGE_SAMPLE);
      await flush(6);
      if (clickByText(importApp.container, '识别并预览')) await flush(22);
    }

    // 识别成功：诊断入口收在取材步骤底部，回到第 2 步时才展开
    if (clickContentBack(importApp.container)) await flush(12);
    const successToggle = importApp.container.querySelector<HTMLElement>(
      '[data-role="import-diagnostics-toggle"]',
    );
    const successSummary = importApp.container.querySelector('[data-role="import-diagnostics-summary"]');
    check(
      '识别成功后诊断入口在取材步骤底部折叠',
      successToggle !== null &&
        successToggle.getAttribute('aria-expanded') === 'false' &&
        (successSummary === null || successSummary.closest('[hidden]') !== null),
      `展开=${successToggle?.getAttribute('aria-expanded') ?? '(无)'}`,
    );
    if (clickByText(importApp.container, '识别并预览')) await flush(22);
    // P2-02：预览支持全选 / 全不选 / 反选
    const preview = importApp.container.querySelector('[data-role="import-preview"]');
    const previewBoxes = (): HTMLInputElement[] => [
      // 排除 P2-16 的「只看冲突项」开关：这里数的是行勾选框
      ...(preview?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:not([data-role])') ?? []),
    ];
    const previewText = (): string => preview?.textContent ?? '';
    const confirmButton = (): HTMLButtonElement | undefined =>
      [...importApp.container.querySelectorAll('button')].find((item) =>
        /^导入( \d+ 条)?$/u.test((item.textContent ?? '').trim()),
      );
    const confirmTexts: string[] = [];
    const noteConfirm = (): void => {
      const button = confirmButton();
      confirmTexts.push(`${(button?.textContent ?? '(无)').trim()}${button?.disabled === true ? '/禁用' : ''}`);
    };
    noteConfirm();
    let batchOk =
      preview !== null && previewBoxes().length > 0 && previewBoxes().every((box) => box.checked);
    const batchBar = preview?.querySelector<HTMLElement>('[data-role="import-batch"]');
    if (batchBar !== null && batchBar !== undefined) {
      clickByText(batchBar, '全不选');
      await flush(8);
      batchOk =
        batchOk &&
        previewBoxes().every((box) => !box.checked) &&
        previewText().includes('已选 0 条');
      noteConfirm();
      clickByText(batchBar, '全选');
      await flush(8);
      noteConfirm();
      batchOk =
        batchOk &&
        previewBoxes().length > 0 &&
        previewBoxes().every((box) => box.checked) &&
        previewText().includes(`已选 ${previewBoxes().length} 条`);
      clickByText(batchBar, '反选');
      await flush(8);
      batchOk =
        batchOk &&
        previewBoxes().every((box) => !box.checked) &&
        previewText().includes('已选 0 条');
      clickByText(batchBar, '全选');
      await flush(8);
    }
    check(
      '预览支持全选 / 全不选 / 反选',
      batchOk,
      `勾选=${previewBoxes().filter((box) => box.checked).length}/${previewBoxes().length} ${previewText().slice(0, 24)}`,
    );
    const allSelected = `导入 ${previewBoxes().length} 条`;
    check(
      '导入按钮的条数随勾选变化，一条没选时禁用',
      confirmTexts.join('|') === [allSelected, '导入/禁用', allSelected].join('|'),
      confirmTexts.join(' → '),
    );
    const previewRows = [
      ...(preview?.querySelectorAll<HTMLElement>('[data-role="import-row"], [data-role="import-conflict-row"]') ??
        []),
    ];
    check(
      '预览改为卡片行（窄屏不再横向挤表格）',
      preview !== null && preview.querySelector('table') === null && previewRows.length > 0,
      `行 ${previewRows.length} / 表格 ${preview?.querySelectorAll('table').length ?? 0}`,
    );

    if (clickByText(importApp.container, `导入 ${previewBoxes().length} 条`)) await flush(30);
    const importFinished = (importApp.container.textContent ?? '').includes('导入完成');
    if (clickByText(importApp.container, '完成')) await flush(12);
    const importDetails = importApp.container.querySelector<HTMLDetailsElement>('[data-role="course-import"]');
    check(
      '点完成后导入区收起',
      importFinished && importDetails !== null && importDetails.open === false,
      `完成页=${importFinished} / open=${importDetails?.open ?? '(无)'}`,
    );
    importApp.root.unmount();
  }

  // P2-16：导入预览「只看冲突项」——冲突行标注、筛选隐藏非冲突行、无冲突时给空提示
  {
    const conflictApp = mount(<App />);
    await flush(12);
    clickByText(conflictApp.container, '设置');
    await flush(12);
    await openSettingsGroup(conflictApp.container, '学期与课程');
    conflictApp.container.querySelector<HTMLElement>('[aria-label="导入课表"]')?.click();
    await flush(10);
    if (clickByTextStart(conflictApp.container, '粘贴文本')) await flush(10);

    const previewBox = (): HTMLElement | null =>
      conflictApp.container.querySelector('[data-role="import-preview"]');
    const conflictRows = (): HTMLElement[] => [
      ...(previewBox()?.querySelectorAll<HTMLElement>('[data-role="import-conflict-row"]') ?? []),
    ];
    const plainRows = (): HTMLElement[] => [
      ...(previewBox()?.querySelectorAll<HTMLElement>('[data-role="import-row"]') ?? []),
    ];
    const rowCheckboxes = (): HTMLInputElement[] => [
      ...(previewBox()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:not([data-role])') ?? []),
    ];
    const previewText = (): string => previewBox()?.textContent ?? '';
    const filterBox = (): HTMLInputElement | null =>
      previewBox()?.querySelector<HTMLInputElement>('input[data-role="import-conflict-only"]') ?? null;

    const paste = conflictApp.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="粘贴课表页面内容"]',
    );
    if (paste instanceof window.HTMLTextAreaElement) {
      setInputValue(paste, PAGE_MIXED_DUPLICATE_SAMPLE);
      await flush(6);
      if (clickByText(conflictApp.container, '识别并预览')) await flush(10);
    }

    const marked = await waitFor(
      () =>
        conflictRows().length === 2 &&
        plainRows().length === 1 &&
        previewText().includes('其中 2 条重复'),
    );
    check(
      '预览标出重复条目',
      marked &&
        conflictRows().every((row) => (row.textContent ?? '').includes('重复，将被跳过')) &&
        plainRows().every((row) => !(row.textContent ?? '').includes('重复，将被跳过')),
      `${conflictRows().length} 条重复 / ${plainRows().length} 条非重复`,
    );

    const filter = filterBox();
    filter?.click();
    await flush(6);
    const visibleRows = [
      ...(previewBox()?.querySelectorAll<HTMLElement>(
        '[data-role="import-row"], [data-role="import-conflict-row"]',
      ) ?? []),
    ];
    check(
      '只看冲突项：冲突行可见，非冲突行隐藏',
      filter !== null &&
        filter.checked &&
        visibleRows.length === 2 &&
        visibleRows.every((row) => row.getAttribute('data-role') === 'import-conflict-row') &&
        !previewText().includes('无冲突新增课程') &&
        previewText().includes('批量选择只作用于可见行'),
      `可见 ${visibleRows.length} 行 / ${conflictRows().length} 条冲突`,
    );

    // 筛选态下批选只作用于可见行：隐藏行（那条新排课）的勾选状态保持不动
    const batchBar = previewBox()?.querySelector<HTMLElement>('[data-role="import-batch"]');
    let batchOk = batchBar !== null && batchBar !== undefined;
    if (batchBar !== null && batchBar !== undefined) {
      clickByText(batchBar, '全不选');
      await flush(6);
      batchOk =
        batchOk &&
        rowCheckboxes().every((box) => !box.checked) &&
        previewText().includes('已选 1 条');
      clickByText(batchBar, '全选');
      await flush(6);
      batchOk =
        batchOk &&
        rowCheckboxes().length === 2 &&
        rowCheckboxes().every((box) => box.checked) &&
        previewText().includes('已选 3 条');
      clickByText(batchBar, '反选');
      await flush(6);
      batchOk =
        batchOk &&
        rowCheckboxes().every((box) => !box.checked) &&
        previewText().includes('已选 1 条');
    }
    check(
      '筛选态下批选只作用于可见行',
      batchOk,
      `${rowCheckboxes().filter((box) => box.checked).length}/${rowCheckboxes().length} 已勾选 ${previewText().slice(0, 30)}`,
    );

    // 没有冲突项：筛选打开后列表为空，并给一句提示
    if (clickContentBack(conflictApp.container)) await flush(8);
    const pasteAgain = conflictApp.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="粘贴课表页面内容"]',
    );
    if (pasteAgain instanceof window.HTMLTextAreaElement) {
      setInputValue(pasteAgain, PAGE_NO_DUPLICATE_SAMPLE);
      await flush(6);
      if (clickByText(conflictApp.container, '识别并预览')) await flush(10);
    }
    const ready = await waitFor(() => {
      const box = filterBox();
      return box !== null && !box.disabled && previewText().includes('解析到 1 条排课');
    });
    filterBox()?.click();
    await flush(6);
    const emptyHint = previewBox()?.querySelector('[data-role="import-no-conflict"]');
    check(
      '没有冲突项时提示出现',
      ready &&
        filterBox()?.checked === true &&
        (previewBox()?.querySelectorAll('[data-role="import-row"], [data-role="import-conflict-row"]').length ??
          -1) === 0 &&
        emptyHint != null &&
        (emptyHint.textContent ?? '').includes('没有冲突项'),
      `提示=${emptyHint?.textContent?.trim() ?? '(无)'} 行=${
        previewBox()?.querySelectorAll('[data-role="import-row"], [data-role="import-conflict-row"]').length ?? -1
      }`,
    );
    conflictApp.root.unmount();
  }
}
