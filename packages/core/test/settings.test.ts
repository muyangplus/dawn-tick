import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_REVIEW_MODES,
  DEFAULT_SETTINGS,
  DOWNLOAD_SOURCE_CHOICES,
  EXPORT_EXCLUDED_KEYS,
  FONT_SIZE_LABEL,
  FONT_SIZE_MODES,
  LAN_EXCLUDED_KEYS,
  SETTING_META_KEYS,
  UI_STYLE_LABEL,
  UI_STYLES,
  VIEW_DAY_OPTIONS,
  WAL_MODES,
  WIDGET_STYLE_LABEL,
  WIDGET_STYLES,
  WIDGET_TODO_EXAMS,
  WIDGET_TODO_EXAMS_LABEL,
  WIDGET_VARIANT_LABEL,
  WIDGET_VARIANTS,
  readSettings,
  writeSettings,
} from '../src/settings.ts';
import { MemoryStorage, type Storage } from '../src/storage.ts';
import { createStorage } from './kit/index.ts';

test('周视图天数可选 1–7 天', async () => {
  assert.deepEqual([...VIEW_DAY_OPTIONS], [1, 2, 3, 4, 5, 6, 7]);
  const storage = createStorage();
  for (const days of VIEW_DAY_OPTIONS) {
    const settings = await writeSettings(storage, { viewDays: days });
    assert.equal(settings.viewDays, days);
  }
  assert.equal((await readSettings(storage)).viewDays, 7);
});

test('默认配色为清爽学院，选过的配色保持不变', async () => {
  const storage = createStorage();
  assert.equal((await readSettings(storage)).themePreset, 'fresh');

  await writeSettings(storage, { themePreset: 'vivid' });
  assert.equal(await storage.readMeta('theme_preset'), 'vivid');
  assert.equal((await readSettings(storage)).themePreset, 'vivid');
});

test('周视图天数超出范围被拒绝', async () => {
  const storage = createStorage();
  await assert.rejects(() => writeSettings(storage, { viewDays: 0 }), /周视图天数/);
  await assert.rejects(() => writeSettings(storage, { viewDays: 8 }), /周视图天数/);
  assert.equal((await readSettings(storage)).viewDays, DEFAULT_SETTINGS.viewDays);
});

test('课表视图开关：今天为第一天、不显示周末默认都开', async () => {
  const storage = createStorage();
  const defaults = await readSettings(storage);
  assert.equal(defaults.weekStartsToday, true);
  assert.equal(defaults.hideWeekends, true);

  const changed = await writeSettings(storage, { weekStartsToday: false, hideWeekends: false });
  assert.equal(changed.weekStartsToday, false);
  assert.equal(changed.hideWeekends, false);
  assert.equal(await storage.readMeta('week_starts_today'), '0');
  assert.equal(await storage.readMeta('hide_weekends'), '0');

  const reloaded = await readSettings(storage);
  assert.equal(reloaded.weekStartsToday, false);
  assert.equal(reloaded.hideWeekends, false);
});

test('旧库缺少 hide_weekends 时按新默认（不显示周末开）读取', async () => {
  const storage = createStorage();
  // 只写旧版本已有的键：hide_weekends 缺失，模拟从旧版本升上来的库
  await storage.writeMeta('view_days', '7');
  await storage.writeMeta('week_starts_today', '1');
  const settings = await readSettings(storage);
  assert.equal(settings.hideWeekends, true, '缺失时跟随默认值，不落库也能读到新默认');
  assert.equal(await storage.readMeta('hide_weekends'), undefined, '读取默认值不写库');
});

