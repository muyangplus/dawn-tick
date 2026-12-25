/** 按当前设置检查更新：渠道、来源与镜像都从设置里取，各入口共用。 */
import type { AppSettings } from '@dawn-tick/core';
import { CHANNEL, appVersion } from '../channel.ts';
import { checkForUpdate, resolveFeed, resolveReceiveBeta, type UpdateStatus } from '../update.ts';
import { choiceForFeed, manifestRouteOf, needsLineList, type DownloadChoice } from './download-lines.ts';
import { lineListSnapshot, loadLineList } from './download-line-store.ts';
import { updatePlatform } from './update-install.ts';

export function downloadChoiceOf(settings: Pick<AppSettings, 'downloadSource' | 'githubMirror'>): DownloadChoice {
  return { source: settings.downloadSource, mirror: settings.githubMirror };
}

export function checkWithSettings(
  settings: Pick<AppSettings, 'downloadSource' | 'githubMirror' | 'receiveBeta'>,
  fetchImpl: typeof fetch,
): Promise<UpdateStatus> {
  const receiveBeta = resolveReceiveBeta(settings.receiveBeta, CHANNEL);
  const choice = choiceForFeed(downloadChoiceOf(settings), resolveFeed(CHANNEL, receiveBeta));
  // 顺便更新线路清单，供稍后的下载和设置里的镜像选项用；检查更新不等它
  if (updatePlatform() !== 'web' && needsLineList(choice)) void loadLineList(fetchImpl);
  const { source, fallback, mirror, backupMirrors } = manifestRouteOf(choice, lineListSnapshot());
  return checkForUpdate({
    channel: CHANNEL,
    receiveBeta,
    currentVersion: appVersion(),
    fetchImpl,
    source,
    fallback,
    // 浏览器受跨域限制，网页版只直连
    ...(updatePlatform() === 'web' ? {} : { mirror, backupMirrors }),
  });
}
