import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage, createSemester, type AiClient, type ImportedSchedule } from '@dawn-tick/core';
import { importImageCopy } from '../src/copy/import-image.ts';
import { cancelBusy } from '../src/lib/busy.ts';
import { setAiClientForTests } from '../src/lib/ai.ts';

/** 挂一个只调用 useImageSource 的探针组件；解码与画布用假的，AI 由 `complete` 应答。 */
async function mountImageSource(complete: AiClient['complete']) {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  const canvasProto = dom.window.HTMLCanvasElement.prototype;
  Object.assign(canvasProto, {
    getContext: () => ({ fillRect: () => undefined, drawImage: () => undefined }),
    toDataURL: () => 'data:image/jpeg;base64,AAAA',
  });
  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
    createImageBitmap: async (file: Blob) => {
      if ((await file.text()) === '损坏') throw new Error('decode failed');
      return { width: 10, height: 10, close: () => undefined };
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { act, createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useImageSource } = await import('../src/screens/import/use-image-source.ts');

  const storage = new MemoryStorage();
  const semester = await createSemester(storage, {
    userId: 'u1',
    name: '测试学期',
    startDate: '2026-09-07',
    totalWeeks: 16,
    timeZone: 'Asia/Shanghai',
  });
  setAiClientForTests({ complete });
  const accepted: Array<{ schedules: ImportedSchedule[]; warnings: string[] }> = [];
  let api: ReturnType<typeof useImageSource> | undefined;
  function Probe(): null {
    api = useImageSource({
      storage,
      semesterId: String(semester['id']),
      onAccepted: (schedules, warnings) => accepted.push({ schedules, warnings }),
    });
    return null;
  }
  const root = createRoot(dom.window.document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  return {
    accepted,
    api: () => api!,
    pick: (content: string, name: string, type: string) => act(async () => api!.pick(new File([content], name, { type }))),
    recognize: () => act(async () => api!.recognize()),
    unmount: async () => {
      await act(async () => root.unmount());
      setAiClientForTests(undefined);
    },
  };
}

const ROW = { courseName: '高等数学', dayOfWeek: 1, periodStart: 1, periodEnd: 2, weeks: [1] };

test('截图识别：选图不发送，点识别才发送，结果连同说明交给预览', async () => {
  let calls = 0;
  const source = await mountImageSource(async () => {
    calls += 1;
    return JSON.stringify([ROW, { ...ROW, courseName: '周八课', dayOfWeek: 8 }]);
  });
  await source.recognize();
  assert.equal(calls, 0, '没选图片时识别不起作用');
  await source.pick('图', '课表.png', 'image/png');
  assert.match(source.api().image ?? '', /^data:image\/jpeg/);
  assert.equal(calls, 0);
  await source.recognize();
  assert.equal(calls, 1);
  assert.equal(source.api().error, null);
  assert.deepEqual(source.accepted.map((item) => item.schedules.map((row) => row.courseName)), [['高等数学']]);
  assert.deepEqual(source.accepted[0]!.warnings, ['「周八课」星期不在 1–7，已跳过']);
  await source.unmount();
});

test('截图识别：非图片与打不开的图片就地报错，重新选好后错误消失', async () => {
  const source = await mountImageSource(async () => '[]');
  await source.pick('文字', '课表.txt', 'text/plain');
  assert.ok(source.api().error?.includes(importImageCopy.notImage));
  assert.equal(source.api().image, null);
  await source.pick('损坏', '课表.png', 'image/png');
  assert.ok(source.api().error?.includes(importImageCopy.unreadable));
  assert.equal(source.api().image, null);
  await source.pick('图', '课表.png', 'image/png');
  assert.equal(source.api().error, null);
  assert.notEqual(source.api().image, null);
  await source.unmount();
});

test('截图识别：没有可用条目时留在取材页，报出跳过原因或「没有识别出课程」', async () => {
  let output = '[]';
  const source = await mountImageSource(async () => output);
  await source.pick('图', '课表.png', 'image/png');
  await source.recognize();
  assert.ok(source.api().error?.includes(importImageCopy.noResult));
  output = JSON.stringify([{ ...ROW, dayOfWeek: 8 }]);
  await source.recognize();
  assert.match(source.api().error ?? '', /「高等数学」星期不在 1–7/);
  assert.deepEqual(source.accepted, []);
  assert.notEqual(source.api().image, null, '图片还在，可直接重试');
  await source.unmount();
});

test('截图识别：取消后不报错，迟到的结果不进预览', async () => {
  let finish: (output: string) => void = () => undefined;
  const source = await mountImageSource(() => new Promise((resolve) => (finish = resolve)));
  await source.pick('图', '课表.png', 'image/png');
  const { act } = await import('react');
  let pending: Promise<void> | undefined;
  await act(async () => {
    pending = source.api().recognize();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  assert.equal(source.api().busy, true);
  await act(async () => {
    assert.equal(cancelBusy(), 'cancelled');
    await pending;
    finish(JSON.stringify([ROW]));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  assert.equal(source.api().busy, false);
  assert.equal(source.api().error, null);
  assert.deepEqual(source.accepted, []);
  await source.unmount();
});
