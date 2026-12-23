import { FONT_FAMILY } from '../design/tokens.ts';
import { exportImageCopy } from '../copy/export-image.ts';
import { encodePngRgb } from './png.ts';

/** 导出图片共用的画布图元与出图流程：只用矩形、线与文字，不引 html2canvas。 */

/** 可注入的 canvas：Node 测试用它断言绘制调用与 2x 像素尺寸。 */
export interface TimetableCanvas {
  width: number;
  height: number;
  getContext(contextId: '2d'): CanvasRenderingContext2D | null;
}

export type TimetableCanvasFactory = (pixelWidth: number, pixelHeight: number) => TimetableCanvas | null;

function defaultCanvasFactory(pixelWidth: number, pixelHeight: number): TimetableCanvas | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  return canvas;
}

/** 非法的课程色值退回主题主色，避免导入数据里的脏色值让整页绘制失败。 */
export function safeColor(color: string, fallback: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color.trim()) ? color.trim().toUpperCase() : fallback;
}

export function fitText(ctx: CanvasRenderingContext2D, value: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(value).width <= maxWidth) return value;
  let out = value;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}

/** 实心矩形。 */
export function rect(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, width: number, height: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, width, height);
}

/** 统一文字入口：基线固定 middle，减少绘制分支。 */
export function text(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  size: number,
  color: string,
  align: CanvasTextAlign = 'left',
  bold = false,
  maxWidth?: number,
): void {
  ctx.fillStyle = color;
  ctx.font = `${bold ? 600 : 400} ${size}px ${FONT_FAMILY}`;
  ctx.textAlign = align;
  ctx.fillText(maxWidth === undefined ? value : fitText(ctx, value, maxWidth), x, y);
}

export interface PngFrame {
  /** 输出倍数 */
  scale: number;
  pixelWidth: number;
  pixelHeight: number;
}

/** 按倍数绘制后直接编码成 PNG 字节；`draw` 里用逻辑坐标。 */
export async function renderPng(
  frame: PngFrame,
  draw: (ctx: CanvasRenderingContext2D) => void,
  canvasFactory: TimetableCanvasFactory = defaultCanvasFactory,
): Promise<Uint8Array> {
  const canvas = canvasFactory(frame.pixelWidth, frame.pixelHeight);
  if (canvas === null) throw new Error(exportImageCopy.canvasUnsupported);
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error(exportImageCopy.canvas2dUnsupported);
  ctx.scale(frame.scale, frame.scale);
  draw(ctx);
  const image = ctx.getImageData(0, 0, frame.pixelWidth, frame.pixelHeight);
  return encodePngRgb(image.data, frame.pixelWidth, frame.pixelHeight);
}
