import type { SemesterRow, TimeSlotRow } from '@dawn-tick/core';
import { PeriodRangeFields } from '../../components/period-select.tsx';
import { formatPeriodRange } from '../../lib/format.ts';
import { TodoRepeatFields } from './repeat-fields.tsx';
import type { TodoSectionProps } from './section-props.ts';
import { todoFormCopy } from '../../copy/todo-form.ts';

interface LabFieldsProps extends TodoSectionProps {
  totalWeeks: number;
  semester: SemesterRow | null;
  slots: readonly TimeSlotRow[];
  /** 自定义时间按起止时间回填出的节次；算不出时为 null */
  clockPeriods: { periodStart: number; periodEnd: number } | null;
}

/** 实验专属：每周重复（星期 + 周次）与节次。 */
export function TodoLabFields({ form, update, totalWeeks, semester, slots, clockPeriods }: LabFieldsProps) {
  const { labPeriodStart, labPeriodEnd, customTime } = form;
  return (
    <div className="flex flex-col gap-2" data-role="lab-fields">
      <TodoRepeatFields kind="lab" form={form} update={update} totalWeeks={totalWeeks} semester={semester} />
      {customTime ? (
        <span className="text-xs text-muted">
          {todoFormCopy.clockPeriods(
            clockPeriods === null ? null : formatPeriodRange(clockPeriods.periodStart, clockPeriods.periodEnd),
          )}
        </span>
      ) : (
        <PeriodRangeFields
          slots={slots}
          start={labPeriodStart}
          end={labPeriodEnd}
          onChange={(range) => update({ labPeriodStart: range.start, labPeriodEnd: range.end })}
          startLabel={todoFormCopy.periodStartLabel}
          endLabel={todoFormCopy.periodEndLabel}
          startAria={todoFormCopy.periodStartAria}
          endAria={todoFormCopy.periodEndAria}
        />
      )}
    </div>
  );
}
