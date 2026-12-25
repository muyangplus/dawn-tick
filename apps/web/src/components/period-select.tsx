import { MAX_PERIODS, type TimeSlotRow } from '@dawn-tick/core';
import { formatPeriodOption, periodChoices, periodRangePatch, type PeriodRange } from '../lib/period-choices.ts';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/controls.tsx';
import { Field, Input } from './ui/input.tsx';

export interface PeriodRangeFieldsProps {
  slots: readonly TimeSlotRow[];
  /** 表单里的节次原文；没有节次表时允许手填 */
  start: string;
  end: string;
  onChange: (range: PeriodRange) => void;
  startLabel: string;
  endLabel: string;
  startAria?: string;
  endAria?: string;
}

/** 起止节次：从节次表里选，选项带上课时间；没有节次表时手填数字。 */
export function PeriodRangeFields({
  slots,
  start,
  end,
  onChange,
  startLabel,
  endLabel,
  startAria = startLabel,
  endAria = endLabel,
}: PeriodRangeFieldsProps) {
  const field = (edge: 'start' | 'end', label: string, aria: string) => {
    const value = edge === 'start' ? start : end;
    return (
      <Field label={label}>
        {slots.length === 0 ? (
          <Input
            type="number"
            min={1}
            max={MAX_PERIODS}
            className="w-24"
            aria-label={aria}
            value={value}
            onChange={(event) => onChange({ start, end, [edge]: event.target.value })}
          />
        ) : (
          <Select value={value} onValueChange={(next) => onChange(periodRangePatch({ start, end }, edge, next, slots))}>
            <SelectTrigger aria-label={aria}>
              <span className="tabular truncate">{formatPeriodOption(Number(value), slots, edge)}</span>
            </SelectTrigger>
            <SelectContent>
              {periodChoices(slots, value).map((period) => (
                <SelectItem key={period} value={String(period)}>
                  <span className="tabular">{formatPeriodOption(period, slots)}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
    );
  };

  return (
    <div className="grid w-full grid-cols-2 gap-3">
      {field('start', startLabel, startAria)}
      {field('end', endLabel, endAria)}
    </div>
  );
}
