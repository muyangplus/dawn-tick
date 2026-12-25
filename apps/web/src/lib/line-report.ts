/** 设置里的线路测速：对当前平台的最新安装包测一次，给出各线路的速度文案。 */
import { GITHUB_MIRROR_AUTO } from '@dawn-tick/core';
import { DEFAULT_CHUNK_CONCURRENCY } from './chunked-download.ts';
import { chooseLines, choiceForFeed, linesFor, orderLines, type DownloadChoice, type DownloadLine } from './download-lines.ts';
import { lineListSnapshot, loadLineList } from './download-line-store.ts';
import { lastLineSpeed, measureLines } from './line-speed.ts';
import { formatBytes } from './update-download.ts';
import type { UpdateManifest } from '../update.ts';
import type { UpdatePlatform } from './update-download-state.ts';
import { appUpdateCopy } from '../copy/app-update.ts';

/** 测过的线路由快到慢，不通的在后；都没测过时说明什么时候测。 */
export function describeLineSpeeds(lines: readonly DownloadLine[]): string {
  const known = lines.filter((line) => lastLineSpeed(line.id) !== undefined);
  if (known.length === 0) return appUpdateCopy.lines.unmeasured;
  const speeds = new Map(known.map((line) => [line.id, lastLineSpeed(line.id) ?? 0]));
  return orderLines(known, speeds)
    .map((line) => {
      const speed = speeds.get(line.id) ?? 0;
      return speed > 0 ? appUpdateCopy.lines.speed(line.name, formatBytes(Math.round(speed))) : appUpdateCopy.lines.unavailable(line.name);
    })
    .join(' · ');
}

/** 测当前设置能走的每条线路，返回参与的线路。 */
export async function measureUpdateLines(
  manifest: UpdateManifest,
  platform: UpdatePlatform,
  choice: DownloadChoice,
  fetchImpl: typeof fetch,
): Promise<DownloadLine[]> {
  const asset = manifest.assets?.[platform];
  if (asset?.size === undefined) throw new Error(appUpdateCopy.lines.noPackage);
  // 浏览器受跨域限制，网页版不用镜像，也就不必取清单
  const isWeb = platform === 'web';
  const list = isWeb ? lineListSnapshot() : await loadLineList(fetchImpl);
  const lines = chooseLines(
    linesFor(list, { site: asset.siteUrl, github: asset.url }),
    choiceForFeed(isWeb ? { ...choice, mirror: GITHUB_MIRROR_AUTO } : choice, manifest.channel),
  ).filter((line) => !isWeb || !line.id.includes('/'));
  await measureLines(lines, {
    size: asset.size,
    probe: list.probe,
    connections: DEFAULT_CHUNK_CONCURRENCY,
    fetchImpl,
    fresh: true,
  });
  return lines;
}
