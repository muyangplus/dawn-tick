import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_HOLIDAYS,
  effectiveHolidays,
  setPresetOverride,
  validateHolidays,
  type HolidayYear,
} from '../src/config/index.ts';
import {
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

afterEach(() => {
  setPresetOverride(null);
});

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

test('内置放假安排：年份升序不重复，每年都有放假', () => {
  const years = BUILTIN_HOLIDAYS.map((item) => item.year);
  assert.deepEqual(years, [...new Set(years)].sort((left, right) => left - right));
  assert.ok(years.includes(2026) && years.includes(2027));
  assert.equal(effectiveHolidays(), BUILTIN_HOLIDAYS);
});

for (const { year, holidays, workdays } of BUILTIN_HOLIDAYS) {
  test(`${year} 年放假安排：放假与上班不重叠、上班日为周末`, () => {
    assert.ok(holidays.length > 0);
    for (const { date } of workdays) {
      assert.ok(!holidays.some(({ from, to }) => from <= date && date <= to), `${date} 同时为放假与上班`);
      assert.ok(isWeekend(date), `${date} 不是周末`);
    }
  });
}

/** 假想的 2028 年安排：元旦从 2027-12-31 放起。 */
const YEAR_2028: HolidayYear = {
  year: 2028,
  source: '2028 年安排（测试）',
  holidays: [
    { name: '元旦', from: '2027-12-31', to: '2028-01-02' },
    { name: '春节', from: '2028-01-25', to: '2028-02-01' },
  ],
  workdays: [{ date: '2028-02-05', name: '春节调休上班' }],
};

/** 假想的 2027 年安排：元旦只放两天，01-08 加放一天。 */
const YEAR_2027: HolidayYear = {
  year: 2027,
  source: '2027 年安排（测试）',
  holidays: [
    { name: '元旦', from: '2027-01-02', to: '2027-01-03' },
    { name: '临时放假', from: '2027-01-08', to: '2027-01-08' },
  ],
  workdays: [{ date: '2027-01-09', name: '临时调休上班' }],
};

const ofYear = (dates: string[], year: number) => dates.filter((date) => date.startsWith(`${year}-`));

test('validateHolidays：合法安排按年份升序返回，去掉多余字段', () => {
  assert.deepEqual(validateHolidays([{ ...YEAR_2028, note: '多余' }, YEAR_2027]), [YEAR_2027, YEAR_2028]);
  assert.deepEqual(validateHolidays([{ ...YEAR_2028, workdays: [] }])[0]?.workdays, []);
  const leap = { ...YEAR_2028, holidays: [{ name: '闰日', from: '2028-02-29', to: '2028-02-29' }] };
  assert.equal(validateHolidays([leap])[0]?.holidays[0]?.from, '2028-02-29');
  const lastDecember = { ...YEAR_2028, workdays: [{ date: '2027-12-26', name: '元旦调休上班' }] };
  assert.equal(validateHolidays([lastDecember])[0]?.workdays[0]?.date, '2027-12-26');
});

const withRange = (from: unknown, to: unknown, name: unknown = '元旦') => [
  { ...YEAR_2028, holidays: [{ name, from, to }] },
];
const withWorkday = (workday: unknown) => [{ ...YEAR_2028, workdays: [workday] }];
const without = (key: keyof HolidayYear) => [{ ...YEAR_2028, [key]: undefined }];

const INVALID_HOLIDAYS: ReadonlyArray<[string, unknown, RegExp]> = [
  ['不是数组', { 2028: YEAR_2028 }, /应为数组/],
  ['日期不存在', withRange('2028-02-30', '2028-03-01'), /不是有效日期：2028-02-30/],
  ['平年 2 月 29 日', [{ ...YEAR_2027, workdays: [{ date: '2027-02-29', name: '调休' }] }], /不是有效日期/],
  ['日期未补零', withRange('2028-1-1', '2028-01-02'), /不是有效日期/],
  ['属于上一年 11 月', withRange('2027-11-30', '2028-01-01'), /不属于 2028 年：2027-11-30/],
  ['属于下一年', withRange('2028-12-31', '2029-01-01'), /不属于 2028 年：2029-01-01/],
  ['上班日不属于该年', withWorkday({ date: '2026-12-27', name: '调休' }), /不属于 2028 年/],
  ['区间颠倒', withRange('2028-01-03', '2028-01-01'), /to 早于 from/],
  ['年份重复', [YEAR_2028, YEAR_2028], /年份重复：2028/],
  ['年份不是整数', [{ ...YEAR_2028, year: '2028' }], /year 不合法/],
  ['缺 year', without('year'), /year 不合法/],
  ['缺 source', without('source'), /source/],
  ['缺 holidays', without('holidays'), /holidays 应为非空数组/],
  ['holidays 为空', [{ ...YEAR_2028, holidays: [] }], /holidays 应为非空数组/],
  ['缺 workdays', without('workdays'), /workdays 应为数组/],
  ['区间缺 name', withRange('2028-01-01', '2028-01-02', ''), /name/],
  ['区间缺 to', withRange('2028-01-01', undefined), /to/],
  ['上班日缺 date', withWorkday({ name: '调休' }), /date/],
];

for (const [title, input, reason] of INVALID_HOLIDAYS) {
  test(`validateHolidays：${title}时抛错`, () => {
    assert.throws(() => validateHolidays(input), reason);
  });
}

test('覆盖新增 2028 年：当年生效，2026、2027 年不变', () => {
  const before = { holidays: builtinHolidays(), workdays: builtinWorkdays() };
  assert.equal(builtinHolidayName('2028-01-25'), null);

  assert.equal(setPresetOverride({ holidays: [YEAR_2028] }).applied, true);
  assert.deepEqual(effectiveHolidays().map((item) => item.year), [2026, 2027, 2028]);
  assert.equal(builtinHolidayName('2028-01-25'), '春节');
  assert.equal(builtinHolidayName('2028-02-02'), null);
  assert.equal(builtinWorkdayName('2028-02-05'), '春节调休上班');
  assert.deepEqual(
    builtinHolidays().filter((date) => date < '2027-12-31'),
    before.holidays,
  );
  assert.deepEqual(
    builtinWorkdays().filter((date) => date < '2028-01-01'),
    before.workdays,
  );
});

test('覆盖替换 2027 年：整年换掉，2026 年不变', () => {
  const holidays2026 = ofYear(builtinHolidays(), 2026);
  setPresetOverride({ holidays: [YEAR_2027] });
  assert.deepEqual(ofYear(builtinHolidays(), 2027), ['2027-01-02', '2027-01-03', '2027-01-08']);
  assert.deepEqual(ofYear(builtinWorkdays(), 2027), ['2027-01-09']);
  assert.deepEqual(ofYear(builtinHolidays(), 2026), holidays2026);
  assert.equal(BUILTIN_HOLIDAYS.find((item) => item.year === 2027)?.holidays.length, HOLIDAYS_2027.length);
});

test('非法覆盖：保持内置或已生效的安排', () => {
  const invalid = withRange('2028-02-30', '2028-03-01');
  const rejected = setPresetOverride({ holidays: invalid, version: '9.9.9' });
  assert.equal(rejected.applied, false);
  assert.match(String(rejected.reason), /不是有效日期/);
  assert.equal(effectiveHolidays(), BUILTIN_HOLIDAYS);

  setPresetOverride({ holidays: [YEAR_2028] });
  assert.equal(setPresetOverride({ holidays: invalid }).applied, false);
  assert.equal(builtinHolidayName('2028-01-25'), '春节');
});

test('setPresetOverride(null)：放假安排恢复内置', () => {
  const before = builtinHolidays();
  setPresetOverride({ holidays: [YEAR_2027, YEAR_2028] });
  assert.notDeepEqual(builtinHolidays(), before);
  setPresetOverride(null);
  assert.deepEqual(builtinHolidays(), before);
  assert.equal(builtinHolidayName('2027-01-01'), '元旦');
  assert.equal(builtinWorkdayName('2028-02-05'), null);
});

test('跨年日期以后一年的通知为准，与给出顺序无关', () => {
  // 2027 年通知：12-31 上班、12-25 放假；2028 年通知相反
  const year2027: HolidayYear = {
    ...YEAR_2027,
    holidays: [{ name: '年末放假', from: '2027-12-25', to: '2027-12-26' }],
    workdays: [{ date: '2027-12-31', name: '年末上班' }],
  };
  const year2028: HolidayYear = { ...YEAR_2028, workdays: [{ date: '2027-12-25', name: '元旦调休上班' }] };
  for (const holidays of [[year2027, year2028], [year2028, year2027]]) {
    setPresetOverride({ holidays });
    assert.equal(builtinHolidayName('2027-12-31'), '元旦');
    assert.equal(builtinWorkdayName('2027-12-31'), null);
    assert.equal(builtinWorkdayName('2027-12-25'), '元旦调休上班');
    assert.equal(builtinHolidayName('2027-12-25'), null);
    assert.equal(builtinHolidayName('2027-12-26'), '年末放假', '后一年没提到的日期不变');
  }
});

/** 学期内周五 1-2 节的课（12-25、01-01、01-08），带提前 10 分钟、放假不提醒的规则。 */
async function loadFridayLesson() {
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
  const items = computeReminders({
    ...data,
    now: Date.UTC(2026, 11, 24),
    horizonMs: 30 * 24 * 60 * 60 * 1000,
  });
  return {
    dayKinds: data.dayKinds,
    dates: data.occurrences.filter((item) => item.scheduleId === 's-fri').map((item) => item.date),
    triggers: items.map((item) => item.triggerAt),
  };
}

test('跨年学期：元旦周五的课不展开也不提醒，前后两周照常', async () => {
  const { dayKinds, dates, triggers } = await loadFridayLesson();
  assert.deepEqual(
    dayKinds.filter((kind) => kind.on_date === '2027-01-01'),
    [{ on_date: '2027-01-01', type: 'holiday', as_day_of_week: null, source: 'builtin' }],
  );

  assert.deepEqual(dates, ['2026-12-25', '2027-01-08']);
  // 08:00（Asia/Shanghai）上课，提前 10 分钟即前一日 23:50Z
  assert.deepEqual(triggers, [Date.UTC(2026, 11, 24, 23, 50), Date.UTC(2027, 0, 7, 23, 50)]);
});

test('覆盖 2027 年安排后：展开与提醒按新的放假日期', async () => {
  setPresetOverride({ holidays: [YEAR_2027] });
  const { dayKinds, dates, triggers } = await loadFridayLesson();
  assert.deepEqual(
    dayKinds.filter((kind) => kind.on_date >= '2027-01-01').map((kind) => [kind.on_date, kind.type]),
    [
      ['2027-01-02', 'holiday'],
      ['2027-01-03', 'holiday'],
      ['2027-01-08', 'holiday'],
    ],
  );
  assert.deepEqual(dates, ['2026-12-25', '2027-01-01']);
  assert.deepEqual(triggers, [Date.UTC(2026, 11, 24, 23, 50), Date.UTC(2026, 11, 31, 23, 50)]);
});
