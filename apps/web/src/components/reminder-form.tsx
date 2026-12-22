import { useEffect, useState } from 'react';
import { BellRing, Trash2 } from 'lucide-react';
import { listRemindersFor, REMINDER_ADVANCE_MAX, REMINDER_LIMIT, setReminders, type Storage } from '@dawn-tick/core';
import { Button } from './ui/button.tsx';
import { confirmAction } from './ui/confirm-dialog.tsx';
import { SwitchField } from './ui/controls.tsx';
import { Input, Label } from './ui/input.tsx';
import { useAction } from '../lib/action.ts';
import { toggleAdvance } from '../screens/todo-form-model.ts';
import { courseReminderCopy } from '../copy/home-reminder.ts';

const PRESETS: readonly number[] = [5, 10, 15, 20, 30];
const DEFAULT_ADVANCE = 20;

export interface ReminderFormProps {
  storage: Storage;
  userId: string;
  courseId: string;
  onChanged: () => void;
}

export function ReminderForm({ storage, userId, courseId, onChanged }: ReminderFormProps) {
  /** 本课程已保存过单独提醒 */
  const [saved, setSaved] = useState(false);
  /** 默认使用全局配置；只有关掉才显示并保存本课程单独设置 */
  const [useGlobal, setUseGlobal] = useState(true);
  /** 各次提醒的提前分钟，由近到远 */
  const [advances, setAdvances] = useState<number[]>([DEFAULT_ADVANCE]);
  const [custom, setCustom] = useState('');
  const [skipHolidays, setSkipHolidays] = useState(true);
  const [snooze, setSnooze] = useState(false);
  const { busy, run } = useAction();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const rows = await listRemindersFor(storage, 'course', courseId);
      if (cancelled) return;
      const reminder = rows[0];
      setCustom('');
      if (reminder === undefined) {
        setSaved(false);
        setUseGlobal(true);
        setAdvances([DEFAULT_ADVANCE]);
        setSkipHolidays(true);
        setSnooze(false);
        return;
      }
      setSaved(true);
      setUseGlobal(false);
      setAdvances([...new Set(rows.map((row) => Number(row['advance_minutes'])))].sort((left, right) => left - right));
      setSkipHolidays(reminder['skip_holidays'] === 1);
      setSnooze(reminder['snooze_minutes'] !== null && reminder['snooze_minutes'] !== undefined);
    })();
    return () => {
      cancelled = true;
    };
  }, [storage, courseId]);

  const customMinutes = Number(custom);
  const full = advances.length >= REMINDER_LIMIT;
  const canAdd =
    !full &&
    Number.isInteger(customMinutes) &&
    customMinutes >= 1 &&
    customMinutes <= REMINDER_ADVANCE_MAX &&
    !advances.includes(customMinutes);
  /** 填了分钟数没点「添加」就保存，也算进去 */
  const effective = canAdd ? toggleAdvance(advances, customMinutes) : advances;

  async function save(): Promise<void> {
    await run({
      scope: 'reminder',
      label: courseReminderCopy.saving,
      ok: courseReminderCopy.saved(effective),
      fail: { what: courseReminderCopy.saveFailed, next: courseReminderCopy.retryNext },
      task: async () => {
        await setReminders(storage, {
          userId,
          targetType: 'course',
          targetId: courseId,
          advances: effective,
          skipHolidays,
          snoozeMinutes: snooze ? 5 : null,
        });
        setSaved(true);
        setAdvances(effective);
        setCustom('');
        onChanged();
      },
    });
  }

  /** 删除单独提醒；取消确认或删除失败返回 false。 */
  async function remove(): Promise<boolean> {
    if (!saved) return true;
    const result = await run({
      scope: 'reminder',
      label: courseReminderCopy.deleting,
      ok: courseReminderCopy.deleted,
      fail: { what: courseReminderCopy.deleteFailed, next: courseReminderCopy.retryNext },
      confirm: () =>
        confirmAction({
          title: courseReminderCopy.deleteConfirmTitle,
          description: courseReminderCopy.deleteConfirmDescription,
          confirmLabel: courseReminderCopy.deleteConfirmButton,
        }),
      task: async () => {
        await setReminders(storage, { userId, targetType: 'course', targetId: courseId, advances: [] });
        setSaved(false);
        onChanged();
      },
    });
    return result.ok;
  }

  /** 切回全局配置要先删掉单独提醒；没删成就把开关拨回来，否则界面与实际生效的提醒对不上。 */
  async function changeUseGlobal(checked: boolean): Promise<void> {
    setUseGlobal(checked);
    if (checked && !(await remove())) setUseGlobal(false);
  }

  const choices = [...new Set([...PRESETS, ...advances])].sort((left, right) => left - right);

  return (
    <section className="flex flex-col gap-3" data-role="reminder-section" aria-labelledby="reminder-section-title">
      <span id="reminder-section-title" className="text-sm font-medium text-ink">
        {courseReminderCopy.sectionTitle}
      </span>
      <SwitchField
        label={courseReminderCopy.useGlobalLabel}
        icon={BellRing}
        description={useGlobal ? undefined : courseReminderCopy.customDescription}
        checked={useGlobal}
        onCheckedChange={(checked) => void changeUseGlobal(checked)}
        ariaLabel={courseReminderCopy.useGlobalLabel}
      />
      {!useGlobal && (
        <>
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label={courseReminderCopy.advancesAria}
            data-role="course-advances"
          >
            {choices.map((minutes) => {
              const on = advances.includes(minutes);
              return (
                <Button
                  key={minutes}
                  size="sm"
                  variant={on ? 'primary' : 'secondary'}
                  aria-pressed={on}
                  disabled={!on && full}
                  onClick={() => setAdvances(toggleAdvance(advances, minutes))}
                >
                  {courseReminderCopy.presetButton(minutes)}
                </Button>
              );
            })}
          </div>
          <span className="text-xs text-muted">{courseReminderCopy.advancesHint(advances.length, REMINDER_LIMIT)}</span>

          <div className="flex items-center gap-2">
            <Label htmlFor="advance-minutes">{courseReminderCopy.advanceLabel}</Label>
            <Input
              id="advance-minutes"
              type="number"
              min={1}
              max={REMINDER_ADVANCE_MAX}
              className="w-24"
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={!canAdd}
              onClick={() => {
                setAdvances(toggleAdvance(advances, customMinutes));
                setCustom('');
              }}
            >
              {courseReminderCopy.addButton}
            </Button>
          </div>

          <label className="flex min-h-tap items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              className="size-4"
              checked={skipHolidays}
              onChange={(event) => setSkipHolidays(event.target.checked)}
            />
            {courseReminderCopy.skipHolidays}
          </label>
          <label className="flex min-h-tap items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              className="size-4"
              checked={snooze}
              onChange={(event) => setSnooze(event.target.checked)}
            />
            {courseReminderCopy.snooze}
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" loading={busy} disabled={effective.length === 0} onClick={() => void save()}>
              {courseReminderCopy.saveButton}
            </Button>
            {saved && (
              <Button variant="ghost" loading={busy} onClick={() => void remove()}>
                <Trash2 className="size-4" aria-hidden />
                {courseReminderCopy.deleteButton}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
