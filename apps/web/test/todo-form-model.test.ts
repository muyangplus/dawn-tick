import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage, REMINDER_LIMIT, REPEAT_MAX_DAYS, addDays, createEvent, createSemester, ensureUser, groupSteps, setReminder, setReminders, weeksToMask, type EventRow, type QuickAddResult, type ReminderRow } from '@dawn-tick/core';
import {
  addStepsOrUndo,
  advanceChoices,
  blankTodoForm,
  clampWeeks,
  createEventWithReminder,
  defaultRepeatUntil,
  eventTypeFor,
  kindDefaults,
  newStep,
  quickAddPatch,
  repeatPatch,
  repeatRuleOf,
  repeatsWeekly,
  repeatUntilProblem,
  showsSteps,
  todoFormForCreate,
  todoFormFromEvent,
  todoFormOnCreate,
  loadEventAdvances,
  sharedTextFields,
  syncEventReminders,
  toggleAdvance,
} from '../src/screens/todo-form-model.ts';
import { eventRowOf } from './kit/app-data.ts';

test('A12 表单类型与关联课程决定条目类型，新建与编辑同一口径', () => {
  assert.equal(eventTypeFor('exam', true), 'exam');
  assert.equal(eventTypeFor('lab', false), 'lab');
  assert.equal(eventTypeFor('homework', false), 'homework');
  assert.equal(eventTypeFor('todo', true), 'todo');
  assert.equal(eventTypeFor('todo', false), 'temp');
});

test('A12 固定的提前量按由近到远列出，已选的不重复成项', () => {
  const minutes = [0, 30, 1440, 4320, 10080];
  assert.deepEqual(advanceChoices([]).map((item) => item.minutes), minutes);
  assert.deepEqual(advanceChoices([10080, 0]).map((item) => item.minutes), minutes);
});

test('A12 编辑时改提前量写回提醒，改为不提醒则删除', async () => {
  const storage = new MemoryStorage();
  await ensureUser(storage, 'u1');
  const semester = await createSemester(storage, { userId: 'u1', name: '学期', startDate: '2026-09-07', timeZone: 'Asia/Shanghai' });
  const event = await createEvent(storage, {
    userId: 'u1',
    semesterId: String(semester['id']),
    type: 'exam',
    title: '期末',
    onDate: '2026-12-30',
    startAt: Date.UTC(2026, 11, 30, 6, 30),
  });
  const id = String(event['id']);
  assert.deepEqual(await loadEventAdvances(storage, id), []);
  await syncEventReminders(storage, 'u1', id, [30]);
  assert.deepEqual(await loadEventAdvances(storage, id), [30]);
  await syncEventReminders(storage, 'u1', id, [24 * 60]);
  assert.deepEqual(await loadEventAdvances(storage, id), [24 * 60]);
  await syncEventReminders(storage, 'u1', id, []);
  assert.deepEqual(await loadEventAdvances(storage, id), []);
});

test('类型默认开关：作业与考试开倒计时，只有作业要手动完成；实验新建默认上课表', () => {
  assert.deepEqual(kindDefaults('homework'), { kind: 'homework', countdown: true, manualDone: true });
  assert.deepEqual(kindDefaults('exam'), { kind: 'exam', countdown: true, manualDone: false });
  assert.deepEqual(kindDefaults('todo'), { kind: 'todo', countdown: false, manualDone: false });
  assert.equal(blankTodoForm('lab', '2026-09-21').showInTimetable, true);
  assert.equal(todoFormForCreate('todo').showInTimetable, false);
  assert.equal('title' in todoFormForCreate('todo'), false, '新建重开不清已填标题');
});

test('编辑回填：时刻按学期时区取原值，周次按掩码展开，节次缺结束时取开始', async () => {
  const storage = new MemoryStorage();
  await ensureUser(storage, 'u1');
  const semester = await createSemester(storage, { userId: 'u1', name: '学期', startDate: '2026-09-07' });
  const row = await createEvent(storage, {
    userId: 'u1',
    type: 'lab',
    title: '物理实验',
    semesterId: String(semester['id']),
    onDate: '2026-09-22',
    startAt: Date.UTC(2026, 8, 22, 6, 30),
    nature: 'lab',
    periodStart: 5,
    weeksMask: 0b101,
    asDayOfWeek: 2,
    showInTimetable: true,
    countdown: true,
  });
  const form = todoFormFromEvent(row as never, { timeZone: 'Asia/Shanghai', totalWeeks: 16, now: 0 });
  assert.equal(form.kind, 'lab');
  assert.equal(form.dueDate, '2026-09-22');
  assert.equal(form.dueTime, '14:30');
  assert.deepEqual(form.advances, []);
  assert.equal(form.advanceLoading, true, '读完原提醒前不能点选');
  assert.deepEqual(form.labWeeks, [1, 3]);
  assert.equal(form.labRepeat, true);
  assert.equal(form.labWeekday, 2);
  assert.deepEqual([form.labPeriodStart, form.labPeriodEnd], ['5', '5']);
  assert.equal(form.showInTimetable, true);
  assert.equal(form.countdown, true);
  assert.equal(form.customTime, false);
});

