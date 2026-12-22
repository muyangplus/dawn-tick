import { WEEKDAY_LABELS, type SemesterRow } from '@dawn-tick/core';
import { WeekPicker } from '../../components/week-picker.tsx';
import { Field } from '../../components/ui/input.tsx';
import { HelpHint } from '../../components/ui/help-hint.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SwitchField } from '../../components/ui/controls.tsx';
import { repeatPatch } from '../todo-form-model.ts';
import type { TodoSectionProps } from './section-props.ts';
import { todoFormCopy } from '../../copy/todo-form.ts';

interface RepeatFieldsProps extends TodoSectionProps {
  kind: 'homework' | 'lab';
  totalWeeks: number;
  semester: SemesterRow | null;
}

/** 每周重复：开关、星期与周次；实验与作业共用。 */
export function TodoRepeatFields({ kind, form, update, totalWeeks, semester }: RepeatFieldsProps) {
  const { labRepeat, labWeekday, labWeeks } = form;
  return (
    <>
      <SwitchField
        label={todoFormCopy.repeatLabel}
        description={todoFormCopy.repeatDescription}
        checked={labRepeat}
        onCheckedChange={(checked) => update(repeatPatch(form, checked, semester))}
        ariaLabel={todoFormCopy.repeatAria[kind]}
      />
      {labRepeat && (
        <>
          <Field label={todoFormCopy.weekdayLabel}>
            <Select value={String(labWeekday)} onValueChange={(value) => update({ labWeekday: Number(value) })}>
              <SelectTrigger aria-label={todoFormCopy.weekdayAria[kind]}>
                {WEEKDAY_LABELS[labWeekday - 1] ?? WEEKDAY_LABELS[0]}
              </SelectTrigger>
              <SelectContent>
                {WEEKDAY_LABELS.map((label, index) => (
                  <SelectItem key={label} value={String(index + 1)}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <WeekPicker
            totalWeeks={totalWeeks}
            value={labWeeks}
            onValueChange={(value) => update({ labWeeks: value })}
            showShortcuts={false}
            dataRole={`${kind}-weeks`}
          />
          <span className="flex items-center gap-1 text-xs text-muted">
            {todoFormCopy.repeatNote}
            {kind === 'lab' && <HelpHint label={todoFormCopy.repeatLabel}>{todoFormCopy.repeatHelp}</HelpHint>}
          </span>
        </>
      )}
    </>
  );
}
