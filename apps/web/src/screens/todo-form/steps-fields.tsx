import { useEffect, useRef } from 'react';
import { Plus, X } from 'lucide-react';
import type { StepInput } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { Checkbox } from '../../components/ui/controls.tsx';
import { Input } from '../../components/ui/input.tsx';
import { newStep } from '../todo-form-model.ts';
import type { TodoSectionProps } from './section-props.ts';
import { todoFormCopy } from '../../copy/todo-form.ts';

/** 步骤：逐条勾选、改名、增删，随条目一起保存。 */
export function TodoStepsFields({ form, update }: TodoSectionProps) {
  const { steps } = form;
  const list = useRef<HTMLUListElement | null>(null);
  /** 刚添加的步骤：渲染出来后把焦点移过去 */
  const focusId = useRef<string | null>(null);
  useEffect(() => {
    if (focusId.current === null) return;
    list.current?.querySelector<HTMLInputElement>(`[data-step="${focusId.current}"] input`)?.focus();
    focusId.current = null;
  }, [steps]);

  const change = (id: string, patch: Partial<StepInput>): void =>
    update({ steps: steps.map((step) => (step.id === id ? { ...step, ...patch } : step)) });
  function add(): void {
    const step = newStep();
    focusId.current = step.id;
    update({ steps: [...steps, step] });
  }

  return (
    <section className="flex flex-col gap-2" aria-label={todoFormCopy.stepsLabel} data-role="todo-steps">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink">{todoFormCopy.stepsLabel}</span>
        {steps.length > 0 && (
          <span className="tabular text-xs text-muted" data-role="todo-steps-progress">
            {todoFormCopy.stepsProgress(steps.filter((step) => step.done).length, steps.length)}
          </span>
        )}
      </div>
      {steps.length > 0 && (
        <ul ref={list} className="flex flex-col gap-2">
          {steps.map((step, index) => (
            <li key={step.id} data-step={step.id} className="flex min-h-tap items-center gap-3 pl-1">
              <Checkbox
                checked={step.done}
                aria-label={todoFormCopy.stepDoneAria(index + 1)}
                onCheckedChange={(checked) => change(step.id, { done: checked === true })}
              />
              <Input
                className="min-w-0 flex-1"
                value={step.title}
                placeholder={todoFormCopy.stepPlaceholder}
                aria-label={todoFormCopy.stepTitleAria(index + 1)}
                onChange={(event) => change(step.id, { title: event.target.value })}
                onKeyDown={(event) => {
                  // 输入法选词的回车不算
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  if (step.title.trim().length > 0) add();
                }}
              />
              <Button
                size="icon"
                variant="ghost"
                aria-label={todoFormCopy.stepRemoveAria(index + 1)}
                onClick={() => update({ steps: steps.filter((item) => item.id !== step.id) })}
              >
                <X className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button size="sm" variant="secondary" className="self-start" onClick={add}>
        <Plus className="size-4" aria-hidden />
        {todoFormCopy.stepAddButton}
      </Button>
    </section>
  );
}