test('C10 选项之外的提前量单独成项，按远近排列', () => {
  const choices = advanceChoices([2880, 30, 45]);
  assert.deepEqual(choices.map((item) => item.minutes), [0, 30, 45, 1440, 2880, 4320, 10080]);
  assert.match(choices[2]?.label ?? '', /45/);
});

test('点选提前量：再点取消，按远近排列，选满后不再增加', () => {
  assert.deepEqual(toggleAdvance([30], 0), [0, 30]);
  assert.deepEqual(toggleAdvance([0, 30], 30), [0]);
  assert.deepEqual(toggleAdvance([30], 30), []);
  const full = [0, 30, 1440, 4320, 10080];
  assert.equal(full.length, REMINDER_LIMIT);
  assert.deepEqual(toggleAdvance(full, 45), full);
  assert.deepEqual(toggleAdvance(full, 1440), [0, 30, 4320, 10080], '选满后仍可取消');
});

test('C10 提前 1 天、3 天、1 周都能保存', async () => {
  const storage = new MemoryStorage();
  await ensureUser(storage, 'u1');
  for (const minutes of [1440, 4320, 10080]) {
    await syncEventReminders(storage, 'u1', `e-${minutes}`, [minutes]);
    assert.deepEqual(await loadEventAdvances(storage, `e-${minutes}`), [minutes]);
  }
});

test('C10 只改提前量：跳过假日、响铃、振动、免打扰与贪睡都沿用', async () => {
  const storage = new MemoryStorage();
  await ensureUser(storage, 'u1');
  await setReminder(storage, {
    userId: 'u1',
    targetType: 'event',
    targetId: 'e-1',
    advanceMinutes: 30,
    skipHolidays: false,
    sound: false,
    vibrate: false,
    dnd: 2,
    snoozeMinutes: 7,
  });
  await syncEventReminders(storage, 'u1', 'e-1', [1440]);
  const live = (await storage.collection<ReminderRow>('reminders').getAll()).filter((row) => row.deleted_at === null);
  assert.equal(live.length, 1);
  const row = live[0]!;
  assert.deepEqual(
    [row.advance_minutes, row.skip_holidays, row.sound, row.vibrate, row.dnd, row.snooze_minutes],
    [1440, 0, 0, 0, 2, 7],
  );
});

test('条目改成多次提醒：新增的几次沿用原提醒的其他设置', async () => {
  const storage = new MemoryStorage();
  await ensureUser(storage, 'u1');
  await setReminder(storage, { userId: 'u1', targetType: 'event', targetId: 'e-1', advanceMinutes: 30, skipHolidays: false, snoozeMinutes: 7 });
  await syncEventReminders(storage, 'u1', 'e-1', [1440, 30, 0]);
  assert.deepEqual(await loadEventAdvances(storage, 'e-1'), [0, 30, 1440]);
  const live = (await storage.collection<ReminderRow>('reminders').getAll()).filter((row) => row.deleted_at === null);
  assert.deepEqual(live.map((row) => [row.skip_holidays, row.snooze_minutes]), [[0, 7], [0, 7], [0, 7]]);
  await syncEventReminders(storage, 'u1', 'e-1', []);
  assert.deepEqual(await loadEventAdvances(storage, 'e-1'), []);
});

test('读条目提醒：不算关闭的与别的对象的', async () => {
  const storage = new MemoryStorage();
  await ensureUser(storage, 'u1');
  await setReminders(storage, { userId: 'u1', targetType: 'event', targetId: 'e-1', advances: [10, 20], enabled: false });
  await setReminders(storage, { userId: 'u1', targetType: 'course', targetId: 'e-2', advances: [30] });
  assert.deepEqual(await loadEventAdvances(storage, 'e-1'), []);
  assert.deepEqual(await loadEventAdvances(storage, 'e-2'), []);
});

