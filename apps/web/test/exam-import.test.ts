import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import ExcelJS from 'exceljs';
import {
  createCourse,
  createEvent,
  createSemester,
  MemoryStorage,
  parseExamRows,
  validatedStorage,
  type AiClient,
  type EventRow,
  type ImportedExam,
  type Storage,
} from '@dawn-tick/core';
import { readMatrix } from '../src/lib/read-matrix.ts';
import { planExams, recognizeExamsWithAi, writeExams, type ExamPlan, type ExamWriteContext } from '../src/screens/exam-import/model.ts';
import { loadEventAdvances } from '../src/screens/todo-form-model.ts';
import { eventRowOf } from './kit/app-data.ts';

const PARSE_CONTEXT = {
  semesterStart: '2026-09-07',
  totalWeeks: 20,
  slots: [{ period_no: 1, start_time: '08:00', end_time: '08:45' }],
};

function exam(overrides: Partial<ImportedExam> = {}): ImportedExam {
  return {
    courseName: '高等数学',
    date: '2027-01-05',
    startTime: '14:00',
    endTime: '16:00',
    location: '教一101',
    seatNo: null,
    note: null,
    ...overrides,
  };
}

interface Fixture {
  storage: Storage;
  context: ExamWriteContext;
  courses: Array<{ id: string; name: string }>;
}

async function fixture(timeZone = 'Asia/Shanghai'): Promise<Fixture> {
  const storage = validatedStorage(new MemoryStorage());
  const semester = await createSemester(storage, { userId: 'u1', name: '学期', startDate: '2026-09-07', timeZone });
  const semesterId = String(semester['id']);
  const course = await createCourse(storage, { semesterId, name: '高等数学' });
  return {
    storage,
    context: { userId: 'u1', semesterId, timeZone },
    courses: [{ id: String(course['id']), name: '高等数学' }],
  };
}

const eventsOf = async ({ storage }: Fixture): Promise<EventRow[]> =>
  (await storage.collection<EventRow>('events').getAll()).filter((row) => row.deleted_at === null);

async function plansOf(target: Fixture, exams: readonly ImportedExam[]): Promise<ExamPlan[]> {
  return planExams(exams, await eventsOf(target), target.courses, target.context);
}

async function importExams(target: Fixture, exams: readonly ImportedExam[]): Promise<{ created: number; updated: number }> {
  return writeExams(target.storage, await plansOf(target, exams), target.context);
}

const statusOf = (plans: readonly ExamPlan[]): string[] => plans.map((plan) => plan.status);

test('写入考试：时刻按学期时区换算，关联课程，带考场、座位与默认提醒', async () => {
  const target = await fixture();
  assert.deepEqual(await importExams(target, [exam({ seatNo: '12', note: '期末' })]), { created: 1, updated: 0 });
  const [row] = await eventsOf(target);
  assert.ok(row);
  assert.deepEqual(
    [row.type, row.title, row.on_date, row.start_at, row.end_at, row.start_time, row.end_time],
    ['exam', '高等数学', '2027-01-05', Date.UTC(2027, 0, 5, 6), Date.UTC(2027, 0, 5, 8), '14:00', '16:00'],
  );
  assert.deepEqual(
    [row.semester_id, row.subject, row.location, row.seat_no, row.note, row.countdown, row.manual_done],
    [target.context.semesterId, target.courses[0]?.id, '教一101', '12', '期末', 1, 0],
  );
  assert.deepEqual(await loadEventAdvances(target.storage, row.id), [30]);
});

test('写入考试：别的时区按当地时刻换算，再导入仍认作同一场', async () => {
  const target = await fixture('America/New_York');
  await importExams(target, [exam()]);
  const [row] = await eventsOf(target);
  assert.deepEqual([row?.start_at, row?.end_at], [Date.UTC(2027, 0, 5, 19), Date.UTC(2027, 0, 5, 21)]);
  assert.deepEqual(statusOf(await plansOf(target, [exam()])), ['same']);
});

