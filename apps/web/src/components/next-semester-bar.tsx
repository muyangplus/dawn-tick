import { useEffect, useMemo, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import type { AppSettings, Storage } from '@dawn-tick/core';
import type { AppData } from '../data.ts';
import { nextSemesterCopy as copy } from '../copy/next-semester.ts';
import { semestersCopy } from '../copy/settings-semesters.ts';
import { errorMessage } from '../lib/errors.ts';
import { fail } from '../lib/fail.ts';
import { NEXT_SEMESTER_DISMISSED_META_KEY } from '../lib/meta-keys.ts';
import { nextSemesterPromptOf } from '../lib/next-semester.ts';
import { NewSemesterFields, useNewSemester } from '../screens/settings/new-semester.tsx';
import { Button } from './ui/button.tsx';
import { FormDialog } from './ui/dialog.tsx';
import { toast } from './ui/toaster.tsx';

export interface NextSemesterBarProps {
  storage: Storage;
  userId: string;
  settings: AppSettings;
  data: AppData;
  /** 新学期已建好并设为当前：重新载入后接着导入课表 */
  onCreated: () => void;
}

/** 学期最后一周起提示新建下学期。「稍后」只在这次运行里收起，「不再提示」按学期记住。 */
export function NextSemesterBar({ storage, userId, settings, data, onCreated }: NextSemesterBarProps) {
  const prompt = useMemo(() => nextSemesterPromptOf(data), [data]);
  /** 读出之前为 undefined，先不显示，避免闪一下 */
  const [dismissed, setDismissed] = useState<string | null | undefined>(undefined);
  const [postponed, setPostponed] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void storage
      .readMeta(NEXT_SEMESTER_DISMISSED_META_KEY)
      .catch(() => undefined)
      .then((value) => {
        if (!cancelled) setDismissed(value ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  if (prompt === null || dismissed === undefined) return null;
  const { semesterId } = prompt;
  if (semesterId === dismissed || semesterId === postponed) return null;

  async function dismiss(): Promise<void> {
    try {
      await storage.writeMeta(NEXT_SEMESTER_DISMISSED_META_KEY, semesterId);
      setDismissed(semesterId);
    } catch (cause: unknown) {
      toast.error(fail(copy.dismissWhat, errorMessage(cause), copy.dismissNext).text);
    }
  }

  return (
    <section
      aria-label={copy.aria}
      data-role="next-semester-prompt"
      className="flex flex-col gap-2 rounded-md border border-line bg-surface-muted px-3 py-2"
    >
      <span className="flex items-center gap-2 text-sm text-ink">
        <CalendarPlus className="size-4 shrink-0 text-muted" aria-hidden />
        {prompt.ended ? copy.ended(prompt.name) : copy.lastWeek(prompt.name)}
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => setFormOpen(true)}>
          {copy.create}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setPostponed(semesterId)}>
          {copy.later}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void dismiss()}>
          {copy.dismiss}
        </Button>
      </span>
      {formOpen && (
        <NextSemesterDialog
          storage={storage}
          userId={userId}
          settings={settings}
          data={data}
          ended={prompt.ended}
          onClose={() => setFormOpen(false)}
          onCreated={() => {
            setFormOpen(false);
            onCreated();
          }}
        />
      )}
    </section>
  );
}

function NextSemesterDialog({
  storage,
  userId,
  settings,
  data,
  ended,
  onClose,
  onCreated,
}: Pick<NextSemesterBarProps, 'storage' | 'userId' | 'settings' | 'data'> & {
  ended: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const form = useNewSemester({
    storage,
    userId,
    settings,
    semesters: data.semesters,
    activeSemesterId: data.semester?.id ?? null,
    initialWeeks: data.semester?.total_weeks,
    onCreated,
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={copy.dialogTitle}
      description={ended ? copy.dialogDescription : copy.dialogDescriptionLastWeek}
      onSubmit={() => void form.submit()}
      submitLabel={semestersCopy.createButton}
      submitting={form.busy}
      submitDisabled={!form.ready}
      contentAttrs={{ 'data-role': 'next-semester-dialog' }}
    >
      <NewSemesterFields form={form} semesters={data.semesters} />
    </FormDialog>
  );
}