test('显示停课课程默认关，存为 show_cancelled 并可读回', async () => {
  assert.equal(DEFAULT_SETTINGS.showCancelled, false);
  assert.ok(SETTING_META_KEYS.includes('show_cancelled'));
  assert.ok(!EXPORT_EXCLUDED_KEYS.includes('show_cancelled'), '随备份导出');
  const storage = createStorage();
  assert.equal((await readSettings(storage)).showCancelled, false);
  assert.equal(await storage.readMeta('show_cancelled'), undefined, '读取默认值不写库');

  const on = await writeSettings(storage, { showCancelled: true });
  assert.equal(on.showCancelled, true);
  assert.equal(await storage.readMeta('show_cancelled'), '1');
  assert.equal((await readSettings(storage)).showCancelled, true);

  await writeSettings(storage, { showCancelled: false });
  assert.equal(await storage.readMeta('show_cancelled'), '0');
  assert.equal((await readSettings(storage)).showCancelled, false);

  // 库里是 1 / 0 以外的值时按默认读
  await storage.writeMeta('show_cancelled', 'yes');
  assert.equal((await readSettings(storage)).showCancelled, false);
});

test('待办排序可按优先级，存为 todo_sort；不认识的值按默认读', async () => {
  const storage = createStorage();
  assert.equal((await readSettings(storage)).todoSort, 'start');
  assert.equal((await writeSettings(storage, { todoSort: 'priority' })).todoSort, 'priority');
  assert.equal(await storage.readMeta('todo_sort'), 'priority');
  assert.equal((await readSettings(storage)).todoSort, 'priority');
  await assert.rejects(writeSettings(storage, { todoSort: 'title' as never }));
  await storage.writeMeta('todo_sort', 'title');
  assert.equal((await readSettings(storage)).todoSort, 'start');
});

test('自动安排复习默认先问，三种都可保存并读回，随备份导出；不认识的值按默认读', async () => {
  assert.deepEqual([...AUTO_REVIEW_MODES], ['ask', 'write', 'off']);
  assert.ok(SETTING_META_KEYS.includes('auto_review'));
  assert.ok(!EXPORT_EXCLUDED_KEYS.includes('auto_review'));
  const storage = createStorage();
  assert.equal((await readSettings(storage)).autoReview, 'off');
  assert.equal(await storage.readMeta('auto_review'), undefined, '读取默认值不写库');
  for (const mode of [...AUTO_REVIEW_MODES].reverse()) {
    assert.equal((await writeSettings(storage, { autoReview: mode })).autoReview, mode);
    assert.equal(await storage.readMeta('auto_review'), mode);
    assert.equal((await readSettings(storage)).autoReview, mode);
  }
  await assert.rejects(writeSettings(storage, { autoReview: 'always' as never }), /自动安排复习/);
  await storage.writeMeta('auto_review', 'always');
  assert.equal((await readSettings(storage)).autoReview, 'off');
});

test('日志模式默认跟随存储位置，可手动开或关', async () => {
  assert.deepEqual([...WAL_MODES], ['auto', 'on', 'off']);
  const storage = createStorage();
  assert.equal((await readSettings(storage)).walMode, 'auto');
  assert.equal((await writeSettings(storage, { walMode: 'off' })).walMode, 'off');
  assert.equal((await storage.readMeta('wal_mode')), 'off');
  assert.equal((await writeSettings(storage, { walMode: 'on' })).walMode, 'on');
  assert.equal((await readSettings(storage)).walMode, 'on');
});

test('非法日志模式被拒绝', async () => {
  const storage = createStorage();
  await assert.rejects(
    () => writeSettings(storage, { walMode: 'yes' as unknown as 'on' }),
    /数据库日志模式/,
  );
  assert.equal((await readSettings(storage)).walMode, DEFAULT_SETTINGS.walMode);
});

test('备份设置默认开、保留 10 份且范围受限', async () => {
  const storage = createStorage();
  const initial = await readSettings(storage);
  assert.equal(initial.autoBackup, true);
  assert.equal(initial.backupOnStart, true);
  assert.equal(initial.backupDaily, true);
  assert.equal(initial.backupKeep, 10);

  const saved = await writeSettings(storage, {
    autoBackup: false,
    backupOnStart: false,
    backupDaily: false,
    backupKeep: 3,
  });
  assert.equal(saved.autoBackup, false);
  assert.equal(saved.backupKeep, 3);
  assert.equal(await storage.readMeta('backup_keep'), '3');

  await assert.rejects(() => writeSettings(storage, { backupKeep: 0 }), /保留份数/);
  await assert.rejects(() => writeSettings(storage, { backupKeep: 101 }), /保留份数/);
  assert.equal((await readSettings(storage)).backupKeep, 3, '非法值不落库');
});

