// 从其他应用分享到晓刻：各入口收到文件或文字后的真实渲染用例。
import { useState } from 'react';
import {
  createCourse,
  createSemester,
  MemoryStorage,
  setPresetOverride,
  validatedStorage,
  type CourseRow,
  type EventRow,
  type SemesterRow,
  type Storage,
  type StoreName,
} from '@dawn-tick/core';
import { featureVisible } from '../src/channel.ts';
import { ConfirmDialogHost } from '../src/components/ui/confirm-dialog.tsx';
import { toast } from '../src/components/ui/toaster.tsx';
import { shareTargetCopy } from '../src/copy/share-target.ts';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { uiCopy } from '../src/copy/ui.ts';
import { exportActiveShare } from '../src/lib/share-file.ts';
import { ImportFlow } from '../src/screens/import/import-flow-view.tsx';
import type { ImportFileSeed } from '../src/screens/import/import-flow-model.ts';
import { ImportDialog } from '../src/screens/settings/import-dialog.tsx';
import { TodoForm } from '../src/screens/todo-form.tsx';
import { clickByText, flush, installCanvas2dStub, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const CALENDAR = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:share-1',
  'SUMMARY:分享来的课',
  'DTSTART;TZID=Asia/Shanghai:20260907T080000',
  'DTEND;TZID=Asia/Shanghai:20260907T093500',
  'RRULE:FREQ=WEEKLY;COUNT=8',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

async function newStorage(name: string): Promise<{ storage: Storage; semesterId: string }> {
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name,
    startDate: '2026-09-07',
    totalWeeks: 16,
    timeZone: 'Asia/Shanghai',
  });
  return { storage, semesterId: String(semester['id']) };
}

async function liveRows<T extends { deleted_at: number | null }>(storage: Storage, name: StoreName): Promise<T[]> {
  return (await storage.collection<T>(name).getAll()).filter((row) => row.deleted_at === null);
}

async function calendarCase(check: Check): Promise<void> {
  setPresetOverride(null);
  const { storage, semesterId } = await newStorage('日历学期');
  const seed: ImportFileSeed = { source: 'file', file: new File([CALENDAR], '课表.ics', { type: 'text/calendar' }) };
  const view = mount(
    <ImportFlow storage={storage} semesterId={semesterId} initialFile={seed} onDone={() => {}} onClose={() => {}} />,
  );
  try {
    const previewed = await waitFor(() => view.container.querySelector('[data-role="import-preview"]') !== null);
    const shown = view.container.textContent ?? '';
    check(
      '分享日历文件：不用再选文件，直接进导入预览，确认前不写库',
      previewed && shown.includes('分享来的课') && (await liveRows<CourseRow>(storage, 'courses')).length === 0,
      shown.slice(0, 80),
    );
  } finally {
    view.root.unmount();
    await flush(2);
  }
}

async function imageCase(check: Check): Promise<void> {
  const { storage, semesterId } = await newStorage('截图学期');
  const requests: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => {
    requests.push(String(url));
    return new Response('', { status: 500 });
  }) as typeof fetch;
  // jsdom 不解码图片，也没有画布：换成固定尺寸的位图与导出结果
  const realBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async () => ({ width: 40, height: 30, close: () => {} }),
  });
  const restoreCanvas = installCanvas2dStub();
  const canvas = window.HTMLCanvasElement.prototype;
  const realDataUrl = canvas.toDataURL;
  canvas.toDataURL = () => 'data:image/jpeg;base64,AA==';

  const seed: ImportFileSeed = { source: 'image', file: new File(['图'], '1000012345', { type: 'image/jpeg' }) };
  const view = mount(
    <ImportFlow storage={storage} semesterId={semesterId} initialFile={seed} onDone={() => {}} onClose={() => {}} />,
  );
  try {
    const find = (role: string): HTMLElement | null => view.container.querySelector<HTMLElement>(`[data-role="${role}"]`);
    const ready = await waitFor(() => find('import-image-recognize') !== null);
    // 多等一会儿：自动发送会在这段时间里露出来
    await flush(12);
    check(
      '分享课表截图：停在识别一步等用户点，没有发出请求',
      ready && find('import-image-preview') !== null && find('import-preview') === null && requests.length === 0,
      `识别按钮=${ready} 请求=${requests.length} 报错=${find('import-image-error')?.textContent ?? '(无)'}`,
    );
  } finally {
    view.root.unmount();
    canvas.toDataURL = realDataUrl;
    restoreCanvas();
    if (realBitmap === undefined) Reflect.deleteProperty(globalThis, 'createImageBitmap');
    else Object.defineProperty(globalThis, 'createImageBitmap', realBitmap);
    globalThis.fetch = realFetch;
    await flush(2);
  }
}

