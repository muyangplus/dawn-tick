import { resolveTimeZone, AUTO_REVIEW_MODES, type AppSettings, type AutoReviewMode, type Storage, type TodoSort } from '@dawn-tick/core';
import { TimeZonePicker } from '../../components/time-zone-picker.tsx';
import { Field } from '../../components/ui/input.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SwitchField } from '../../components/ui/controls.tsx';
import { isValidTimeZoneName } from '../../lib/timezones.ts';
import { timeCopy } from '../../copy/settings-time.ts';
import { systemCalendarAvailable } from '../../lib/system-calendar.ts';
import { supportsCalendarFeeds } from '../../lib/capabilities.ts';
import { CalendarFeedsField } from './calendar-feeds-field.tsx';
import { SystemCalendarField } from './system-calendar-field.tsx';

export interface TimeCardProps {
  settings: AppSettings;
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
  storage: Storage;
  semesterId: string | null;
  onChanged: () => void;
}

/**
 * 时间与日程卡：可按城市/地区搜索的时区、待办排序、自动安排复习，安卓另有写入系统日历，Windows 与安卓另有订阅日历。
 */
export function TimeCard({ settings, onPatch, storage, semesterId, onChanged }: TimeCardProps) {
  const zoneInvalid = !isValidTimeZoneName(settings.timeZone);

  return (
    <>
      <Field
        label={timeCopy.timeZoneLabel}
        help={timeCopy.timeZoneHelp}
        error={zoneInvalid ? timeCopy.timeZoneInvalid : undefined}
      >
        <TimeZonePicker value={settings.timeZone} onSelect={(zone) => void onPatch({ timeZone: zone })} />
      </Field>
      <SwitchField
        label={timeCopy.autoTimeZone}
        checked={settings.autoTimeZone}
        onCheckedChange={(checked) => void onPatch({ autoTimeZone: checked })}
        ariaLabel={timeCopy.autoTimeZone}
      />
      <Field label={timeCopy.todoSortLabel}>
        <Select value={settings.todoSort} onValueChange={(value) => void onPatch({ todoSort: value as TodoSort })}>
          <SelectTrigger aria-label={timeCopy.todoSortLabel}>
            <span>{timeCopy.todoSort[settings.todoSort]}</span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="start">{timeCopy.todoSort.start}</SelectItem>
            <SelectItem value="type">{timeCopy.todoSortTypeOption}</SelectItem>
            <SelectItem value="priority">{timeCopy.todoSortPriorityOption}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label={timeCopy.autoReviewLabel} help={timeCopy.autoReviewHelp}>
        <Select value={settings.autoReview} onValueChange={(value) => void onPatch({ autoReview: value as AutoReviewMode })}>
          <SelectTrigger aria-label={timeCopy.autoReviewLabel}>
            <span>{timeCopy.autoReview[settings.autoReview]}</span>
          </SelectTrigger>
          <SelectContent>
            {AUTO_REVIEW_MODES.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {timeCopy.autoReview[mode]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {systemCalendarAvailable() && semesterId !== null && (
        <SystemCalendarField storage={storage} semesterId={semesterId} timeZone={settings.timeZone} />
      )}
      {supportsCalendarFeeds() && <CalendarFeedsField storage={storage} timeZone={resolveTimeZone(settings.timeZone, settings.autoTimeZone)} onChanged={onChanged} />}
    </>
  );
}
