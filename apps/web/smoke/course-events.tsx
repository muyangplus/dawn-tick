// 课程详情里的作业与考试、作业步骤、考前复习：用独立的库，不影响其他用例。
import {
  addDays,
  createCourse,
  createEvent,
  createSchedule,
  createSemester,
  dateWallClockToEpoch,
  formatDate,
  validatedStorage,
  writeSettings,
  type EventRow,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { reviewPlanCopy } from '../src/copy/review-plan.ts';
import { timelineCopy } from '../src/copy/home-timeline.ts';
import { lessonCopy } from '../src/copy/timetable-lesson.ts';
import { todoFormCopy } from '../src/copy/todo-form.ts';
import { toast } from '../src/components/ui/toaster.tsx';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { setStorageOpenerForTests } from '../src/db/platform.ts';
import { clickByText, flush, mount, setInputValue, tapLessonCard, USER_ID, waitFor } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

const DB_NAME = 'dawn-tick-smoke-course-events';
const TIME_ZONE = 'Asia/Shanghai';
const EXAM_TITLE = '高数期末';
const HOMEWORK_TITLE = '习题三';

function byRole(role: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-role="${role}"]`);
}

function inputOf(label: string): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
}

function fill(label: string, value: string): void {
  const input = inputOf(label);
  if (input !== null) setInputValue(input, value);
}

function stepTitles(): string[] {
  return [...document.querySelectorAll<HTMLInputElement>('[data-role="todo-steps"] li input[placeholder]')].map((item) => item.value);
}

function lessonEvents(): string[] {
  return [...document.querySelectorAll('[data-role="lesson-event"]')].map((item) => item.textContent ?? '');
}

function openLessonEvent(title: string): void {
  document.querySelector<HTMLElement>(`[data-role="lesson-event"][aria-label="${lessonCopy.editEventAria(title)}"]`)?.click();
}

export async function runCourseEventCases(check: Check): Promise<void> {
  const storage = validatedStorage(await openIndexedDbStorage(DB_NAME));
  const today = formatDate(Date.now(), TIME_ZONE);
  const semester = await createSemester(storage, {
    userId: USER_ID,
    name: '2026-2027 第一学期',
    startDate: '2026-09-07',
    totalWeeks: 20,
    timeZone: TIME_ZONE,
  });
  const semesterId = String(semester['id']);
  const course = await createCourse(storage, { semesterId, name: '高等数学', shortName: '高数' });
  const courseId = String(course['id']);
  for (let day = 1; day <= 7; day += 1) {
    await createSchedule(storage, {
      courseId,
      dayOfWeek: day,
      periodStart: 1,
      periodEnd: 2,
      weeks: Array.from({ length: 20 }, (_, index) => index + 1),
    });
  }
  await writeSettings(storage, { viewDays: 7 });
  const liveEvents = async (): Promise<EventRow[]> =>
    (await storage.collection<EventRow>('events').getAll()).filter((row) => row.deleted_at === null);

  setStorageOpenerForTests(async () => validatedStorage(await openIndexedDbStorage(DB_NAME)));
  const app = mount(<App />);
  try {
    await waitFor(() => (app.container.textContent ?? '').includes('高数'), 80);
    await tapLessonCard(app.container, '高数');
    const sectionText = byRole('lesson-events')?.textContent ?? '';
    check(
      '课程详情有「作业与考试」区，含空态与两个新增按钮',
      [lessonCopy.eventsTitle, lessonCopy.eventsEmpty, lessonCopy.addHomeworkButton, lessonCopy.addExamButton].every((text) =>
        sectionText.includes(text),
      ),
      sectionText || '(无)',
    );

    clickByText(document.body, lessonCopy.addHomeworkButton);
    await flush(8);
    const courseText = document.querySelector(`[aria-label="${todoFormCopy.courseAria}"]`)?.textContent ?? '';
    check(
      '点「添加作业」：表单是作业并已选中这门课',
      inputOf(todoFormCopy.titleLabel.homework) !== null && courseText.includes('高等数学'),
      courseText || '(无)',
    );

    fill(todoFormCopy.titleLabel.homework, HOMEWORK_TITLE);
    await flush(2);
    for (const [index, title] of ['查资料', '写初稿'].entries()) {
      clickByText(document.body, todoFormCopy.stepAddButton);
      await flush(2);
      fill(todoFormCopy.stepTitleAria(index + 1), title);
      await flush(2);
    }
    document.querySelector<HTMLElement>(`[aria-label="${todoFormCopy.stepDoneAria(1)}"]`)?.click();
    await flush(2);
    clickByText(document.body, todoFormCopy.saveButton);
    await waitFor(() => lessonEvents().length === 1);
    const homework = (await liveEvents()).find((row) => row.type === 'homework');
    check(
      '保存后作业关联这门课，并列在课程详情里',
      homework?.subject === courseId && lessonEvents().length === 1 && (lessonEvents()[0] ?? '').includes(HOMEWORK_TITLE),
      lessonEvents().join('|') || '(无)',
    );

    openLessonEvent(HOMEWORK_TITLE);
    await waitFor(() => stepTitles().length > 0);
    const progress = byRole('todo-steps-progress')?.textContent ?? '';
    check(
      '重新打开作业：两个步骤与勾选都在',
      stepTitles().join('|') === '查资料|写初稿' && progress === todoFormCopy.stepsProgress(1, 2),
      `${stepTitles().join('|')} ${progress}`,
    );
    clickByText(document.body, todoFormCopy.cancel);
    await flush(8);
    document.querySelector<HTMLElement>('[aria-label="关闭课程详情"]')?.click();
    await flush(8);

    const nav = app.container.querySelector<HTMLElement>('[data-role="bottom-nav"]');
    if (nav !== null) clickByText(nav, '日程');
    await waitFor(() => (app.container.textContent ?? '').includes(HOMEWORK_TITLE));
    const rows = [...app.container.querySelectorAll('[data-role="timeline-row"]')].map((item) => item.textContent ?? '');
    const homeworkRow = rows.find((text) => text.includes(HOMEWORK_TITLE)) ?? '';
    check(
      '日程时间线显示步骤进度，步骤不单独成行',
      homeworkRow.includes(timelineCopy.steps(1, 2)) && !rows.some((text) => text.includes('查资料') || text.includes('写初稿')),
      rows.join('|') || '(无)',
    );
  } finally {
    app.root.unmount();
    toast.dismiss();
    await flush(4);
  }

  // 五天后考试：默认每天一次，今天到前一天正好五次
  const examDate = addDays(today, 5);
  await createEvent(storage, {
    userId: USER_ID,
    semesterId,
    type: 'exam',
    title: EXAM_TITLE,
    onDate: examDate,
    startAt: dateWallClockToEpoch(examDate, '09:00', TIME_ZONE),
    subject: courseId,
  });
  const examApp = mount(<App />);
  try {
    await waitFor(() => (examApp.container.textContent ?? '').includes('高数'), 80);
    await tapLessonCard(examApp.container, '高数');
    openLessonEvent(EXAM_TITLE);
    await flush(8);
    byRole('todo-review-plan')?.click();
    await waitFor(() => document.querySelector('[data-role="review-plan-row"]') !== null);
    const planDialog = byRole('review-plan-dialog');
    const dates = [...document.querySelectorAll<HTMLInputElement>('[data-role="review-plan-row"] input[type="date"]')].map((item) => item.value);
    const expected = [0, 1, 2, 3, 4].map((offset) => addDays(today, offset));
    check('编辑考试可打开「安排复习」，列出考前每天的时段', planDialog !== null && dates.join('|') === expected.join('|'), dates.join('|') || '(无)');

    if (planDialog !== null) clickByText(planDialog, reviewPlanCopy.writeButton(dates.length));
    await waitFor(() => byRole('review-plan-dialog') === null, 80);
    const reviews = (await liveEvents()).filter((row) => row.title === reviewPlanCopy.eventTitle(EXAM_TITLE));
    check(
      '写入复习安排：弹窗关闭，每个时段一条日程，沿用考试的课程并上课表',
      byRole('review-plan-dialog') === null &&
        reviews.map((row) => row.on_date).sort().join('|') === expected.join('|') &&
        reviews.every((row) => row.subject === courseId && row.show_in_timetable === 1 && row.start_at !== null && row.end_at !== null),
      `条数=${reviews.length} ${reviews.map((row) => `${row.on_date} ${row.start_time}`).join('|')}`,
    );
  } finally {
    examApp.root.unmount();
    setStorageOpenerForTests(null);
    toast.dismiss();
    await flush(4);
  }
}