test('悬浮窗样式包含考试倒计时，默认仍是紧凑条', async () => {
  assert.deepEqual([...WIDGET_VARIANTS], ['bar', 'today', 'minimal', 'combo', 'exam']);
  assert.ok(WIDGET_VARIANT_LABEL.exam.includes('考试倒计时'));
  const storage = createStorage();
  assert.equal((await readSettings(storage)).widgetVariant, 'bar');
});

test('旧库悬浮窗样式读取兼容，未知值回退 bar', async () => {
  const storage = createStorage();
  // 旧版本已落库的四种样式原样保留
  for (const variant of ['bar', 'today', 'minimal', 'combo'] as const) {
    await storage.writeMeta('widget_variant', variant);
    assert.equal((await readSettings(storage)).widgetVariant, variant);
  }
  // 新增样式可读写并持久化
  const saved = await writeSettings(storage, { widgetVariant: 'exam' });
  assert.equal(saved.widgetVariant, 'exam');
  assert.equal(await storage.readMeta('widget_variant'), 'exam');
  assert.equal((await readSettings(storage)).widgetVariant, 'exam');
  // 未知值（旧库/未来版本写坏）回退 bar，不抛异常
  await storage.writeMeta('widget_variant', 'exam-future');
  assert.equal((await readSettings(storage)).widgetVariant, 'bar');
  // 写入未知值被拒绝，库里的值保持不变
  await assert.rejects(
    () => writeSettings(storage, { widgetVariant: 'exam-future' as unknown as 'exam' }),
    /悬浮窗样式/,
  );
  assert.equal(await storage.readMeta('widget_variant'), 'exam-future');
});

test('更新来源默认自动，可切官网 / GitHub 并持久化', async () => {
  assert.deepEqual([...DOWNLOAD_SOURCE_CHOICES], ['auto', 'site', 'github']);
  const storage = createStorage();
  assert.equal((await readSettings(storage)).downloadSource, 'auto', '新装默认自动');
  const saved = await writeSettings(storage, { downloadSource: 'site' });
  assert.equal(saved.downloadSource, 'site');
  assert.equal(await storage.readMeta('download_source'), 'site');
  assert.equal((await readSettings(storage)).downloadSource, 'site');
  assert.equal((await writeSettings(storage, { downloadSource: 'github' })).downloadSource, 'github');
});

test('旧库缺少 download_source 时按自动读取，非法值被拒', async () => {
  const storage = createStorage();
  // 只写旧版本已有的键：download_source 缺失，模拟从旧版本升上来的库
  await storage.writeMeta('view_days', '7');
  assert.equal((await readSettings(storage)).downloadSource, 'auto');
  assert.equal(await storage.readMeta('download_source'), undefined, '读取默认值不写库');

  // 旧库/未来版本写坏的值回退 auto，不抛异常
  await storage.writeMeta('download_source', 'gitlab');
  assert.equal((await readSettings(storage)).downloadSource, 'auto');

  await assert.rejects(
    () => writeSettings(storage, { downloadSource: 'gitlab' as unknown as 'site' }),
    /更新来源/,
  );
  assert.equal(await storage.readMeta('download_source'), 'gitlab', '非法值不落库');
});

test('旧值 gitee 读出来是自动，不能再写入，改选后覆盖', async () => {
  const storage = createStorage();
  await storage.writeMeta('download_source', 'gitee');
  assert.equal((await readSettings(storage)).downloadSource, 'auto');
  assert.equal((await writeSettings(storage, { viewDays: 5 })).downloadSource, 'auto', '改别的设置不受影响');
  await assert.rejects(() => writeSettings(storage, { downloadSource: 'gitee' as unknown as 'site' }), /更新来源/);
  await writeSettings(storage, { downloadSource: 'site' });
  assert.equal(await storage.readMeta('download_source'), 'site');
});

