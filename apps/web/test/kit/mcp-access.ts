import { createCourse, createSemester, validatedStorage, type Storage } from '@dawn-tick/core';
import { createStorage } from '@dawn-tick/core/testing';
import type { AssistantContext, AssistantHost } from '../../src/assistant/host.ts';
import type { AccessCallsDeps, AccessChange, AccessView } from '../../src/mcp-access/changes.ts';

/** 2026-03-05（周四）12:00 上海，学期第 1 周 */
export const NOW = Date.UTC(2026, 2, 5, 4, 0);
export const USER_ID = 'u1';

/** 对外工具只许用统计，碰到其他平台能力就报错。 */
const host = new Proxy({} as AssistantHost, {
  get: (_target, key) =>
    key === 'semesterStats'
      ? async () => ({ lessons: 3 })
      : () => {
          throw new Error(`外部 AI 不该用到 ${String(key)}`);
        },
});

export interface AccessFixture {
  storage: Storage;
  semesterId: string;
  courseId: string;
  clock: { now: number };
  /** 可随时改的开关 */
  flags: { canWrite: boolean; snapshotOk: boolean; waitMs: number };
  /** 给出后，快照等它完成 */
  hold?: () => Promise<void>;
  /** 每次快照时已有的课程数，用来核对先后 */
  snapshots: number[];
  waiting: AccessChange[];
  views: AccessView[];
  changed: { count: number };
  deps: AccessCallsDeps & { storage: Storage };
}

export async function accessFixture(): Promise<AccessFixture> {
  const storage = validatedStorage(createStorage());
  const semester = await createSemester(storage, { userId: USER_ID, name: '测试学期', startDate: '2026-03-02', totalWeeks: 20, timeZone: 'Asia/Shanghai' });
  const semesterId = String(semester['id']);
  const course = await createCourse(storage, { semesterId, name: '高等数学' });
  const clock = { now: NOW };
  const flags = { canWrite: true, snapshotOk: true, waitMs: 0 };
  const snapshots: number[] = [];
  const waiting: AccessChange[] = [];
  const views: AccessView[] = [];
  const changed = { count: 0 };
  const context: AssistantContext = { storage, userId: USER_ID, now: () => clock.now, timeZone: 'Asia/Shanghai', host };
  const fixture: AccessFixture = {
    storage,
    semesterId,
    courseId: String(course['id']),
    clock,
    flags,
    snapshots,
    waiting,
    views,
    changed,
    deps: {
      storage,
      context: () => context,
      canWrite: () => flags.canWrite,
      async snapshot() {
        snapshots.push((await courseNames(storage)).length);
        await fixture.hold?.();
        return flags.snapshotOk;
      },
      onDataChanged: () => {
        changed.count += 1;
      },
      onWaiting: (change) => waiting.push(change),
      waitMs: () => flags.waitMs,
      onUpdate: (view) => views.push(view),
      now: () => clock.now,
    },
  };
  return fixture;
}

export async function courseNames(storage: Storage): Promise<string[]> {
  const rows = await storage.collection<{ id: string; name: string; deleted_at: number | null }>('courses').getAll();
  return rows.filter((row) => row.deleted_at === null).map((row) => row.name).toSorted();
}
