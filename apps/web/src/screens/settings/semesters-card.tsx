import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { updateSemester, type AppSettings, type SemesterRow, type Storage, type TimeSlotRow } from '@dawn-tick/core';
import { useAction } from '../../lib/action.ts';
import { EmptyState } from '../../components/ui/empty-state.tsx';
import { Button } from '../../components/ui/button.tsx';
import { CourseManager } from '../course-manager.tsx';
import { FreeTimeDialog } from './free-time-dialog.tsx';
import { DeleteSemesterDialog, EditSemesterDialog, NewSemesterForm } from './semester-dialogs.tsx';
import { freeTimeCopy } from '../../copy/free-time.ts';
import { semestersCopy } from '../../copy/settings-semesters.ts';

export interface SemestersCardProps {
  storage: Storage;
  userId: string;
  settings: AppSettings;
  semesters: readonly SemesterRow[];
  activeSemesterId: string | null;
  activeStartDate: string;
  totalWeeks: number;
  slots: readonly TimeSlotRow[];
  onChanged: () => void;
}

/**
 * 「学期与课程」分组：学期列表（切换 / 编辑 / 删除）、新建学期、课程管理与空闲时间对比。
 *
 * 表单、编辑与删除确认都拆到 `semester-dialogs.tsx`；卡内只留列表与课程管理，
 * 学期增删改后统一 `onChanged` 让上层重读数据。
 */
export function SemestersCard({
  storage,
  userId,
  settings,
  semesters,
  activeSemesterId,
  activeStartDate,
  totalWeeks,
  slots,
  onChanged,
}: SemestersCardProps) {
  const { busy, run } = useAction();
  const [freeTimeOpen, setFreeTimeOpen] = useState(false);
  const [editing, setEditing] = useState<SemesterRow | null>(null);
  const [removing, setRemoving] = useState<SemesterRow | null>(null);

  async function activate(id: string): Promise<void> {
    await run({
      scope: 'timetable',
      label: semestersCopy.switchingLabel,
      ok: semestersCopy.switchedToast,
      fail: semestersCopy.switchFailed,
      task: async () => {
        for (const semester of semesters) {
          if (semester.is_active === 1 && semester.id !== id) {
            await updateSemester(storage, semester.id, { is_active: 0 });
          }
        }
        await updateSemester(storage, id, { is_active: 1 });
        onChanged();
      },
    });
  }

  return (
    <>
      {semesters.length === 0 ? (
        <EmptyState size="sm" tone="muted" title={semestersCopy.empty} />
      ) : (
        <ul className="flex flex-col gap-1">
          {semesters.map((semester) => (
            <li key={semester.id} className="flex min-h-tap items-center justify-between gap-2">
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm text-ink">{semester.name}</span>
                <span className="tabular truncate text-xs text-muted">
                  {semestersCopy.meta(semester.start_date, semester.total_weeks, semester.time_zone)}
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {semester.id === activeSemesterId ? (
                  <span className="text-xs text-primary-strong">{semestersCopy.current}</span>
                ) : (
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void activate(semester.id)}>
                    {semestersCopy.switchButton}
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={semestersCopy.editAria(semester.name)}
                  disabled={busy}
                  onClick={() => setEditing(semester)}
                >
                  <Pencil className="size-4" aria-hidden />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={semestersCopy.deleteAria(semester.name)}
                  disabled={busy}
                  onClick={() => setRemoving(semester)}
                >
                  <Trash2 className="size-4 text-danger-strong" aria-hidden />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <NewSemesterForm
        storage={storage}
        userId={userId}
        settings={settings}
        semesters={semesters}
        activeSemesterId={activeSemesterId}
        onChanged={onChanged}
      />
      {activeSemesterId !== null && (
        <CourseManager
          storage={storage}
          semesterId={activeSemesterId}
          preset={settings.themePreset}
          slots={slots}
          semesterStart={activeStartDate}
          totalWeeks={totalWeeks}
          onChanged={onChanged}
        />
      )}
      {activeSemesterId !== null && (
        <>
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            data-role="free-time-open"
            onClick={() => setFreeTimeOpen(true)}
          >
            {freeTimeCopy.open}
          </Button>
          <FreeTimeDialog open={freeTimeOpen} onOpenChange={setFreeTimeOpen} storage={storage} semesterId={activeSemesterId} />
        </>
      )}

      {editing !== null && (
        <EditSemesterDialog
          key={editing.id}
          semester={editing}
          storage={storage}
          onClose={() => setEditing(null)}
          onChanged={onChanged}
        />
      )}
      {removing !== null && (
        <DeleteSemesterDialog
          key={removing.id}
          semester={removing}
          storage={storage}
          onClose={() => setRemoving(null)}
          onChanged={onChanged}
        />
      )}
    </>
  );
}