test('一次写入里有一项不合法时整批不写', async () => {
  const storage = createStorage();
  await assert.rejects(writeSettings(storage, { viewDays: 3, classReminderMinutes: 999 }), /1 到 180/);
  assert.equal((await readSettings(storage)).viewDays, DEFAULT_SETTINGS.viewDays, '合法的那项也没写');
});

test('主题、配色与动效写入前校验取值', async () => {
  const storage = createStorage();
  await assert.rejects(writeSettings(storage, { theme: 'neon' as never }), /主题/);
  await assert.rejects(writeSettings(storage, { themePreset: 'rainbow' as never }), /配色/);
  const next = await writeSettings(storage, { theme: 'dark', themePreset: 'mono', motion: 'off' });
  assert.deepEqual([next.theme, next.themePreset, next.motion], ['dark', 'mono', 'off']);
});

test('字号默认标准，三档都可保存并读回', async () => {
  assert.deepEqual([...FONT_SIZE_MODES], ['standard', 'large', 'xlarge']);
  assert.deepEqual(FONT_SIZE_MODES.map((mode) => FONT_SIZE_LABEL[mode]), ['标准', '较大', '特大']);
  assert.ok(SETTING_META_KEYS.includes('font_size'));
  const storage = createStorage();
  assert.equal((await readSettings(storage)).fontSize, 'standard');
  assert.equal(await storage.readMeta('font_size'), undefined, '读取默认值不写库');
  for (const mode of [...FONT_SIZE_MODES].reverse()) {
    assert.equal((await writeSettings(storage, { fontSize: mode })).fontSize, mode);
    assert.equal(await storage.readMeta('font_size'), mode);
    assert.equal((await readSettings(storage)).fontSize, mode);
  }
});

test('字号非法值拒写，库里写坏时回退标准', async () => {
  const storage = createStorage();
  await writeSettings(storage, { fontSize: 'large' });
  await assert.rejects(writeSettings(storage, { fontSize: 'huge' as never }), /字号/);
  assert.equal(await storage.readMeta('font_size'), 'large', '非法值不落库');

  await storage.writeMeta('font_size', 'huge');
  assert.equal((await readSettings(storage)).fontSize, 'standard');
});

test('界面风格默认柔和卡片，两种都可保存并读回', async () => {
  assert.deepEqual([...UI_STYLES], ['soft', 'glass']);
  assert.deepEqual(UI_STYLES.map((style) => UI_STYLE_LABEL[style]), ['柔和卡片', '渐变玻璃']);
  assert.ok(SETTING_META_KEYS.includes('ui_style'));
  const storage = createStorage();
  assert.equal((await readSettings(storage)).uiStyle, 'soft');
  assert.equal(await storage.readMeta('ui_style'), undefined, '读取默认值不写库');
  for (const style of [...UI_STYLES].reverse()) {
    assert.equal((await writeSettings(storage, { uiStyle: style })).uiStyle, style);
    assert.equal(await storage.readMeta('ui_style'), style);
    assert.equal((await readSettings(storage)).uiStyle, style);
  }
});

test('界面风格非法值拒写，库里写坏时回退柔和卡片', async () => {
  const storage = createStorage();
  await writeSettings(storage, { uiStyle: 'glass' });
  await assert.rejects(writeSettings(storage, { uiStyle: 'neon' as never }), /界面风格/);
  assert.equal(await storage.readMeta('ui_style'), 'glass', '非法值不落库');

  await storage.writeMeta('ui_style', 'neon');
  assert.equal((await readSettings(storage)).uiStyle, 'soft');
});