test('没公布时刻按 09:00 记，只有开始时刻不写结束', async () => {
  const target = await fixture();
  await importExams(target, [exam({ startTime: null, endTime: null }), exam({ date: '2027-01-06', endTime: null })]);
  const rows = (await eventsOf(target)).sort((left, right) => String(left.on_date).localeCompare(String(right.on_date)));
  assert.deepEqual(
    rows.map((row) => [row.start_at, row.end_at, row.start_time, row.end_time]),
    [
      [Date.UTC(2027, 0, 5, 1), null, null, null],
      [Date.UTC(2027, 0, 6, 6), null, null, null],
    ],
  );
});

test('重复导入：完全一致时不写库', async () => {
  const target = await fixture();
  const exams = [exam({ seatNo: '12' }), exam({ courseName: '大学英语', date: '2027-01-06', startTime: null, endTime: null, location: null })];
  await importExams(target, exams);
  const before = await eventsOf(target);
  assert.deepEqual(statusOf(await plansOf(target, exams)), ['same', 'same']);
  assert.deepEqual(await importExams(target, exams), { created: 0, updated: 0 });
  assert.deepEqual(await eventsOf(target), before);
});

test('再次导入只补座位号，其余字段与提醒不动', async () => {
  const target = await fixture();
  await importExams(target, [exam({ note: '期末' })]);
  const [before] = await eventsOf(target);
  assert.ok(before);
  const seated = exam({ startTime: null, endTime: null, location: null, seatNo: '12' });
  assert.deepEqual(statusOf(await plansOf(target, [seated])), ['update']);
  assert.deepEqual(await importExams(target, [seated]), { created: 0, updated: 1 });
  const rows = await eventsOf(target);
  assert.deepEqual(rows, [{ ...before, seat_no: '12', updated_at: rows[0]?.updated_at, rev: rows[0]?.rev, dirty: rows[0]?.dirty }]);
  assert.deepEqual(await loadEventAdvances(target.storage, before.id), [30]);
});

test('只公布开始时刻：没变时保留已填的结束时刻，改了则换掉', async () => {
  const target = await fixture();
  await importExams(target, [exam()]);
  await importExams(target, [exam({ endTime: null, location: '教二202' })]);
  const [kept] = await eventsOf(target);
  assert.deepEqual([kept?.location, kept?.end_at, kept?.end_time], ['教二202', Date.UTC(2027, 0, 5, 8), '16:00']);

  await importExams(target, [exam({ startTime: '15:00', endTime: null })]);
  const [moved] = await eventsOf(target);
  assert.deepEqual([moved?.start_at, moved?.end_at, moved?.start_time, moved?.end_time], [Date.UTC(2027, 0, 5, 7), null, null, null]);
});

test('后来公布时刻：补进已有的一场', async () => {
  const target = await fixture();
  await importExams(target, [exam({ startTime: null, endTime: null })]);
  assert.deepEqual(await importExams(target, [exam()]), { created: 0, updated: 1 });
  const rows = await eventsOf(target);
  assert.deepEqual(rows.map((row) => [row.start_at, row.end_at]), [[Date.UTC(2027, 0, 5, 6), Date.UTC(2027, 0, 5, 8)]]);
});

test('关联课程：全角括号、空白与大小写不影响匹配，对不上不关联', () => {
  const courses = [{ id: 'c-1', name: 'C语言 程序设计（A）' }];
  const context = { semesterId: 'sem-1', timeZone: 'Asia/Shanghai' };
  const plans = planExams([exam({ courseName: 'c语言程序设计(a)' }), exam({ courseName: 'C语言' })], [], courses, context);
  assert.deepEqual(plans.map((plan) => plan.course?.id ?? null), ['c-1', null]);
});

test('手动建的考试标题不同但关联了这门课，认作同一场', async () => {
  const target = await fixture();
  await createEvent(target.storage, {
    userId: 'u1',
    semesterId: target.context.semesterId,
    type: 'exam',
    title: '高数期末',
    onDate: '2027-01-05',
    startAt: Date.UTC(2027, 0, 5, 6),
    subject: target.courses[0]?.id ?? null,
  });
  assert.deepEqual(await importExams(target, [exam()]), { created: 0, updated: 1 });
  assert.deepEqual((await eventsOf(target)).map((row) => [row.title, row.location]), [['高数期末', '教一101']]);
});

