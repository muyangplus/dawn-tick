import { useEffect, useState } from 'react';
import type { AppSettings } from '@dawn-tick/core';
import { CHANNEL_LABEL } from '../../channel.ts';
import { logInfo, logWarn } from '../../log.ts';
import { appUpdateCopy } from '../../copy/app-update.ts';
import { updateSettingsCopy } from '../../copy/update-settings.ts';
import { updateTaskCopy } from '../../copy/update-task.ts';
import { useAction } from '../../lib/action.ts';
import { DOWNLOAD_SOURCE_LABEL } from '../../lib/download-source.ts';
import type { DownloadLine } from '../../lib/download-lines.ts';
import { errorMessage } from '../../lib/errors.ts';
import { describeLineSpeeds, measureUpdateLines } from '../../lib/line-report.ts';
import { checkWithSettings, downloadChoiceOf } from '../../lib/update-check.ts';
import { updatePlatform } from '../../lib/update-install.ts';
import { fetchWithSignal } from '../../lib/abortable-fetch.ts';
import { updateFetch } from '../../lib/update-fetch.ts';
import { isIgnoredVersion } from '../../lib/update-preferences.ts';
import { releaseChannelOf, verifyHint } from '../../update.ts';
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
  /** 正在测速 */
  linesBusy: boolean;
  /** 线路状态：`官网 480.0 KB/s · GitHub 不可用`，没测过时说明下载前自动测 */
  linesText: string;
  /** 「测速」：对当前设置能走的线路重新测一次 */
  measureLines: () => Promise<void>;
}

/**
 * 版本检查：设备页的「更新」卡持有同一份进行中状态与结果，
 * 因此状态由调用方持有、卡片只消费，避免两处各发一次请求。
 *
 * 线路测速只在下载前和点「测速」时进行，检查更新不测速。
 */
export function useUpdateCheck(settings: AppSettings): UpdateCheckApi {
  const action = useAction();
  const [result, setResult] = useState<StatusMessage | null>(null);
  const [latestStable, setLatestStable] = useState<string | null>(null);
  const [measured, setMeasured] = useState<DownloadLine[]>([]);
  const [linesBusy, setLinesBusy] = useState(false);
  const { downloadSource, githubMirror } = settings;

  // 改了设置，参与的线路就变了
  useEffect(() => setMeasured([]), [downloadSource, githubMirror]);

  async function measureLines(): Promise<void> {
    setLinesBusy(true);
    try {
      // 测速与下载走同一个出口：桌面 Tauri，Android 由 CapacitorHttp 接管
      const doFetch = updateFetch();
      const status = await checkWithSettings(settings, doFetch);
      if (status.manifest === null) throw new Error(status.error ?? appUpdateCopy.lines.noPackage);
      setMeasured(await measureUpdateLines(status.manifest, updatePlatform(), downloadChoiceOf(settings), doFetch));
    } catch (cause: unknown) {
      const reason = errorMessage(cause);
      toast.error(updateSettingsCopy.measureFailed(reason));
      logWarn('update', '线路测速失败', { message: reason });
    } finally {
      setLinesBusy(false);
    }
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
        const status = await checkWithSettings(settings, fetchWithSignal(updateFetch(), signal));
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
    linesBusy,
    linesText: linesBusy ? appUpdateCopy.lines.measuring : describeLineSpeeds(measured),
    measureLines,
  };
}
