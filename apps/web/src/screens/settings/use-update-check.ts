import { useEffect, useRef, useState } from 'react';
import type { AppSettings } from '@dawn-tick/core';
import { CHANNEL, CHANNEL_LABEL, appVersion } from '../../channel.ts';
import { logInfo, logWarn } from '../../log.ts';
import { updateSettingsCopy } from '../../copy/update-settings.ts';
import { updateTaskCopy } from '../../copy/update-task.ts';
import { useAction } from '../../lib/action.ts';
import { DOWNLOAD_SOURCE_LABEL, sourceForFeed } from '../../lib/download-source.ts';
import {
  describeSourceLine,
  manualResolution,
  resolveDownloadSource,
  type DownloadSourceResolution,
} from '../../lib/download-selection.ts';
import { probeAllSources } from '../../lib/download-probe.ts';
import { fetchWithSignal } from '../../lib/abortable-fetch.ts';
import { updateFetch } from '../../lib/update-fetch.ts';
import { isIgnoredVersion } from '../../lib/update-preferences.ts';
import { checkForUpdate, releaseChannelOf, resolveFeed, resolveReceiveBeta, verifyHint } from '../../update.ts';
import { currentIgnoredVersion, requestUpdatePrompt } from '../../components/update-prompt.ts';
import { toast } from '../../components/ui/toaster.tsx';
import type { StatusMessage } from '../../components/ui/status-line.tsx';
import { said } from './format.ts';

export interface UpdateCheckApi {
  busy: boolean;
  /** 上一次检查的结果：留在卡片里可回看，动作结果另走 toast */
  result: StatusMessage | null;
  /** 最近一次检查看到的正式版：设备页据此判断要不要给「回滚到正式版」 */
  latestStable: string | null;
  run: () => Promise<void>;
  /** 下载源解析结果：null 表示还没解析（界面显示「正在探测」） */
  downloadSource: DownloadSourceResolution | null;
  /** 正在探测下载源 */
  sourceBusy: boolean;
  /** 下载源状态行：`自动：官网（120ms） · GitHub（480ms）` / `手动：GitHub` */
  sourceLine: string;
  /** 打开「更新」分组时调用：自动模式下探测一次（命中会话缓存则直接复用） */
  ensureSource: () => Promise<void>;
  /** 「重新检测」：强制重新探测两个源（手动模式只补探测结果，不改变选择） */
  refreshSource: () => Promise<void>;
}

/**
 * 版本检查：设备页的「更新」卡持有同一份进行中状态与结果，
 * 因此状态由调用方持有、卡片只消费，避免两处各发一次请求。
 *
 * 下载源：自动模式在打开更新分组时探测一次（会话缓存 10 分钟），手动模式不探测；
 * 「重新检测」强制刷新；检查更新与下载都使用解析出的实际源，并在结果里标明。
 */
