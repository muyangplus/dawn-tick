import { useState } from 'react';
import { createSemester, type AppSettings, type SemesterRow, type Storage } from '@dawn-tick/core';
import { Field, Input } from '../../components/ui/input.tsx';
import { NumberInput } from '../../components/ui/number-input.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../../components/ui/controls.tsx';
import { semestersCopy } from '../../copy/settings-semesters.ts';
import { useAction } from '../../lib/action.ts';
import { logInfo } from '../../log.ts';

/** 节次表选「默认节次」时的取值；学期 id 不会是它 */
const DEFAULT_SLOTS = 'default';

export interface NewSemesterInput {
  storage: Storage;
  userId: string;
  settings: AppSettings;
  semesters: readonly SemesterRow[];
  /** 默认沿用当前学期的节次表 */
  activeSemesterId: string | null;
  initialWeeks?: number | undefined;
  onCreated: () => void;
}

export interface NewSemesterState {
  name: string;
  setName: (value: string) => void;
  start: string;
  setStart: (value: string) => void;
  weeks: number;
  setWeeks: (value: number) => void;
  slotsSource: SemesterRow | undefined;
  pickSlots: (id: string) => void;
  /** 名称与开学日期都已填 */
  ready: boolean;
  busy: boolean;
  submit: () => Promise<void>;
}

/** 新建学期的表单状态与写库，设置页与「新建下学期」弹窗共用；建好后成为当前学期。 */
export function useNewSemester({
  storage,
  userId,
  settings,
  semesters,
  activeSemesterId,
  initialWeeks = 20,
  onCreated,
}: NewSemesterInput): NewSemesterState {
  const [name, setName] = useState('');
  const [start, setStart] = useState('');
  const [weeks, setWeeks] = useState(initialWeeks);
  /** 没选过为 null，跟随当前学期 */
  const [pickedSlots, setPickedSlots] = useState<string | null>(null);
  const slotsSource = semesters.find((row) => row.id === (pickedSlots ?? activeSemesterId));
  const { busy, run } = useAction();
  const ready = name.trim().length > 0 && start.length > 0;

  async function submit(): Promise<void> {
    if (!ready) return;
    await run({
      scope: 'timetable',
      label: semestersCopy.creatingLabel,
      ok: semestersCopy.createdToast,
      fail: semestersCopy.createFailed,
      task: async () => {
        await createSemester(storage, {
          userId,
          name: name.trim(),
          startDate: start,
          totalWeeks: weeks,
          timeZone: settings.timeZone,
          ...(slotsSource === undefined ? {} : { timeSlotsFrom: slotsSource.id }),
        });
        logInfo('timetable', '学期已新建', {
          name: name.trim(),
          startDate: start,
          totalWeeks: weeks,
          slotsFrom: slotsSource?.id ?? null,
        });
        setName('');
        setPickedSlots(null);
        onCreated();
      },
    });
  }

  return { name, setName, start, setStart, weeks, setWeeks, slotsSource, pickSlots: setPickedSlots, ready, busy, submit };
}

export function NewSemesterFields({ form, semesters }: { form: NewSemesterState; semesters: readonly SemesterRow[] }) {
  return (
    <>
      <Field label={semestersCopy.nameLabel}>
        <Input value={form.name} onChange={(event) => form.setName(event.target.value)} />
      </Field>
      <Field label={semestersCopy.startLabel}>
        <Input type="date" value={form.start} onChange={(event) => form.setStart(event.target.value)} />
      </Field>
      <Field label={semestersCopy.weeksLabel}>
        <NumberInput
          min={1}
          max={30}
          value={form.weeks}
          onValueChange={form.setWeeks}
        />
      </Field>
      {semesters.length > 0 && (
        <Field label={semestersCopy.slotsLabel}>
          <Select value={form.slotsSource?.id ?? DEFAULT_SLOTS} onValueChange={form.pickSlots}>
            <SelectTrigger aria-label={semestersCopy.slotsLabel}>
              <span className="truncate">
                {form.slotsSource === undefined ? semestersCopy.slotsDefault : semestersCopy.slotsFrom(form.slotsSource.name)}
              </span>
            </SelectTrigger>
            <SelectContent>
              {semesters.map((row) => (
                <SelectItem key={row.id} value={row.id}>
                  {semestersCopy.slotsFrom(row.name)}
                </SelectItem>
              ))}
              <SelectItem value={DEFAULT_SLOTS}>{semestersCopy.slotsDefault}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      )}
    </>
  );
}