test('小组件样式默认跟随界面风格，四种都可保存并读回', async () => {
  assert.equal(DEFAULT_SETTINGS.widgetStyle, 'follow');
  assert.deepEqual([...WIDGET_STYLES], ['follow', 'soft', 'glass', 'block']);
  assert.deepEqual(WIDGET_STYLES.map((style) => WIDGET_STYLE_LABEL[style]), ['跟随界面风格', '柔和卡片', '渐变玻璃', '课程色块']);
  assert.ok(SETTING_META_KEYS.includes('widget_style'));
  const storage = createStorage();
  assert.equal((await readSettings(storage)).widgetStyle, 'follow');
  assert.equal(await storage.readMeta('widget_style'), undefined, '读取默认值不写库');
  for (const style of [...WIDGET_STYLES].reverse()) {
    assert.equal((await writeSettings(storage, { widgetStyle: style })).widgetStyle, style);
    assert.equal(await storage.readMeta('widget_style'), style);
    assert.equal((await readSettings(storage)).widgetStyle, style);
  }
});

test('小组件样式非法值拒写，库里写坏时回退跟随界面风格', async () => {
  const storage = createStorage();
  await writeSettings(storage, { widgetStyle: 'block' });
  await assert.rejects(writeSettings(storage, { widgetStyle: 'neon' as never }), /小组件样式/);
  assert.equal(await storage.readMeta('widget_style'), 'block', '非法值不落库');

  await storage.writeMeta('widget_style', 'neon');
  assert.equal((await readSettings(storage)).widgetStyle, 'follow');
});

test('待办小组件里的考试默认按日期混排，三种都可保存并读回，随备份导出', async () => {
  assert.equal(DEFAULT_SETTINGS.widgetTodoExams, 'date');
  assert.deepEqual([...WIDGET_TODO_EXAMS], ['date', 'first', 'hidden']);
  assert.deepEqual(WIDGET_TODO_EXAMS.map((mode) => WIDGET_TODO_EXAMS_LABEL[mode]), ['按日期混排', '最近一场置顶', '不显示']);
  assert.ok(SETTING_META_KEYS.includes('widget_todo_exams'));
  assert.ok(!EXPORT_EXCLUDED_KEYS.includes('widget_todo_exams'));
  const storage = createStorage();
  assert.equal((await readSettings(storage)).widgetTodoExams, 'date');
  assert.equal(await storage.readMeta('widget_todo_exams'), undefined, '读取默认值不写库');
  for (const mode of [...WIDGET_TODO_EXAMS].reverse()) {
    assert.equal((await writeSettings(storage, { widgetTodoExams: mode })).widgetTodoExams, mode);
    assert.equal(await storage.readMeta('widget_todo_exams'), mode);
    assert.equal((await readSettings(storage)).widgetTodoExams, mode);
  }
});

test('待办小组件里的考试非法值拒写，库里写坏时回退按日期混排', async () => {
  const storage = createStorage();
  await writeSettings(storage, { widgetTodoExams: 'hidden' });
  await assert.rejects(writeSettings(storage, { widgetTodoExams: 'last' as never }), /待办小组件里的考试/);
  assert.equal(await storage.readMeta('widget_todo_exams'), 'hidden', '非法值不落库');

  await storage.writeMeta('widget_todo_exams', 'last');
  assert.equal((await readSettings(storage)).widgetTodoExams, 'date');
});

test('接收测试版没设置过时为 null，写 null 不落库', async () => {
  const storage = createStorage();
  assert.equal((await readSettings(storage)).receiveBeta, null);
  await writeSettings(storage, { receiveBeta: null });
  assert.equal(await storage.readMeta('receive_beta'), undefined);
  assert.equal((await writeSettings(storage, { receiveBeta: false })).receiveBeta, false);
});

test('AI 设置默认留空，地址与模型去首尾空白，密钥原样保存', async () => {
  assert.equal(DEFAULT_SETTINGS.aiBaseUrl, '');
  assert.equal(DEFAULT_SETTINGS.aiModel, '');
  assert.equal(DEFAULT_SETTINGS.aiApiKey, '');
  const storage = createStorage();
  const defaults = await readSettings(storage);
  assert.equal(defaults.aiBaseUrl, '');
  assert.equal(defaults.aiModel, '');
  assert.equal(defaults.aiApiKey, '');

  const saved = await writeSettings(storage, {
    aiBaseUrl: ' https://api.example.com/v1 ',
    aiModel: ' gpt-4o-mini ',
    aiApiKey: ' sk-1 ',
  });
  assert.equal(saved.aiBaseUrl, 'https://api.example.com/v1');
  assert.equal(saved.aiModel, 'gpt-4o-mini');
  assert.equal(saved.aiApiKey, ' sk-1 ');
  assert.equal(await storage.readMeta('ai_base_url'), 'https://api.example.com/v1');
  assert.equal(await storage.readMeta('ai_model'), 'gpt-4o-mini');
  assert.equal(await storage.readMeta('ai_api_key'), ' sk-1 ');
});

