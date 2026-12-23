import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_META_KEYS, exportBackup } from '@dawn-tick/core';
import { createStorage, seedStorage } from '@dawn-tick/core/testing';
import { APP_META_KEYS, isKnownMetaKey, TIMETABLE_BACKGROUND_FADE_META_KEY, TIMETABLE_BACKGROUND_META_KEY } from '../src/lib/meta-keys.ts';
import {
  BACKGROUND_FADE_DEFAULT,
  BACKGROUND_FADE_MAX,
  readTimetableBackground,
  removeTimetableBackground,
  saveBackgroundFade,
  saveBackgroundImage,
} from '../src/lib/timetable-background.ts';

const IMAGE = 'data:image/jpeg;base64,/9j/4AAQ+Sk==';

/** 换上假的解码与画布：导出结果里带上画布尺寸，另记下 JPEG 质量。Node 没有这两样。 */
function stubImage(t: TestContext, size: { width: number; height: number } | null): { qualities: unknown[] } {
  const qualities: unknown[] = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ fillStyle: '', fillRect: () => {}, drawImage: () => {} }),
    toDataURL: (type: string, quality: unknown) => {
      qualities.push(quality);
      return `data:${type};base64,${btoa(`${canvas.width}x${canvas.height}`)}`;
    },
  };
  const globals: Record<string, unknown> = {
    document: { createElement: () => canvas },
    createImageBitmap: async () => {
      if (size === null) throw new Error('无法解码');
      return { ...size, close: () => {} };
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
  return { qualities };
}

const sizeOf = (image: string): string => atob(image.slice(image.indexOf(',') + 1));

test('课表背景图：没设置过时为空，设置后淡化默认 40%', async () => {
  const storage = createStorage();
  assert.equal(await readTimetableBackground(storage), null);
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, IMAGE);
  assert.equal(BACKGROUND_FADE_DEFAULT, 40);
  assert.deepEqual(await readTimetableBackground(storage), { image: IMAGE, fade: 40 });
});

test('课表背景图：长边缩到 1600 像素以内，保持比例，小图不放大', async (t) => {
  const cases = [
    [4000, 3000, '1600x1200'],
    [3000, 4000, '1200x1600'],
    [1601, 1601, '1600x1600'],
    [1600, 900, '1600x900'],
    [320, 200, '320x200'],
  ] as const;
  for (const [width, height, expected] of cases) {
    await t.test(`${width}×${height}`, async (inner) => {
      const { qualities } = stubImage(inner, { width, height });
      const storage = createStorage();
      const image = await saveBackgroundImage(storage, new Blob(['x']));
      assert.equal(sizeOf(image), expected);
      assert.ok(image.startsWith('data:image/jpeg;base64,'), '重新编码成 JPEG');
      assert.equal((await readTimetableBackground(storage))?.image, image, '存下的能原样读回');
      assert.ok(qualities.every((value) => typeof value === 'number' && value > 0 && value < 1));
    });
  }
});

test('课表背景图：图片打不开时报错，原来的背景图不变', async (t) => {
  stubImage(t, null);
  const storage = createStorage();
  await assert.rejects(saveBackgroundImage(storage, new Blob(['x'])), /图片无法打开/);
  assert.equal(await readTimetableBackground(storage), null);
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, IMAGE);
  await assert.rejects(saveBackgroundImage(storage, new Blob(['x'])));
  assert.equal((await readTimetableBackground(storage))?.image, IMAGE);
});

test('课表背景图：淡化限制在 0–90%', async () => {
  const storage = createStorage();
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, IMAGE);
  assert.equal(BACKGROUND_FADE_MAX, 90);
  for (const [input, expected] of [[0, 0], [10, 10], [90, 90], [91, 90], [1000, 90], [-1, 0], [33.4, 33]] as const) {
    await saveBackgroundFade(storage, input);
    assert.equal((await readTimetableBackground(storage))?.fade, expected, String(input));
  }
});

test('课表背景图：存下的淡化程度损坏时用默认值，超出范围时取边界', async () => {
  const storage = createStorage();
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, IMAGE);
  for (const [text, expected] of [['', 40], ['  ', 40], ['abc', 40], ['NaN', 40], ['Infinity', 40], ['{}', 40], ['100', 90], ['-5', 0], ['0', 0]] as const) {
    await storage.writeMeta(TIMETABLE_BACKGROUND_FADE_META_KEY, text);
    assert.deepEqual(await readTimetableBackground(storage), { image: IMAGE, fade: expected }, text);
  }
});

test('课表背景图：不是自己写入的格式一律不用', async () => {
  const storage = createStorage();
  const broken = [
    '',
    'x',
    'null',
    'data:image/jpeg;base64,',
    'https://example.com/a.jpg',
    'data:image/png;base64,AAAA',
    'data:image/svg+xml;base64,AAAA',
    'data:text/html;base64,AAAA',
    ` ${IMAGE}`,
    `${IMAGE}\n`,
    `${IMAGE}"), url("https://example.com/a.jpg`,
    'data:image/jpeg;base64,AA AA',
  ];
  for (const text of broken) {
    await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, text);
    assert.equal(await readTimetableBackground(storage), null, JSON.stringify(text.slice(0, 60)));
  }
});

test('课表背景图：几 MB 的图片能正常读出', async () => {
  const storage = createStorage();
  const image = `data:image/jpeg;base64,${'A'.repeat(8 * 1024 * 1024)}`;
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, image);
  assert.ok((await readTimetableBackground(storage))?.image === image);
});

test('课表背景图：移除后为空，再移除不报错，淡化程度留给下一张', async () => {
  const storage = createStorage();
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, IMAGE);
  await saveBackgroundFade(storage, 70);
  await removeTimetableBackground(storage);
  assert.equal(await readTimetableBackground(storage), null);
  await removeTimetableBackground(storage);
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, IMAGE);
  assert.equal((await readTimetableBackground(storage))?.fade, 70);
});

test('课表背景图：两个键已登记，只存本机，不进备份', async () => {
  for (const key of [TIMETABLE_BACKGROUND_META_KEY, TIMETABLE_BACKGROUND_FADE_META_KEY]) {
    assert.ok(APP_META_KEYS.includes(key), key);
    assert.ok(isKnownMetaKey(key), key);
    assert.equal(BACKUP_META_KEYS.includes(key), false, key);
  }
  const storage = createStorage();
  await seedStorage(storage);
  const before = await exportBackup(storage, { now: 1 });
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, IMAGE);
  await saveBackgroundFade(storage, 70);
  assert.deepEqual(await exportBackup(storage, { now: 1 }), before);
});
