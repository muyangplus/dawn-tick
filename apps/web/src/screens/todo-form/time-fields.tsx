import { plusMinutesText, REMINDER_LIMIT } from '@dawn-tick/core';
import { Field, Input } from '../../components/ui/input.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SwitchField } from '../../components/ui/controls.tsx';
import { advanceChoices, repeatRuleOf, repeatsWeekly, toggleAdvance } from '../todo-form-model.ts';
import type { TodoSectionProps } from './section-props.ts';
import { todoFormCopy } from '../../copy/todo-form.ts';

/** 日期、时间（或自定义起止时间）、提前提醒，以及「自定义时间」开关。 */
export function TodoTimeFields({ form, update }: TodoSectionProps) {
  const { kind: current, dueDate, dueTime, advances, customTime, startTime, endTime } = form;
  const isExam = current === 'exam';
  const isLab = current === 'lab';
  const dateLabel =
    repeatRuleOf(form).repeatFreq === null ? todoFormCopy.dateLabel[current] : todoFormCopy.dateRepeatFirst;
  const full = advances.length >= REMINDER_LIMIT;
  return (
    <>
      <div className="flex flex-wrap gap-3">
        {!(current === 'homework' && repeatsWeekly(form)) && (
          <Field label={dateLabel}>
            <Input
              type="date"
              value={dueDate}
              aria-label={dateLabel}
              onChange={(event) => update({ dueDate: event.target.value })}
            />
          </Field>
        )}
        {!isLab && !customTime && (
          <Field label={isExam ? todoFormCopy.examTimeLabel : todoFormCopy.timeLabel}>
            <Input
              type="time"
              value={dueTime}
              aria-label={isExam ? todoFormCopy.examTimeLabel : todoFormCopy.timeLabel}
              onChange={(event) => update({ dueTime: event.target.value })}
            />
          </Field>
        )}
        {customTime && (
          <>
            <Field label={todoFormCopy.startTimeLabel}>
              <Input
                type="time"
                value={startTime}
                aria-label={todoFormCopy.startTimeLabel}
                onChange={(event) => {
                  const start = event.target.value;
                  update({ startTime: start, endTime: endTime <= start ? plusMinutesText(start, 90) : endTime });
                }}
              />
            </Field>
            <Field label={todoFormCopy.endTimeLabel}>
              <Input
                type="time"
                value={endTime}
                aria-label={todoFormCopy.endTimeLabel}
                onChange={(event) => update({ endTime: event.target.value })}
              />
            </Field>
          </>
        )}
      </div>
      <Field label={todoFormCopy.advanceLabel} hint={form.advanceLoading ? todoFormCopy.advanceLoading : todoFormCopy.advanceHint(advances.length)}>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label={isExam ? todoFormCopy.advanceAriaExam : todoFormCopy.advanceAria}
          data-role="todo-advances"
        >
          {advanceChoices(advances).map(({ label, minutes }) => {
            const on = advances.includes(minutes);
            return (
              <Button
                key={minutes}
                size="sm"
                variant={on ? 'primary' : 'secondary'}
                aria-pressed={on}
                disabled={form.advanceLoading || (!on && full)}
                onClick={() => update({ advances: toggleAdvance(advances, minutes), advanceTouched: true })}
              >
                {label}
              </Button>
            );
          })}
        </div>
      </Field>
      <SwitchField
        label={todoFormCopy.customTimeLabel}
        description={todoFormCopy.customTimeDescription}
        checked={customTime}
        onCheckedChange={(checked) => update({ customTime: checked })}
        ariaLabel={todoFormCopy.customTimeLabel}
      />
    </>
  );
}
