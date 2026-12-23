import type { SemesterRow } from '@dawn-tick/core';
import { Field, Input } from '../../components/ui/input.tsx';
import { formatPeriodRange } from '../../lib/format.ts';
import { TodoRepeatFields } from './repeat-fields.tsx';
import type { TodoSectionProps } from './section-props.ts';
import { todoFormCopy } from '../../copy/todo-form.ts';

interface LabFieldsProps extends TodoSectionProps {
  totalWeeks: number;
  semester: SemesterRow | null;
  /** 自定义时间按起止时间回填出的节次；算不出时为 null */
  clockPeriods: { periodStart: number; periodEnd: number } | null;
}

/** 实验专属：每周重复（星期 + 周次）与节次。 */
export function TodoLabFields({ form, update, totalWeeks, semester, clockPeriods }: LabFieldsProps) {
  const { labPeriodStart, labPeriodEnd, customTime } = form;
  return (
    <div className="flex flex-col gap-2" data-role="lab-fields">
      <TodoRepeatFields kind="lab" form={form} update={update} totalWeeks={totalWeeks} semester={semester} />
      <div className="flex flex-wrap gap-3">
        {!customTime && (
          <>
            <Field label={todoFormCopy.periodStartLabel}>
              <Input
                type="number"
                min={1}
                max={40}
                className="w-24"
                aria-label={todoFormCopy.periodStartAria}
                value={labPeriodStart}
                onChange={(event) => update({ labPeriodStart: event.target.value })}
              />
            </Field>
            <Field label={todoFormCopy.periodEndLabel}>
              <Input
                type="number"
                min={1}
                max={40}
                className="w-24"
                aria-label={todoFormCopy.periodEndAria}
                value={labPeriodEnd}
                onChange={(event) => update({ labPeriodEnd: event.target.value })}
              />
            </Field>
          </>
        )}
        {customTime && (
          <span className="self-center text-xs text-muted">
            {todoFormCopy.clockPeriods(
              clockPeriods === null ? null : formatPeriodRange(clockPeriods.periodStart, clockPeriods.periodEnd),
            )}
          </span>
        )}
      </div>
    </div>
  );
}
