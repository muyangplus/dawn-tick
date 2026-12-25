import { useEffect, useState, type InputHTMLAttributes, type Ref } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { uiCopy } from '../../copy/ui.ts';
import { cn } from '../../lib/cn.ts';
import { Input } from './input.tsx';

export type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  value: string;
  ref?: Ref<HTMLInputElement>;
};

/** 密码框：有内容时右侧出现「眼睛」，点一下显示正在输入的内容；清空后回到隐藏。 */
export function PasswordInput({ value, className, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const empty = value === '';

  useEffect(() => {
    if (empty) setVisible(false);
  }, [empty]);

  const shown = visible && !empty;
  return (
    <div className="relative">
      <Input
        autoComplete="new-password"
        autoCapitalize="none"
        spellCheck={false}
        {...props}
        type={shown ? 'text' : 'password'}
        value={value}
        className={cn(!empty && 'pr-12', className)}
      />
      {!empty && (
        <button
          type="button"
          className="absolute right-0 top-0 inline-flex size-tap items-center justify-center rounded-md text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-strong"
          aria-label={shown ? uiCopy.password.hideAria : uiCopy.password.showAria}
          aria-pressed={shown}
          // 焦点留在输入框里：有的密码框离开就保存
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setVisible(!shown)}
        >
          {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      )}
    </div>
  );
}
