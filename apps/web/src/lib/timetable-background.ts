import type { Storage } from '@dawn-tick/core';
import { imageDataUrl } from './image-input.ts';
import { readMetaNumber } from './meta.ts';
import { TIMETABLE_BACKGROUND_FADE_META_KEY, TIMETABLE_BACKGROUND_META_KEY } from './meta-keys.ts';

/** 图片存在库里，每次进课表页都要读：比发给模型的截图压得更小 */
const MAX_SIDE = 1600;
const QUALITY = 0.8;

/** 淡化程度（百分比）：盖在图片上的一层界面底色，浅色主题变亮、深色主题变暗 */
export const BACKGROUND_FADE_MAX = 90;
export const BACKGROUND_FADE_STEP = 10;
export const BACKGROUND_FADE_DEFAULT = 40;

export interface TimetableBackground {
  /** JPEG data URL */
  image: string;
  fade: number;
}

function clampFade(value: number): number {
  return Math.min(BACKGROUND_FADE_MAX, Math.max(0, Math.round(value)));
}

export async function readTimetableBackground(storage: Storage): Promise<TimetableBackground | null> {
  const image = await storage.readMeta(TIMETABLE_BACKGROUND_META_KEY);
  // 图片会拼进 CSS 的 url()，只认自己写入的格式
  if (image === undefined || !/^data:image\/jpeg;base64,[\w+/=]+$/.test(image)) return null;
  const fade = await readMetaNumber(storage, TIMETABLE_BACKGROUND_FADE_META_KEY, BACKGROUND_FADE_DEFAULT, {
    scope: 'timetable',
  });
  return { image, fade: clampFade(fade) };
}

/** 压缩后存进本机，返回存下的图片。 */
export async function saveBackgroundImage(storage: Storage, file: Blob): Promise<string> {
  const image = await imageDataUrl(file, { maxSide: MAX_SIDE, quality: QUALITY });
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, image);
  return image;
}

export async function saveBackgroundFade(storage: Storage, fade: number): Promise<void> {
  await storage.writeMeta(TIMETABLE_BACKGROUND_FADE_META_KEY, String(clampFade(fade)));
}

export async function removeTimetableBackground(storage: Storage): Promise<void> {
  await storage.writeMeta(TIMETABLE_BACKGROUND_META_KEY, '');
}
