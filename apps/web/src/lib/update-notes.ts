import type { UpdateManifest } from '../update.ts';
import { baseVersion } from './changelog-section.ts';
import { compareVersions } from './update-release.ts';

/** 更新内容的整理：挑出跨过的各个版本，并按变更日志的小节分组计数。 */

/** 清单里附带的往期版本说明。 */
export interface ReleaseHistoryItem {
  version: string;
  /** YYYY-MM-DD */
  date: string;
  notes: string;
}

export interface VersionNotes {
  version: string;
  /** YYYY-MM-DD；读不到时为 null */
  date: string | null;
  body: string;
}

export interface NotesGroup {
  /** 「新增」「修复」等小节名；小节之外的正文为 null */
  title: string | null;
  /** 顶层条目数 */
  count: number;
  body: string;
}

/** 发布说明首行的渠道与提交号，界面别处已经显示。 */
const CHANNEL_LINE = /^渠道 .*提交 [0-9a-f]+\s*$/;

function withoutChannelLine(notes: string): string {
  return notes
    .split(/\r?\n/)
    .filter((line) => !CHANNEL_LINE.test(line))
    .join('\n')
    .trim();
}

/** 清单里的往期说明：不合格的条目丢掉，不影响更新本身。 */
export function parseReleaseHistory(value: unknown): ReleaseHistoryItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const { version, date, notes } = item as Record<string, unknown>;
    if (typeof version !== 'string' || baseVersion(version) === null) return [];
    if (typeof date !== 'string' || typeof notes !== 'string' || notes.trim() === '') return [];
    return [{ version, date, notes }];
  });
}

/** 按 `### 标题` 分组；没有小节时整段作为一组。 */
export function groupNotes(body: string): NotesGroup[] {
  const groups: { title: string | null; lines: string[] }[] = [{ title: null, lines: [] }];
  for (const line of withoutChannelLine(body).split('\n')) {
    const heading = /^###\s+(.+?)\s*$/.exec(line);
    if (heading === null) groups[groups.length - 1]?.lines.push(line);
    else groups.push({ title: heading[1] ?? null, lines: [] });
  }
  return groups
    .map(({ title, lines }) => ({
      title,
      count: lines.filter((line) => /^[-*]\s+/.test(line)).length,
      body: lines.join('\n').trim(),
    }))
    .filter((group) => group.body !== '');
}

function dateOf(releasedAt: number | undefined): string | null {
  if (releasedAt === undefined) return null;
  // 发布日期按北京时间记，与变更日志一致
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(releasedAt);
}

/** 从 `after`（不含）到 `upTo`（含）之间的版本，新的在前。 */
export function versionsBetween(items: readonly VersionNotes[], after: string, upTo: string): VersionNotes[] {
  const low = baseVersion(after);
  const high = baseVersion(upTo);
  if (low === null || high === null) return [];
  return items
    .filter(({ version }) => {
      const base = baseVersion(version);
      return base !== null && compareVersions(base, low) > 0 && compareVersions(base, high) <= 0;
    })
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** 更新弹窗的内容：新版本在前，接着是中间跨过的各个版本。 */
export function crossedVersionNotes(manifest: UpdateManifest | null, currentVersion: string): VersionNotes[] {
  if (manifest === null) return [];
  const body = withoutChannelLine(manifest.notes ?? '');
  const latest = body === '' ? [] : [{ version: manifest.version, date: dateOf(manifest.releasedAt), body }];
  const past = (manifest.history ?? []).map(({ version, date, notes }) => ({ version, date, body: notes }));
  const target = baseVersion(manifest.version);
  const between = versionsBetween(past, currentVersion, manifest.version).filter(
    // 开发版的版本号没有升，正文里是未发布的内容，同号的已发布版本用户已经有了
    ({ version }) => body === '' || baseVersion(version) !== target,
  );
  return [...latest, ...between];
}
