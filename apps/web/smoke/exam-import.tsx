// 新建考试 →「导入考试安排」：粘贴表格文字、预览、写入与重复导入的真实渲染用例。
import {
  createCourse,
  createSemester,
  MemoryStorage,
  validatedStorage,
  type EventRow,
  type SemesterRow,
} from '@dawn-tick/core';
import { toast } from '../src/components/ui/toaster.tsx';
import { examImportCopy } from '../src/copy/exam-import.ts';
import { TodoForm } from '../src/screens/todo-form.tsx';
import { flush, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const TABLE_TEXT = [
  '课程名称\t考试时间\t考场\t座位号',
  '高等数学\t2027-01-05 14:00-16:00\t教一101\t12',
  '大学英语\t2027-01-06 09:00-11:00\t教二202\t',
].join('\n');

export async function runExamImportCases(check: Check): Promise<void> {
  const storage = validatedStorage(new MemoryStorage());
  const semesterId = String(
    (
      await createSemester(storage, {
        userId: USER_ID,
        name: '考试导入学期',
        startDate: '2026-09-07',
        totalWeeks: 20,
        timeZone: 'Asia/Shanghai',
      })
    )['id'],
  );
  const semester = (await storage.collection<SemesterRow>('semesters').get(semesterId)) ?? null;
  const courseId = String((await createCourse(storage, { semesterId, name: '高等数学' }))['id']);
  let imported = 0;

  const view = mount(
    <TodoForm
      open
      kind="exam"
      onOpenChange={() => {}}
      storage={storage}
      userId={USER_ID}
      semesterId={semesterId}
      semester={semester}
      courses={[{ id: courseId, name: '高等数学' }]}
      timeZone="Asia/Shanghai"
      onCreated={() => {
        imported += 1;
      }}
    />,
  );
  try {
    const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="exam-import-dialog"]');
    const find = <T extends HTMLElement>(selector: string): T | null => dialog()?.querySelector<T>(selector) ?? null;
    const recognizeButton = (): HTMLButtonElement | null => find<HTMLButtonElement>('[data-role="exam-import-recognize"]');
    const writeButton = (): HTMLButtonElement | null => find<HTMLButtonElement>('[data-role="exam-import-write"]');
    const alertText = (): string => find('[data-role="exam-import-error"]')?.textContent ?? '';
    const rows = (): HTMLElement[] => [...(dialog()?.querySelectorAll<HTMLElement>('[data-role="exam-import-row"]') ?? [])];
    const open = async (): Promise<boolean> => {
      await waitFor(() => document.querySelector('[data-role="todo-exam-import"]') !== null);
      document.querySelector<HTMLElement>('[data-role="todo-exam-import"]')?.click();
      return waitFor(() => recognizeButton() !== null);
    };
    const recognize = async (text: string): Promise<void> => {
      const input = find<HTMLTextAreaElement>('[data-role="exam-import-text"]');
      if (input !== null) setInputValue(input, text);
      await waitFor(() => recognizeButton()?.disabled === false);
      recognizeButton()?.click();
    };
    const events = async (): Promise<EventRow[]> =>
      (await storage.collection<EventRow>('events').getAll())
        .filter((row) => row.deleted_at === null)
        .sort((left, right) => String(left.on_date).localeCompare(String(right.on_date)));

    const opened = await open();
    const blankDisabled = recognizeButton()?.disabled;
    await recognize('今天没有考试');
    await waitFor(() => alertText() !== '');
    check(
      '导入考试安排：认不出时就地报错，停在粘贴这一步',
      opened &&
        blankDisabled === true &&
        alertText().includes(examImportCopy.recognizeWhat) &&
        alertText().includes(examImportCopy.recognizeNextNoAi.slice(0, 8)) &&
        find('[data-role="exam-import-source"]') !== null &&
        rows().length === 0,
      `打开=${opened} 空白不可用=${blankDisabled ?? '(无按钮)'} 报错=${alertText() || '(无)'}`,
    );

    await recognize(TABLE_TEXT);
    const previewed = await waitFor(() => rows().length > 0);
    const first = rows()[0]?.textContent ?? '';
    check(
      '导入考试安排：粘贴表格文字后预览，默认全选，还没写库',
      previewed &&
        alertText() === '' &&
        rows().length === 2 &&
        rows().every((row) => row.dataset['status'] === 'new' && row.querySelector('[role="checkbox"]')?.getAttribute('aria-checked') === 'true') &&
        ['高等数学', '2027-01-05', '14:00–16:00', '教一101', examImportCopy.seat('12')].every((part) => first.includes(part)) &&
        writeButton()?.textContent?.includes(examImportCopy.confirm(2)) === true &&
        (await events()).length === 0,
      `行=${rows().length} 首行=${first || '(无)'} 报错=${alertText() || '(无)'}`,
    );

    writeButton()?.click();
    const closed = await waitFor(() => dialog() === null);
    const written = await events();
    check(
      '导入考试安排：写入后关闭弹窗，库里有考试，时间按学期时区并关联课程',
      closed &&
        imported === 1 &&
        written.length === 2 &&
        written.every((row) => row.type === 'exam') &&
        written[0]?.title === '高等数学' &&
        written[0].on_date === '2027-01-05' &&
        written[0].start_at === Date.UTC(2027, 0, 5, 6, 0) &&
        written[0].end_at === Date.UTC(2027, 0, 5, 8, 0) &&
        written[0].location === '教一101' &&
        written[0].seat_no === '12' &&
        written[0].subject === courseId,
      `关闭=${closed} 回调=${imported} 库里=${written.map((row) => `${row.title} ${row.on_date} ${row.location} ${row.seat_no}`).join('；') || '(无)'}`,
    );

    const reopened = await open();
    await recognize(TABLE_TEXT);
    await waitFor(() => rows().length > 0);
    const sameRows = rows().filter((row) => row.dataset['status'] === 'same' && row.textContent?.includes(examImportCopy.status.same) === true);
    check(
      '导入考试安排：再导入一次显示「已存在」，写入按钮不可用',
      reopened && rows().length === 2 && sameRows.length === 2 && writeButton()?.disabled === true && (await events()).length === 2,
      `打开=${reopened} 行=${rows().length} 已存在=${sameRows.length} 不可用=${writeButton()?.disabled ?? '(无按钮)'}`,
    );
  } finally {
    view.root.unmount();
    toast.dismiss();
    await flush(4);
  }
}
