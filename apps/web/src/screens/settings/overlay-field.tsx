import { useEffect, useState } from 'react';
import type { SemesterRow, Storage } from '@dawn-tick/core';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../../components/ui/controls.tsx';
import { Field } from '../../components/ui/input.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { overlayCopy as copy } from '../../copy/timetable-overlay.ts';
import { errorMessage } from '../../lib/errors.ts';
import { fail } from '../../lib/fail.ts';
import { readFreeTimePeers } from '../../lib/free-time.ts';
import {
  overlayOptions,
  readOverlayRef,
  writeOverlayRef,
  type OverlayOption,
  type OverlayRef,
} from '../../lib/timetable-overlay.ts';

const NONE = 'none';

function valueOf(ref: OverlayRef): string {
  return `${ref.kind}:${ref.id}`;
}

/** 选择叠加在课表上的另一张课表。 */
export function OverlayField({
  storage,
  semesters,
  activeSemesterId,
}: {
  storage: Storage;
  semesters: readonly SemesterRow[];
  activeSemesterId: string | null;
}) {
  const [options, setOptions] = useState<OverlayOption[]>([]);
  const [value, setValue] = useState(NONE);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([readOverlayRef(storage), readFreeTimePeers(storage)]).then(([ref, peers]) => {
      if (cancelled) return;
      setOptions(overlayOptions(semesters, activeSemesterId, peers));
      setValue(ref === null ? NONE : valueOf(ref));
    });
    return () => {
      cancelled = true;
    };
  }, [storage, semesters, activeSemesterId]);

  // 选过的课表已删除，或已切成当前学期时按不叠加显示
  const current = options.find((item) => valueOf(item.ref) === value);

  async function pick(next: string): Promise<void> {
    const previous = value;
    setValue(next);
    try {
      await writeOverlayRef(storage, options.find((item) => valueOf(item.ref) === next)?.ref ?? null);
    } catch (cause: unknown) {
      setValue(previous);
      toast.error(fail(copy.saveWhat, errorMessage(cause), copy.saveNext).text);
    }
  }

  return (
    <Field label={copy.label} hint={copy.hint} help={copy.help}>
      <Select value={current === undefined ? NONE : value} onValueChange={(next) => void pick(next)}>
        <SelectTrigger aria-label={copy.label}>
          <span className="truncate">{current?.name ?? copy.none}</span>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{copy.none}</SelectItem>
          {options.map((item) => (
            <SelectItem key={valueOf(item.ref)} value={valueOf(item.ref)}>
              {item.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
