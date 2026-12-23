// 新建待办的「一句话添加」：填进表单、保存入库，编辑时不出现。
import {
  createCourse,
  createSemester,
  MemoryStorage,
  validatedStorage,
  type EventRow,
  type ReminderRow,
} from '@dawn-tick/core';
import { toast } from '../src/components/ui/toaster.tsx';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { TodoForm } from '../src/screens/todo-form.tsx';
import { KIND_LABEL } from '../src/screens/todo-form/section-props.ts';
import { clickByText, flush, mount, setInputValue, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const COURSE = '高等数学A(上)';
// 冒烟时钟固定在 2026-10-18 周日 18:30
const FRIDAY = '2026-10-23';

function find<T extends HTMLElement>(selector: string): T | null {
  return document.querySelector<T>(`[data-role="todo-form"] ${selector}`);
}

const valueOf = (label: string): string => find<HTMLInputElement>(`[aria-label="${label}"]`)?.value ?? '(无)';
const quickInput = (): HTMLElement | null => find('[data-role="todo-quick-input"]');
const summary = (): string => find('[data-role="todo-quick-summary"]')?.textContent ?? '';

function pressEnter(isComposing: boolean): void {
  quickInput()?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing }));
}

export async function runQuickAddCases(check: Check): Promise<void> {
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '一句话学期',
    startDate: '2026-09-07',
    totalWeeks: 16,
    timeZone: 'Asia/Shanghai',
  });
  const semesterId = String(semester['id']);
  const courseId = String((await createCourse(storage, { semesterId, name: COURSE }))['id']);
  const events = async (): Promise<EventRow[]> =>
    (await storage.collection<EventRow>('events').getAll()).filter((row) => row.deleted_at === null);
  const form = (editing: EventRow | null) => (
    <TodoForm
      open
      onOpenChange={() => {}}
      storage={storage}
      userId={USER_ID}
      semesterId={semesterId}
      timeZone="Asia/Shanghai"
      courses={[{ id: courseId, name: COURSE }]}
      editing={editing}
      onCreated={() => {}}
    />
  );

  const view = mount(form(null));
  try {
    await waitFor(() => quickInput() !== null);
    const input = quickInput();
    if (input !== null) setInputValue(input, '周五下午三点交高数作业 @教一101 提前一天提醒');
    await flush(2);
    pressEnter(true);
    await flush(4);
    check(
      '一句话添加：输入法选词时的回车不填表单',
      input !== null && summary() === '' && valueOf(todoFormCopy.titleLabel.todo) === '',
      `摘要=${summary() || '(无)'} 标题=${valueOf(todoFormCopy.titleLabel.todo)}`,
    );

    pressEnter(false);
    await waitFor(() => summary() !== '');
    const fields = [
      valueOf(todoFormCopy.titleLabel.homework),
      valueOf(todoFormCopy.dateLabel.homework),
      valueOf(todoFormCopy.timeLabel),
      valueOf(todoFormCopy.noteLabel),
      find(`[aria-label="${todoFormCopy.courseAria}"]`)?.textContent ?? '(无)',
    ].join('|');
    check(
      '一句话添加：回车后类型、标题、日期、时间、课程与备注填进表单，还没写库',
      fields === `交高数作业|${FRIDAY}|15:00|${todoFormCopy.locationNote('教一101')}|${COURSE}` && (await events()).length === 0,
      fields,
    );
    const expected = todoFormCopy.quickFilled([
      KIND_LABEL.homework, `${FRIDAY} 周五`, '15:00', COURSE, '教一101', todoFormCopy.quickAdvance(1440), '交高数作业',
    ]);
    check('一句话添加：摘要列出识别到的各项', summary() === expected, summary() || '(无)');

    const saved = clickByText(document.body, todoFormCopy.saveButton);
    let reminders: ReminderRow[] = [];
    for (let round = 0; round < 40 && reminders.length === 0; round += 1) {
      await flush(1);
      reminders = await storage.collection<ReminderRow>('reminders').getAll();
    }
    const rows = await events();
    const [row] = rows;
    const at = Date.UTC(2026, 9, 23, 7, 0);
    check(
      '一句话添加：保存后条目与提醒按识别结果写入',
      saved &&
        rows.length === 1 &&
        row?.type === 'homework' &&
        row.title === '交高数作业' &&
        row.on_date === FRIDAY &&
        row.start_at === at &&
        row.due_at === at &&
        row.subject === courseId &&
        row.note === todoFormCopy.locationNote('教一101') &&
        reminders.length === 1 &&
        reminders[0]?.target_id === row.id &&
        reminders[0].advance_minutes === 1440,
      `点击=${saved} 库里=${JSON.stringify(rows.map((item) => [item.type, item.title, item.on_date, item.start_at, item.note]))} 提醒=${reminders.map((item) => item.advance_minutes).join(',') || '(无)'}`,
    );

    if (row !== undefined) view.root.render(form(row));
    const filled = await waitFor(() => valueOf(todoFormCopy.titleLabel.homework) === '交高数作业');
    check('一句话添加：编辑已有条目时没有这个输入框', row !== undefined && filled && quickInput() === null, `回填=${filled}`);
  } finally {
    view.root.unmount();
    toast.dismiss();
    await flush(4);
  }
}
