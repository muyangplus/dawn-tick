import { useMemo, useState } from 'react';
import { timeCopy } from '../copy/settings-time.ts';
import { timeZoneCandidates } from '../lib/timezones.ts';
import { formatTimeZoneLabel, utcOffsetLabel } from '../lib/tz-offset.ts';
import { Combobox } from './ui/combobox.tsx';

export interface TimeZonePickerProps {
  value: string;
  onSelect: (zone: string) => void;
  ariaLabel?: string;
}

/**
 * 按城市或地区搜索时区，只能从列表里选。空着时显示当前时区，有输入时在全部 IANA 时区里筛。
 * 偏移按当前时刻算：夏令时区在不同季节不同，不缓存。
 */
export function TimeZonePicker({ value, onSelect, ariaLabel = timeCopy.timeZoneLabel }: TimeZonePickerProps) {
  const [query, setQuery] = useState('');
  const candidates = useMemo(() => timeZoneCandidates(query), [query]);
  const now = Date.now();
  return (
    <div
      className="flex flex-col"
      onBlur={(event) => {
        // 焦点离开这一块（含候选列表）时清空搜索词，重新显示当前时区
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setQuery('');
      }}
    >
      <Combobox
        items={candidates}
        keyOf={(zone) => zone}
        value={query}
        onValueChange={setQuery}
        onSelect={(zone) => {
          setQuery('');
          onSelect(zone);
        }}
        renderItem={(zone) => {
          const offset = utcOffsetLabel(zone, now);
          return (
            <span className="flex w-full min-w-0 items-center justify-between gap-2">
              <span className="truncate">{zone}</span>
              {offset !== null && <span className="shrink-0 text-xs text-muted">{timeCopy.timeZoneOffset(offset)}</span>}
            </span>
          );
        }}
        placeholder={formatTimeZoneLabel(value, now)}
        ariaLabel={ariaLabel}
        emptyText={timeCopy.timeZoneEmpty}
      />
    </div>
  );
}
