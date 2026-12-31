// 设置页：课程管理、学期与节次卡片。
import { courseFormCopy } from '../src/copy/timetable-course-form.ts';
import { uiCopy } from '../src/copy/ui.ts';
import {
  clickByLabel,
  clickByText,
  flush,
  hasLabel,
  openSettingsGroup,
  pressEnter,
  setInputValue,
  waitFor,
} from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runSemesterSettingsCases(check: Check): Promise<void> {
  const { view, gotoSettings } = await openSession();
  await gotoSettings();
  // 课程管理在「学期与课程」分组里：先点进该组
  await openSettingsGroup(view.container, '学期与课程');

  const semesterPanelText = view.container.textContent ?? '';
  check('课程管理提供编辑与删除', hasLabel(view.container, '编辑课程') && hasLabel(view.container, '删除课程'), '');
  if (clickByLabel(view.container, '编辑课程')) await flush(12);
  check(
    '课程表单可点选周次',
    document.querySelector('[aria-label="第 1 周"]') !== null &&
      document.querySelector('[aria-label="周次单周"]') !== null &&
      document.querySelector('[aria-label="周次双周"]') !== null,
    '',
  );
  // 教师框：可以从用过的教师里选，也可以直接输入
  const teacherInput = document.querySelector<HTMLInputElement>(`input[aria-label="${courseFormCopy.teacherLabel}"]`);
  const teacherToggle = `button[aria-label="${uiCopy.combobox.toggleAria(courseFormCopy.teacherLabel)}"]`;
  const teacherOptions = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>(
      `[role="listbox"][aria-label="${uiCopy.combobox.listAria(courseFormCopy.teacherLabel)}"] [role="option"]`,
    ),
  ];
  const teacherNames = (): string[] => teacherOptions().map((item) => (item.textContent ?? '').trim());
  await waitFor(() => document.querySelector(teacherToggle) !== null);
  document.querySelector<HTMLElement>(teacherToggle)?.click();
  await flush(4);
  const listedTeachers = teacherNames();
  // 选一位与当前不同的，才看得出填入
  const pickedTeacher = ['张老师', '李老师'].find((name) => name !== teacherInput?.value) ?? '';
  teacherOptions().find((item) => (item.textContent ?? '').trim() === pickedTeacher)?.click();
  await flush(4);
  check(
    '课程表单的教师框点开列出已有教师，点一项填入',
    listedTeachers.includes('张老师') &&
      listedTeachers.includes('李老师') &&
      teacherInput?.value === pickedTeacher &&
      teacherOptions().length === 0,
    `候选=${listedTeachers.join('、') || '(无)'} / 点选=${pickedTeacher} / 输入框=${teacherInput?.value ?? '(无)'}`,
  );
  // 输入内容能匹配到候选时按回车，也不能被候选替换
  let typedTeachers: string[] = [];
  if (teacherInput !== null) {
    setInputValue(teacherInput, '张老');
    await flush(4);
    typedTeachers = teacherNames();
    pressEnter(teacherInput);
    await flush(4);
  }
  check(
    '教师框直接输入后回车保留输入内容',
    typedTeachers.join() === '张老师' && teacherInput?.value === '张老' && teacherOptions().length === 0,
    `候选=${typedTeachers.join('、') || '(无)'} / 输入框=${teacherInput?.value ?? '(无)'}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);
  check(
    '默认关着开发者特性：诊断入口不显示，也没有示例数据按钮',
    !semesterPanelText.includes('导出日志') && !semesterPanelText.includes('填充示例数据'),
    '',
  );
  // 节次时间表在「作息与选校」卡里：展开后与学期卡的内容合并成一条断言
  const openedSlotsCard = await openSettingsGroup(view.container, '作息与选校');
  const slotsPanelText = view.container.textContent ?? '';
  check(
    '时间表与课程管理渲染',
    openedSlotsCard &&
      semesterPanelText.includes('课程管理') &&
      semesterPanelText.includes('高数') &&
      slotsPanelText.includes('作息'),
    `学期卡=${semesterPanelText.includes('课程管理') ? '有课程管理' : '缺课程管理'} / 作息卡=${
      slotsPanelText.includes('作息') ? '有作息' : '缺作息'
    }`,
  );
  // 更新渠道与开发者特性在「更新」卡，诊断入口在「备份与恢复」卡的导出导入区
  await gotoSettings();
  await openSettingsGroup(view.container, '更新');
  check(
    '更新卡带自动检查更新开关',
    view.container.querySelector('[aria-label="自动检查版本更新"]') !== null &&
      view.container.querySelector('[aria-label="自动检查版本更新"]')?.getAttribute('aria-checked') === 'true',
    view.container.querySelector('[aria-label="自动检查版本更新"]')?.getAttribute('aria-checked') ?? '(无开关)',
  );
  check(
    '更新卡带新版本内容开关，默认开启',
    view.container.querySelector('[aria-label="更新后显示新版本内容"]')?.getAttribute('aria-checked') === 'true',
    view.container.querySelector('[aria-label="更新后显示新版本内容"]')?.getAttribute('aria-checked') ?? '(无开关)',
  );
  check(
    '首次运行不弹新版本内容',
    document.querySelector('[data-role="release-notes"]') === null,
    '首次运行弹出了新版本内容',
  );
}
