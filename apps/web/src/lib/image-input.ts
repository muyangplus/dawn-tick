import { importImageCopy } from '../copy/import-image.ts';

/** 发给模型的图片长边上限：再大多数服务也会自行缩小，只增加上传量。 */
export const IMAGE_MAX_SIDE = 2048;
const JPEG_QUALITY = 0.88;
/** 识图比识别文字慢，整学期的课表输出也长：放宽单次操作的时限。 */
export const RECOGNIZE_TIMEOUT_MS = 180_000;

export function isImageFile(file: { name: string; type: string }): boolean {
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|heic|heif)$/i.test(file.name);
}

/** 等比缩到长边不超过上限；小图不放大。 */
export function fitImageSize(width: number, height: number, maxSide: number = IMAGE_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** 图片转成 JPEG data URL：缩小、摆正方向，重新编码后不再带拍摄位置等附加信息。 */
export async function imageDataUrl(
  file: Blob,
  { maxSide = IMAGE_MAX_SIDE, quality = JPEG_QUALITY }: { maxSide?: number; quality?: number } = {},
): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(importImageCopy.unreadable);
  }
  try {
    const { width, height } = fitImageSize(bitmap.width, bitmap.height, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error(importImageCopy.unreadable);
    // JPEG 没有透明通道，透明区域按白底
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    bitmap.close();
  }
}
