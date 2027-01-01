// 学校适配：导入网页课表后的询问、确认内容、上传、撤回与「以后别问」的真实渲染用例。
import { createSemester, MemoryStorage, setPresetOverride, validatedStorage, type Storage } from '@dawn-tick/core';
import { ConfirmDialogHost } from '../src/components/ui/confirm-dialog.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { adaptCopy } from '../src/copy/import-adapt.ts';
import { importFlowCopy } from '../src/copy/import-flow.ts';
import { importPasteCopy } from '../src/copy/import-paste.ts';
import { ADAPT_ENDPOINT } from '../src/lib/adapt-client.ts';
import { ImportFlow } from '../src/screens/import/import-flow-view.tsx';
import { clickByText, flush, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const PAGE = `<<<DAWNTICK>>>{"v":2,"url":"https://jw.example.edu.cn/kb?xh=20260001"}<<<FRAME>>><html><head><title>李示例的课表</title></head><body>
<table id="kbtable"><tr><td id="1-1"><div class="timetable_con"><span class="title">示例数学</span><p>周样本</p><p>示例楼-101</p><p>1-8周</p></div></td></tr></table>
</body></html><<<END>>>`;

async function newStorage(): Promise<{ storage: Storage; semesterId: string }> {
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '适配学期',
    startDate: '2026-09-07',
    totalWeeks: 16,
    timeZone: 'Asia/Shanghai',
  });
  return { storage, semesterId: String(semester['id']) };
}

