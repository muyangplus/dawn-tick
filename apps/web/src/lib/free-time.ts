import {
  addDays,
  commonFreeTime,
  expand,
  expandInputOf,
  formatDate,
  isSharePayload,
  parseShare,
  resolveDayKind,
  shareSnapshot,
  trimShareToTimes,
  uuidv7,
  weekOfDate,
  type BusyInterval,
  type FreeDay,
  type SemesterSnapshot,
  type SharePayload,
  type Storage,
} from '@dawn-tick/core';
import { collectEventExtras } from './ics-export-events.ts';
import { readMetaJson, writeMetaJson } from './meta.ts';
import { FREE_TIME_PEERS_META_KEY } from './meta-keys.ts';

/** 对比的钟点范围与最短空档。 */
export const FREE_DAY_START = '08:00';
export const FREE_DAY_END = '22:00';
export const FREE_MIN_MINUTES = 30;
export const FREE_TIME_PEER_LIMIT = 10;

/** 参与对比的同学：课表来自对方导出的分享文件。 */
export interface FreeTimePeer {
  id: string;
  name: string;
  /** 是否计入对比 */
  included: boolean;
  share: SharePayload;
}

function isReadable(share: unknown): boolean {
  if (!isSharePayload(share)) return false;
  try {
    shareSnapshot(share as SharePayload);
    return true;
  } catch {
    return false;
  }
}

function parsePeers(value: unknown): FreeTimePeer[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item: unknown): item is FreeTimePeer => {
    const peer = item as Partial<FreeTimePeer> | null;
    return (
      typeof peer === 'object' &&
      peer !== null &&
      typeof peer.id === 'string' &&
      typeof peer.name === 'string' &&
      typeof peer.included === 'boolean' &&
      isReadable(peer.share)
    );
  });
}

export async function readFreeTimePeers(storage: Storage): Promise<FreeTimePeer[]> {
  return readMetaJson(storage, FREE_TIME_PEERS_META_KEY, { parse: parsePeers, fallback: [], scope: 'timetable' });
}

export async function writeFreeTimePeers(storage: Storage, peers: readonly FreeTimePeer[]): Promise<void> {
  await writeMetaJson(storage, FREE_TIME_PEERS_META_KEY, peers, { scope: 'timetable' });
}

/** 读一份分享文件；格式或学期信息不对时抛出可读原因。 */
export function peerFromShare(text: string, name: string): FreeTimePeer {
  const share = trimShareToTimes(parseShare(text.trim()));
  shareSnapshot(share);
  return { id: uuidv7(), name, included: true, share };
}

function busyOf(snapshot: SemesterSnapshot, from: string, to: string): BusyInterval[] {
  return expand(expandInputOf(snapshot, from, to)).map(({ startAt, endAt }) => ({ startAt, endAt }));
}

/** 自己的实验课是日程条目，不在排课里，另外算进占用；放假日的不算。 */
function labsOf(snapshot: SemesterSnapshot, from: string, to: string): BusyInterval[] {
  const dayKinds = resolveDayKind(expandInputOf(snapshot, from, to).dayKinds ?? []);
  const labs = snapshot.events.filter((row) => row.type === 'lab');
  return collectEventExtras(labs, snapshot.slots, snapshot.semester)
    .events.filter((event) => event.allDay !== true && dayKinds.get(formatDate(event.start, snapshot.semester.time_zone))?.type !== 'holiday')
    .map((event) => ({ startAt: event.start, endAt: event.end }));
}

export interface FreeWeek {
  days: FreeDay[];
  /** 课表不含这一周的同学：按全天没课计算，需要提示 */
  uncovered: string[];
}

/** 从 `monday` 起一周里，自己与所选同学都没课的时段；钟点按自己学期的时区。 */
export function freeWeek(mine: SemesterSnapshot, peers: readonly FreeTimePeer[], monday: string): FreeWeek {
  const sunday = addDays(monday, 6);
  // 前后各多展开一天：对方在别的时区时，他的周一可能落在自己的周日
  const from = addDays(monday, -1);
  const to = addDays(sunday, 1);
  const busy = [...busyOf(mine, from, to), ...labsOf(mine, from, to)];
  const uncovered: string[] = [];
  for (const peer of peers) {
    if (!peer.included) continue;
    const snapshot = shareSnapshot(peer.share);
    const week = weekOfDate(monday, snapshot.semester.start_date);
    if (week < 1 || week > snapshot.semester.total_weeks) uncovered.push(peer.name);
    busy.push(...busyOf(snapshot, from, to));
  }
  return {
    days: commonFreeTime(busy, {
      dates: Array.from({ length: 7 }, (_, offset) => addDays(monday, offset)),
      timeZone: mine.semester.time_zone,
      dayStart: FREE_DAY_START,
      dayEnd: FREE_DAY_END,
      minMinutes: FREE_MIN_MINUTES,
    }),
    uncovered,
  };
}
