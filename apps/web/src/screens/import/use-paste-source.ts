import { useRef, useState, type RefObject } from 'react';
import {
  PAGE_BOOKMARKLET,
  adaptHost,
  countPastedFrames,
  icsToSchedules,
  inspectPage,
  listTimeSlots,
  loadSemester,
  parseIcs,
  parsePageDiagnostics,
  parseTimetableMatrix,
  stripPageMarkers,
  type ImportedSchedule,
  type PageExtractResult,
  type PageInspection,
  type Storage,
} from '@dawn-tick/core';
import { toast } from '../../components/ui/toaster.tsx';
import { CHANNEL, CHANNEL_LABEL, appVersion } from '../../channel.ts';
import { dayStampUtc } from '../../lib/dates.ts';
import {
  IMPORT_SOURCE_LABEL,
  buildImportDiagnostics,
  importDiagnosticsLogDetail,
  renderImportDiagnosticsText,
  type ImportDiagnosticsMeta,
  type ImportDiagnosticsSummary,
  type ImportFieldMapping,
} from '../../lib/import-diagnostics.ts';
import { formatLogTimestamp, logDebug, logEntries, logInfo, logWarn } from '../../log.ts';
import { useAction } from '../../lib/action.ts';
import { saveText, toastSaved } from '../settings/file-export.ts';
import { fileKind, unsupportedFileReason, type ImportFailure } from './import-flow-model.ts';
import { importPasteCopy } from '../../copy/import-paste.ts';
import { aiCopy } from '../../copy/settings-ai.ts';
import { featureVisible } from '../../channel.ts';
import { loadAiClient } from '../../lib/ai.ts';
import { readMatrix } from '../../lib/read-matrix.ts';
import { errorMessage } from '../../lib/errors.ts';
import { recognizeWithAi } from './ai-recognize.ts';
import { readPageMapping, writePageMapping } from '../../lib/adapt-memory.ts';
import type { ImportOrigin } from './adapt-model.ts';
import { recognizePage } from './recognize-page.ts';
import { importMappingCopy } from '../../copy/import-mapping.ts';

export interface PasteSourceOptions {
  storage: Storage;
  semesterId: string;
  onAccepted: (next: ImportedSchedule[], warnings: string[], origin?: ImportOrigin) => void;
}

/** 渠道 ① 的取材状态：网页文本、表格/日历文件，以及失败时就近展开的手动映射。 */
export interface PasteSourceApi {
  text: string;
  setText: (value: string) => void;
  busy: boolean;
  bookmarkCopied: boolean;
  pageFailure: ImportFailure | null;
  mappingFailure: ImportFailure | null;
  fileFailure: ImportFailure | null;
  clipboardFailure: ImportFailure | null;
  /** 「用 AI 识别」失败的原因 */
  aiFailure: ImportFailure | null;
  /** 是否显示「用 AI 识别」：只在开放 AI 的渠道 */
  aiVisible: boolean;
  inspection: PageInspection | null;
  /** 最近一次识别尝试的诊断摘要；改过粘贴内容后清空，等下次识别重新生成 */
  diagnostics: ImportDiagnosticsSummary | null;
  /** 最近一次没识别出来的页面，用来帮忙适配 */
  failedOrigin: ImportOrigin | null;
  mappingOpen: boolean;
  /** 这个教务地址记住过手动指定的表格 */
  mappingRemembered: boolean;
  mapHeaderRow: number;
  mapDayStart: number;
  mapDayCount: number;
  mapPeriodColumn: number;
  fileInput: RefObject<HTMLInputElement | null>;
  runPage: () => Promise<void>;
  runAi: () => Promise<void>;
  copyBookmarklet: () => Promise<void>;
  copyDiagnostics: () => Promise<void>;
  exportDiagnostics: () => Promise<void>;
  openMapping: () => Promise<void>;
  closeMapping: () => void;
  forgetMapping: () => Promise<void>;
  readTables: () => void;
  applyMapping: () => Promise<void>;
  setMapHeaderRow: (value: number) => void;
  setMapDayStart: (value: number) => void;
  setMapDayCount: (value: number) => void;
  setMapPeriodColumn: (value: number) => void;
  selectFile: (file: File) => Promise<void>;
}