export function useUpdateCheck(settings: AppSettings): UpdateCheckApi {
  const action = useAction();
  const [result, setResult] = useState<StatusMessage | null>(null);
  const [latestStable, setLatestStable] = useState<string | null>(null);
  const [downloadSource, setDownloadSource] = useState<DownloadSourceResolution | null>(null);
  const [sourceBusy, setSourceBusy] = useState(false);
  const preference = settings.downloadSource;
  const mirror = settings.githubMirror;

  /** 当前解析结果对应的镜像地址 */
  const resolvedMirror = useRef(mirror);

  // 切换设置项后旧结果不再成立：等「更新」分组重新探测
  useEffect(() => {
    setDownloadSource((current) =>
      current?.preference === preference && resolvedMirror.current === mirror ? current : null,
    );
  }, [preference, mirror]);

  async function resolveNow(fresh: boolean): Promise<DownloadSourceResolution | null> {
    // 探测与取源都走原生 HTTP：桌面 Tauri，Android 由 CapacitorHttp 接管
    const doFetch = updateFetch();
    if (typeof doFetch !== 'function') return null;
    const feed = resolveFeed(CHANNEL, resolveReceiveBeta(settings.receiveBeta, CHANNEL));
    setSourceBusy(true);
    try {
      const next =
        preference === 'auto'
          ? await resolveDownloadSource('auto', doFetch, { fresh, feed, mirror })
          : fresh
            ? manualResolution(sourceForFeed(preference, feed), await probeAllSources(doFetch, { feed, mirror }), preference)
            : await resolveDownloadSource(preference, doFetch, { feed, mirror });
      resolvedMirror.current = mirror;
      setDownloadSource(next);
      return next;
    } catch {
      return null;
    } finally {
      setSourceBusy(false);
    }
  }

  /** 打开更新分组：已有同一偏好的解析结果就不再探测。 */
  async function ensureSource(): Promise<void> {
    if (downloadSource !== null && downloadSource.preference === preference && resolvedMirror.current === mirror) return;
    await resolveNow(false);
  }

  async function refreshSource(): Promise<void> {
    await resolveNow(true);
  }

  async function run(): Promise<void> {
    await action.run({
      scope: 'update',
      label: updateSettingsCopy.checkingLabel,
      log: '更新检查失败',
      logLevel: 'warn',
      fail: updateSettingsCopy.checkFailed,
      // 只读：Esc / 返回键可取消
      cancellable: true,
      task: async (signal) => {
        // 手动检查前先确保有源：自动模式命中缓存时不会额外发请求
        const resolved = await resolveNow(false);
        if (signal.aborted) return;
        const status = await checkForUpdate({
          channel: CHANNEL,
          receiveBeta: resolveReceiveBeta(settings.receiveBeta, CHANNEL),
          currentVersion: appVersion(),
          mirror,
          fetchImpl: fetchWithSignal(updateFetch(), signal),
          ...(resolved === null ? {} : { source: resolved.source }),
          // 选中的源失败时自动回退另一个源
          fallback: true,
        });
        // 已取消：底层没认 signal 时请求仍会跑完，结果丢掉
        if (signal.aborted) return;
        if (status.error !== null) {
          const message = updateSettingsCopy.checkFailedText(status.error);
          setResult(said(message));
          toast.error(message);
          logWarn('update', '更新检查失败', { error: status.error, feed: status.feed, source: status.source });
          return;
        }
        const manifest = status.manifest;
        const channelLabel = CHANNEL_LABEL[releaseChannelOf(status)];
        const sourceName = DOWNLOAD_SOURCE_LABEL[status.source];
        const sourceLabel = status.mirrored === true ? updateTaskCopy.mirroredSource(sourceName) : sourceName;
        const sourceNote = updateSettingsCopy.checkSource(
          channelLabel,
          sourceLabel,
          status.fallbackFrom === undefined ? undefined : DOWNLOAD_SOURCE_LABEL[status.fallbackFrom],
        );
        // 查到正式版就记住它的版本号：正式版渠道据此判断是否存在「当前比正式版高」的回滚场景
        if (manifest?.channel === 'release') setLatestStable(manifest.version);
        const ignored = isIgnoredVersion(status.latest, currentIgnoredVersion());
        const message = status.available
          ? ignored
            ? updateSettingsCopy.checkFoundIgnored(status.latest, sourceNote)
            : updateSettingsCopy.checkFound(status.latest, sourceNote)
          : updateSettingsCopy.checkLatest(sourceNote);
        setResult(said(message));
        toast.success(message);
        // 手动检查与启动自检共用同一个更新弹窗：只在本版本严格更高时打开（忽略的版本也打开）
        if (status.available) requestUpdatePrompt(status);
        logInfo('update', '更新检查完成', {
          feed: status.feed,
          source: status.source,
          mirrored: status.mirrored === true,
          ...(status.fallbackFrom === undefined ? {} : { fallbackFrom: status.fallbackFrom }),
          current: status.current,
          latest: status.latest,
          available: status.available,
          ignored,
          verify: verifyHint(status.feed, 'windows'),
          ...(manifest?.notes === undefined ? {} : { notes: manifest.notes }),
        });
      },
    });
  }

  return {
    busy: action.busy,
    result,
    latestStable,
    run,
    downloadSource,
    sourceBusy,
    sourceLine: describeSourceLine(downloadSource),
    ensureSource,
    refreshSource,
  };
}
