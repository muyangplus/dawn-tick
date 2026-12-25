import { useState } from 'react';
import { uiCopy } from '../../copy/ui.ts';
import { filterSuggestions } from '../../lib/field-suggestions.ts';
import { Combobox } from './combobox.tsx';

export interface SuggestInputProps {
  value: string;
  onValueChange: (value: string) => void;
  /** 用过的内容；为空时就是普通输入框 */
  suggestions: readonly string[];
  ariaLabel: string;
  className?: string;
}

/** 可以直接输入，也可以从用过的内容里选的文本框。点开列出全部，开始输入后才筛选。 */
export function SuggestInput({ value, onValueChange, suggestions, ariaLabel, className }: SuggestInputProps) {
  const [filtering, setFiltering] = useState(false);
  return (
    <Combobox
      freeText
      hideEmpty
      items={filtering ? filterSuggestions(suggestions, value) : suggestions}
      keyOf={(item) => item}
      value={value}
      onValueChange={(next) => {
        setFiltering(true);
        onValueChange(next);
      }}
      onSelect={onValueChange}
      onOpenChange={(open) => {
        if (!open) setFiltering(false);
      }}
      onBlur={() => setFiltering(false)}
      renderItem={(item) => <span className="min-w-0 break-words">{item}</span>}
      ariaLabel={ariaLabel}
      {...(suggestions.length === 0 ? {} : { toggleAria: uiCopy.combobox.toggleAria(ariaLabel) })}
      {...(className === undefined ? {} : { className })}
    />
  );
}