test('AI 密钥不进导出，地址与模型不随局域网同步', () => {
  assert.ok(SETTING_META_KEYS.includes('ai_base_url'));
  assert.ok(SETTING_META_KEYS.includes('ai_model'));
  assert.ok(SETTING_META_KEYS.includes('ai_api_key'));
  assert.ok(EXPORT_EXCLUDED_KEYS.includes('ai_api_key'));
  assert.equal(EXPORT_EXCLUDED_KEYS.includes('ai_base_url'), false, '地址随备份走');
  assert.equal(EXPORT_EXCLUDED_KEYS.includes('ai_model'), false, '模型随备份走');
  assert.ok(LAN_EXCLUDED_KEYS.includes('ai_base_url'));
  assert.ok(LAN_EXCLUDED_KEYS.includes('ai_model'));
});

test('自动下载更新默认开，关闭后持久化', async () => {
  const storage = createStorage();
  assert.equal((await readSettings(storage)).autoDownloadUpdate, true);
  await writeSettings(storage, { autoDownloadUpdate: false });
  assert.equal(await storage.readMeta('auto_download_update'), '0');
  const settings = await readSettings(storage);
  assert.equal(settings.autoDownloadUpdate, false);
  assert.equal(settings.autoCheckUpdate, true);
});

test('读设置只批量读一次；存储不支持批量时逐个读，结果相同', async () => {
  const plain = new MemoryStorage();
  await writeSettings(plain, { viewDays: 3, theme: 'dark' });
  const batches: Array<readonly string[]> = [];
  const batched: Storage = Object.assign(Object.create(plain) as Storage, {
    readMeta: () => assert.fail('不应逐个读'),
    readMetaMany: async (keys: readonly string[]) => {
      batches.push(keys);
      return Promise.all(keys.map((key) => plain.readMeta(key)));
    },
  });

  const settings = await readSettings(batched);
  assert.equal(batches.length, 1);
  assert.equal(settings.viewDays, 3);
  assert.equal(settings.theme, 'dark');
  assert.deepEqual(await readSettings(plain), settings);
});

test('每晚预告默认关、21:00，存取往返并随备份导出', async () => {
  const storage = createStorage();
  const defaults = await readSettings(storage);
  assert.deepEqual([defaults.nightlyPreview, defaults.nightlyPreviewTime], [false, '21:00']);
  await writeSettings(storage, { nightlyPreview: true, nightlyPreviewTime: '23:59' });
  assert.equal(await storage.readMeta('nightly_preview'), '1');
  assert.equal(await storage.readMeta('nightly_preview_time'), '23:59');
  const saved = await readSettings(storage);
  assert.deepEqual([saved.nightlyPreview, saved.nightlyPreviewTime], [true, '23:59']);
  for (const key of ['nightly_preview', 'nightly_preview_time']) {
    assert.ok(SETTING_META_KEYS.includes(key), key);
    assert.ok(!EXPORT_EXCLUDED_KEYS.includes(key), key);
  }
});

test('每晚预告时间只收 HH:MM，库里的非法值按默认读', async () => {
  const storage = createStorage();
  for (const time of ['24:00', '21:60', '9:00', '21:00:00', ' 21:00', '']) {
    await assert.rejects(writeSettings(storage, { nightlyPreviewTime: time }), /每晚预告时间应为 HH:MM/, time);
  }
  assert.equal(await storage.readMeta('nightly_preview_time'), undefined);
  await writeSettings(storage, { nightlyPreviewTime: '00:00' });
  assert.equal((await readSettings(storage)).nightlyPreviewTime, '00:00');
  await storage.writeMeta('nightly_preview_time', '25:00');
  assert.equal((await readSettings(storage)).nightlyPreviewTime, '21:00');
});

