/** 短于这个长度的不显示末尾，避免露出过多内容 */
const MIN_LENGTH = 12;
const TAIL_LENGTH = 4;

/** 密钥末尾几位，供界面辨认是哪一个；太短时返回 null。 */
export function secretTail(secret: string): string | null {
  const text = secret.trim();
  return text.length < MIN_LENGTH ? null : text.slice(-TAIL_LENGTH);
}
