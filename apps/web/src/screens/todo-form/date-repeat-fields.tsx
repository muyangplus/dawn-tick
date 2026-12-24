import { ruleDates, type RepeatFreq, type SemesterRow } from '@dawn-tick/core';
import { Field, Input } from '../../components/ui/input.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../../components/ui/controls.tsx';
import { todoFormCopy } from '../../copy/todo-form.ts';
import { defaultRepeatUntil, repeatUntilProblem } from '../todo-form-model.ts';
import type { TodoSectionProps } from './section-props.ts';

const FREQS = ['none', 'day', 'week', 'month'] as const;

interface DateRepeatFieldsProps extends TodoSectionProps {
  semester: SemesterRow | null;
}

/** 日程的重复：每天、每周或每月，到哪一天为止。 */
export function TodoDateRepeatFields({ form, update, semester }: DateRepeatFieldsProps) {
  const { repeatFreq, repeatUntil, dueDate } = form;
  const problem = repeatUntilProblem(form);
  const count =
    repeatFreq === null || problem !== null
      ? 0
      : (ruleDates({ on_date: dueDate, repeat_freq: repeatFreq, repeat_until: repeatUntil })?.length ?? 0);
  return (
    <div className="flex flex-wrap gap-3" data-role="todo-date-repeat">
      <Field label={todoFormCopy.dateRepeatLabel}>
        <Select
          value={repeatFreq ?? 'none'}
          onValueChange={(value) => {
            const next = value === 'none' ? null : (value as RepeatFreq);
            const until = next !== null && repeatUntil === '' && dueDate !== '' ? defaultRepeatUntil(dueDate, semester) : repeatUntil;
            update({ repeatFreq: next, repeatUntil: until });
          }}
        >
          <SelectTrigger aria-label={todoFormCopy.dateRepeatAria}>{todoFormCopy.dateRepeat[repeatFreq ?? 'none']}</SelectTrigger>
          <SelectContent>
            {FREQS.map((freq) => (
              <SelectItem key={freq} value={freq}>
                {todoFormCopy.dateRepeat[freq]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {repeatFreq !== null && (
        <Field
          label={todoFormCopy.repeatUntilLabel}
          hint={problem === null ? todoFormCopy.repeatCount(count) : todoFormCopy.repeatUntilProblem[problem]}
        >
          <Input
            type="date"
            min={dueDate}
            value={repeatUntil}
            aria-label={todoFormCopy.repeatUntilLabel}
            onChange={(event) => update({ repeatUntil: event.target.value })}
          />
        </Field>
      )}
    </div>
  );
}
