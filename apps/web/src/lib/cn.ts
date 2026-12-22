import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/** 自定义字号要登记：否则会被当成文字颜色，和 `text-muted` 之类互相覆盖。 */
const twMerge = extendTailwindMerge({ extend: { theme: { text: ['4xs', '3xs', '2xs'] } } });

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
