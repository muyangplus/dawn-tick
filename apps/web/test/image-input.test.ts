import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_MAX_SIDE, fitImageSize, imageDataUrl, isImageFile } from '../src/lib/image-input.ts';

test('isImageFile：按类型认，类型缺失时按扩展名认', () => {
  assert.equal(isImageFile({ name: '无扩展名', type: 'image/png' }), true);
  assert.equal(isImageFile({ name: 'IMG_0001.HEIC', type: '' }), true, '部分系统不给 HEIC 类型');
  assert.equal(isImageFile({ name: '课表.JPG', type: 'application/octet-stream' }), true);
  assert.equal(isImageFile({ name: '课表.xlsx', type: '' }), false);
  assert.equal(isImageFile({ name: '课表.png.txt', type: 'text/plain' }), false);
  assert.equal(isImageFile({ name: 'png', type: '' }), false);
});

test('fitImageSize：长边缩到上限并保持比例，横竖都算', () => {
  assert.deepEqual(fitImageSize(4096, 2048), { width: 2048, height: 1024 });
  assert.deepEqual(fitImageSize(3000, 4000), { width: 1536, height: 2048 });
  assert.deepEqual(fitImageSize(300, 200, 100), { width: 100, height: 67 }, '取整');
});

test('fitImageSize：不超过上限的不放大', () => {
  assert.deepEqual(fitImageSize(640, 480), { width: 640, height: 480 });
  assert.deepEqual(fitImageSize(IMAGE_MAX_SIDE, IMAGE_MAX_SIDE), { width: IMAGE_MAX_SIDE, height: IMAGE_MAX_SIDE });
  assert.deepEqual(fitImageSize(IMAGE_MAX_SIDE + 1, 10), { width: IMAGE_MAX_SIDE, height: 10 });
});

test('fitImageSize：极细长的图短边至少 1 像素', () => {
  assert.deepEqual(fitImageSize(100_000, 1), { width: 2048, height: 1 });
  assert.deepEqual(fitImageSize(1, 100_000), { width: 1, height: 2048 });
});

/** 换上假的解码与画布，记下绘制顺序；Node 没有这两样。 */
function stubCanvas(t: TestContext, options: { width?: number; height?: number; decode?: () => never; noContext?: boolean } = {}) {
  const ops: string[] = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: () =>
      options.noContext === true
        ? null
        : {
            set fillStyle(value: string) {
              ops.push(`fill ${value.toLowerCase()}`);
            },
            fillRect: (...rect: number[]) => ops.push(`rect ${rect.join(',')}`),
            drawImage: (_source: unknown, ...rect: number[]) => ops.push(`draw ${rect.join(',')}`),
          },
    toDataURL: (type: string) => `data:${type};base64,${canvas.width}x${canvas.height}`,
  };
  const globals: Record<string, unknown> = {
    document: { createElement: () => canvas },
    createImageBitmap: async (_file: Blob, init?: ImageBitmapOptions) => {
      options.decode?.();
      ops.push(`decode ${init?.imageOrientation ?? ''}`);
      return { width: options.width ?? 10, height: options.height ?? 10, close: () => ops.push('close') };
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => {
      if (before === undefined) Reflect.deleteProperty(globalThis, key);
      else Object.defineProperty(globalThis, key, before);
    });
  }
  return ops;
}

test('imageDataUrl：按方向解码，缩小后先铺白底再画，输出 JPEG 并释放位图', async (t) => {
  const ops = stubCanvas(t, { width: 4096, height: 1024 });
  assert.equal(await imageDataUrl(new Blob(['x'])), 'data:image/jpeg;base64,2048x512');
  assert.deepEqual(ops, ['decode from-image', 'fill #ffffff', 'rect 0,0,2048,512', 'draw 0,0,2048,512', 'close']);
});

test('imageDataUrl：解码失败时报「图片无法打开」，不露出底层原因', async (t) => {
  stubCanvas(t, {
    decode: () => {
      throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
    },
  });
  await assert.rejects(imageDataUrl(new Blob(['x'])), /^Error: 图片无法打开$/);
});

test('imageDataUrl：拿不到画布时报错并释放位图', async (t) => {
  const ops = stubCanvas(t, { noContext: true });
  await assert.rejects(imageDataUrl(new Blob(['x'])), /图片无法打开/);
  assert.equal(ops.at(-1), 'close');
});
