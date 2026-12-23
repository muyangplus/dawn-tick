import { useEffect, useRef, useState } from 'react';
import {
  parseExamRows,
  parseExams,
  type EventRow,
  type ExamParseContext,
  type ExamParseResult,
  type SemesterRow,
  type Storage,
  type TimeSlotRow,
} from '@dawn-tick/core';
import { toast } from '../../components/ui/toaster.tsx';
import { featureVisible } from '../../channel.ts';
import { examImportCopy as copy } from '../../copy/exam-import.ts';
import { importImageCopy } from '../../copy/import-image.ts';
import { closeImportWindow, listenImportPayload, openImportWindow, rememberedImportUrl } from '../../import-window.ts';
import { useAction } from '../../lib/action.ts';
import { loadAiClient } from '../../lib/ai.ts';
import { errorMessage } from '../../lib/errors.ts';
import { fail } from '../../lib/fail.ts';
import { imageDataUrl, isImageFile, RECOGNIZE_TIMEOUT_MS } from '../../lib/image-input.ts';
import { readMatrix } from '../../lib/read-matrix.ts';
import { logInfo, logWarn } from '../../log.ts';
import { planExams, recognizeExamsWithAi, writeExams, type ExamPlan } from './model.ts';

export const EXAM_FILE_ACCEPT = '.xlsx,.csv,.txt,.html,.htm';

export interface ExamImportOptions {
  storage: Storage;
  userId: string;
  semester: SemesterRow;
  timeZone: string;
  slots: readonly TimeSlotRow[];
  courses: ReadonlyArray<{ id: string; name: string }>;
  onImported: () => void;
}

