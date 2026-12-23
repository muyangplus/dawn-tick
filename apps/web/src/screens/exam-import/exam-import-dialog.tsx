import { useRef } from 'react';
import { Upload } from 'lucide-react';
import { HelpLink } from '../../components/help-link.tsx';
import { ImagePicker } from '../../components/image-picker.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Checkbox } from '../../components/ui/controls.tsx';
import { Dialog, DialogContent, DialogFooter } from '../../components/ui/dialog.tsx';
import { InlineError } from '../../components/ui/inline-error.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { examImportCopy as copy } from '../../copy/exam-import.ts';
import { importImageCopy } from '../../copy/import-image.ts';
import { canOpenImportWindow } from '../../import-window.ts';
import { useBackHandler } from '../../lib/use-back.ts';
import type { ExamPlan } from './model.ts';
import { EXAM_FILE_ACCEPT, useExamImport, type ExamImportApi, type ExamImportOptions } from './use-exam-import.ts';

export interface ExamImportDialogProps extends ExamImportOptions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** 导入考试安排：取内容 → 预览勾选 → 写入。 */
export function ExamImportDialog({ open, onOpenChange, ...options }: ExamImportDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={copy.title} description={copy.description} data-role="exam-import-dialog">
        <ExamImportBody
          {...options}
          onImported={() => {
            onOpenChange(false);
            options.onImported();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ExamImportBody(options: ExamImportOptions) {
  const api = useExamImport(options);
  useBackHandler(api.plans !== null, api.back);
  return (
    <>
      {api.plans === null ? <SourcePane api={api} /> : <PreviewPane api={api} plans={api.plans} />}
      {api.error !== null && (
        <div role="alert" data-role="exam-import-error">
          <InlineError>{api.error}</InlineError>
        </div>
      )}
      {api.plans !== null && (
        <DialogFooter>
          <Button variant="ghost" onClick={api.back}>
            {copy.back}
          </Button>
          <Button
            variant="primary"
            data-role="exam-import-write"
            loading={api.busy}
            disabled={api.selectedCount === 0}
            onClick={() => void api.write()}
          >
            {copy.confirm(api.selectedCount)}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}

function SourcePane({ api }: { api: ExamImportApi }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const empty = api.text.trim().length === 0;
  return (
    <div className="flex flex-col gap-3" data-role="exam-import-source">
      <HelpLink entryId="import-exams" />
      {canOpenImportWindow() && (
        <div className="flex flex-col gap-2" data-role="exam-import-window">
          <Field label={copy.windowLabel} hint={copy.windowHint}>
            <Input
              value={api.url}
              placeholder={copy.windowPlaceholder}
              aria-label={copy.windowLabel}
              onChange={(event) => api.setUrl(event.target.value)}
            />
          </Field>
          <Button
            variant="secondary"
            className="w-full tablet:w-auto tablet:self-start"
            disabled={api.busy || api.url.trim().length === 0}
            onClick={() => void api.openWindow()}
          >
            {copy.windowOpen}
          </Button>
        </div>
      )}

      <Field label={copy.pasteLabel} hint={copy.pasteHint}>
        <textarea
          value={api.text}
          aria-label={copy.pasteLabel}
          data-role="exam-import-text"
          placeholder={copy.pastePlaceholder}
          onChange={(event) => api.setText(event.target.value)}
          onPaste={(event) => {
            if (api.pasteHtml(event.clipboardData.getData('text/html'))) event.preventDefault();
          }}
          className="min-h-24 w-full resize-y rounded-md border border-line bg-surface p-2 text-sm text-ink"
        />
      </Field>
      <div className="flex flex-col gap-2 tablet:flex-row tablet:flex-wrap tablet:items-center">
        <Button
          variant="primary"
          className="w-full tablet:w-auto"
          data-role="exam-import-recognize"
          disabled={api.busy || empty}
          onClick={() => void api.recognizeText(api.text)}
        >
          {copy.recognize}
        </Button>
        {api.aiVisible && (
          <Button
            variant="secondary"
            className="w-full tablet:w-auto"
            data-role="exam-import-ai"
            disabled={api.busy || empty}
            onClick={() => void api.recognizeAi({ text: api.text })}
          >
            {copy.aiRecognize}
          </Button>
        )}
      </div>

      <input
        ref={fileInput}
        type="file"
        accept={EXAM_FILE_ACCEPT}
        hidden
        aria-label={copy.fileAria}
        data-role="exam-import-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) void api.selectFile(file);
          event.target.value = '';
        }}
      />
      <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center">
        <Button
          variant="secondary"
          className="w-full tablet:w-auto"
          disabled={api.busy}
          onClick={() => fileInput.current?.click()}
        >
          <Upload className="size-4" aria-hidden />
          {copy.pickFile}
        </Button>
        <span className="text-xs text-muted">{copy.fileFormats}</span>
      </div>

      {api.aiVisible && (
        <>
          <ImagePicker
            image={api.image}
            busy={api.busy}
            role="exam-import-image"
            fileAria={copy.imageAria}
            previewAlt={copy.imageAlt}
            onPick={(file) => void api.pickImage(file)}
            action={
              <Button
                variant="primary"
                className="w-full tablet:w-auto"
                data-role="exam-import-image-recognize"
                disabled={api.busy}
                onClick={() => {
                  if (api.image !== null) void api.recognizeAi({ image: api.image });
                }}
              >
                {importImageCopy.recognize}
              </Button>
            }
          />
          <p className="text-xs text-muted">{importImageCopy.privacy}</p>
        </>
      )}
    </div>
  );
}

function PreviewPane({ api, plans }: { api: ExamImportApi; plans: readonly ExamPlan[] }) {
  return (
    <section aria-label={copy.previewAria} data-role="exam-import-preview" className="flex flex-col gap-2">
      <span className="text-sm font-medium text-ink">{copy.summary(plans.length, api.selectedCount)}</span>
      <ul className="flex flex-col gap-1">
        {plans.map(({ exam, course, status }, index) => (
          <li key={index} data-role="exam-import-row" data-status={status}>
            <label className="flex min-h-tap items-center gap-3 rounded-md px-2 py-1 text-sm text-ink">
              <Checkbox
                checked={api.picked[index] === true}
                disabled={status === 'same'}
                onCheckedChange={(checked) => api.toggle(index, checked === true)}
              />
              <span className="flex min-w-0 flex-1 flex-col break-words">
                <span>
                  {exam.courseName} <span className="text-xs text-muted">{copy.status[status]}</span>
                </span>
                <span className="tabular text-xs text-muted">
                  {[
                    exam.date,
                    exam.startTime === null
                      ? copy.noTime
                      : exam.endTime === null
                        ? exam.startTime
                        : `${exam.startTime}–${exam.endTime}`,
                    exam.location ?? copy.noRoom,
                    ...(exam.seatNo === null ? [] : [copy.seat(exam.seatNo)]),
                  ].join(' · ')}
                </span>
                {course !== null && course.name !== exam.courseName && (
                  <span className="text-xs text-muted">{copy.linked(course.name)}</span>
                )}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {api.warnings.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs text-muted" data-role="exam-import-warnings">
          {api.warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
