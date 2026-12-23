/** 「按学校套用作息」选校入口：能定位到 `timetablePath` 且预设含正文则照抄节次，否则回退内置通用作息。 */
import { useCallback, useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { listTimeSlots, type Storage, type TimeSlotRow } from '@dawn-tick/core';
import { Button } from '../components/ui/button.tsx';
import { SettingsSection } from '../components/settings-section.tsx';
import { Dialog, DialogContent, DialogFooter } from '../components/ui/dialog.tsx';
import { SchoolPicker } from '../components/school-picker-lazy.tsx';
import { toast } from '../components/ui/toaster.tsx';
import { useAction } from '../lib/action.ts';
import { logInfo } from '../log.ts';
import { fail } from '../lib/fail.ts';
import { readRecentSchool, writeRecentSchool } from '../school-recent.ts';
import {
  applySchoolTimetable,
  loadPresetContext,
  type PresetContext,
  type School,
} from './school-picker-model.ts';
import { schoolCopy } from '../copy/timetable-school.ts';

export interface SchoolTimetableCardProps {
  storage: Storage;
  semesterId: string;
  onChanged: () => void;
}

/** 上一次套用的结果，仅用于界面说明（不落盘：作息本身已经落进 time_slots）。 */
interface AppliedSchoolTimetable {
  school: string;
  timetable: string;
  periods: number;
  /** 是否命中了该校的专属作息；false 表示套的是通用作息 */
  exclusive: boolean;
  /** 作息来源说明（预设里的源文件路径或内置来源） */
  source: string | null;
}

export function SchoolTimetableCard({ storage, semesterId, onChanged }: SchoolTimetableCardProps) {
  const [context, setContext] = useState<PresetContext | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);
  /** 上次选过的学校：置顶显示并支持一键再套用 */
  const [recent, setRecent] = useState<School | null>(null);
  const [slots, setSlots] = useState<readonly TimeSlotRow[]>([]);
  const [applied, setApplied] = useState<AppliedSchoolTimetable | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { busy, run } = useAction();

  const reloadSlots = useCallback(async () => {
    if (semesterId === '') {
      setSlots([]);
      return;
    }
    setSlots(await listTimeSlots(storage, semesterId));
  }, [storage, semesterId]);

  useEffect(() => {
    void reloadSlots();
  }, [reloadSlots]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await readRecentSchool(storage);
      if (!cancelled) setRecent(stored);
    })();
    return () => {
      cancelled = true;
    };
  }, [storage]);

  /** 打开选择器时重新读一次预设：用户可能刚在「同步与更新」里下载了新版本。 */
  async function openPicker(): Promise<void> {
    setMessage(null);
    setContext(await loadPresetContext(storage));
    setPickerOpen(true);
  }

  /** 选中学校后套用作息：专属优先，否则内置通用；落库失败只提示，不改现状。 */
  async function applyForSchool(school: School): Promise<void> {
    // 套用期间直接忽略后续点击：连点两行会并发写 time_slots，第二次覆盖第一次
    const result = await run({
      scope: 'timetable',
      label: schoolCopy.applying,
      log: '学校作息套用失败',
      task: async () => {
        const outcome = await applySchoolTimetable(storage, semesterId, school);
        setPickedId(school.id);
        setRecent(school);
        await writeRecentSchool(storage, school);
        setApplied({
          school: school.name,
          timetable: outcome.timetableName,
          periods: outcome.periods,
          exclusive: outcome.exclusive,
          source: outcome.source,
        });
        setMessage(outcome.message);
        logInfo('timetable', '学校作息已套用', {
          school: school.name,
          timetable: outcome.timetableId,
          exclusive: outcome.exclusive,
          periods: outcome.periods,
          source: outcome.source,
        });
        toast.success(
          outcome.exclusive
            ? schoolCopy.appliedExclusive(school.name, outcome.periods)
            : schoolCopy.appliedFallback(outcome.periods),
        );
        setPickerOpen(false);
        await reloadSlots();
        onChanged();
      },
    });
    // 落库失败的具体原因只进日志；界面按统一句式给原因与下一步
    if (!result.ok && result.error !== null) {
      setMessage(fail(schoolCopy.applyFailWhat, schoolCopy.applyFailReason, schoolCopy.applyFailNext).text);
    }
  }

  const presetLine =
    context === null
      ? schoolCopy.presetLoading
      : context.problem !== null
        ? schoolCopy.presetUnavailable(context.problem)
        : context.kind === 'cached'
          ? schoolCopy.presetCached(context.version)
          : schoolCopy.presetBuiltIn(context.version);

  return (
    <SettingsSection title={schoolCopy.cardTitle} icon={CalendarClock} badge={presetLine}>
      <span className="text-xs text-muted">
        {schoolCopy.cardHint}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          aria-label={schoolCopy.pickAria}
          loading={busy}
          disabled={semesterId === ''}
          onClick={() => void openPicker()}
        >
          {schoolCopy.pickButton}
        </Button>
        {recent !== null && (
          <Button
            size="sm"
            variant="primary"
            aria-label={schoolCopy.applyRecentAria(recent.name)}
            loading={busy}
            disabled={semesterId === ''}
            data-role="recent-school-apply"
            onClick={() => void applyForSchool(recent)}
          >
            {schoolCopy.applyRecent(recent.name)}
          </Button>
        )}
        <span className="text-xs text-muted" data-role="school-timetable-status">
          {slots.length === 0 ? schoolCopy.slotsNone : schoolCopy.slotsCount(slots.length)}
          {applied === null
            ? ''
            : schoolCopy.lastApplied(applied.school, applied.timetable, applied.periods, applied.exclusive)}
        </span>
      </div>
      {message !== null && (
        <span className="text-xs text-muted" data-role="school-timetable-message">
          {message}
        </span>
      )}
      {applied !== null && applied.source !== null && (
        <span className="text-xs text-muted" data-role="school-timetable-source">
          {schoolCopy.source(applied.source)}
        </span>
      )}

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent
          title={schoolCopy.cardTitle}
          description={schoolCopy.dialogApplyDescription}
        >
          <SchoolPicker
            context={context}
            selectedId={pickedId ?? recent?.id ?? null}
            pinned={recent}
            onPick={(school) => void applyForSchool(school)}
            listClassName="max-h-64"
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPickerOpen(false)}>
              {schoolCopy.cancel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
