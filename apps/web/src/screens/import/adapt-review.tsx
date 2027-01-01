import { useEffect, useMemo, useState } from 'react';
import { ADAPT_PACK_MAX_BYTES, ADAPT_PAGE_MAX_CHARS, adaptHost, listTimeSlots, maskTimetablePage, type AdaptPeriod, type Storage } from '@dawn-tick/core';
import { SchoolPickerDialog } from '../../components/school-picker-dialog.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Checkbox } from '../../components/ui/controls.tsx';
import { InlineError } from '../../components/ui/inline-error.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { appVersion } from '../../channel.ts';
import { adaptCopy as copy } from '../../copy/import-adapt.ts';
import { useAction } from '../../lib/action.ts';
import { fetchAdaptStatus, submitAdaptPack, type AdaptSubmitFailure } from '../../lib/adapt-client.ts';
import { addAdaptReceipt } from '../../lib/adapt-memory.ts';
import { isAndroidApp, isDesktopApp } from '../../lib/capabilities.ts';
import { dayStampUtc } from '../../lib/dates.ts';
import { logInfo, logWarn } from '../../log.ts';
import { openExternalUrl } from '../../system-actions.ts';
import { requestSchoolUrl, type PresetContext, type School } from '../school-picker-model.ts';
import { saveText, toastSaved } from '../settings/file-export.ts';
import { originEntry, originHost, packFromForm, type AdaptForm, type ImportOrigin } from './adapt-model.ts';

export interface AdaptReviewProps {
  storage: Storage;
  semesterId: string;
  origin: ImportOrigin;
  /** 预填的学校 */
  school: School | null;
  presetContext: PresetContext | null;
  onClose: () => void;
}

