import { fail } from './common.ts';

/** 删除后的撤销提示。 */
export const undoCopy = {
  button: '撤销',
  restored: '已恢复',
  gone: fail('撤销', '内容已不在本机'),
  failed: (reason: string) => fail('撤销', reason, '请重试'),
} as const;