async function shareFileCase(check: Check): Promise<void> {
  const source = await newStorage('同学的学期');
  await createCourse(source.storage, { semesterId: source.semesterId, name: '同学的课' });
  const exported = await exportActiveShare(source.storage);
  const { storage } = await newStorage('我的学期');
  let receive: (file: File) => void = () => {};
  let handled = 0;
  function Host() {
    const [incoming, setIncoming] = useState<File | null>(null);
    receive = setIncoming;
    return (
      <>
        <ImportDialog
          open={false}
          onOpenChange={() => {}}
          storage={storage}
          onChanged={() => {}}
          incoming={incoming}
          onIncomingHandled={() => {
            handled += 1;
            setIncoming(null);
          }}
        />
        <ConfirmDialogHost />
      </>
    );
  }
  const view = mount(<Host />);
  try {
    await flush(2);
    const names = async (): Promise<string[]> => (await liveRows<SemesterRow>(storage, 'semesters')).map((row) => row.name);
    const asking = (): boolean => (document.body.textContent ?? '').includes(shareTargetCopy.importShareTitle);
    const send = (): Promise<boolean> => {
      receive(new File([exported?.text ?? ''], '1000012345.json', { type: 'application/json' }));
      return waitFor(asking);
    };

    const askedFirst = await send();
    const beforeAnswer = await names();
    clickByText(document.body, uiCopy.confirm.cancelButton);
    await waitFor(() => !asking());
    await flush(8);
    const afterCancel = await names();
    check(
      '分享课表文件：先弹确认，取消不写库',
      askedFirst && beforeAnswer.join() === '我的学期' && afterCancel.join() === '我的学期' && handled === 1,
      `弹出=${askedFirst} 取消后=${afterCancel.join('、')} 交接=${handled}`,
    );

    const askedAgain = await send();
    document.querySelector<HTMLElement>('[data-role="confirm-action"]')?.click();
    await waitFor(() => !asking());
    await flush(16);
    const semesters = await liveRows<SemesterRow>(storage, 'semesters');
    const active = semesters.filter((row) => row.is_active === 1).map((row) => row.name);
    check(
      '分享课表文件：再次分享并确认后导入为新学期，当前学期不变',
      askedAgain && semesters.length === 2 && active.join() === '我的学期',
      `学期=${semesters.map((row) => row.name).join('、')} 当前=${active.join('、')}`,
    );
  } finally {
    view.root.unmount();
    toast.dismiss();
    await flush(4);
  }
}

async function sharedTextCase(check: Check): Promise<void> {
  const { storage, semesterId } = await newStorage('日程学期');
  const shared = '社团讲座\n周三 19:00 报告厅';
  let show: (text: string | null) => void = () => {};
  function Host() {
    const [state, setState] = useState<{ open: boolean; text: string | null }>({ open: false, text: null });
    show = (text) => setState({ open: true, text });
    return (
      <TodoForm
        open={state.open}
        onOpenChange={(open) => setState((previous) => ({ open, text: open ? previous.text : null }))}
        storage={storage}
        userId={USER_ID}
        semesterId={semesterId}
        timeZone="Asia/Shanghai"
        sharedText={state.text}
        onCreated={() => {}}
      />
    );
  }
  const view = mount(<Host />);
  try {
    const form = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="todo-form"]');
    const title = (): string =>
      form()?.querySelector<HTMLInputElement>(`input[aria-label="${todoFormCopy.titleLabel.todo}"]`)?.value ?? '(无)';
    const note = (): string =>
      form()?.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${todoFormCopy.noteLabel}"]`)?.value ?? '(无)';
    const aiInput = (): HTMLTextAreaElement | null =>
      document.querySelector<HTMLTextAreaElement>('[data-role="ai-event-input"]');
    const closeForm = async (): Promise<void> => {
      const target = form();
      if (target !== null) clickByText(target, todoFormCopy.cancel);
      await waitFor(() => form() === null);
    };

    await flush(2);
    show(shared);
    await waitFor(() => title() === '社团讲座');
    await flush(6);
    check('分享文字：第一行填进日程标题，全文留在备注', title() === '社团讲座' && note() === shared, `${title()} / ${note()}`);
    check(
      featureVisible('ai') ? '分享文字：「用 AI 生成」一并打开并填好描述' : '分享文字：AI 隐藏的渠道不打开「用 AI 生成」',
      featureVisible('ai') ? aiInput()?.value === shared : aiInput() === null,
      aiInput()?.value ?? '(未打开)',
    );

    await closeForm();
    show(null);
    await waitFor(() => form() !== null);
    await flush(6);
    const blank = title() === '' && note() === '' && aiInput() === null;
    const detail = `标题=${title()} 备注=${note()} AI=${aiInput() !== null}`;
    if (form() !== null) clickByText(form() as HTMLElement, todoFormCopy.cancel);
    check(
      '分享文字：关闭后下一次新建是空白，也没有写入日程',
      blank && (await liveRows<EventRow>(storage, 'events')).length === 0,
      detail,
    );
  } finally {
    view.root.unmount();
    await flush(4);
  }
}

export async function runShareTargetCases(check: Check): Promise<void> {
  await calendarCase(check);
  await imageCase(check);
  await shareFileCase(check);
  await sharedTextCase(check);
}