function bytesOf(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** 确认要传的内容：全部字段都列出来，附加项默认不勾选，点「上传」才发出。 */
export function AdaptReview({ storage, semesterId, origin, school, presetContext, onClose }: AdaptReviewProps) {
  const [form, setForm] = useState<AdaptForm>(() => ({
    school: school?.name ?? '',
    host: originHost(origin) ?? '',
    includeEntry: false,
    includePeriods: false,
  }));
  const [picking, setPicking] = useState(false);
  const [periods, setPeriods] = useState<AdaptPeriod[]>([]);
  /** null 表示还在连接 */
  const [open, setOpen] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<AdaptSubmitFailure | null>(null);
  const [saved, setSaved] = useState(false);
  const [done, setDone] = useState(false);
  const { busy, run } = useAction();

  useEffect(() => {
    let cancelled = false;
    void fetchAdaptStatus().then((status) => {
      if (!cancelled) setOpen(status?.open === true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void listTimeSlots(storage, semesterId).then((rows) => {
      if (cancelled) return;
      setPeriods(rows.map((row) => ({ periodNo: row.period_no, start: row.start_time, end: row.end_time })));
    });
    return () => {
      cancelled = true;
    };
  }, [storage, semesterId]);

  const page = useMemo(
    () =>
      maskTimetablePage({
        html: origin.html,
        totalWeeks: origin.totalWeeks,
        mapping: origin.mapping ?? undefined,
        schedules: origin.schedules,
      }),
    [origin],
  );
  const pack = useMemo(
    () =>
      page === null
        ? null
        : packFromForm(form, {
            origin,
            page,
            periods,
            app: {
              version: appVersion(),
              platform: isDesktopApp() ? 'windows' : isAndroidApp() ? 'android' : 'web',
            },
          }),
    [form, origin, page, periods],
  );
  const entry = originEntry(origin);
  const hostChanged = adaptHost(form.host) !== originHost(origin);

  if (page === null) {
    return (
      <div className="flex flex-col gap-3" data-role="adapt-review">
        <InlineError>{copy.noTimetable}</InlineError>
        <Button variant="ghost" className="w-full tablet:w-auto" onClick={onClose}>
          {copy.cancel}
        </Button>
      </div>
    );
  }

  if (done) {
    return (
      <div className="flex flex-col gap-1" role="status" data-role="adapt-done">
        <span className="text-sm text-ink">{copy.thanksTitle}</span>
        <span className="text-xs text-muted">{copy.thanksBody}</span>
      </div>
    );
  }

  const body = pack === null ? '' : JSON.stringify(pack);
  const tooLarge = page.chars > ADAPT_PAGE_MAX_CHARS || bytesOf(body) > ADAPT_PACK_MAX_BYTES;

  async function submit(): Promise<void> {
    if (pack === null) return;
    setFailure(null);
    await run({
      scope: 'import',
      label: copy.submitting,
      fail: { what: copy.submit },
      task: async () => {
        const result = await submitAdaptPack(body);
        if (!result.ok) {
          logWarn('import', '适配信息未上传', { reason: result.reason });
          setFailure(result.reason);
          return;
        }
        logInfo('import', '适配信息已上传', { by: pack.by, bytes: bytesOf(body) });
        setDone(true);
        if (result.receipt !== '') {
          await addAdaptReceipt(storage, { receipt: result.receipt, school: pack.school, at: Date.now() });
        }
      },
    });
  }

  async function save(): Promise<void> {
    if (pack === null) return;
    const name = `DawnTick-adapt-${dayStampUtc(Date.now())}.json`;
    const result = await saveText(name, `${JSON.stringify(pack, null, 2)}\n`, 'json', copy.saveFilter, 'application/json');
    if (!result.saved) return;
    toastSaved(copy.saved, result.path);
    setSaved(true);
  }

  async function openGithub(): Promise<void> {
    if (!(await openExternalUrl(requestSchoolUrl(form.school)))) toast.error(copy.openGithubFail);
  }

  const { page: pageText, ...fields } = pack ?? { page: '' };

  return (
    <div className="flex flex-col gap-3" data-role="adapt-review">
      <div className="flex flex-col gap-2 tablet:flex-row tablet:items-end">
        <div className="grow">
          <Field label={copy.schoolLabel}>
            <Input
              value={form.school}
              maxLength={40}
              placeholder={copy.schoolPlaceholder}
              aria-label={copy.schoolLabel}
              onChange={(event) => setForm({ ...form, school: event.target.value })}
            />
          </Field>
        </div>
        <Button variant="secondary" className="w-full tablet:w-auto" onClick={() => setPicking(true)}>
          {copy.pickSchool}
        </Button>
      </div>
      <Field
        label={copy.hostLabel}
        error={form.host.trim() !== '' && adaptHost(form.host) === null ? copy.hostInvalid : undefined}
      >
        <Input
          value={form.host}
          placeholder={copy.hostPlaceholder}
          aria-label={copy.hostLabel}
          onChange={(event) => setForm({ ...form, host: event.target.value })}
        />
      </Field>

      {entry !== null && !hostChanged && (
        <label className="flex min-h-tap items-center gap-2 text-sm text-ink">
          <Checkbox
            checked={form.includeEntry}
            onCheckedChange={(checked) => setForm({ ...form, includeEntry: checked === true })}
          />
          <span className="break-all">{copy.includeEntry(entry)}</span>
        </label>
      )}
      {periods.length > 0 && (
        <label className="flex min-h-tap items-center gap-2 text-sm text-ink">
          <Checkbox
            checked={form.includePeriods}
            onCheckedChange={(checked) => setForm({ ...form, includePeriods: checked === true })}
          />
          <span className="flex flex-col">
            {copy.includePeriods(periods.length)}
            <span className="text-xs text-muted">{copy.includePeriodsHint}</span>
          </span>
        </label>
      )}

      <section className="flex flex-col gap-2 rounded-md border border-line bg-surface-muted p-3" aria-label={copy.previewTitle}>
        <span className="text-sm font-medium text-ink">{copy.previewTitle}</span>
        {pack === null ? (
          <span className="text-xs text-muted">{copy.incomplete}</span>
        ) : (
          <>
            <span className="text-xs text-muted">{copy.previewFields}</span>
            <pre
              tabIndex={0}
              data-role="adapt-preview-fields"
              className="whitespace-pre-wrap break-all rounded bg-surface p-2 text-2xs text-ink"
            >
              {JSON.stringify(fields, null, 2)}
            </pre>
            <span className="text-xs text-muted">{copy.previewPage}</span>
            <pre
              tabIndex={0}
              data-role="adapt-preview-page"
              className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-surface p-2 text-2xs text-ink"
            >
              {pageText}
            </pre>
          </>
        )}
        {!page.consistent && origin.by !== 'failed' && <span className="text-xs text-muted">{copy.inconsistent}</span>}
      </section>

      <span className="text-xs text-muted" data-role="adapt-retention">
        {copy.retention}
      </span>

      {failure !== null && <InlineError>{copy.failures[failure]}</InlineError>}
      {failure === null && tooLarge && <InlineError>{copy.tooLarge}</InlineError>}
      {open !== true && !tooLarge && (
        <span className="text-xs text-muted" role="status">
          {open === null ? copy.checking : copy.unavailable}
        </span>
      )}

      <div className="flex flex-col gap-2 tablet:flex-row">
        <Button
          variant="primary"
          className="w-full tablet:w-auto"
          data-role="adapt-submit"
          loading={busy}
          disabled={pack === null || open !== true || tooLarge}
          onClick={() => void submit()}
        >
          {copy.submit}
        </Button>
        <Button
          variant="secondary"
          className="w-full tablet:w-auto"
          data-role="adapt-save"
          disabled={pack === null}
          onClick={() => void save()}
        >
          {copy.save}
        </Button>
        <Button variant="ghost" className="w-full tablet:w-auto" onClick={onClose}>
          {copy.cancel}
        </Button>
      </div>

      {saved && (
        <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center">
          <span className="text-xs text-warning-strong">{copy.publicNote}</span>
          <Button size="sm" variant="secondary" className="w-full tablet:w-auto" onClick={() => void openGithub()}>
            {copy.openGithub}
          </Button>
        </div>
      )}

      <SchoolPickerDialog
        open={picking}
        onOpenChange={setPicking}
        context={presetContext}
        selectedId={school?.id ?? null}
        pinned={school}
        onPick={(picked) => setForm((current) => ({ ...current, school: picked.name }))}
      />
    </div>
  );
}