test('新建条目：写入多次提醒，空数组不写提醒；表单默认提前 30 分钟', async () => {
  const storage = new MemoryStorage();
  await ensureUser(storage, 'u1');
  const input = { userId: 'u1', type: 'temp' as const, title: '交材料', onDate: '2026-03-10' };
  const several = await createEventWithReminder(storage, input, [1440, 30]);
  assert.deepEqual(await loadEventAdvances(storage, several), [30, 1440]);
  await createEventWithReminder(storage, input, []);
  assert.equal((await storage.collection('reminders').getAll()).length, 2);
  assert.deepEqual(blankTodoForm('todo', '2026-03-10').advances, [30]);
  assert.deepEqual(todoFormForCreate('exam').advances, [30]);
  assert.equal(blankTodoForm('todo', '2026-03-10').advanceLoading, false);
  assert.equal(todoFormForCreate('exam').advanceLoading, false);
});

test('C4 新建条目时提醒写失败，重试后只有一条', async () => {
  const storage = new MemoryStorage();
  await ensureUser(storage, 'u1');
  const collection = storage.collection.bind(storage);
  let broken = true;
  storage.collection = ((name: Parameters<typeof collection>[0]) => {
    const inner = collection(name);
    if (name !== 'reminders' || !broken) return inner;
    const copy = Object.create(inner) as typeof inner;
    copy.put = async () => {
      broken = false;
      throw new Error('写入失败');
    };
    return copy;
  }) as typeof storage.collection;
  const input = { userId: 'u1', type: 'temp' as const, title: '交材料', onDate: '2026-03-10' };
  await assert.rejects(createEventWithReminder(storage, input, [30]), { message: '写入失败' });
  const id = await createEventWithReminder(storage, input, [30]);
  const live = (await collection('events').getAll() as EventRow[]).filter((row) => row.deleted_at === null);
  assert.deepEqual(live.map((row) => row.id), [id]);
  assert.deepEqual(await loadEventAdvances(storage, id), [30]);
});

test('C11 编辑过别的条目再新建：从空白开始，日期是今天', () => {
  const edited = { ...blankTodoForm('exam', '2026-03-01'), title: '期末考', location: '教三-201', dueDate: '2026-06-20' };
  const form = todoFormOnCreate(edited, {
    kind: 'todo',
    today: '2026-03-10',
    defaultDate: '2026-03-10',
    afterEdit: true,
    totalWeeks: 16,
  });
  assert.deepEqual(form, blankTodoForm('todo', '2026-03-10', 16));
  assert.deepEqual([form.title, form.location, form.dueDate], ['', '', '2026-03-10']);
});

test('C11 取消的新建草稿保留标题；没改过的日期跟到今天，改过的不动', () => {
  const draft = { ...blankTodoForm('todo', '2026-03-09', 16), title: '买书' };
  const context = { kind: 'todo' as const, today: '2026-03-10', defaultDate: '2026-03-09', afterEdit: false, totalWeeks: 10 };
  const next = todoFormOnCreate(draft, context);
  assert.deepEqual([next.title, next.dueDate], ['买书', '2026-03-10']);
  assert.equal(Math.max(...next.labWeeks), 10, '换到更短的学期后周次跟着裁');
  assert.equal(todoFormOnCreate({ ...draft, dueDate: '2026-03-20' }, context).dueDate, '2026-03-20');
});

test('C11 学期只有 10 周时，周次不超过第 10 周', () => {
  assert.deepEqual(clampWeeks([0, 1, 10, 11, 16], 10), [1, 10]);
  assert.deepEqual(clampWeeks([11, 16], null), [11, 16]);
  assert.equal(Math.max(...blankTodoForm('lab', '2026-03-10', 10).labWeeks), 10);
  const context = { timeZone: 'Asia/Shanghai', totalWeeks: 10, now: 0 };
  const once = eventRowOf({ type: 'lab', on_date: '2026-03-10', period_start: 3 });
  assert.equal(Math.max(...todoFormFromEvent(once, context).labWeeks), 10);
  const weekly = { ...once, weeks_mask: weeksToMask([9, 10, 11, 12]), as_day_of_week: 2 };
  assert.deepEqual(todoFormFromEvent(weekly, context).labWeeks, [9, 10]);
});