/** 导入考试安排：各来源的识别结果都进同一个预览，确认后写入。 */
export function useExamImport(options: ExamImportOptions) {
  const { storage, userId, semester, timeZone, slots, courses, onImported } = options;
  const [text, setText] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [url, setUrl] = useState(() => rememberedImportUrl());
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [plans, setPlans] = useState<ExamPlan[] | null>(null);
  const [picked, setPicked] = useState<boolean[]>([]);
  const { busy, run } = useAction();
  const aiVisible = featureVisible('ai');
  const context: ExamParseContext = {
    semesterStart: semester.start_date,
    totalWeeks: semester.total_weeks,
    slots,
  };
  const nextStep = aiVisible ? copy.recognizeNext : copy.recognizeNextNoAi;

  /** 有结果就进预览；没有时就地说明原因，返回 false。 */
  async function accept(result: ExamParseResult, source: string): Promise<boolean> {
    if (result.exams.length === 0) {
      logWarn('import', '未识别到考试', { source, warnings: result.warnings.length });
      return false;
    }
    const events = await storage.collection<EventRow>('events').getAll();
    const next = planExams(result.exams, events, courses, { semesterId: semester.id, timeZone });
    logInfo('import', '考试安排已识别', { source, exams: next.length, warnings: result.warnings.length });
    setPlans(next);
    setPicked(next.map((plan) => plan.status !== 'same'));
    setWarnings(result.warnings);
    return true;
  }

  async function recognizeText(value: string, source = 'text'): Promise<void> {
    setError(null);
    try {
      const result = parseExams(value, context);
      if (!(await accept(result, source))) {
        setError(fail(copy.recognizeWhat, result.warnings.join(copy.separator), nextStep).text);
      }
    } catch (cause: unknown) {
      logWarn('import', '考试安排识别失败', { source, error: errorMessage(cause) });
      setError(fail(copy.recognizeWhat, errorMessage(cause), nextStep).text);
    }
  }

  /** 从网页复制时剪贴板带着表格原文，比纯文字可靠：认得出就直接进预览。 */
  function pasteHtml(html: string): boolean {
    if (!/<table/i.test(html) || parseExams(html, context).exams.length === 0) return false;
    void recognizeText(html, 'clipboard');
    return true;
  }

  async function selectFile(file: File): Promise<void> {
    setError(null);
    const extension = /\.([a-z]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
    if (!EXAM_FILE_ACCEPT.split(',').includes(`.${extension}`)) {
      setError(fail(copy.recognizeWhat, copy.fileUnsupported(file.name), copy.fileNext).text);
      return;
    }
    const outcome = await run({
      scope: 'import',
      label: copy.readingFile,
      log: '考试安排文件读取失败',
      logLevel: 'warn',
      task: async () => {
        const result =
          extension === 'xlsx' ? parseExamRows(await readMatrix(file), context) : parseExams(await file.text(), context);
        if (!(await accept(result, extension))) throw new Error(result.warnings.join(copy.separator));
      },
    });
    if (outcome.error !== null) setError(fail(copy.recognizeWhat, outcome.error, nextStep).text);
  }

  async function pickImage(file: File): Promise<void> {
    setError(null);
    setImage(null);
    if (!isImageFile(file)) {
      setError(fail(importImageCopy.readWhat, importImageCopy.notImage, importImageCopy.readNext).text);
      return;
    }
    const outcome = await run({
      scope: 'import',
      label: importImageCopy.reading,
      log: '考试安排图片读取失败',
      logLevel: 'warn',
      task: async () => setImage(await imageDataUrl(file)),
    });
    if (outcome.error !== null) setError(fail(importImageCopy.readWhat, outcome.error, importImageCopy.readNext).text);
  }

  async function recognizeAi(source: { text: string } | { image: string }): Promise<void> {
    setError(null);
    const outcome = await run({
      scope: 'import',
      label: copy.aiRunning,
      log: 'AI 识别考试失败',
      logLevel: 'warn',
      cancellable: true,
      ...('image' in source ? { timeoutMs: RECOGNIZE_TIMEOUT_MS } : {}),
      task: async (signal) => {
        const client = await loadAiClient(storage);
        const result = await recognizeExamsWithAi(client, source, context, signal);
        if (signal.aborted) return;
        if (!(await accept(result, 'image' in source ? 'ai-image' : 'ai'))) {
          throw new Error(result.warnings.join(copy.separator) || copy.aiNoResult);
        }
      },
    });
    if (outcome.error !== null) setError(fail(copy.aiWhat, outcome.error, copy.aiNext).text);
  }

  const recognizeRef = useRef(recognizeText);
  recognizeRef.current = recognizeText;
  // 桌面端的教务窗口以事件带回页面；安卓由 openWindow 直接返回
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | null = null;
    void listenImportPayload((payload) => void recognizeRef.current(payload, 'window')).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  const [opening, setOpening] = useState(false);
  async function openWindow(): Promise<void> {
    if (opening) return;
    setError(null);
    setOpening(true);
    try {
      const result = await openImportWindow(url.trim());
      if (!result.ok) setError(fail(copy.windowWhat, result.error ?? '', copy.windowNext).text);
      else if (result.payload === '') setError(copy.windowEmpty);
      else if (result.payload !== undefined) await recognizeText(result.payload, 'window');
    } finally {
      setOpening(false);
    }
  }

  function toggle(index: number, checked: boolean): void {
    setPicked((previous) => previous.map((value, at) => (at === index ? checked : value)));
  }

  function back(): void {
    setPlans(null);
    setWarnings([]);
    setError(null);
  }

  const chosen = (plans ?? []).filter((_, index) => picked[index] === true);

  async function write(): Promise<void> {
    if (chosen.length === 0) return;
    setError(null);
    const outcome = await run({
      scope: 'import',
      label: copy.writing,
      log: '写入考试失败',
      task: async () => {
        const result = await writeExams(storage, chosen, { userId, semesterId: semester.id, timeZone });
        logInfo('import', '考试安排已写入', result);
        toast.success(copy.written(result.created, result.updated));
      },
    });
    if (outcome.error !== null) {
      setError(fail(copy.writeWhat, outcome.error, copy.writeNext).text);
      return;
    }
    if (!outcome.ok) return;
    await closeImportWindow();
    onImported();
  }

  return {
    text,
    setText,
    image,
    url,
    setUrl,
    error,
    warnings,
    plans,
    picked,
    selectedCount: chosen.length,
    busy: busy || opening,
    aiVisible,
    recognizeText,
    pasteHtml,
    selectFile,
    pickImage,
    recognizeAi,
    openWindow,
    toggle,
    back,
    write,
  };
}

export type ExamImportApi = ReturnType<typeof useExamImport>;
