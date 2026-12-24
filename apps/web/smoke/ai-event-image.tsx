// 新建日程 →「用 AI 生成」：选一张通知图片生成日程的真实渲染用例。
import {
  createSemester,
  MemoryStorage,
  validatedStorage,
  writeSettings,
  type EventRow,
} from '@dawn-tick/core';
import { toast } from '../src/components/ui/toaster.tsx';
import { importImageCopy } from '../src/copy/import-image.ts';
import { aiCopy } from '../src/copy/settings-ai.ts';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { TodoForm } from '../src/screens/todo-form.tsx';
import { clickByText, flush, installCanvas2dStub, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const IMAGE_URL = 'data:image/jpeg;base64,AA==';
const DRAFTS = [
  { kind: 'todo', title: '社团讲座', date: '2026-10-21', startTime: '19:00', endTime: '20:30', location: '报告厅', note: '带学生证' },
  { kind: 'homework', title: '不写入的作业', date: '2026-10-23', startTime: '23:59', endTime: null, location: null, note: null },
];

interface WireMessage {
  role: string;
  content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
}

/** jsdom 不解码图片，也没有画布：换成固定尺寸的位图与导出结果。 */
function installImageStub(): () => void {
  const realBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async () => ({ width: 40, height: 30, close: () => {} }),
  });
  const restoreCanvas = installCanvas2dStub();
  const canvas = window.HTMLCanvasElement.prototype;
  const realDataUrl = canvas.toDataURL;
  canvas.toDataURL = () => IMAGE_URL;
  return () => {
    canvas.toDataURL = realDataUrl;
    restoreCanvas();
    if (realBitmap === undefined) Reflect.deleteProperty(globalThis, 'createImageBitmap');
    else Object.defineProperty(globalThis, 'createImageBitmap', realBitmap);
  };
}

export async function runAiEventImageCases(check: Check): Promise<void> {
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '图片日程学期',
    startDate: '2026-09-07',
    totalWeeks: 16,
    timeZone: 'Asia/Shanghai',
  });
  // 本机服务不需要密钥
  await writeSettings(storage, { aiBaseUrl: 'http://localhost:11434/v1', aiModel: 'smoke-vision' });

  const requests: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    requests.push(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(DRAFTS) } }] }), { status: 200 });
  }) as typeof fetch;
  const restoreImage = installImageStub();

  const view = mount(
    <TodoForm
      open
      onOpenChange={() => {}}
      storage={storage}
      userId={USER_ID}
      semesterId={String(semester['id'])}
      timeZone="Asia/Shanghai"
      onCreated={() => {}}
    />,
  );
  try {
    const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="ai-event-dialog"]');
    const find = <T extends HTMLElement>(selector: string): T | null => dialog()?.querySelector<T>(selector) ?? null;
    const picture = (): HTMLImageElement | null => find<HTMLImageElement>('[data-role="ai-event-image-preview"]');
    const generate = (): HTMLButtonElement | null => find<HTMLButtonElement>('[data-role="ai-event-generate"]');
    const alertText = (): string => find('[role="alert"]')?.textContent ?? '';
    const click = (label: string): boolean => clickByText(dialog() ?? document.createElement('div'), label);
    const pick = (file: File): void => {
      const input = find<HTMLInputElement>('[data-role="ai-event-image-file"]');
      if (input === null) return;
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new window.Event('change', { bubbles: true }));
    };
    const pickImage = async (): Promise<boolean> => {
      pick(new File(['图'], '通知.png', { type: 'image/png' }));
      return waitFor(() => picture() !== null && generate()?.disabled === false);
    };
    const events = async (): Promise<EventRow[]> =>
      (await storage.collection<EventRow>('events').getAll()).filter((row) => row.deleted_at === null);

    await waitFor(() => document.querySelector('[data-role="todo-ai"]') !== null);
    document.querySelector<HTMLElement>('[data-role="todo-ai"]')?.click();
    await waitFor(() => generate() !== null);
    const blankDisabled = generate()?.disabled;

    pick(new File(['通知'], '通知.txt', { type: 'text/plain' }));
    await waitFor(() => alertText() !== '');
    check(
      '图片生成日程：选了非图片文件就地报错，不出现预览',
      alertText().includes(importImageCopy.notImage) &&
        alertText().includes(importImageCopy.readNext) &&
        picture() === null &&
        generate()?.disabled === true,
      alertText() || '(无提示)',
    );

    const shown = await pickImage();
    // 多等一会儿：自动发送会在这段时间里露出来
    await flush(12);
    check(
      '图片生成日程：选图后出现预览并清掉报错，没有发出请求',
      blankDisabled === true && shown && picture()?.getAttribute('src') === IMAGE_URL && alertText() === '' && requests.length === 0,
      `预览=${shown} 请求=${requests.length} 报错=${alertText() || '(无)'}`,
    );

    const removed = click(aiCopy.imageRemove);
    await waitFor(() => picture() === null);
    check(
      '图片生成日程：移除图片且描述为空时「生成」不可用',
      removed && picture() === null && generate()?.disabled === true,
      `移除=${removed} 不可用=${generate()?.disabled ?? '(无按钮)'}`,
    );

    await pickImage();
    const input = find<HTMLTextAreaElement>('[data-role="ai-event-input"]');
    if (input !== null) setInputValue(input, '只要这周的');
    await flush(2);
    generate()?.click();
    const previewed = await waitFor(() => find('[data-role="ai-event-preview"]') !== null);
    const boxes = [...(dialog()?.querySelectorAll<HTMLElement>('[data-role="ai-event-preview"] [role="checkbox"]') ?? [])];
    const body = JSON.parse(requests[0] ?? '{"messages":[]}') as { messages: WireMessage[] };
    const parts = body.messages.find((message) => message.role === 'user')?.content;
    const sent = Array.isArray(parts) ? parts : [];
    check(
      '图片生成日程：点「生成」才发送图片与补充说明，草稿默认全部勾选，还没写库',
      previewed &&
        requests.length === 1 &&
        sent.some((part) => part.type === 'image_url' && part.image_url?.url === IMAGE_URL) &&
        sent.some((part) => part.type === 'text' && part.text?.includes('只要这周的') === true) &&
        boxes.length === 2 &&
        boxes.every((box) => box.getAttribute('aria-checked') === 'true') &&
        (await events()).length === 0,
      `请求=${requests.length} 分段=${sent.map((part) => part.type).join('、') || '(无)'} 草稿=${boxes.length} 报错=${alertText() || '(无)'}`,
    );

    boxes[1]?.click();
    await flush(4);
    const wrote = click(aiCopy.write(1));
    await waitFor(() => dialog() === null);
    const rows = await events();
    check(
      '图片生成日程：只写入勾选的条目，时间按学期时区，地点进备注',
      wrote &&
        rows.length === 1 &&
        rows[0]?.title === '社团讲座' &&
        rows[0].on_date === '2026-10-21' &&
        rows[0].start_at === Date.UTC(2026, 9, 21, 11, 0) &&
        rows[0].note === `${todoFormCopy.locationNote('报告厅')}\n带学生证`,
      `点击=${wrote} 库里=${rows.map((row) => `${row.title} ${row.on_date} ${row.note}`).join('；') || '(无)'}`,
    );
  } finally {
    view.root.unmount();
    toast.dismiss();
    restoreImage();
    globalThis.fetch = realFetch;
    await flush(4);
  }
}