test('从课程详情新建：预选这门课，编辑过别的条目后也一样；没有预选时沿用草稿', () => {
  const draft = { ...blankTodoForm('todo', '2026-03-10', 16), title: '买书', courseId: 'c-old' };
  const context = { kind: 'exam' as const, today: '2026-03-10', defaultDate: '2026-03-10', totalWeeks: 16 };
  for (const afterEdit of [false, true]) {
    const form = todoFormOnCreate(draft, { ...context, afterEdit, courseId: 'c-1' });
    assert.deepEqual([form.kind, form.courseId], ['exam', 'c-1']);
  }
  assert.equal(todoFormOnCreate(draft, { ...context, afterEdit: false, courseId: null }).courseId, 'c-old');
  assert.equal(todoFormOnCreate(draft, { ...context, afterEdit: true, courseId: null }).courseId, '');
});

test('步骤：不重复的作业总是显示，重复作业与其他类型只在已有步骤时显示', () => {
  const steps = [newStep('查资料')];
  assert.equal(showsSteps({ kind: 'homework', steps: [], labRepeat: false }), true);
  assert.equal(showsSteps({ kind: 'homework', steps: [], labRepeat: true }), false);
  assert.equal(showsSteps({ kind: 'homework', steps, labRepeat: true }), true);
  assert.equal(showsSteps({ kind: 'exam', steps: [], labRepeat: false }), false);
  assert.equal(showsSteps({ kind: 'todo', steps, labRepeat: false }), true);
});

test('按周重复只对实验与作业生效', () => {
  const on = (['lab', 'homework', 'exam', 'todo'] as const).filter((kind) => repeatsWeekly({ kind, labRepeat: true }));
  assert.deepEqual(on, ['lab', 'homework']);
  assert.equal(repeatsWeekly({ kind: 'homework', labRepeat: false }), false);
});

test('打开作业重复：星期取已填日期，周次从那一周到学期末', () => {
  const semester = { start_date: '2026-09-07', total_weeks: 6 };
  const of = (dueDate: string, kind: 'homework' | 'lab' = 'homework') => repeatPatch({ kind, dueDate }, true, semester);
  assert.deepEqual(of('2026-09-24'), { labRepeat: true, labWeekday: 4, labWeeks: [3, 4, 5, 6] });
  assert.deepEqual(of('2026-08-30'), { labRepeat: true, labWeekday: 7, labWeeks: [1, 2, 3, 4, 5, 6] }, '开学前从第 1 周');
  assert.deepEqual(of('2027-01-01'), { labRepeat: true, labWeekday: 5, labWeeks: [6] }, '学期后只剩最后一周');
  assert.deepEqual(of(''), { labRepeat: true });
  assert.deepEqual(of('2026-09-24', 'lab'), { labRepeat: true }, '实验的星期与周次由用户选');
  assert.deepEqual(repeatPatch({ kind: 'homework', dueDate: '2026-09-24' }, true, null), { labRepeat: true, labWeekday: 4 });
  assert.deepEqual(repeatPatch({ kind: 'homework', dueDate: '2026-09-24' }, false, semester), { labRepeat: false });
});

test('再次新建作业不沿用上次的重复，实验沿用', () => {
  const context = { today: '2026-09-10', defaultDate: '2026-09-10', afterEdit: false, totalWeeks: 16 };
  const draft = (kind: 'homework' | 'lab') => ({ ...blankTodoForm(kind, '2026-09-10', 16), labRepeat: true });
  assert.equal(todoFormOnCreate(draft('homework'), { ...context, kind: 'homework' }).labRepeat, false);
  assert.equal(todoFormOnCreate(draft('lab'), { ...context, kind: 'lab' }).labRepeat, true);
});

test('编辑重复作业：回填开关、星期与周次', () => {
  const row = eventRowOf({ type: 'homework', on_date: '2026-09-24', weeks_mask: weeksToMask([3, 5]), as_day_of_week: 4 });
  const form = todoFormFromEvent(row, { timeZone: 'Asia/Shanghai', totalWeeks: 16, now: 0 });
  assert.deepEqual([form.kind, form.labRepeat, form.labWeekday, form.labWeeks], ['homework', true, 4, [3, 5]]);
});

