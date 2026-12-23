import { useEffect, useState } from 'react';
import { formatDate, formatTime, parseQuickAdd, WEEKDAY_LABELS, dayOfWeek, type QuickAddResult, type TimeSlotRow } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { todoFormCopy } from '../../copy/todo-form.ts';
import { KIND_LABEL } from './section-props.ts';

export interface QuickAddFieldProps {
  /** 表单是否打开；重新打开时清空 */
  open: boolean;
  timeZone: string;
  semesterStart: string | null;
  courses: ReadonlyArray<{ id: string; name: string }>;
  slots: readonly TimeSlotRow[];
  onParsed: (result: QuickAddResult) => void;
}

/** 识别到的内容，供用户核对。 */
function summaryOf(result: QuickAddResult, courses: QuickAddFieldProps['courses']): string {
  const { kind, date, startTime, endTime, courseId, location, advance } = result;
  const parts = [
    kind === null ? null : KIND_LABEL[kind],
    date === null ? null : `${date} ${WEEKDAY_LABELS[dayOfWeek(date) - 1]}`,
    startTime === null ? null : endTime === null ? startTime : `${startTime}–${endTime}`,
    courses.find((course) => course.id === courseId)?.name ?? null,
    location,
    advance === null ? null : todoFormCopy.quickAdvance(advance),
    result.title,
  ];
  return todoFormCopy.quickFilled(parts.filter((part) => part !== null));
}

/** 一句话添加：本机识别后填进表单，保存前都能改。 */
export function QuickAddField({ open, timeZone, semesterStart, courses, slots, onParsed }: QuickAddFieldProps) {
  const [text, setText] = useState('');
  const [summary, setSummary] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setText('');
    setSummary(null);
  }, [open]);

  function fill(): void {
    if (text.trim() === '') return;
    const now = Date.now();
    const result = parseQuickAdd(text, {
      today: formatDate(now, timeZone),
      clock: formatTime(now, timeZone),
      courses,
      semesterStart,
      slots,
    });
    onParsed(result);
    setSummary(summaryOf(result, courses));
  }

  return (
    <div className="flex flex-col gap-1" data-role="todo-quick-add">
      <Field label={todoFormCopy.quickLabel} hint={todoFormCopy.quickHint}>
        <div className="flex gap-2">
          <Input
            value={text}
            aria-label={todoFormCopy.quickLabel}
            data-role="todo-quick-input"
            placeholder={todoFormCopy.quickPlaceholder}
            className="min-w-0 flex-1"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // 输入法选词时的回车不算
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              fill();
            }}
          />
          <Button variant="secondary" data-role="todo-quick-fill" disabled={text.trim() === ''} onClick={fill}>
            {todoFormCopy.quickButton}
          </Button>
        </div>
      </Field>
      {summary !== null && (
        <span role="status" className="text-xs text-muted" data-role="todo-quick-summary">
          {summary}
        </span>
      )}
    </div>
  );
}
