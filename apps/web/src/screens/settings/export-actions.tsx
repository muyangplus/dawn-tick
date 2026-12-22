import { useState } from 'react';
import { activeSemester, loadSemesterSnapshot, type AppSettings, type Storage } from '@dawn-tick/core';
import { loadAppData } from '../../data.ts';
import { errorMessage } from '../../lib/errors.ts';
import { isCorruptDatabase } from '../../db/health.ts';
import { EXPORT_CORRUPT_MESSAGE } from '../../db/corrupt-guard.ts';
import { buildPdfFromPng } from '../../lib/pdf.ts';
import {
  buildTimetableImageModel,
  renderTimetablePng,
  timetableFileName,
  TIMETABLE_IMAGE_SCALE,
} from '../../lib/timetable-image.ts';
import { buildSemesterImageModel, renderSemesterPng } from '../../lib/semester-image.ts';
import { fail } from '../../copy/common.ts';
import { logError } from '../../log.ts';
import { saveBinaryFile } from '../../system-actions.ts';
import { Button } from '../../components/ui/button.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { saveText, toastSaved } from './file-export.ts';
import { exportActiveShare, shareFileName } from '../../lib/share-file.ts';
import { transferCopy as copy } from '../../copy/backup-transfer.ts';

/**
 * 设备页的课表图片 / PDF 导出（分享与呈现）。
 *
 * 周课表取当前视图周（周一开头，列数与隐藏周末沿用视图设置），见 `lib/timetable-image.ts`；
 * 整学期课表取当前学期的全部排课，见 `lib/semester-image.ts`。
 * 保存沿用 `saveBinaryFile`（桌面弹保存框、Android 落盘、浏览器下载），
 * 失败时给「原因 + 下一步」，成功沿用带路径与「打开所在位置」的 toast。
 */

export interface TimetableExportActionsProps {
  storage: Storage;
  settings: AppSettings;
}

const USER_ID = 'u1';

type ExportFormat = 'png' | 'pdf';
/** 导出范围：当前视图周，或整学期一页 */
type ExportScope = 'week' | 'semester';
type ExportKind = `${ExportScope}-${ExportFormat}`;

interface RenderedTimetable {
  png: Uint8Array;
  width: number;
  height: number;
  semesterName: string | null;
}

/** 当前视图周：显式从周一重载，保证整周列齐全（默认窗口可能从今天开始）。 */
async function renderWeek(storage: Storage, settings: AppSettings): Promise<RenderedTimetable | null> {
  const current = await loadAppData(storage, settings);
  if (current.semester === null) return null;
  const start = current.weekStartDate;
  const data =
    current.windowStart === start
      ? current
      : await loadAppData(storage, settings, { windowStart: start });
  const model = buildTimetableImageModel({ data, settings, weekStart: data.windowDates[0] ?? start });
  return {
    png: await renderTimetablePng(model),
    width: model.pixelWidth,
    height: model.pixelHeight,
    semesterName: current.semester.name,
  };
}

async function renderSemester(storage: Storage, settings: AppSettings): Promise<RenderedTimetable | null> {
  const semester = await activeSemester(storage, USER_ID);
  const snapshot = semester === undefined ? undefined : await loadSemesterSnapshot(storage, semester.id);
  if (snapshot === undefined) return null;
  const model = buildSemesterImageModel(snapshot, settings.themePreset);
  return {
    png: await renderSemesterPng(model),
    width: model.pixelWidth,
    height: model.pixelHeight,
    semesterName: model.semesterName,
  };
}

const ACTIONS: readonly { scope: ExportScope; format: ExportFormat; button: string; what: string; done: string }[] = [
  { scope: 'week', format: 'png', button: copy.exportImageButton, what: copy.exportImageWhat, done: copy.imageExported(TIMETABLE_IMAGE_SCALE) },
  { scope: 'week', format: 'pdf', button: copy.exportPdfButton, what: copy.exportPdfWhat, done: copy.pdfExported },
  {
    scope: 'semester',
    format: 'png',
    button: copy.exportSemesterImageButton,
    what: copy.exportSemesterImageWhat,
    done: copy.semesterImageExported,
  },
  {
    scope: 'semester',
    format: 'pdf',
    button: copy.exportSemesterPdfButton,
    what: copy.exportSemesterPdfWhat,
    done: copy.semesterPdfExported,
  },
];

export function TimetableExportActions({ storage, settings }: TimetableExportActionsProps) {
  const [busy, setBusy] = useState<ExportKind | null>(null);

  async function run({ scope, format, what, done }: (typeof ACTIONS)[number]): Promise<void> {
    if (busy !== null) return;
    setBusy(`${scope}-${format}`);
    try {
      const rendered = await (scope === 'week' ? renderWeek : renderSemester)(storage, settings);
      if (rendered === null) {
        toast.info(copy.noSemesterExport);
        return;
      }
      const bytes =
        format === 'png' ? rendered.png : buildPdfFromPng(rendered.png, { width: rendered.width, height: rendered.height });
      const saved = await saveBinaryFile(
        timetableFileName(rendered.semesterName, format, Date.now(), scope),
        bytes,
        format === 'png'
          ? { extension: 'png', filterName: copy.pngFilter }
          : { extension: 'pdf', filterName: copy.pdfFilter },
      );
      if (saved.cancelled) {
        toast.info(copy.saveCancelled);
        return;
      }
      if (!saved.ok) {
        toast.error(fail(what, saved.error, copy.imageSaveNext));
        return;
      }
      toastSaved(done, saved.path);
    } catch (cause: unknown) {
      const message = errorMessage(cause);
      logError('backup', '导出失败', { what, message });
      const corrupt = isCorruptDatabase(cause);
      toast.error(corrupt ? fail(what, EXPORT_CORRUPT_MESSAGE) : fail(what, message, copy.retryNext));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {ACTIONS.map((action) => {
        const kind: ExportKind = `${action.scope}-${action.format}`;
        return (
          <Button
            key={kind}
            size="sm"
            variant="secondary"
            data-role={action.scope === 'week' ? `export-timetable-${action.format}` : `export-semester-${action.format}`}
            loading={busy === kind}
            disabled={busy !== null && busy !== kind}
            onClick={() => void run(action)}
          >
            {action.button}
          </Button>
        );
      })}
    </>
  );
}

/** 只读课表分享文件：当前学期的节次、课程与排课，对方从「导入备份」导入为新学期。 */
export function ShareExportAction({ storage }: { storage: Storage }) {
  const [busy, setBusy] = useState(false);

  async function run(): Promise<void> {
    setBusy(true);
    try {
      const now = Date.now();
      const exported = await exportActiveShare(storage, now);
      if (exported === null) {
        toast.info(copy.noSemesterExport);
        return;
      }
      const result = await saveText(shareFileName(now), exported.text, 'json', copy.shareFileFilter, 'application/json');
      if (result.saved) toastSaved(copy.shareExported(exported.semesterName), result.path);
    } catch (cause: unknown) {
      const message = errorMessage(cause);
      logError('backup', '课表分享文件导出失败', { message });
      toast.error(fail(copy.shareExportWhat, message, copy.retryNext));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button size="sm" variant="secondary" data-role="export-share" loading={busy} onClick={() => void run()}>
      {copy.shareButton}
    </Button>
  );
}