test('步骤草稿：再次新建作业时保留，换成别的类型时清掉', () => {
  const steps = [newStep('查资料')];
  const draft = { ...blankTodoForm('homework', '2026-03-10', 16), steps };
  const context = { today: '2026-03-10', defaultDate: '2026-03-10', afterEdit: false, totalWeeks: 16 };
  assert.deepEqual(todoFormOnCreate(draft, { ...context, kind: 'homework' }).steps, steps);
  assert.deepEqual(todoFormOnCreate(draft, { ...context, kind: 'exam' }).steps, []);
});

test('编辑回填步骤：沿用原 id 与完成状态', () => {
  const steps = [
    eventRowOf({ id: 's-1', parent_id: 'e-1', title: '查资料', done: 1 }),
    eventRowOf({ id: 's-2', parent_id: 'e-1', title: '写初稿' }),
  ];
  const context = { timeZone: 'Asia/Shanghai', totalWeeks: 16, now: 0 };
  const row = eventRowOf({ type: 'homework', on_date: '2026-03-10' });
  assert.deepEqual(todoFormFromEvent(row, { ...context, steps }).steps, [
    { id: 's-1', title: '查资料', done: true },
    { id: 's-2', title: '写初稿', done: false },
  ]);
  assert.deepEqual(todoFormFromEvent(row, context).steps, []);
});

test('新建作业时步骤写失败：条目一起撤掉，重试后只有一份', async () => {
  const storage = new MemoryStorage();
  await ensureUser(storage, 'u1');
  const input = { userId: 'u1', type: 'homework' as const, title: '课程论文', onDate: '2026-03-10' };
  const steps = [newStep('查资料'), newStep('写初稿')];
  const created = async () => ({ id: await createEventWithReminder(storage, input, [30]), userId: 'u1', semesterId: null });
  const collection = storage.collection.bind(storage);
  const first = await created();
  let puts = 0;
  storage.collection = ((name: Parameters<typeof collection>[0]) => {
    const inner = collection(name);
    if (name !== 'events') return inner;
    const copy = Object.create(inner) as typeof inner;
    copy.put = async (value) => {
      puts += 1;
      if (puts === 2) throw new Error('写入失败');
      return inner.put(value);
    };
    return copy;
  }) as typeof storage.collection;
  const live = async (): Promise<EventRow[]> =>
    ((await collection('events').getAll()) as EventRow[]).filter((row) => row.deleted_at === null);
  await assert.rejects(addStepsOrUndo(storage, first, steps), { message: '写入失败' });
  assert.deepEqual(await live(), []);
  assert.deepEqual(await loadEventAdvances(storage, first.id), [], '提醒一起撤掉');

  const second = await created();
  await addStepsOrUndo(storage, second, steps);
  const rows = await live();
  assert.equal(rows.length, 3);
  assert.deepEqual(groupSteps(rows).get(second.id)?.map((row) => row.title), ['查资料', '写初稿']);
});

test('分享文字：一行放得下只填标题，多行时全文留在备注', () => {
  assert.deepEqual(sharedTextFields('  周五交作业 \n'), { title: '周五交作业', note: '' });
  assert.deepEqual(sharedTextFields('\r\n讲座\r\n周三 19:00\r\n'), { title: '讲座', note: '讲座\r\n周三 19:00' });
  assert.deepEqual(sharedTextFields('讲座  \n\n报告厅'), { title: '讲座', note: '讲座  \n\n报告厅' });
  assert.deepEqual(sharedTextFields(' \n '), { title: '', note: '' });
});

test('分享文字：首行超过 60 字时截断标题，备注留全文；表情不截成半个字符', () => {
  const exact = '课'.repeat(60);
  assert.deepEqual(sharedTextFields(exact), { title: exact, note: '' });
  assert.deepEqual(sharedTextFields(`${exact}表`), { title: exact, note: `${exact}表` });

  const emoji = '📚'.repeat(60);
  assert.deepEqual(sharedTextFields(emoji), { title: emoji, note: '' });
  const long = `${'a'.repeat(59)}📚📚`;
  const fields = sharedTextFields(long);
  assert.equal(fields.title, `${'a'.repeat(59)}📚`);
  assert.doesNotMatch(fields.title, /\p{Surrogate}/u);
  assert.equal(fields.note, long);
});

const TODAY = '2026-10-21';

/** 一句话识别的结果：没写的都为空 */
function quickResult(patch: Partial<QuickAddResult>): QuickAddResult {
  return {
    title: '标题', kind: null, date: null, startTime: null, endTime: null, periodStart: null, periodEnd: null,
    courseId: null, location: null, advance: null, ...patch,
  };
}

