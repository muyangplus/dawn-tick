import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/cn.ts';
import { useBackHandler } from '../../lib/use-back.ts';
import { useFieldControl, useRegisterFieldControl } from './input.tsx';
import { uiCopy } from '../../copy/ui.ts';

export interface ComboboxProps<T> {
  items: readonly T[];
  keyOf: (item: T) => string;
  value: string;
  onValueChange: (value: string) => void;
  onSelect: (item: T) => void;
  renderItem?: (item: T) => ReactNode;
  placeholder?: string;
  ariaLabel: string;
  emptyText?: string;
  className?: string;
  dataRole?: string;
  onBlur?: () => void;
  /** 按回车但没有选中候选时 */
  onEnter?: () => void;
  /** 输入的内容本身就是有效值：回车保留输入，用方向键选过才选中候选 */
  freeText?: boolean;
  /** 没有候选时不展开空列表 */
  hideEmpty?: boolean;
  /** 聚焦或输入时自动展开；候选要另外读取时设为 false，由箭头按钮或方向键展开 */
  autoOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** 给出时在右侧显示展开按钮 */
  toggleAria?: string;
  toggleDisabled?: boolean;
  /** 固定在候选下方的内容，不随列表滚动 */
  footer?: ReactNode;
}

/** 可搜索下拉框：输入即筛选，方向键移动，回车选中。 */
export function Combobox<T>({
  items,
  keyOf,
  value,
  onValueChange,
  onSelect,
  renderItem,
  placeholder,
  ariaLabel,
  emptyText = uiCopy.combobox.empty,
  className,
  dataRole,
  onBlur,
  onEnter,
  freeText = false,
  hideEmpty = false,
  autoOpen = true,
  onOpenChange,
  toggleAria,
  toggleDisabled = false,
  footer,
}: ComboboxProps<T>) {
  const [open, setOpenState] = useState(false);
  // 没有高亮项时为 -1
  const idle = freeText ? -1 : 0;
  const [active, setActive] = useState(idle);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const field = useFieldControl();
  useRegisterFieldControl(field);

  const setOpen = (next: boolean): void => {
    if (next === open) return;
    setOpenState(next);
    // 展开时停在当前值上
    if (next) setActive(Math.max(idle, items.findIndex((item) => keyOf(item) === value)));
    onOpenChange?.(next);
  };

  const shown = open && !(hideEmpty && items.length === 0);
  // 弹窗与安卓返回键先收起列表；页面上焦点在输入框时 Esc 不走返回栈，由 onKeyDown 处理
  useBackHandler(shown, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  useEffect(() => {
    setActive(idle);
  }, [value, idle]);

  useEffect(() => {
    if (open) activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active]);

  const commit = (index: number): void => {
    const item = items[index];
    if (item === undefined) return;
    onSelect(item);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className={cn('relative flex flex-col', className)}>
      <input
        ref={inputRef}
        type="text"
        data-role={dataRole}
        id={field?.id}
        aria-describedby={field?.describedBy}
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={ariaLabel}
        aria-activedescendant={shown && items[active] !== undefined ? `${listId}-${keyOf(items[active] as T)}` : undefined}
        className={cn(
          'min-h-tap w-full rounded-md border border-line bg-surface px-3 text-sm text-ink',
          'placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-strong',
          toggleAria !== undefined && 'pr-11',
        )}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
          if (autoOpen) setOpen(true);
        }}
        onFocus={() => {
          if (autoOpen) setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          onBlur?.();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!open && !autoOpen) setOpen(true);
            else {
              setOpen(true);
              setActive((current) => Math.min(current + 1, Math.max(0, items.length - 1)));
            }
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((current) => Math.max(idle, current - 1));
          } else if (event.key === 'Enter') {
            if (event.nativeEvent.isComposing) return;
            if (open && items[active] !== undefined) {
              event.preventDefault();
              commit(active);
            } else if (freeText || !open) {
              setOpen(false);
              onEnter?.();
            }
          } else if (event.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {toggleAria !== undefined && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={toggleAria}
          aria-expanded={shown}
          aria-controls={listId}
          disabled={toggleDisabled}
          className="absolute right-0 top-0 grid size-11 place-items-center rounded-md text-muted hover:text-ink disabled:opacity-50"
          // 焦点留在原处：触屏点箭头不弹出键盘
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            setOpen(!open);
            if ((event.nativeEvent as PointerEvent).pointerType === 'mouse') inputRef.current?.focus();
          }}
        >
          <ChevronDown className={cn('size-4', open && 'rotate-180')} aria-hidden />
        </button>
      )}
      {shown && (
        <div className="absolute top-full z-50 mt-1 flex max-h-72 w-full flex-col overflow-hidden rounded-md border border-line bg-surface shadow-md">
          <div id={listId} role="listbox" aria-label={uiCopy.combobox.listAria(ariaLabel)} className="min-h-0 overflow-y-auto">
            {items.length === 0 && <div className="p-3 text-sm text-muted">{emptyText}</div>}
            {items.map((item, index) => (
              <div
                key={keyOf(item)}
                ref={index === active ? activeRef : undefined}
                id={`${listId}-${keyOf(item)}`}
                role="option"
                aria-selected={index === active}
                tabIndex={-1}
                className={cn(
                  'flex min-h-tap cursor-pointer items-center px-3 text-sm text-ink',
                  index === active && 'bg-surface-muted',
                  freeText && 'hover:bg-surface-muted',
                )}
                onMouseEnter={() => {
                  if (!freeText) setActive(index);
                }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => commit(index)}
              >
                {renderItem === undefined ? String(item) : renderItem(item)}
              </div>
            ))}
          </div>
          {footer !== undefined && footer !== null && (
            <div className="border-t border-line" onMouseDown={(event) => event.preventDefault()}>
              {footer}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
