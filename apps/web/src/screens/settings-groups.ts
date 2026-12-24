import { settingsPageCopy } from '../copy/settings-page.ts';

/** 设置页的分段与分组：清单、搜索和助手的跳转都按这一份排列。 */
export const SETTINGS_SECTIONS = [
  { id: 'course', title: settingsPageCopy.sections.course, groups: ['semesters', 'slots'] },
  {
    id: 'preference',
    title: settingsPageCopy.sections.preference,
    groups: ['reminders', 'appearance', 'timetable', 'widget', 'time'],
  },
  { id: 'data', title: settingsPageCopy.sections.data, groups: ['storage', 'backup', 'webdav', 'lan'] },
  { id: 'other', title: settingsPageCopy.sections.other, groups: ['ai', 'update', 'maintenance', 'about'] },
] as const;

export type SettingsGroupId = (typeof SETTINGS_SECTIONS)[number]['groups'][number];

export const SETTINGS_GROUP_IDS: readonly SettingsGroupId[] = SETTINGS_SECTIONS.flatMap((section) => [
  ...section.groups,
]);
