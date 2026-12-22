import { shareTargetCopy as copy } from '../copy/share-target.ts';
import { logInfo, logWarn } from '../log.ts';
import { isEncryptedBackup } from './backup-crypto.ts';
import { errorMessage } from './errors.ts';
import { PLUGIN_NAMES, loadPlugin, type ShareTargetPlugin } from './plugins.ts';

/**
 * 从其他应用分享到晓刻（安卓）：原生侧交来一个文件或一段文字，这里判断送到哪个入口。
 * 只做判断，不写库；各入口自己有预览或确认。
 */
export type IncomingShare = { type: 'text'; text: string } | { type: 'file'; file: File };

export type ShareRoute =
  /** 网页课表原文：导入流程的粘贴框 */
  | { to: 'schedule-text'; text: string }
  /** 课表文件：导入流程，直接进预览 */
  | { to: 'schedule-file'; file: File }
  /** 课表截图：导入流程的截图识别，由用户确认后发送 */
  | { to: 'schedule-image'; file: File }
  /** 晓刻的备份或课表分享文件 */
  | { to: 'backup'; file: File }
  /** 其余文字：新建日程 */
  | { to: 'event'; text: string }
  | { to: 'unsupported'; reason: string };

/** 文件名没有可用扩展名时按类型补上：不少应用只给内容编号。 */
const EXTENSION_BY_MIME: Readonly<Record<string, string>> = {
  'text/calendar': 'ics',
  'application/ics': 'ics',
  'text/csv': 'csv',
  'text/comma-separated-values': 'csv',
  'application/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/json': 'json',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'text/plain': 'txt',
  'text/html': 'html',
};

const KNOWN_EXTENSIONS = new Set(['ics', 'csv', 'xlsx', 'json', 'zip', 'txt', 'html', 'htm']);
const IMAGE_EXTENSION = /\.(png|jpe?g|webp|bmp|gif|heic|heif)$/i;

function extensionOf(name: string): string {
  return /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
}

function withExtension(file: File): File {
  if (KNOWN_EXTENSIONS.has(extensionOf(file.name))) return file;
  const extension = EXTENSION_BY_MIME[file.type.split(';')[0]?.trim().toLowerCase() ?? ''];
  return extension === undefined ? file : new File([file], `${file.name || 'share'}.${extension}`, { type: file.type });
}

function isDawnTickJson(text: string): boolean {
  if (!text.startsWith('{')) return false;
  try {
    const format = (JSON.parse(text) as { format?: unknown }).format;
    return typeof format === 'string' && format.startsWith('dawn-tick');
  } catch {
    return false;
  }
}

/** Base64 备份：整段是 Base64，解开后是晓刻的 JSON。 */
function isBase64Backup(text: string): boolean {
  if (text.length < 32 || !/^[A-Za-z0-9+/\s]+=*$/.test(text)) return false;
  try {
    const bytes = Uint8Array.from(atob(text.replace(/\s+/g, '')), (char) => char.charCodeAt(0));
    return isDawnTickJson(new TextDecoder().decode(bytes).trim());
  } catch {
    return false;
  }
}

/** 能从内容认出来的文字；认不出返回 null。 */
function routeKnownText(raw: string): ShareRoute | null {
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (/^BEGIN:VCALENDAR/i.test(text)) return { to: 'schedule-file', file: new File([text], 'share.ics') };
  if (isDawnTickJson(text) || isEncryptedBackup(text) || isBase64Backup(text)) return { to: 'backup', file: new File([text], 'share.json') };
  if (/<<<DAWNTICK>>>|<table[\s>]/i.test(text)) return { to: 'schedule-text', text };
  return null;
}

export async function routeShare(share: IncomingShare, options: { ai: boolean }): Promise<ShareRoute> {
  if (share.type === 'text') return routeKnownText(share.text) ?? { to: 'event', text: share.text.trim() };

  const file = withExtension(share.file);
  switch (extensionOf(file.name)) {
    case 'ics':
    case 'csv':
    case 'xlsx':
      return { to: 'schedule-file', file };
    case 'json':
    case 'zip':
      return { to: 'backup', file };
    case 'txt':
      return routeKnownText(await file.text()) ?? { to: 'schedule-file', file };
    case 'html':
    case 'htm':
      return { to: 'schedule-text', text: await file.text() };
  }
  if (file.type.startsWith('image/') || IMAGE_EXTENSION.test(file.name)) {
    return options.ai ? { to: 'schedule-image', file } : { to: 'unsupported', reason: copy.imageNeedsAi };
  }
  return { to: 'unsupported', reason: copy.unsupported(file.name || copy.unnamed) };
}

/** 原生返回值归一；没有待处理的分享或字段不全返回 null。 */
export function incomingShareOf(raw: Awaited<ReturnType<ShareTargetPlugin['take']>>): IncomingShare | null {
  if (raw.type === 'text' && typeof raw.text === 'string' && raw.text.trim() !== '') return { type: 'text', text: raw.text };
  if (raw.type !== 'file' || typeof raw.data !== 'string') return null;
  const bytes = Uint8Array.from(atob(raw.data), (char) => char.charCodeAt(0));
  return { type: 'file', file: new File([bytes], raw.name ?? '', { type: raw.mimeType ?? '' }) };
}

/**
 * 开始接收分享，返回停止函数。
 *
 * 界面能处理之后再调用：原生侧会把冷启动时的分享留到第一次取走。
 */
export function connectShareTarget(
  handlers: { onShare: (share: IncomingShare) => void; onError: (reason: string) => void },
  load: () => Promise<ShareTargetPlugin | null> = () => loadPlugin<ShareTargetPlugin>(PLUGIN_NAMES.shareTarget),
): () => void {
  let stopped = false;
  let listener: { remove: () => Promise<void> } | null = null;

  const drain = async (plugin: ShareTargetPlugin): Promise<void> => {
    // 停止后不再取：留给下一个监听者
    if (stopped) return;
    try {
      const share = incomingShareOf(await plugin.take());
      if (share === null || stopped) return;
      logInfo('import', '收到其他应用的分享', { type: share.type, size: share.type === 'file' ? share.file.size : share.text.length });
      handlers.onShare(share);
    } catch (cause: unknown) {
      logWarn('import', '分享内容读取失败', { message: errorMessage(cause) });
      if (!stopped) handlers.onError(errorMessage(cause));
    }
  };

  void (async () => {
    const plugin = await load();
    if (plugin === null || stopped) return;
    const handle = await plugin.addListener('shareReceived', () => void drain(plugin));
    if (stopped) {
      await handle.remove();
      return;
    }
    listener = handle;
    await drain(plugin);
  })().catch((cause: unknown) => logWarn('import', '分享入口连接失败', { message: errorMessage(cause) }));

  return () => {
    stopped = true;
    void listener?.remove().catch((cause: unknown) => logWarn('import', '分享入口断开失败', { message: errorMessage(cause) }));
    listener = null;
  };
}
