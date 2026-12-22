import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOLIDAY_CALENDAR,
  builtinHolidayName,
  builtinHolidays,
  builtinWorkdayName,
  builtinWorkdays,
} from '../src/holidays.ts';
import { computeReminders } from '../src/reminders.ts';
import { loadReminderData } from '../src/repository.ts';
import { isWeekend } from '../src/time.ts';
import type { CourseScheduleRow, ReminderRow } from '../src/types.ts';
import { NOW, SEMESTER_ID, USER_ID, createStorage, scheduleRow, seedStorage } from './kit/index.ts';

/** 国办发明电〔2026〕10号：节日、放假日期、放假前一天、放假后一天。 */
const HOLIDAYS_2027: ReadonlyArray<{ name: string; dates: string[]; before: string; after: string }> = [
  { name: '元旦', dates: ['2027-01-01', '2027-01-02', '2027-01-03'], before: '2026-12-31', after: '2027-01-04' },
  {
    name: '春节',
    dates: [
      '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
      '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
    ],
    before: '2027-02-04',
    after: '2027-02-14',
  },
  { name: '清明节', dates: ['2027-04-03', '2027-04-04', '2027-04-05'], before: '2027-04-02', after: '2027-04-06' },
  {
    name: '劳动节',
    dates: ['2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05'],
    before: '2027-04-30',
    after: '2027-05-06',
  },
  { name: '端午节', dates: ['2027-06-09'], before: '2027-06-08', after: '2027-06-10' },
  { name: '中秋节', dates: ['2027-09-15'], before: '2027-09-14', after: '2027-09-16' },
  {
    name: '国庆节',
    dates: [
      '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04',
      '2027-10-05', '2027-10-06', '2027-10-07',
    ],
    before: '2027-09-30',
    after: '2027-10-08',
  },
];

for (const { name, dates, before, after } of HOLIDAYS_2027) {
  test(`2027 年${name}放假 ${dates.length} 天`, () => {
    for (const date of dates) assert.equal(builtinHolidayName(date), name, date);
    assert.equal(builtinHolidayName(before), null, before);
    assert.equal(builtinHolidayName(after), null, after);
  });
}

test('2027 年放假日期没有多余项', () => {
  assert.deepEqual(
    builtinHolidays().filter((date) => date.startsWith('2027-')),
    HOLIDAYS_2027.flatMap((item) => item.dates),
  );
});

test('2027 年调休上班日', () => {
  assert.deepEqual(
    builtinWorkdays()
      .filter((date) => date.startsWith('2027-'))
      .map((date) => [date, builtinWorkdayName(date)]),
    [
      ['2027-01-31', '春节调休上班'],
      ['2027-02-14', '春节调休上班'],
      ['2027-05-08', '劳动节调休上班'],
      ['2027-09-26', '国庆节调休上班'],
      ['2027-10-09', '国庆节调休上班'],
    ],
  );
  assert.equal(builtinWorkdayName('2027-02-13'), null);
});

test('放假表年份不重复', () => {
  const years = HOLIDAY_CALENDAR.map((item) => item.year);
  assert.equal(new Set(years).size, years.length);
});

for (const { year, holidays, workdays } of HOLIDAY_CALENDAR) {
  test(`${year} 年放假表：日期在当年、放假与上班不重叠、上班日为周末`, () => {
    assert.ok(Object.keys(holidays).length > 0);
    for (const date of [...Object.keys(holidays), ...Object.keys(workdays)]) {
      assert.ok(date.startsWith(`${year}-`), date);
      assert.equal(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), date);
    }
    for (const date of Object.keys(workdays)) {
      assert.ok(!Object.hasOwn(holidays, date), `${date} 同时为放假与上班`);
      assert.ok(isWeekend(date), `${date} 不是周末`);
    }
  });
}

test('跨年学期：元旦周五的课不展开也不提醒，前后两周照常', async () => {
  const storage = createStorage();
  await seedStorage(storage);
  // 学期 2026-09-07 开学：第 16、17、18 周的周五为 12-25、01-01、01-08
  await storage
    .collection<CourseScheduleRow>('course_schedules')
    .put(scheduleRow('s-fri', 'c-3', [16, 17, 18], { day_of_week: 5, period_start: 1, period_end: 2 }));
  const rule: ReminderRow = {
    id: 'r-fri',
    user_id: USER_ID,
    target_type: 'schedule',
    target_id: 's-fri',
    advance_minutes: 10,
    enabled: 1,
    skip_holidays: 1,
    sound: 1,
    vibrate: 1,
    dnd: 0,
    snooze_minutes: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    rev: 0,
    dirty: 0,
  };
  await storage.collection<ReminderRow>('reminders').put(rule);

  const data = await loadReminderData(storage, SEMESTER_ID, '2026-12-25', '2027-01-08');
  assert.ok(data !== undefined);
  assert.deepEqual(
    data.dayKinds.filter((kind) => kind.on_date === '2027-01-01'),
    [{ on_date: '2027-01-01', type: 'holiday', as_day_of_week: null, source: 'builtin' }],
  );

  assert.deepEqual(
    data.occurrences.filter((item) => item.scheduleId === 's-fri').map((item) => item.date),
    ['2026-12-25', '2027-01-08'],
  );

  const items = computeReminders({
    ...data,
    now: Date.UTC(2026, 11, 24),
    horizonMs: 30 * 24 * 60 * 60 * 1000,
  });
  // 08:00（Asia/Shanghai）上课，提前 10 分钟即前一日 23:50Z
  assert.deepEqual(
    items.map((item) => item.triggerAt),
    [Date.UTC(2026, 11, 24, 23, 50), Date.UTC(2027, 0, 7, 23, 50)],
  );
});
