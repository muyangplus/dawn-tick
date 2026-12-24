import { readMetaMany, type Collection, type Storage, type StoreName } from './storage.ts';
import { isDateText, isValidTimeZone } from './time.ts';
import { MAX_PERIODS } from './timetable.ts';

const EVENT_TYPES = ['exam', 'todo', 'temp', 'homework', 'lab', 'reschedule', 'holiday', 'makeup', 'workday'] as const;
/** 用户自己的条目，不含调课与假日记录 */
const ENTRY_TYPES = ['exam', 'todo', 'temp', 'homework', 'lab'] as const;
const REPEAT_FREQS = ['day', 'week', 'month'] as const;
const EVENT_NATURES = ['course', 'lab'] as const;
const ACTIONS = ['move', 'cancel', 'room_change', 'add'] as const;
const SOURCES = ['builtin', 'manual', 'from_school'] as const;
const SECTIONS = ['am', 'pm', 'night'] as const;
const TARGET_TYPES = ['course', 'schedule', 'event'] as const;
const DAY_KINDS = ['holiday', 'makeup', 'workday'] as const;

/** 提醒最多提前多少分钟（7 天），与 007_reminder_advance.sql 的 CHECK 一致。 */
export const REMINDER_ADVANCE_MAX = 7 * 24 * 60;

export interface Violation {
  store: StoreName;
  key: string | null;
  rule: string;
  message: string;
}

export class ValidationError extends Error {
  readonly violations: Violation[];

  constructor(violations: Violation[]) {
    super(violations.map((item) => `${item.store}.${item.rule}: ${item.message}`).join('; '));
    this.name = 'ValidationError';
    this.violations = violations;
  }
}

type Row = Record<string, unknown>;

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function optionalText(value: unknown): boolean {
  return value === null || value === undefined || typeof value === 'string';
}

function optionalInt(value: unknown): boolean {
  return value === null || value === undefined || isInt(value);
}

