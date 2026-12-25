import { useEffect, useRef, useState, type InputHTMLAttributes, type Ref } from 'react';
import { Input } from './input.tsx';

export interface NumberInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange'> {
  value: number;
  ref?: Ref<HTMLInputElement>;
  /** 每次输入出一个数字就回调；清空时不回调。范围由调用方判断 */
  onValueChange: (value: number) => void;
}

/** 数字框：可以清空再重新输入；没填完就离开时恢复成当前值。 */
export function NumberInput({ value, onValueChange, onBlur, ...props }: NumberInputProps) {
  /** 正在输入的原文；null 表示显示当前值 */
  const [draft, setDraft] = useState<string | null>(null);
  /** 这次编辑里交出去的数字；保存有延迟，晚到的旧值不能盖掉正在输入的内容 */
  const sent = useRef(new Set<number>());

  useEffect(() => {
    // 别处改了这个值（如套用预设）：丢掉草稿，显示新值
    if (!sent.current.has(value)) setDraft(null);
  }, [value]);

  return (
    <Input
      {...props}
      type="number"
      value={draft ?? String(value)}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        const next = Number(text);
        if (text.trim() !== '' && Number.isFinite(next)) {
          sent.current.add(next);
          onValueChange(next);
        }
      }}
      onBlur={(event) => {
        sent.current.clear();
        setDraft(null);
        onBlur?.(event);
      }}
    />
  );
}