export async function runImportAdaptCases(check: Check): Promise<void> {
  // 前面的用例装过假预设，识别规则换回内置的
  setPresetOverride(null);
  let open = true;
  let statusReads = 0;
  const posted: string[] = [];
  const withdrawn: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (String(input) === `${ADAPT_ENDPOINT}/withdraw` && init.method === 'POST') {
      withdrawn.push(String(init.body));
      return new Response(null, { status: 204 });
    }
    if (String(input) !== ADAPT_ENDPOINT) return new Response('', { status: 500 });
    if (init.method === 'POST') {
      posted.push(String(init.body));
      return new Response('{"receipt":"smoke-receipt"}', { status: 201 });
    }
    statusReads += 1;
    return new Response(JSON.stringify({ open, version: 1, max: 65_536, now: 1_798_261_200 }), { status: 200 });
  }) as typeof fetch;

  /** 打开导入、识别并写入，停在完成一步。 */
  const importPage = async (): Promise<ReturnType<typeof mount> & { finished: boolean }> => {
    const { storage, semesterId } = await newStorage();
    const view = mount(
      <>
        <ImportFlow storage={storage} semesterId={semesterId} initialText={PAGE} onDone={() => {}} onClose={() => {}} />
        <ConfirmDialogHost />
      </>,
    );
    await flush(8);
    clickByText(view.container, importPasteCopy.recognize);
    await waitFor(() => view.container.querySelector('[data-role="import-preview"]') !== null);
    clickByText(view.container, '导入 1 条');
    const finished = await waitFor(() => view.container.querySelector('[data-role="import-done"]') !== null);
    return { ...view, finished };
  };
  const promptOf = (container: HTMLElement): HTMLElement | null =>
    container.querySelector<HTMLElement>('[data-role="adapt-prompt"]');

  try {
    const review = await importPage();
    const asked = await waitFor(() => promptOf(review.container) !== null);
    check('学校适配：导入完成且接口开放时询问，还没上传', review.finished && asked && posted.length === 0, `询问=${asked}`);

    clickByText(review.container, adaptCopy.ask);
    await waitFor(() => review.container.querySelector('[data-role="adapt-review"]') !== null);
    const school = review.container.querySelector<HTMLInputElement>(`input[aria-label="${adaptCopy.schoolLabel}"]`);
    if (school !== null) setInputValue(school, '示例大学');
    const submitButton = (): HTMLButtonElement | null =>
      review.container.querySelector<HTMLButtonElement>('[data-role="adapt-submit"]');
    await waitFor(() => submitButton()?.disabled === false);
    const textOf = (role: string): string => review.container.querySelector(`[data-role="${role}"]`)?.textContent ?? '';
    const fields = textOf('adapt-preview-fields');
    const page = textOf('adapt-preview-page');
    const boxes = [...review.container.querySelectorAll('[role="checkbox"]')];
    const leaked = ['李示例', '20260001', '示例数学', '周样本', '示例楼'].filter((text) => (fields + page).includes(text));
    check(
      '学校适配：预览列出全部内容，名字已换成编号，附加项没有勾选',
      fields.includes('https://jw.example.edu.cn') &&
        page.startsWith('<table') &&
        page.endsWith('</table>') &&
        page.includes('课程1') &&
        leaked.length === 0 &&
        boxes.every((box) => box.getAttribute('aria-checked') === 'false') &&
        posted.length === 0,
      `漏出=${leaked.join('、')} 附加项=${boxes.length} 结构=${page.slice(0, 80)}`,
    );

    const retention = textOf('adapt-retention');
    check(
      '学校适配：上传前写明保存期限与云备份',
      retention.includes('180 天') && retention.includes('365 天') && posted.length === 0,
      retention,
    );

    submitButton()?.click();
    const thanked = await waitFor(() => review.container.querySelector('[data-role="adapt-done"]') !== null);
    const sent = JSON.parse(posted[0] ?? '{}') as Record<string, unknown>;
    const { page: sentPage, ...sentFields } = sent;
    check(
      '学校适配：点「上传」才发送，发出的就是预览的内容',
      thanked && posted.length === 1 && sentPage === page && JSON.stringify(sentFields, null, 2) === fields,
      `发送=${posted.length} 字段=${Object.keys(sent).join('、')}`,
    );

    clickByText(review.container, importFlowCopy.importMore);
    const withdrawButton = (): HTMLButtonElement | null =>
      review.container.querySelector<HTMLButtonElement>(`button[aria-label="${adaptCopy.withdrawAria('示例大学')}"]`);
    const listed = await waitFor(() => withdrawButton() !== null);
    withdrawButton()?.click();
    const confirmButton = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="confirm-action"]');
    await waitFor(() => confirmButton() !== null);
    await flush(4);
    const warning = confirmButton()?.closest('[role="dialog"]')?.textContent ?? '';
    check(
      '学校适配：撤回先确认，写明云备份保留多久，还没发请求',
      listed && warning.includes('365 天') && withdrawn.length === 0,
      `回执=${listed} 请求=${withdrawn.length} 确认框=${warning}`,
    );
    confirmButton()?.click();
    const cleared = await waitFor(() => textOf('adapt-receipts') === '');
    check(
      '学校适配：确认后才撤回，回执消失',
      listed && cleared && withdrawn.length === 1 && withdrawn[0] === '{"receipt":"smoke-receipt"}',
      `请求=${withdrawn.join('、')} 剩余=${textOf('adapt-receipts')}`,
    );
    review.root.unmount();

    const muted = await importPage();
    await waitFor(() => promptOf(muted.container) !== null);
    clickByText(muted.container, adaptCopy.mute);
    const hidden = await waitFor(() => promptOf(muted.container) === null);
    await flush(4);
    clickByText(muted.container, importFlowCopy.importMore);
    const receipts = (): string => muted.container.querySelector('[data-role="adapt-receipts"]')?.textContent ?? '';
    const offered = await waitFor(() => receipts().includes(adaptCopy.unmute));
    check('学校适配：点「不再询问」后收起，第一步出现「重新询问」', hidden && offered, receipts());
    clickByText(muted.container, adaptCopy.unmute);
    check('学校适配：点「重新询问」后不再占位置', await waitFor(() => receipts() === ''), receipts());
    muted.root.unmount();

    open = false;
    const before = statusReads;
    const closed = await importPage();
    const read = await waitFor(() => statusReads > before);
    await flush(8);
    check('学校适配：接口关闭时不询问', closed.finished && read && promptOf(closed.container) === null, `读过状态=${read}`);
    closed.root.unmount();
  } finally {
    globalThis.fetch = realFetch;
    toast.dismiss();
    await flush(4);
  }
}
