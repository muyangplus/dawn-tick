import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import type { Storage } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { backgroundCopy as copy } from '../../copy/timetable-background.ts';
import { useAction } from '../../lib/action.ts';
import { errorMessage } from '../../lib/errors.ts';
import { fail } from '../../lib/fail.ts';
import {
  BACKGROUND_FADE_DEFAULT,
  BACKGROUND_FADE_MAX,
  BACKGROUND_FADE_STEP,
  readTimetableBackground,
  removeTimetableBackground,
  saveBackgroundFade,
  saveBackgroundImage,
} from '../../lib/timetable-background.ts';
import { TimetableBackdrop } from '../timetable/timetable-backdrop.tsx';

/** 选择、预览、淡化与移除课表背景图。 */
export function BackgroundField({ storage }: { storage: Storage }) {
  const [image, setImage] = useState<string | null>(null);
  const [fade, setFade] = useState(BACKGROUND_FADE_DEFAULT);
  const input = useRef<HTMLInputElement>(null);
  const { busy, run } = useAction();

  useEffect(() => {
    let cancelled = false;
    void readTimetableBackground(storage)
      .catch(() => null)
      .then((saved) => {
        if (cancelled || saved === null) return;
        setImage(saved.image);
        setFade(saved.fade);
      });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  async function choose(file: File): Promise<void> {
    await run({
      scope: 'timetable',
      label: copy.saving,
      fail: copy.saveFailed,
      logLevel: 'warn',
      task: async () => setImage(await saveBackgroundImage(storage, file)),
    });
  }

  async function write(task: () => Promise<void>): Promise<boolean> {
    try {
      await task();
      return true;
    } catch (cause: unknown) {
      toast.error(fail(copy.writeWhat, errorMessage(cause), copy.writeNext).text);
      return false;
    }
  }

  return (
    <section className="flex flex-col gap-2" aria-label={copy.label} data-role="background-field">
      <span className="flex flex-col">
        <span className="text-sm text-ink">{copy.label}</span>
        <span className="text-xs text-muted">{copy.hint}</span>
      </span>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label={copy.fileAria}
        data-role="background-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) void choose(file);
          event.target.value = '';
        }}
      />
      {image !== null && (
        <>
          <div className="relative h-32 overflow-hidden rounded-md border border-line" data-role="background-preview">
            <TimetableBackdrop background={{ image, fade }} className="inset-0" />
          </div>
          <label className="flex min-h-tap items-center gap-3 text-sm text-ink">
            {copy.fade}
            <input
              type="range"
              min={0}
              max={BACKGROUND_FADE_MAX}
              step={BACKGROUND_FADE_STEP}
              value={fade}
              aria-valuetext={copy.fadeValue(fade)}
              data-role="background-fade"
              className="min-h-tap min-w-0 flex-1 accent-primary-strong"
              onChange={(event) => {
                const next = Number(event.target.value);
                setFade(next);
                void write(() => saveBackgroundFade(storage, next));
              }}
            />
            <span className="tabular w-10 text-right text-xs text-muted">{copy.fadeValue(fade)}</span>
          </label>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
          <ImagePlus className="size-4" aria-hidden />
          {image === null ? copy.pick : copy.replace}
        </Button>
        {image !== null && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void write(() => removeTimetableBackground(storage)).then((removed) => {
                if (removed) setImage(null);
              })
            }
          >
            <Trash2 className="size-4" aria-hidden />
            {copy.remove}
          </Button>
        )}
      </div>
    </section>
  );
}
