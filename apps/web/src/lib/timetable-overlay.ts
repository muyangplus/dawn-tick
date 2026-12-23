import {
  addDays,
  DEFAULT_COURSE_COLOR,
  expand,
  expandInputOf,
  formatDate,
  formatTime,
  loadSemesterSnapshot,
  shareSnapshot,
  type SemesterRow,
  type SemesterSnapshot,
  type Storage,
} from '@dawn-tick/core';
import { readFreeTimePeers, type FreeTimePeer } from './free-time.ts';
import { readMetaJson, writeMetaJson } from './meta.ts';
import { TIMETABLE_OVERLAY_META_KEY } from './meta-keys.ts';

/** 叠加哪张课表：本机的另一个学期，或「对比空闲时间」里添加的同学。 */
export interface OverlayRef {
  kind: 'semester' | 'peer';
  id: string;
}

export interface OverlaySource {
  name: string;
  snapshot: SemesterSnapshot;
}

export interface OverlayLesson {
  key: string;
  name: string;
  room: string | null;
  color: string;
  date: string;
  /** HH:MM，按自己课表的时区；两张课表的节次表可能不同，只按钟点定位 */
  startTime: string;
  endTime: string;
}

function parseRef(value: unknown): OverlayRef | null {
  const ref = value as Partial<OverlayRef> | null;
  return typeof ref === 'object' &&
    ref !== null &&
    (ref.kind === 'semester' || ref.kind === 'peer') &&
    typeof ref.id === 'string'
    ? { kind: ref.kind, id: ref.id }
    : null;
}

export async function readOverlayRef(storage: Storage): Promise<OverlayRef | null> {
  const raw = await readMetaJson<{ ref: OverlayRef | null }>(storage, TIMETABLE_OVERLAY_META_KEY, {
    parse: (value) => ({ ref: parseRef((value as { ref?: unknown } | null)?.ref) }),
    fallback: { ref: null },
    scope: 'timetable',
  });
  return raw.ref;
}

export async function writeOverlayRef(storage: Storage, ref: OverlayRef | null): Promise<void> {
  await writeMetaJson(storage, TIMETABLE_OVERLAY_META_KEY, { ref }, { scope: 'timetable' });
}

export interface OverlayOption {
  ref: OverlayRef;
  name: string;
}

/** 可以叠加的课表：当前学期以外的学期，然后是同学。 */
export function overlayOptions(
  semesters: ReadonlyArray<Pick<SemesterRow, 'id' | 'name'>>,
  activeSemesterId: string | null,
  peers: ReadonlyArray<Pick<FreeTimePeer, 'id' | 'name'>>,
): OverlayOption[] {
  return [
    ...semesters
      .filter((row) => row.id !== activeSemesterId)
      .map((row) => ({ ref: { kind: 'semester' as const, id: row.id }, name: row.name })),
    ...peers.map((peer) => ({ ref: { kind: 'peer' as const, id: peer.id }, name: peer.name })),
  ];
}

/** 读出要叠加的课表；没选、已删除，或选的就是当前学期时返回 null。 */
export async function loadOverlay(storage: Storage, activeSemesterId: string | null): Promise<OverlaySource | null> {
  const ref = await readOverlayRef(storage);
  if (ref === null) return null;
  if (ref.kind === 'peer') {
    const peer = (await readFreeTimePeers(storage)).find((item) => item.id === ref.id);
    return peer === undefined ? null : { name: peer.name, snapshot: shareSnapshot(peer.share) };
  }
  if (ref.id === activeSemesterId) return null;
  const snapshot = await loadSemesterSnapshot(storage, ref.id);
  return snapshot === undefined ? null : { name: snapshot.semester.name, snapshot };
}

/** 展开到所看的日期；停课的不列，调课按新时间。 */
export function overlayLessons(source: OverlaySource, dates: readonly string[], timeZone: string): OverlayLesson[] {
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (first === undefined || last === undefined) return [];
  const shown = new Set(dates);
  // 前后各多展开一天：另一张课表的时区不同时，同一时刻可能落在相邻的日期
  return expand(expandInputOf(source.snapshot, addDays(first, -1), addDays(last, 1)))
    .filter((item) => !item.cancelled)
    .map((item) => {
      const date = formatDate(item.startAt, timeZone);
      return {
        key: `${item.scheduleId}-${item.startAt}`,
        name: item.shortName ?? item.courseName,
        // 同学的课表只存了算时间要用的列，没有地点与颜色
        room: item.room ?? null,
        color: item.color ?? DEFAULT_COURSE_COLOR,
        date,
        startTime: formatTime(item.startAt, timeZone),
        // 跨过零点的只画到当天末尾
        endTime: formatDate(item.endAt, timeZone) === date ? formatTime(item.endAt, timeZone) : '23:59',
      };
    })
    .filter((item) => shown.has(item.date))
    .sort((left, right) => left.date.localeCompare(right.date) || left.startTime.localeCompare(right.startTime));
}
