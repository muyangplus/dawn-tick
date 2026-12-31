import {
  adaptHost,
  extractTimetableFromHtml,
  parsePageDiagnostics,
  stripPageMarkers,
  type PageExtractResult,
  type PageMapping,
  type Storage,
} from '@dawn-tick/core';
import { readPageMapping } from '../../lib/adapt-memory.ts';
import type { ImportOrigin } from './adapt-model.ts';

export interface PageRecognition {
  result: PageExtractResult;
  origin: ImportOrigin;
}

export interface PageRecognitionOptions {
  totalWeeks: number;
  /** 从内嵌窗口打开的登录入口 */
  entryUrl?: string | null;
  /** 这次手动指定的表格；给了就不再看记住的 */
  mapping?: PageMapping;
}

/** 识别粘贴或窗口带回的页面：这个教务地址记住过手动指定的表格时先按它，认不出再自动识别。 */
export async function recognizePage(
  storage: Storage,
  text: string,
  { totalWeeks, entryUrl = null, mapping }: PageRecognitionOptions,
): Promise<PageRecognition> {
  const html = stripPageMarkers(text);
  const pageUrl = parsePageDiagnostics(text)?.url ?? null;
  const originOf = (result: PageExtractResult, used: PageMapping | null): PageRecognition => ({
    result,
    origin: {
      html,
      totalWeeks,
      by: result.schedules.length === 0 ? 'failed' : used === null ? 'auto' : 'mapping',
      mapping: used,
      schedules: result.schedules,
      pageUrl,
      entryUrl,
    },
  });

  if (mapping !== undefined) return originOf(extractTimetableFromHtml(html, { totalWeeks, mapping }), mapping);
  const remembered = await readPageMapping(storage, adaptHost(pageUrl) ?? adaptHost(entryUrl));
  if (remembered !== null) {
    const result = extractTimetableFromHtml(html, { totalWeeks, mapping: remembered });
    if (result.schedules.length > 0) return originOf(result, remembered);
  }
  return originOf(extractTimetableFromHtml(html, { totalWeeks }), null);
}