export function usePasteSource({ storage, semesterId, onAccepted }: PasteSourceOptions): PasteSourceApi {
  const [text, setTextState] = useState('');
  const [bookmarkCopied, setBookmarkCopied] = useState(false);
  const [pageFailure, setPageFailure] = useState<ImportFailure | null>(null);
  const [mappingFailure, setMappingFailure] = useState<ImportFailure | null>(null);
  const [fileFailure, setFileFailure] = useState<ImportFailure | null>(null);
  const [clipboardFailure, setClipboardFailure] = useState<ImportFailure | null>(null);
  const [aiFailure, setAiFailure] = useState<ImportFailure | null>(null);
  const [inspection, setInspection] = useState<PageInspection | null>(null);
  const [diagnostics, setDiagnostics] = useState<ImportDiagnosticsSummary | null>(null);
  const [mappingOpen, setMappingOpen] = useState(false);
  const [mappingRemembered, setMappingRemembered] = useState(false);
  const [failedOrigin, setFailedOrigin] = useState<ImportOrigin | null>(null);
  const [mapHeaderRow, setMapHeaderRow] = useState(0);
  const [mapDayStart, setMapDayStart] = useState(1);
  const [mapDayCount, setMapDayCount] = useState(7);
  const [mapPeriodColumn, setMapPeriodColumn] = useState(0);
  const { busy, run } = useAction();
  const fileInput = useRef<HTMLInputElement>(null);

  /** 改内容就作废旧诊断：面板只描述「最近一次识别过的页面」，避免展示过期结论。 */
  function setText(value: string): void {
    setTextState(value);
    setDiagnostics(null);
    setFailedOrigin(null);
  }

  function resetFailures(): void {
    setPageFailure(null);
    setMappingFailure(null);
    setFileFailure(null);
    setClipboardFailure(null);
    setAiFailure(null);
  }

  function diagnosticsMeta(): ImportDiagnosticsMeta {
    return {
      version: appVersion(),
      channel: CHANNEL_LABEL[CHANNEL],
      source: IMPORT_SOURCE_LABEL,
      generatedAt: Date.now(),
    };
  }

  /**
   * 记录一次识别尝试的诊断：摘要给面板，结构化字段进日志。
   * 日志只带脱敏后的计数、地址与标题，不带粘贴正文。
   */
  function recordDiagnostics(
    result: PageExtractResult,
    pageInspection: PageInspection,
    mapping?: ImportFieldMapping,
  ): void {
    const summary = buildImportDiagnostics({
      text,
      diagnostics: parsePageDiagnostics(text),
      inspection: pageInspection,
      result: { shape: result.shape, schedules: result.schedules.length },
      ...(mapping === undefined ? {} : { mapping }),
    });
    setDiagnostics(summary);
    // 标题与样例行可能带姓名、学号：只留在用户主动复制的诊断文本里，不进日志
    const { title: _title, samples: _samples, pageDiagnostics, ...detail } = importDiagnosticsLogDetail(
      summary,
      diagnosticsMeta(),
    );
    const page = pageDiagnostics as Record<string, unknown> | null;
    logDebug('import', '识别诊断', {
      ...detail,
      pageDiagnostics: page === null ? null : { ...page, title: undefined },
    });
  }

  /** 复制诊断信息：文本已由纯函数脱敏，失败时提示改用导出。 */
  async function copyDiagnostics(): Promise<void> {
    if (diagnostics === null) return;
    try {
      await navigator.clipboard.writeText(renderImportDiagnosticsText(diagnostics, diagnosticsMeta()));
      toast.success(importPasteCopy.diagnosticsCopied);
    } catch {
      toast.error(importPasteCopy.clipboardDenied);
    }
  }

  /** 导出诊断日志：诊断文本 + 最近相关日志行，命名与日志导出同一口径。 */
  async function exportDiagnostics(): Promise<void> {
    if (diagnostics === null) return;
    const logLines = logEntries()
      .filter(
        (entry) =>
          entry.scope === 'import' || entry.scope === 'page-import' || entry.scope === 'import-window',
      )
      .slice(-40)
      .map(
        (entry) =>
          `${formatLogTimestamp(entry.at)} [${entry.level}] ${entry.scope}: ${entry.message}` +
          (entry.detail === undefined ? '' : ` ${JSON.stringify(entry.detail)}`),
      );
    const name = `DawnTick-import-diag-${dayStampUtc(Date.now())}.txt`;
    const result = await saveText(
      name,
      renderImportDiagnosticsText(diagnostics, diagnosticsMeta(), { logLines }),
      'txt',
      importPasteCopy.diagnosticsSaveTitle,
    );
    if (!result.saved) return;
    toastSaved(importPasteCopy.diagnosticsExported, result.path);
  }

  async function semesterWeeks(): Promise<number> {
    const semester = await loadSemester(storage, semesterId);
    if (semester === undefined) throw new Error(importPasteCopy.noSemester);
    return semester.total_weeks;
  }

  /** 当前学期的周数；读不到时在对应渠道就地提示并返回 null。 */
  async function readTotalWeeks(source: 'page' | 'mapping'): Promise<number | null> {
    try {
      return await semesterWeeks();
    } catch (cause: unknown) {
      const failure: ImportFailure = { source, reason: errorMessage(cause) };
      if (source === 'page') setPageFailure(failure);
      else setMappingFailure(failure);
      logWarn('import', '学期读取失败', { error: failure.reason });
      return null;
    }
  }

  /** 通用网页导入：识别粘贴进来的课表页面，不绑定具体学校。 */
  async function runPage(): Promise<void> {
    resetFailures();
    const totalWeeks = await readTotalWeeks('page');
    if (totalWeeks === null) return;
    const { result, origin } = await recognizePage(storage, text, { totalWeeks });
    const html = origin.html;
    setFailedOrigin(origin.by === 'failed' ? origin : null);
    // 诊断在失败分支之前记录：成功但结果可疑时也能查看表格数与字段映射
    recordDiagnostics(result, inspectPage(html, { limit: 1 }));
    if (result.schedules.length === 0) {
      setPageFailure({
        source: 'page',
        reason: result.warnings.join(importPasteCopy.warningSeparator) || importPasteCopy.noSchedules,
      });
      logWarn('import', '未识别到课表', {
        shape: result.shape,
        tables: result.tables,
        frames: countPastedFrames(text),
      });
      return;
    }
    logInfo('import', '课表页面已识别', {
      shape: result.shape,
      tables: result.tables,
      frames: countPastedFrames(text),
      schedules: result.schedules.length,
    });
    onAccepted(result.schedules, result.warnings, origin);
  }

  /** 用 AI 识别：结果进同一个预览，确认后才写入；发出去的只有粘贴内容与学期周数、节次。 */
  async function runAi(): Promise<void> {
    resetFailures();
    const outcome = await run({
      scope: 'import',
      label: aiCopy.importRunning,
      fail: false,
      cancellable: true,
      task: async (signal) => {
        try {
          const client = await loadAiClient(storage);
          const result = await recognizeWithAi(client, storage, semesterId, text, signal);
          if (signal.aborted) return;
          if (result.schedules.length === 0) {
            setAiFailure({
              source: 'ai',
              reason: result.warnings.join(importPasteCopy.warningSeparator) || aiCopy.importNoResult,
            });
            logWarn('import', 'AI 未识别出课程', { warnings: result.warnings.length });
            return;
          }
          logInfo('import', 'AI 已识别课表', { schedules: result.schedules.length, warnings: result.warnings.length });
          onAccepted(result.schedules, result.warnings, {
            html: stripPageMarkers(text),
            totalWeeks: await semesterWeeks(),
            by: 'ai',
            mapping: null,
            schedules: result.schedules,
            pageUrl: parsePageDiagnostics(text)?.url ?? null,
            entryUrl: null,
          });
        } catch (cause: unknown) {
          if (signal.aborted) return;
          logWarn('import', 'AI 识别失败', { error: errorMessage(cause) });
          setAiFailure({ source: 'ai', reason: errorMessage(cause) });
        }
      },
    });
    // task 内部的失败已就地提示；走到这里的只剩超时
    if (outcome.error !== null) setAiFailure({ source: 'ai', reason: outcome.error });
  }

  async function copyBookmarklet(): Promise<void> {
    try {
      await navigator.clipboard.writeText(PAGE_BOOKMARKLET);
      setBookmarkCopied(true);
      toast.success(importPasteCopy.bookmarkCopied);
    } catch {
      setClipboardFailure({ source: 'clipboard', reason: importPasteCopy.bookmarkClipboardDenied });
    }
  }

  /** 识别失败或主动校正时打开抽屉：先读出页面里的表格，再让用户指定行列。 */
  async function openMapping(): Promise<void> {
    setInspection(inspectPage(stripPageMarkers(text)));
    setMappingOpen(true);
    const remembered = await readPageMapping(storage, pageHost());
    setMappingRemembered(remembered !== null);
    if (remembered === null) return;
    setMapHeaderRow(remembered.headerRow);
    setMapDayStart(remembered.dayStartColumn);
    setMapDayCount(remembered.dayCount);
    setMapPeriodColumn(remembered.periodColumn ?? -1);
  }

  function pageHost(): string | null {
    return adaptHost(parsePageDiagnostics(text)?.url);
  }

  /** 清除记住的表格，下次按自动识别。 */
  async function forgetMapping(): Promise<void> {
    const host = pageHost();
    if (host === null) return;
    try {
      await writePageMapping(storage, host, null);
      setMappingRemembered(false);
      toast.success(importMappingCopy.forgotten);
    } catch {
      toast.error(importMappingCopy.forgetFail);
    }
  }

  function closeMapping(): void {
    setMappingOpen(false);
  }

  function readTables(): void {
    setInspection(inspectPage(stripPageMarkers(text)));
  }

  /** 手动映射：识别不准时由用户指定表头行、星期列与节次列。 */
  async function applyMapping(): Promise<void> {
    setMappingFailure(null);
    const totalWeeks = await readTotalWeeks('mapping');
    if (totalWeeks === null) return;
    const mapping = {
      headerRow: mapHeaderRow,
      dayStartColumn: mapDayStart,
      dayCount: mapDayCount,
      periodColumn: mapPeriodColumn < 0 ? null : mapPeriodColumn,
    };
    const { result, origin } = await recognizePage(storage, text, { totalWeeks, mapping });
    recordDiagnostics(result, inspectPage(origin.html, { limit: 1 }), { ...mapping, dayLabels: [] });
    setFailedOrigin(origin.by === 'failed' ? origin : null);
    if (result.schedules.length === 0) {
      setMappingFailure({
        source: 'mapping',
        reason: result.warnings.join(importPasteCopy.warningSeparator) || importPasteCopy.noSchedules,
      });
      return;
    }
    logInfo('import', '已按手动映射解析', {
      headerRow: mapHeaderRow,
      dayStart: mapDayStart,
      dayCount: mapDayCount,
      schedules: result.schedules.length,
    });
    setMappingOpen(false);
    onAccepted(result.schedules, result.warnings, origin);
  }

  async function selectFile(file: File): Promise<void> {
    resetFailures();
    const kind = fileKind(file.name);
    if (kind === 'unknown') {
      setFileFailure({ source: 'file', reason: unsupportedFileReason(file.name) });
      return;
    }
    const result = await run({
      scope: 'import',
      label: importPasteCopy.readingFile,
      log: '课表文件读取失败',
      cancellable: true,
      task: async (signal) => {
        const semester = await loadSemester(storage, semesterId);
        if (semester === undefined) throw new Error(importPasteCopy.noSemester);
        if (kind === 'ics') {
          const calendar = parseIcs(await file.text(), { defaultTimeZone: semester.time_zone });
          const timeSlots = await listTimeSlots(storage, semesterId);
          if (signal.aborted) return;
          const converted = icsToSchedules(
            calendar,
            {
              id: semester.id,
              start_date: semester.start_date,
              total_weeks: semester.total_weeks,
              time_zone: semester.time_zone,
            },
            timeSlots.map((slot) => ({
              period_no: slot.period_no,
              start_time: slot.start_time,
              end_time: slot.end_time,
            })),
          );
          onAccepted(converted.schedules, converted.warnings);
          return;
        }
        const parsed = parseTimetableMatrix(await readMatrix(file), semester.total_weeks);
        if (signal.aborted) return;
        onAccepted(
          parsed.slots.map((slot) => ({
            courseName: slot.name,
            dayOfWeek: slot.dayOfWeek,
            periodStart: slot.periodStart,
            periodEnd: slot.periodEnd,
            weeks: slot.weeks ?? Array.from({ length: semester.total_weeks }, (_, index) => index + 1),
            room: slot.room,
            teacher: slot.teacher,
          })),
          parsed.warnings,
        );
      },
    });
    if (!result.ok && result.error !== null) {
      // 解析器的内部报错只进日志；界面给用户能理解的原因与下一步
      setFileFailure({ source: 'file', reason: importPasteCopy.fileNotRecognized });
    }
  }

  return {
    text,
    setText,
    busy,
    bookmarkCopied,
    pageFailure,
    mappingFailure,
    fileFailure,
    clipboardFailure,
    aiFailure,
    aiVisible: featureVisible('ai'),
    inspection,
    diagnostics,
    failedOrigin,
    mappingOpen,
    mappingRemembered,
    mapHeaderRow,
    mapDayStart,
    mapDayCount,
    mapPeriodColumn,
    fileInput,
    runPage,
    runAi,
    copyBookmarklet,
    copyDiagnostics,
    exportDiagnostics,
    openMapping,
    closeMapping,
    forgetMapping,
    readTables,
    applyMapping,
    setMapHeaderRow,
    setMapDayStart,
    setMapDayCount,
    setMapPeriodColumn,
    selectFile,
  };
}
