// 设置 → 学期与课程 →「对比空闲时间」的真实渲染用例。
import {
  createCourse,
  createSchedule,
  createSemester,
  DEFAULT_SETTINGS,
  exportSemesterShare,
  MemoryStorage,
  validatedStorage,
  type SemesterRow,
  type Storage,
  type TimeSlotRow,
} from '@dawn-tick/core';
import { ConfirmDialogHost } from '../src/components/ui/confirm-dialog.tsx';
import { toast, Toaster } from '../src/components/ui/toaster.tsx';
import { freeTimeCopy } from '../src/copy/free-time.ts';
import { FREE_TIME_PEER_LIMIT, readFreeTimePeers } from '../src/lib/free-time.ts';
import { SemestersCard } from '../src/screens/settings/semesters-card.tsx';
import { clickByLabel, clickByText, flush, mount, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

/** 周一有一门 1–2 节的课，节次的钟点由参数给出。 */
async function timetable(name: string, clock: [string, string]): Promise<{ storage: Storage; semester: SemesterRow }> {
  const storage = validatedStorage(new MemoryStorage());
  const created = await createSemester(storage, {
    userId: USER_ID,
    name,
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: 'Asia/Shanghai',
  });
  const course = await createCourse(storage, { semesterId: String(created['id']), name: `${name}的课` });
  await createSchedule(storage, {
    courseId: String(course['id']),
    dayOfWeek: 1,
    periodStart: 1,
    periodEnd: 2,
    weeks: Array.from({ length: 20 }, (_, index) => index + 1),
    startTime: clock[0],
    endTime: clock[1],
  });
  const semester = (await storage.collection<SemesterRow>('semesters').get(String(created['id'])))!;
  return { storage, semester };
}

export async function runFreeTimeCases(check: Check): Promise<void> {
  const mine = await timetable('自己', ['08:00', '10:00']);
  const other = await timetable('同学', ['11:00', '12:00']);
  const shareText = JSON.stringify(await exportSemesterShare(other.storage, other.semester.id));
  const view = mount(
    <>
      <SemestersCard
        storage={mine.storage}
        userId={USER_ID}
        settings={DEFAULT_SETTINGS}
        semesters={[mine.semester]}
        activeSemesterId={mine.semester.id}
        activeStartDate={mine.semester.start_date}
        totalWeeks={mine.semester.total_weeks}
        slots={await mine.storage.collection<TimeSlotRow>('time_slots').getAll()}
        onChanged={() => {}}
      />
      <ConfirmDialogHost />
      <Toaster mode="light" />
    </>,
  );
  try {
    await flush(4);
    view.container.querySelector<HTMLElement>('[data-role="free-time-open"]')?.click();
    const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="free-time-dialog"]');
    const dialogText = (): string => dialog()?.textContent ?? '';
    const rows = (): number => dialog()?.querySelectorAll('[data-role="free-time-peers"] > li').length ?? 0;
    const monday = (): string => dialog()?.querySelector('[data-role="free-time-result"] li')?.textContent ?? '';
    const toasted = (text: string): Promise<boolean> =>
      waitFor(() => [...document.querySelectorAll('[data-sonner-toast]')].some((item) => (item.textContent ?? '').includes(text)));
    const pick = (texts: readonly string[]): void => {
      const input = dialog()?.querySelector<HTMLInputElement>('[data-role="free-time-file"]');
      if (input === null || input === undefined) return;
      Object.defineProperty(input, 'files', {
        value: texts.map((text, index) => new File([text], `share-${index}.json`, { type: 'application/json' })),
        configurable: true,
      });
      input.dispatchEvent(new window.Event('change', { bubbles: true }));
    };

    const emptyShown = await waitFor(() => dialogText().includes(freeTimeCopy.noPeers));
    pick(['{"format":"dawn-tick-backup"}']);
    const badRejected = (await toasted(freeTimeCopy.addNext)) && rows() === 0;
    pick(Array.from({ length: FREE_TIME_PEER_LIMIT + 1 }, () => shareText));
    const overLimit = (await toasted(freeTimeCopy.limit(FREE_TIME_PEER_LIMIT))) && rows() === 0;

    pick([shareText]);
    const added = await waitFor(() => rows() === 1);
    await flush(4);
    const both = monday();
    dialog()?.querySelector<HTMLElement>('[data-role="free-time-peers"] [role="checkbox"]')?.click();
    await flush(4);
    const alone = monday();
    const savedOff = (await readFreeTimePeers(mine.storage)).map((peer) => peer.included).join() === 'false';
    const semesters = (await mine.storage.collection('semesters').getAll()).length;

    const removeAsked = dialog() !== null && clickByLabel(dialog()!, freeTimeCopy.removeAria(freeTimeCopy.defaultName(1)));
    await flush(6);
    clickByText(document.body, freeTimeCopy.removeConfirm);
    const removed = await waitFor(() => rows() === 0 && dialogText().includes(freeTimeCopy.noPeers));
    const savedNone = (await readFreeTimePeers(mine.storage)).length === 0;

    check(
      '对比空闲时间：坏文件与超出上限不添加，添加后列出共同空闲，可取消计入与删除，不建学期',
      emptyShown &&
        badRejected &&
        overLimit &&
        added &&
        both.endsWith('10:00–11:0012:00–22:00') &&
        alone.endsWith('10:00–22:00') &&
        savedOff &&
        semesters === 1 &&
        removeAsked &&
        removed &&
        savedNone,
      `空态=${emptyShown} 坏文件=${badRejected} 上限=${overLimit} 添加=${added} 两人=${both || '(无)'} 只有自己=${alone || '(无)'} 存下未计入=${savedOff} 学期=${semesters} 删除=${removed}/${savedNone}`,
    );
  } finally {
    toast.dismiss();
    view.root.unmount();
    view.container.remove();
    await flush(4);
  }
}