test('一句话添加：没提到的字段不出现在改动里', () => {
  const form = { ...blankTodoForm('homework', TODAY), courseId: 'c1', note: '原备注', dueTime: '20:00', customTime: true };
  assert.deepEqual(quickAddPatch(form, quickResult({})), { title: '标题' });
  assert.deepEqual(quickAddPatch(form, quickResult({ date: '2026-10-23', courseId: 'c2' })), {
    title: '标题',
    dueDate: '2026-10-23',
    courseId: 'c2',
  });
});

test('一句话添加：换类型时开关取该类型默认，没写或相同时沿用', () => {
  const form = { ...blankTodoForm('todo', TODAY), countdown: true, labRepeat: true };
  for (const kind of ['homework', 'exam', 'lab'] as const) {
    assert.deepEqual(quickAddPatch(form, quickResult({ kind })), {
      title: '标题',
      ...kindDefaults(kind),
      showInTimetable: kind === 'lab',
      labRepeat: false,
    });
  }
  assert.deepEqual(quickAddPatch(form, quickResult({ kind: 'todo' })), { title: '标题' }, '类型相同时不动用户改过的开关');
  const lab = { ...blankTodoForm('lab', TODAY), labRepeat: true };
  assert.deepEqual(quickAddPatch(lab, quickResult({})), { title: '标题' });
  assert.equal(quickAddPatch(lab, quickResult({ kind: 'homework' })).showInTimetable, false);
});

test('一句话添加：单一时刻填时间，区间改为自定义时间', () => {
  const form = { ...blankTodoForm('todo', TODAY), customTime: true };
  assert.deepEqual(quickAddPatch(form, quickResult({ startTime: '15:00' })), { title: '标题', customTime: false, dueTime: '15:00' });
  assert.deepEqual(quickAddPatch(form, quickResult({ startTime: '15:00', endTime: '16:30' })), {
    title: '标题',
    customTime: true,
    dueTime: '15:00',
    startTime: '15:00',
    endTime: '16:30',
  });
  const reversed = quickAddPatch(form, quickResult({ startTime: '15:00', endTime: '15:00' }));
  assert.deepEqual([reversed.customTime, reversed.dueTime, reversed.endTime], [false, '15:00', undefined]);
});

test('一句话添加：实验写节次填节次，只写时刻补 90 分钟；其他类型的节次按起止时刻', () => {
  const lab = blankTodoForm('lab', TODAY);
  const periods = { startTime: '10:00', endTime: '11:40', periodStart: 3, periodEnd: 4 };
  assert.deepEqual(quickAddPatch({ ...lab, customTime: true }, quickResult(periods)), {
    title: '标题',
    customTime: false,
    labPeriodStart: '3',
    labPeriodEnd: '4',
  });
  assert.equal(quickAddPatch(lab, quickResult({ ...periods, periodEnd: null })).labPeriodEnd, '3');

  const clock = quickAddPatch(lab, quickResult({ startTime: '14:00' }));
  assert.deepEqual([clock.customTime, clock.startTime, clock.endTime], [true, '14:00', '15:30']);

  const exam = quickAddPatch(lab, quickResult({ kind: 'exam', ...periods }));
  assert.deepEqual([exam.customTime, exam.startTime, exam.endTime, exam.labPeriodStart], [true, '10:00', '11:40', undefined]);
});

test('一句话添加：考试与实验的地点填地点，日程与作业写进备注开头', () => {
  const location = '教一101';
  for (const kind of ['exam', 'lab'] as const) {
    const patch = quickAddPatch({ ...blankTodoForm('todo', TODAY), note: '原备注' }, quickResult({ kind, location }));
    assert.equal(patch.location, location);
    assert.equal('note' in patch, false);
  }
  for (const kind of ['todo', 'homework'] as const) {
    const form = blankTodoForm(kind, TODAY);
    const patch = quickAddPatch(form, quickResult({ location }));
    assert.equal(patch.note, '地点：教一101');
    assert.equal('location' in patch, false);
    assert.equal(quickAddPatch({ ...form, note: '带学生证' }, quickResult({ location })).note, '地点：教一101\n带学生证');
  }
});

