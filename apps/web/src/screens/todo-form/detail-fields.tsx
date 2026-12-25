import { Button } from '../../components/ui/button.tsx';
import { Field, Input, Textarea } from '../../components/ui/input.tsx';
import { SuggestInput } from '../../components/ui/suggest-input.tsx';
import { SwitchField } from '../../components/ui/controls.tsx';
import { NoteLinkList } from '../../components/note-text.tsx';
import type { TodoSectionProps } from './section-props.ts';
import { todoFormCopy } from '../../copy/todo-form.ts';

interface DetailFieldsProps extends TodoSectionProps {
  /** 用过的地点 */
  places: readonly string[];
}

/** 地点/座位号（考试、实验）、三个开关与备注。 */
export function TodoDetailFields({ form, update, places }: DetailFieldsProps) {
  const { kind: current, location, seatNo, showInTimetable, note } = form;
  const switches = { countdown: form.countdown, manualDone: form.manualDone };
  const isExam = current === 'exam';
  const isLab = current === 'lab';
  return (
    <>
      {(isExam || isLab) && (
        <div className="flex flex-wrap gap-3">
          <Field label={todoFormCopy.locationLabel}>
            <SuggestInput
              value={location}
              onValueChange={(next) => update({ location: next })}
              suggestions={places}
              ariaLabel={isLab ? todoFormCopy.locationAriaLab : todoFormCopy.locationAriaExam}
            />
          </Field>
          {isExam && (
            <Field label={todoFormCopy.seatLabel}>
              <Input value={seatNo} aria-label={todoFormCopy.seatAria} onChange={(event) => update({ seatNo: event.target.value })} />
            </Field>
          )}
        </div>
      )}
      <Field label={todoFormCopy.priorityLabel}>
        <div className="flex flex-wrap gap-2" role="group" aria-label={todoFormCopy.priorityLabel} data-role="todo-priority">
          {([null, 1, 2, 3] as const).map((value) => {
            const name = value === null ? todoFormCopy.priorityNone : todoFormCopy.priority[value];
            return (
              <Button
                key={name}
                size="sm"
                variant={form.priority === value ? 'primary' : 'secondary'}
                aria-label={todoFormCopy.priorityAria(name)}
                aria-pressed={form.priority === value}
                onClick={() => update({ priority: value })}
              >
                {name}
              </Button>
            );
          })}
        </div>
      </Field>
      <SwitchField
        label={todoFormCopy.countdownLabel}
        description={todoFormCopy.countdownDescription}
        checked={switches.countdown}
        onCheckedChange={(checked) => update({ countdown: checked })}
        ariaLabel={todoFormCopy.countdownLabel}
      />
      <SwitchField
        label={todoFormCopy.timetableLabel}
        description={todoFormCopy.timetableDescription}
        checked={showInTimetable}
        onCheckedChange={(checked) => update({ showInTimetable: checked })}
        ariaLabel={todoFormCopy.timetableLabel}
      />
      <SwitchField
        label={todoFormCopy.manualDoneLabel}
        description={todoFormCopy.manualDoneDescription}
        checked={switches.manualDone}
        onCheckedChange={(checked) => update({ manualDone: checked })}
        ariaLabel={todoFormCopy.manualDoneLabel}
      />
      <Field label={todoFormCopy.noteLabel}>
        <Textarea value={note} aria-label={todoFormCopy.noteLabel} onChange={(event) => update({ note: event.target.value })} />
      </Field>
      <NoteLinkList note={note} />
    </>
  );
}