test('别的日期、学期、类型与已删除的条目不当同一场', () => {
  const base = { type: 'exam', title: '高等数学', on_date: '2027-01-05', semester_id: 'sem-1' } as const;
  const rows = [
    eventRowOf({ id: 'day', ...base, on_date: '2027-01-06' }),
    eventRowOf({ id: 'semester', ...base, semester_id: 'sem-2' }),
    eventRowOf({ id: 'type', ...base, type: 'todo' }),
    eventRowOf({ id: 'deleted', ...base, deleted_at: 1 }),
  ];
  const context = { semesterId: 'sem-1', timeZone: 'Asia/Shanghai' };
  assert.deepEqual(statusOf(planExams([exam()], rows, [], context)), ['new']);
});

test('同一天同一门课两场：各对应一条，重复导入不多出', async () => {
  const target = await fixture();
  const exams = [exam({ startTime: '08:00', endTime: '10:00', location: '笔试考场' }), exam({ location: '机房' })];
  assert.deepEqual(await importExams(target, exams), { created: 2, updated: 0 });
  assert.deepEqual(statusOf(await plansOf(target, exams)), ['same', 'same']);
});

test('已有下午场，再导入上午与下午两场：下午场不变，只新增上午场', async () => {
  const target = await fixture();
  const afternoon = exam({ location: '机房', seatNo: '12' });
  await importExams(target, [afternoon]);
  const morning = exam({ startTime: '08:00', endTime: '10:00', location: null });
  assert.deepEqual(statusOf(await plansOf(target, [morning, afternoon])), ['new', 'same']);
});

test('AI 识别：带学期与节次发送，结果按草稿校验', async () => {
  const requests: Parameters<AiClient['complete']>[0][] = [];
  const client = {
    complete: async (request: Parameters<AiClient['complete']>[0]) => {
      requests.push(request);
      return JSON.stringify([{ courseName: '高等数学', date: '2027-01-05', startTime: '14:00', endTime: '13:00', seatNo: 3 }]);
    },
  } as unknown as AiClient;
  const result = await recognizeExamsWithAi(client, { text: '<table><tr><td>高等数学</td></tr></table>' }, PARSE_CONTEXT);
  assert.deepEqual(result, {
    exams: [exam({ endTime: null, location: null, seatNo: '3' })],
    warnings: ['「高等数学」结束时刻无法识别，已去掉'],
  });
  const [system, user] = requests[0]?.messages ?? [];
  assert.match(system?.content ?? '', /1 08:00-08:45/);
  assert.match(user?.content ?? '', /高等数学/);
  assert.doesNotMatch(user?.content ?? '', /<td>/);
});

// Node 不给 CommonJS 的 exceljs 生成具名导出，打包后有；动态 import 时补上
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'exceljs' && context.parentURL?.endsWith('/read-matrix.ts') === true
      ? {
          url: `data:text/javascript,${encodeURIComponent(`import ExcelJS from ${JSON.stringify(import.meta.resolve('exceljs'))}; export const Workbook = ExcelJS.Workbook;`)}`,
          shortCircuit: true,
        }
      : next(specifier, context),
});

async function workbookFile(rows: ReadonlyArray<readonly unknown[]>): Promise<File> {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('考试').addRows(rows.map((row) => [...row]));
  return new File([(await workbook.xlsx.writeBuffer()) as ArrayBuffer], '考试.xlsx');
}

test('Excel 文件：文本单元格', async () => {
  const file = await workbookFile([
    ['课程名称', '考试时间', '考场', '座位号'],
    ['高等数学', '2027-01-05 14:00-16:00', '教一101', 12],
  ]);
  assert.deepEqual(parseExamRows(await readMatrix(file), PARSE_CONTEXT).exams, [exam({ seatNo: '12' })]);
});

test('Excel 文件：日期格式的单元格', async () => {
  const file = await workbookFile([
    ['课程名称', '考试日期', '考试时间', '考场'],
    ['高等数学', new Date(Date.UTC(2027, 0, 5)), '14:00-16:00', '教一101'],
  ]);
  assert.deepEqual(parseExamRows(await readMatrix(file), PARSE_CONTEXT), { exams: [exam()], warnings: [] });
});
