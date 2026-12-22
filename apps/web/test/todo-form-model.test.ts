import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage, REMINDER_LIMIT, createEvent, createSemester, ensureUser, setReminder, setReminders, weeksToMask, type EventRow, type ReminderRow } from '@dawn-tick/core';
import {
  advanceChoices,
  blankTodoForm,
  clampWeeks,
  createEventWithReminder,
  eventTypeFor,
  kindDefaults,
  todoFormForCreate,
  todoFormFromEvent,
  todoFormOnCreate,
  loadEventAdvances,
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