function inRange(value: unknown, min: number, max: number): boolean {
  return isInt(value) && value >= min && value <= max;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const LOOSE_TIME_RE = /^\d{2}:\d{2}$/;
const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function isDate(strict: boolean, value: unknown): value is string {
  return isText(value) && (strict ? isDateText(value) : DATE_RE.test(value));
}

function isTime(strict: boolean, value: unknown): value is string {
  return isText(value) && (strict ? TIME_RE : LOOSE_TIME_RE).test(value);
}

/** 按日期重复：只有日程能用，起止日期都要有；日期清单是逗号分隔的 YYYY-MM-DD。 */
function checkRepeat(out: Violation[], store: StoreName, key: string | null, row: Row, strict: boolean): void {
  const freq = row['repeat_freq'] ?? null;
  const until = row['repeat_until'] ?? null;
  if (freq === null) {
    if (until !== null) push(out, store, key, 'repeat_until', '不重复时不能设置');
  } else {
    const start = row['on_date'];
    if (!REPEAT_FREQS.includes(freq as never)) push(out, store, key, 'repeat_freq', '必须是 day / week / month');
    if (row['type'] !== 'todo' && row['type'] !== 'temp') push(out, store, key, 'repeat_freq', '仅日程可设置');
    if (!isDate(strict, start)) push(out, store, key, 'on_date', '重复的日程必须给出日期');
    if (!isDate(strict, until)) push(out, store, key, 'repeat_until', '必须是 YYYY-MM-DD');
    else if (isText(start) && until < start) push(out, store, key, 'repeat_until', '不能早于首次日期');
  }
  for (const field of ['done_dates', 'skip_dates']) {
    const value = row[field];
    if (value === undefined || value === '') continue;
    if (!isText(value) || !value.split(',').every((date) => isDate(strict, date))) push(out, store, key, field, '必须是逗号分隔的日期');
  }
}

function push(out: Violation[], store: StoreName, key: string | null, rule: string, message: string): void {
  out.push({ store, key, rule, message });
}

/** 自定义时间：两个要么都空，要么都是 HH:MM 且结束晚于开始。 */
function pushClockRange(out: Violation[], store: StoreName, key: string | null, row: Row, strict: boolean): void {
  const start = row['start_time'];
  const end = row['end_time'];
  const hasStart = start !== null && start !== undefined;
  const hasEnd = end !== null && end !== undefined;
  if (!hasStart && !hasEnd) return;
  if (!hasStart || !hasEnd) {
    push(out, store, key, 'start_time', '自定义时间需要同时给出开始与结束');
    return;
  }
  if (!isTime(strict, start)) push(out, store, key, 'start_time', '必须是 HH:MM');
  if (!isTime(strict, end)) push(out, store, key, 'end_time', '必须是 HH:MM');
  if (isTime(strict, start) && isTime(strict, end) && end <= start) {
    push(out, store, key, 'end_time', '结束时间必须晚于开始时间');
  }
}

/**
 * 逐条校验，唯一性通过既有数据比对。规则与 001_init.sql 的约束对齐。
 * `strict` 另外要求日期真实存在、时刻不超过 23:59、时区有效，用于外来数据；已删除的行不查这几项。
 * 存储写入时只看格式：库里早先的坏行仍要能改正、停用和删除。
 */
export function validateRow(store: StoreName, row: Row, options: { strict?: boolean } = {}): Violation[] {
  const out: Violation[] = [];
  const strict = options.strict !== false && alive(row);
  const rawKey = row['id'] ?? row['key'];
  const key = typeof rawKey === 'string' ? rawKey : null;

  if (store !== 'app_meta') {
    const primary = typeof row['id'] === 'string' ? row['id'] : null;
    if (primary === null || primary.length === 0) push(out, store, key, '主键', 'id 必须是非空字符串');
    if (!isInt(row['created_at'])) push(out, store, key, 'created_at', '必须是整数');
    if (!isInt(row['updated_at'])) push(out, store, key, 'updated_at', '必须是整数');
    if (!optionalInt(row['deleted_at'])) push(out, store, key, 'deleted_at', '必须是整数或空');
    if (row['rev'] !== undefined && !isInt(row['rev'])) push(out, store, key, 'rev', '必须是整数');
    if (row['dirty'] !== undefined && !isInt(row['dirty'])) push(out, store, key, 'dirty', '必须是整数');
  }

  switch (store) {
    case 'users':
      if (!isText(row['nickname']) || row['nickname'].length === 0) {
        push(out, store, key, 'nickname', '必须是非空字符串');
      }
      break;

    case 'semesters': {
      if (!isText(row['user_id']) || row['user_id'].length === 0) push(out, store, key, 'user_id', '必须是非空字符串');
      if (!isText(row['name']) || row['name'].length === 0) push(out, store, key, 'name', '必须是非空字符串');
      if (!isDate(strict, row['start_date'])) {
        push(out, store, key, 'start_date', '必须是 YYYY-MM-DD');
      }
      if (!inRange(row['total_weeks'], 1, 30)) push(out, store, key, 'total_weeks', '必须在 1..30');
      if (!isText(row['time_zone']) || row['time_zone'].length === 0) {
        push(out, store, key, 'time_zone', '必须是非空字符串');
      } else if (strict && !isValidTimeZone(row['time_zone'])) {
        push(out, store, key, 'time_zone', '不是有效的时区');
      }
      if (row['is_active'] !== 0 && row['is_active'] !== 1) push(out, store, key, 'is_active', '必须是 0 或 1');
      break;
    }

    case 'time_slots': {
      if (!isText(row['semester_id'])) push(out, store, key, 'semester_id', '必须是非空字符串');
      if (!inRange(row['period_no'], 1, MAX_PERIODS)) push(out, store, key, 'period_no', `必须在 1..${MAX_PERIODS}`);
      if (!isTime(strict, row['start_time'])) {
        push(out, store, key, 'start_time', '必须是 HH:MM');
      }
      if (!isTime(strict, row['end_time'])) {
        push(out, store, key, 'end_time', '必须是 HH:MM');
      }
      if (row['section'] !== null && row['section'] !== undefined && !SECTIONS.includes(row['section'] as never)) {
        push(out, store, key, 'section', '必须是 am / pm / night');
      }
      break;
    }

    case 'courses': {
      if (!isText(row['semester_id'])) push(out, store, key, 'semester_id', '必须是非空字符串');
      if (!isText(row['name']) || row['name'].length === 0) push(out, store, key, 'name', '必须是非空字符串');
      if (!isText(row['color']) || !COLOR_RE.test(row['color'])) {
        push(out, store, key, 'color', '必须是 #RRGGBB');
      }
      if (row['credits'] !== null && row['credits'] !== undefined) {
        if (typeof row['credits'] !== 'number' || row['credits'] < 0) {
          push(out, store, key, 'credits', '必须是非负数或空');
        }
      }
      if (!optionalText(row['short_name'])) push(out, store, key, 'short_name', '必须是字符串或空');
      break;
    }

    case 'course_schedules': {
      if (!isText(row['course_id'])) push(out, store, key, 'course_id', '必须是非空字符串');
      if (!inRange(row['day_of_week'], 1, 7)) push(out, store, key, 'day_of_week', '必须在 1..7');
      if (!inRange(row['period_start'], 1, MAX_PERIODS)) push(out, store, key, 'period_start', `必须在 1..${MAX_PERIODS}`);
      if (!inRange(row['period_end'], 1, MAX_PERIODS)) push(out, store, key, 'period_end', `必须在 1..${MAX_PERIODS}`);
      if (isInt(row['period_start']) && isInt(row['period_end']) && row['period_end'] < row['period_start']) {
        push(out, store, key, 'period_end', '必须大于等于 period_start');
      }
      if (!isInt(row['weeks_mask']) || row['weeks_mask'] <= 0) {
        push(out, store, key, 'weeks_mask', '必须是正整数');
      }
      pushClockRange(out, store, key, row, strict);
      break;
    }

    case 'reminders': {
      if (!isText(row['user_id'])) push(out, store, key, 'user_id', '必须是非空字符串');
      if (!TARGET_TYPES.includes(row['target_type'] as never)) {
        push(out, store, key, 'target_type', '必须是 course / schedule / event');
      }
      if (!isText(row['target_id']) || row['target_id'].length === 0) {
        push(out, store, key, 'target_id', '必须是非空字符串');
      }
      if (!inRange(row['advance_minutes'], 0, REMINDER_ADVANCE_MAX)) {
        push(out, store, key, 'advance_minutes', `必须在 0..${REMINDER_ADVANCE_MAX}`);
      }
      for (const flag of ['enabled', 'skip_holidays', 'sound', 'vibrate']) {
        if (row[flag] !== 0 && row[flag] !== 1) push(out, store, key, flag, '必须是 0 或 1');
      }
      if (!inRange(row['dnd'], 0, 2)) push(out, store, key, 'dnd', '必须是 0 / 1 / 2');
      if (row['snooze_minutes'] !== null && row['snooze_minutes'] !== undefined) {
        if (!inRange(row['snooze_minutes'], 1, 120)) push(out, store, key, 'snooze_minutes', '必须在 1..120');
      }
      break;
    }

    case 'events': {
      const type = row['type'];
      if (!EVENT_TYPES.includes(type as never)) push(out, store, key, 'type', '取值不在允许集合内');
      if (!isText(row['title']) || row['title'].length === 0) push(out, store, key, 'title', '必须是非空字符串');
      if (row['parent_id'] !== null && row['parent_id'] !== undefined && row['parent_id'] === row['id']) {
        push(out, store, key, 'parent_id', '不能指向自身');
      }
      if (row['priority'] !== null && row['priority'] !== undefined) {
        if (!ENTRY_TYPES.includes(type as never)) push(out, store, key, 'priority', '仅日程、作业、考试与实验可设置');
        else if (!inRange(row['priority'], 1, 3)) push(out, store, key, 'priority', '必须在 1..3');
      }
      // due_at（截止时刻）对所有类型开放：实验/考试/日程关联课程后也会带截止时间
      if (
        row['subject'] !== null &&
        row['subject'] !== undefined &&
        !['exam', 'todo', 'homework', 'lab'].includes(type as string)
      ) {
        push(out, store, key, 'subject', '仅考试、待办、作业与实验可设置');
      }
      if (row['seat_no'] !== null && row['seat_no'] !== undefined && type !== 'exam') {
        push(out, store, key, 'seat_no', '仅考试可设置');
      }
      for (const flag of ['countdown', 'manual_done', 'show_in_timetable']) {
        if (row[flag] !== undefined && row[flag] !== 0 && row[flag] !== 1) {
          push(out, store, key, flag, '必须是 0 或 1');
        }
      }
      if (row['nature'] !== null && row['nature'] !== undefined && !EVENT_NATURES.includes(row['nature'] as never)) {
        push(out, store, key, 'nature', '必须是 course / lab');
      }
      for (const field of ['period_start', 'period_end']) {
        if (row[field] === null || row[field] === undefined) continue;
        if (type !== 'lab') push(out, store, key, field, '仅实验可设置');
        else if (!inRange(row[field], 1, MAX_PERIODS)) push(out, store, key, field, `必须在 1..${MAX_PERIODS}`);
      }
      if (
        isInt(row['period_start']) &&
        isInt(row['period_end']) &&
        row['period_end'] < row['period_start']
      ) {
        push(out, store, key, 'period_end', '必须大于等于 period_start');
      }
      if (row['weeks_mask'] !== null && row['weeks_mask'] !== undefined) {
        if (type !== 'lab' && type !== 'homework') push(out, store, key, 'weeks_mask', '仅实验与作业可设置');
        else if (!isInt(row['weeks_mask']) || row['weeks_mask'] <= 0) {
          push(out, store, key, 'weeks_mask', '必须是正整数');
        }
      }
      if (row['done_mask'] !== undefined && (!isInt(row['done_mask']) || row['done_mask'] < 0)) {
        push(out, store, key, 'done_mask', '必须是非负整数');
      }
      checkRepeat(out, store, key, row, strict);
      if (type === 'lab' && !isDate(strict, row['on_date'])) {
        push(out, store, key, 'on_date', '实验必须给出日期');
      }
      if (type === 'lab' && row['period_start'] === null) {
        push(out, store, key, 'period_start', '实验必须给出节次');
      }
      pushClockRange(out, store, key, row, strict);
      if (row['source'] !== null && row['source'] !== undefined && !SOURCES.includes(row['source'] as never)) {
        push(out, store, key, 'source', '必须是 builtin / manual / from_school');
      }
      if (type === 'reschedule') {
        if (!isText(row['ref_schedule_id'])) push(out, store, key, 'ref_schedule_id', '调课必须关联排课');
        if (!ACTIONS.includes(row['action'] as never)) push(out, store, key, 'action', '调课必须给出动作');
        if (row['action'] === 'move' && !isText(row['new_date'])) {
          push(out, store, key, 'new_date', '改期必须给出新日期');
        }
        if (row['new_period_start'] !== null && row['new_period_start'] !== undefined && !inRange(row['new_period_start'], 1, MAX_PERIODS)) {
          push(out, store, key, 'new_period_start', `必须在 1..${MAX_PERIODS}`);
        }
        if (row['new_period_end'] !== null && row['new_period_end'] !== undefined && !inRange(row['new_period_end'], 1, MAX_PERIODS)) {
          push(out, store, key, 'new_period_end', `必须在 1..${MAX_PERIODS}`);
        }
        if (
          isInt(row['new_period_start']) &&
          isInt(row['new_period_end']) &&
          row['new_period_end'] < row['new_period_start']
        ) {
          push(out, store, key, 'new_period_end', '必须大于等于 new_period_start');
        }
      }
      if (DAY_KINDS.includes(type as never)) {
        if (!isDate(strict, row['on_date'])) {
          push(out, store, key, 'on_date', '假期与调休必须给出 YYYY-MM-DD');
        }
      }
      if (type === 'makeup' && !inRange(row['as_day_of_week'], 1, 7)) {
        push(out, store, key, 'as_day_of_week', '调休补课必须给出星期');
      }
      break;
    }

    case 'app_meta':
      if (!isText(row['key']) || row['key'].length === 0) push(out, store, key, 'key', '必须是非空字符串');
      if (!isText(row['value'])) push(out, store, key, 'value', '必须是字符串');
      break;
  }

  return out;
}

function alive(row: Row): boolean {
  return row['deleted_at'] === null || row['deleted_at'] === undefined;
}

interface UniqueRule {
  /** 违反时报的规则名（对应索引名） */
  rule: string;
  message: string;
  /** 参与唯一约束的行给出键，不参与返回 null */
  key: (row: Row) => string | null;
}

/** 唯一性规则，对应 001_init.sql 中的部分唯一索引。 */
const UNIQUE_RULES: Partial<Record<StoreName, UniqueRule>> = {
  semesters: {
    rule: 'ux_semesters_active',
    message: '每个用户只能有一个当前学期',
    key: (row) => (row['is_active'] === 1 ? String(row['user_id']) : null),
  },
  time_slots: {
    rule: 'ux_time_slots',
    message: '同一学期节次不能重复',
    key: (row) => `${String(row['semester_id'])}|${String(row['period_no'])}`,
  },
  events: {
    rule: 'ux_events_day_kind',
    message: '同一学期同一天只能有一条假期或调休判定',
    key: (row) =>
      DAY_KINDS.includes(row['type'] as never) ? `${String(row['semester_id'])}|${String(row['on_date'])}` : null,
  },
};

/**
 * 一批行写入后的唯一性：库里现有行（被本批同 id 覆盖的除外）与本批之间、本批内部都不能撞键。
 * 只读一次全表，批量导入不再是 O(n²)。
 */
export async function validateUniquenessBatch(
  storage: Storage,
  store: StoreName,
  rows: readonly Row[],
): Promise<Violation[]> {
  const rule = UNIQUE_RULES[store];
  const out: Violation[] = [];
  if (rule === undefined) return out;
  const candidates = rows.filter((row) => alive(row) && rule.key(row) !== null);
  if (candidates.length === 0) return out;

  const incoming = new Set(rows.map((row) => String(row['id'])));
  const taken = new Map<string, string>();
  for (const other of await storage.collection<Row>(store).getAll()) {
    if (!alive(other) || incoming.has(String(other['id']))) continue;
    const key = rule.key(other);
    if (key !== null) taken.set(key, String(other['id']));
  }
  for (const row of candidates) {
    const key = rule.key(row) as string;
    const id = typeof row['id'] === 'string' ? row['id'] : null;
    const holder = taken.get(key);
    if (holder !== undefined && holder !== id) push(out, store, id, rule.rule, rule.message);
    else taken.set(key, String(row['id']));
  }
  return out;
}

/**
 * 增量唯一性索引：一次读表后逐行检查、接受，供逐行决定取舍的批量导入使用。
 * 与 `validateUniquenessBatch` 同一套规则。
 */
export class UniqueIndex {
  private readonly keyById = new Map<string, string>();
  private readonly holderByKey = new Map<string, string>();

  private readonly store: StoreName;
  private readonly rule: UniqueRule | undefined;

  private constructor(store: StoreName, rule: UniqueRule | undefined) {
    this.store = store;
    this.rule = rule;
  }

  static async load(storage: Storage, store: StoreName): Promise<UniqueIndex> {
    const rule = UNIQUE_RULES[store];
    const index = new UniqueIndex(store, rule);
    if (rule !== undefined) {
      for (const row of await storage.collection<Row>(store).getAll()) index.accept(row);
    }
    return index;
  }

  check(row: Row): Violation[] {
    if (this.rule === undefined || !alive(row)) return [];
    const key = this.rule.key(row);
    if (key === null) return [];
    const holder = this.holderByKey.get(key);
    const id = typeof row['id'] === 'string' ? row['id'] : null;
    if (holder === undefined || holder === id) return [];
    const out: Violation[] = [];
    push(out, this.store, id, this.rule.rule, this.rule.message);
    return out;
  }

  /** 记下这一行（覆盖同 id 的旧键）。 */
  accept(row: Row): void {
    if (this.rule === undefined) return;
    const id = String(row['id']);
    const previous = this.keyById.get(id);
    if (previous !== undefined && this.holderByKey.get(previous) === id) this.holderByKey.delete(previous);
    this.keyById.delete(id);
    const key = alive(row) ? this.rule.key(row) : null;
    if (key === null) return;
    this.keyById.set(id, key);
    this.holderByKey.set(key, id);
  }
}

export async function validateUniqueness(storage: Storage, store: StoreName, row: Row): Promise<Violation[]> {
  return validateUniquenessBatch(storage, store, [row]);
}

export async function collectViolations(storage: Storage, store: StoreName, row: Row): Promise<Violation[]> {
  return [...validateRow(store, row, { strict: false }), ...(await validateUniqueness(storage, store, row))];
}

export async function assertValid(storage: Storage, store: StoreName, row: Row): Promise<void> {
  const violations = await collectViolations(storage, store, row);
  if (violations.length > 0) throw new ValidationError(violations);
}

/** 一批行一起校验：逐行字段规则 + 一次读表的唯一性。 */
export async function assertValidBatch(storage: Storage, store: StoreName, rows: readonly Row[]): Promise<void> {
  const violations = [
    ...rows.flatMap((row) => validateRow(store, row, { strict: false })),
    ...(await validateUniquenessBatch(storage, store, rows)),
  ];
  if (violations.length > 0) throw new ValidationError(violations);
}

const VALIDATED = Symbol('validated-storage');
const GENERATION = Symbol('write-generation');

/**
 * 写入代数：经 `validatedStorage` 对业务表的每次写入（put / putMany / delete / clear）结束后加一。
 * `app_meta` 不算：日志与小组件快照频繁写它，而学期数据不从那里读。
 * 读快照前记下代数，之后代数没变才说明快照仍是最新（写到一半时读到的快照会因写完加一而失效）。
 * 用来判断读出的快照是否还新；不经包装的存储返回 null，调用方应当不复用。
 */
export function writeGeneration(storage: Storage): number | null {
  const value = (storage as { [GENERATION]?: { count: number } })[GENERATION];
  return value === undefined ? null : value.count;
}

/** 已经由 `validatedStorage` 包过：写入时会自己校验，调用方不必再校验一遍。 */
export function isValidatedStorage(storage: Storage): boolean {
  return (storage as { [VALIDATED]?: boolean })[VALIDATED] === true;
}

/**
 * 在 `validatedStorage` 外面再包一层时调用：带上「已校验」标记与写入代数。
 * 不带的话读缓存会失效，写入会重复校验。
 */
export function inheritValidation<T extends Storage>(inner: Storage, wrapped: T): T {
  const source = inner as { [VALIDATED]?: boolean; [GENERATION]?: { count: number } };
  if (source[VALIDATED] !== true) return wrapped;
  return Object.assign(wrapped, { [VALIDATED]: true, [GENERATION]: source[GENERATION] });
}

export function validatedStorage(inner: Storage): Storage {
  if (isValidatedStorage(inner)) return inner;
  const cache = new Map<StoreName, Collection<unknown>>();
  const generation = { count: 0 };
  const bump = (name: StoreName): void => {
    if (name !== 'app_meta') generation.count += 1;
  };
  /** 失败时也加一：批量写入可能已落库一部分 */
  const tracked = async (name: StoreName, write: () => Promise<void>): Promise<void> => {
    try {
      await write();
    } finally {
      bump(name);
    }
  };
  const wrappedStorage: Storage & { [VALIDATED]: true; [GENERATION]: { count: number } } = {
    [VALIDATED]: true,
    [GENERATION]: generation,
    kind: inner.kind,
    collection<T>(name: StoreName): Collection<T> {
      const existing = cache.get(name);
      if (existing !== undefined) return existing as Collection<T>;
      const base = inner.collection<T>(name);
      const wrapped: Collection<T> = {
        name,
        get: (key) => base.get(key),
        getAll: () => base.getAll(),
        put: async (value) => {
          await assertValid(inner, name, value as Row);
          await tracked(name, () => base.put(value));
        },
        putMany: async (values) => {
          await assertValidBatch(inner, name, values as Row[]);
          await tracked(name, () => base.putMany(values));
        },
        delete: async (key) => {
          await tracked(name, () => base.delete(key));
        },
        clear: async () => {
          await tracked(name, () => base.clear());
        },
      };
      cache.set(name, wrapped as Collection<unknown>);
      return wrapped;
    },
    readMeta: (key) => inner.readMeta(key),
    readMetaMany: (keys) => readMetaMany(inner, keys),
    writeMeta: (key, value) => inner.writeMeta(key, value),
    close: () => inner.close(),
  };
  return wrappedStorage;
}