test('一句话添加：提醒换成写明的那一次', () => {
  const form = blankTodoForm('todo', TODAY);
  assert.deepEqual(quickAddPatch(form, quickResult({ advance: 1440 })), { title: '标题', advances: [1440], advanceTouched: true });
  assert.deepEqual(quickAddPatch(form, quickResult({ advance: 0 })).advances, [0]);
});

test('一句话添加：同一句再填一次，备注里的地点不重复', () => {
  const form = blankTodoForm('todo', TODAY);
  const result = quickResult({ location: '教一101' });
  const once = { ...form, ...quickAddPatch(form, result) };
  assert.equal({ ...once, ...quickAddPatch(once, result) }.note, '地点：教一101');
});

test('按日期重复的默认截止：学期最后一天，学期已结束或没有学期时取 90 天后', () => {
  const semester = { start_date: '2026-09-07', total_weeks: 6 };
  assert.equal(defaultRepeatUntil('2026-09-24', semester), '2026-10-18');
  assert.equal(defaultRepeatUntil('2026-09-24', { ...semester, start_date: '2026-09-09' }), '2026-10-18', '学期从周三开始');
  assert.equal(defaultRepeatUntil('2026-10-18', semester), '2026-10-18', '学期最后一天');
  assert.equal(defaultRepeatUntil('2026-10-19', semester), '2027-01-17');
  assert.equal(defaultRepeatUntil('2026-10-19', null), '2027-01-17');
});

test('按日期重复只对日程生效：换成其他类型时两列都为空', () => {
  const form = { repeatFreq: 'week', repeatUntil: '2026-10-18' } as const;
  assert.deepEqual(repeatRuleOf({ kind: 'todo', ...form }), form);
  for (const kind of ['homework', 'exam', 'lab'] as const) {
    assert.deepEqual(repeatRuleOf({ kind, ...form }), { repeatFreq: null, repeatUntil: null });
  }
  assert.deepEqual(repeatRuleOf({ kind: 'todo', repeatFreq: null, repeatUntil: '2026-10-18' }), { repeatFreq: null, repeatUntil: null });
});

test('重复的截止日期：没填、早于首次、超过两年时给出问题，不重复时不检查', () => {
  const problem = (repeatUntil: string, dueDate = '2026-09-24') =>
    repeatUntilProblem({ kind: 'todo', repeatFreq: 'day', repeatUntil, dueDate });
  assert.equal(problem(''), 'missing');
  assert.equal(problem('2026-10-18', ''), 'missing');
  assert.equal(problem('2026-09-23'), 'early');
  assert.equal(problem('2026-09-24'), null, '同一天');
  assert.equal(problem(addDays('2026-09-24', REPEAT_MAX_DAYS)), null);
  assert.equal(problem(addDays('2026-09-24', REPEAT_MAX_DAYS + 1)), 'late');
  assert.equal(repeatUntilProblem({ kind: 'todo', repeatFreq: null, repeatUntil: '', dueDate: '2026-09-24' }), null);
  assert.equal(repeatUntilProblem({ kind: 'exam', repeatFreq: 'day', repeatUntil: '', dueDate: '2026-09-24' }), null);
});

test('编辑回填：重复方式、截止与优先级；没有这几列的旧数据为空', () => {
  const context = { timeZone: 'Asia/Shanghai', totalWeeks: 16, now: 0 };
  const of = (overrides: Partial<EventRow>) => {
    const form = todoFormFromEvent(eventRowOf({ type: 'temp', on_date: '2026-09-24', ...overrides }), context);
    return [form.kind, form.dueDate, form.repeatFreq, form.repeatUntil, form.priority];
  };
  assert.deepEqual(of({ repeat_freq: 'month', repeat_until: '2026-12-24', priority: 1 }), ['todo', '2026-09-24', 'month', '2026-12-24', 1]);
  assert.deepEqual(of({}), ['todo', '2026-09-24', null, '', null]);
  assert.equal(of({ priority: 9 })[4], null, '不认识的优先级按未标');
});

test('再次新建不沿用上次的重复与优先级', () => {
  const draft = { ...blankTodoForm('todo', '2026-09-10', 16), title: '晨跑', repeatFreq: 'day' as const, repeatUntil: '2026-09-20', priority: 1 as const };
  const form = todoFormOnCreate(draft, { kind: 'todo', today: '2026-09-10', defaultDate: '2026-09-10', afterEdit: false, totalWeeks: 16 });
  assert.deepEqual([form.title, form.repeatFreq, form.repeatUntil, form.priority], ['晨跑', null, '', null]);
});
