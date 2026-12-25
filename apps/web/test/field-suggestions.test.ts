import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage, type CourseRow, type CourseScheduleRow, type EventRow } from '@dawn-tick/core';
import { courseRow, eventRow, NOW, scheduleRow } from '@dawn-tick/core/testing';
import { filterSuggestions, loadFieldSuggestions, NO_SUGGESTIONS, rankTexts } from '../src/lib/field-suggestions.ts';

async function storageWith(rows: { courses?: CourseRow[]; schedules?: CourseScheduleRow[]; events?: EventRow[] }): Promise<MemoryStorage> {
  const storage = new MemoryStorage();
  await storage.collection<CourseRow>('courses').putMany(rows.courses ?? []);
  await storage.collection<CourseScheduleRow>('course_schedules').putMany(rows.schedules ?? []);
  await storage.collection<EventRow>('events').putMany(rows.events ?? []);
  return storage;
}

// ---------- 排序 ----------

test('排序：去掉首尾空白再去重，空值不算，用得多的在前', () => {
  assert.deepEqual(rankTexts(['王老师', ' 李老师 ', null, '李老师', undefined, '', '  ']), ['李老师', '王老师']);
  assert.deepEqual(rankTexts([]), []);
});

test('排序：次数相同按拼音，数字按大小', () => {
  assert.deepEqual(rankTexts(['张三', '李四', '陈五']), ['陈五', '李四', '张三']);
  assert.deepEqual(rankTexts(['A10', 'A9', 'A101']), ['A9', 'A10', 'A101']);
});

// ---------- 读取 ----------

test('读取：没有数据时都为空', async () => {
  assert.deepEqual(await loadFieldSuggestions(new MemoryStorage()), NO_SUGGESTIONS);
});

test('读取：各学期的课程与条目都算，次数合在一起', async () => {
  const storage = await storageWith({
    courses: [
      courseRow('c1', '高数', { teacher: '王老师', location: 'A101' }),
      courseRow('c2', '英语', { semester_id: 'sem-old', teacher: '李老师', location: 'B202' }),
      courseRow('c3', '物理', { semester_id: 'sem-older', teacher: '李老师' }),
    ],
    events: [
      eventRow('e1', 'exam', { semester_id: 'sem-old', location: 'B202' }),
      eventRow('e2', 'todo', { semester_id: null, location: 'C303' }),
    ],
  });
  assert.deepEqual(await loadFieldSuggestions(storage), {
    teachers: ['李老师', '王老师'],
    places: ['B202', 'A101', 'C303'],
  });
});

test('读取：课程地点、排课教室、条目地点与调课教室合并计数', async () => {
  const storage = await storageWith({
    courses: [courseRow('c1', '高数', { location: 'A101' })],
    schedules: [scheduleRow('s1', 'c1', [1], { room: 'B202' }), scheduleRow('s2', 'c1', [2], { room: ' C303 ' })],
    events: [
      eventRow('e1', 'exam', { location: 'C303' }),
      eventRow('e2', 'reschedule', { new_room: 'C303' }),
      eventRow('e3', 'reschedule', { new_room: 'B202' }),
      eventRow('e4', 'reschedule', { new_room: 'D404' }),
    ],
  });
  assert.deepEqual(await loadFieldSuggestions(storage), { teachers: [], places: ['C303', 'B202', 'A101', 'D404'] });
});

test('读取：已删除的课程、排课与条目都不算，也不计次数', async () => {
  const gone = { deleted_at: NOW };
  const storage = await storageWith({
    courses: [
      courseRow('c1', '高数', { teacher: '王老师', location: 'A101' }),
      courseRow('c2', '英语', { teacher: '李老师', location: 'B202', ...gone }),
      courseRow('c3', '物理', { teacher: '陈老师' }),
      courseRow('c4', '化学', { teacher: '王老师', ...gone }),
    ],
    schedules: [scheduleRow('s1', 'c1', [1], { room: 'C303', ...gone })],
    events: [
      eventRow('e1', 'exam', { location: 'D404', ...gone }),
      eventRow('e2', 'reschedule', { new_room: 'E505', ...gone }),
    ],
  });
  assert.deepEqual(await loadFieldSuggestions(storage), { teachers: ['陈老师', '王老师'], places: ['A101'] });
});

// ---------- 筛选 ----------

const PLACES = ['Lab A101', 'Lab A1', '图书馆', 'B202'];

test('筛选：没输入时列出全部，返回的是副本', () => {
  for (const text of ['', '   ']) {
    const all = filterSuggestions(PLACES, text);
    assert.deepEqual(all, PLACES);
    assert.notEqual(all, PLACES);
  }
});

test('筛选：正好是其中一项时列出全部，不分大小写与首尾空白', () => {
  for (const text of ['Lab A1', 'lab a1', ' 图书馆 ']) assert.deepEqual(filterSuggestions(PLACES, text), PLACES, text);
});

test('筛选：按包含的文字筛，不分大小写，保持原顺序', () => {
  assert.deepEqual(filterSuggestions(PLACES, ' LAB '), ['Lab A101', 'Lab A1']);
  assert.deepEqual(filterSuggestions(PLACES, '书'), ['图书馆']);
  assert.deepEqual(filterSuggestions(PLACES, '操场'), []);
  assert.deepEqual(filterSuggestions([], '书'), []);
});