test('上课静音与进度默认关、名单为空，存取往返并随备份导出', async () => {
  const storage = createStorage();
  const defaults = await readSettings(storage);
  assert.deepEqual([defaults.classMute, defaults.classMuteExcluded, defaults.classProgress], [false, [], false]);
  await writeSettings(storage, { classMute: true, classMuteExcluded: ['c1', 'c2', 'c1'], classProgress: true });
  assert.equal(await storage.readMeta('class_mute'), '1');
  assert.equal(await storage.readMeta('class_mute_excluded'), '["c1","c2"]');
  assert.equal(await storage.readMeta('class_progress'), '1');
  const saved = await readSettings(storage);
  assert.deepEqual([saved.classMute, saved.classMuteExcluded, saved.classProgress], [true, ['c1', 'c2'], true]);
  await writeSettings(storage, { classMuteExcluded: [] });
  assert.deepEqual((await readSettings(storage)).classMuteExcluded, []);
  for (const key of ['class_mute', 'class_mute_excluded', 'class_progress']) {
    assert.ok(SETTING_META_KEYS.includes(key), key);
    assert.ok(!EXPORT_EXCLUDED_KEYS.includes(key), key);
  }
});

test('不静音的课程名单：坏数据按空读，混入的非文本项去掉', async () => {
  const storage = createStorage();
  for (const raw of ['', '不是 JSON', 'null', '{"a":1}', '"c1"', '[1,null]']) {
    await storage.writeMeta('class_mute_excluded', raw);
    assert.deepEqual((await readSettings(storage)).classMuteExcluded, [], raw);
  }
  await storage.writeMeta('class_mute_excluded', '["c1",2,"c1",null,"c2"]');
  assert.deepEqual((await readSettings(storage)).classMuteExcluded, ['c1', 'c2']);
});

test('预告闹钟默认关、提前 60 分钟，存取往返并随备份导出', async () => {
  const storage = createStorage();
  const defaults = await readSettings(storage);
  assert.deepEqual([defaults.nightlyAlarm, defaults.nightlyAlarmMinutes], [false, 60]);
  await writeSettings(storage, { nightlyAlarm: true, nightlyAlarmMinutes: 90 });
  assert.equal(await storage.readMeta('nightly_alarm'), '1');
  assert.equal(await storage.readMeta('nightly_alarm_minutes'), '90');
  const saved = await readSettings(storage);
  assert.deepEqual([saved.nightlyAlarm, saved.nightlyAlarmMinutes], [true, 90]);
  for (const key of ['nightly_alarm', 'nightly_alarm_minutes']) {
    assert.ok(SETTING_META_KEYS.includes(key), key);
    assert.ok(!EXPORT_EXCLUDED_KEYS.includes(key), key);
  }
});

test('闹钟提前分钟数只收 0–240，小数取整，库里的非法值按默认读', async () => {
  const storage = createStorage();
  for (const minutes of [-1, 241, Number.NaN]) {
    await assert.rejects(writeSettings(storage, { nightlyAlarmMinutes: minutes }), /0 到 240/, String(minutes));
  }
  assert.equal(await storage.readMeta('nightly_alarm_minutes'), undefined);
  for (const minutes of [0, 240]) {
    await writeSettings(storage, { nightlyAlarmMinutes: minutes });
    assert.equal((await readSettings(storage)).nightlyAlarmMinutes, minutes);
  }
  await writeSettings(storage, { nightlyAlarmMinutes: 30.4 });
  assert.equal(await storage.readMeta('nightly_alarm_minutes'), '30');
  for (const raw of ['241', '-1', '很早']) {
    await storage.writeMeta('nightly_alarm_minutes', raw);
    assert.equal((await readSettings(storage)).nightlyAlarmMinutes, 60, raw);
  }
});
