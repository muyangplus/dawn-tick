// 预设：检查更新、缓存校验与启动套用。
import {
  BUILTIN_PRESET_VERSION,
  effectivePresetVersion,
  findTimetable,
  setPresetOverride,
  validatedStorage,
} from '@dawn-tick/core';
import { App } from '../src/App.tsx';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import {
  PRESET_CONTENT_META_KEY,
  PRESET_SNAPSHOT_META_KEY,
  PRESET_SNAPSHOT_URL,
  PRESET_VERSION_URL,
  presetIndexFromSnapshot,
} from '../src/preset-update.ts';
import {
  CACHE_TIMETABLE_ID,
  CACHE_TIMETABLE_NAME,
  clickByText,
  fakePresetContent,
  fakePresetSnapshot,
  flush,
  mount,
  activeSettingsGroup,
  openSettingsGroup,
  presetJsonResponse,
  settingsNavItems,
  settingsGroupTitles,
} from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runPresetUpdateCases(check: Check): Promise<void> {
  const { view, gotoSettings } = await openSession();
  // —— 预设版本与更新：内置兜底 + 运行时下载缓存 + 失败回退（全程用注入的假 fetch，不联网） ——
  // 预设版本在「诊断与维护」分组
  await gotoSettings();
  await flush(8);
  // 分组导航：首次进入默认选第一组（学期与课程）；切组只挂载当前组；重进页面回默认组
  check(
    '设置页默认选中第一个分组（学期与课程）',
    activeSettingsGroup(view.container) === 'semesters' && settingsNavItems(view.container).length === settingsGroupTitles.length,
    `当前=${activeSettingsGroup(view.container) || '(无)'}`,
  );
  const openedBackupGroup = await openSettingsGroup(view.container, '备份与恢复');
  check(
    '设置页切到备份分组后只挂载当前组内容',
    openedBackupGroup &&
      activeSettingsGroup(view.container) === 'backup' &&
      view.container.querySelector('[data-role="backup-settings"]') !== null &&
      view.container.querySelector('[data-role="log-settings"]') === null,
    `当前=${activeSettingsGroup(view.container) || '(无)'}；备份块=${
      view.container.querySelector('[data-role="backup-settings"]') === null ? '无' : '有'
    }`,
  );
  await gotoSettings();
  check(
    '重进设置页回到默认分组（学期与课程）',
    activeSettingsGroup(view.container) === 'semesters' &&
      view.container.querySelector('[data-role="backup-settings"]') === null,
    `当前=${activeSettingsGroup(view.container) || '(无)'}`,
  );
  await openSettingsGroup(view.container, '本地存储');
  await openSettingsGroup(view.container, '诊断与维护');
  const presetVersionLine = (): string =>
    (view.container.querySelector('[data-role="preset-version"]')?.textContent ?? '').trim();
  const presetResultLine = (): string =>
    (view.container.querySelector('[data-role="preset-result"]')?.textContent ?? '').trim();
  const presetButton = view.container.querySelector('button[aria-label="检查预设更新"]');
  check(
    '设置页显示当前预设版本（内置）',
    presetVersionLine().includes('预设版本：') &&
      presetVersionLine().includes(BUILTIN_PRESET_VERSION) &&
      presetVersionLine().includes('（内置）'),
    presetVersionLine(),
  );
  check('设置页提供检查预设更新按钮', presetButton instanceof window.HTMLElement, presetVersionLine());

  const realFetch = globalThis.fetch;
  /** ② 里下载到的版本号；块外（③④ 校验缓存与启动套用）还要用。 */
  let nextVersion = '';
  const stubFetch = (impl: (url: string) => Promise<Response>): void => {
    Object.defineProperty(globalThis, 'fetch', {
      value: (input: unknown) => impl(String(input)),
      configurable: true,
      writable: true,
    });
  };
  try {
    // ① 离线/请求失败：只给可读提示，界面与内置预设都不受影响
    stubFetch(async () => {
      throw new Error('offline');
    });
    if (presetButton instanceof window.HTMLElement) presetButton.click();
    await flush(14);
    check(
      '检查预设更新离线时给出可读提示',
      presetResultLine().includes('检查预设更新失败：无法连接预设来源'),
      presetResultLine(),
    );

    // ② 有更新：下载 → 校验哈希 → 写入缓存，提示「下次启动生效」，版本行改为已更新
    nextVersion = '1.1.0';
    stubFetch(async (url) => {
      if (url === PRESET_VERSION_URL) {
        return presetJsonResponse({ version: nextVersion, schemaVersion: 1, generatedAt: '2026-02-01T00:00:00.000Z' });
      }
      if (url === PRESET_SNAPSHOT_URL(nextVersion)) return presetJsonResponse(fakePresetSnapshot(nextVersion));
      return presetJsonResponse({}, false, 404);
    });
    if (presetButton instanceof window.HTMLElement) presetButton.click();
    await flush(18);
    check(
      '检查预设更新可下载并缓存新版本（下次启动生效）',
      presetResultLine().includes(`已下载预设 ${nextVersion}`) &&
        presetResultLine().includes('下次启动生效') &&
        presetVersionLine().includes(`${nextVersion}（已更新）`),
      `${presetResultLine()} / ${presetVersionLine()}`,
    );

    // —— P1-06 待重启：路径只登记，主壳（非设置页）一条常驻条统一呈现 ——
    const pendingBar = (): HTMLElement | null =>
      view.container.querySelector<HTMLElement>('[data-role="pending-restart"]');
    check(
      '需重启的改动在主壳显示常驻条（含数量与两个动作）',
      pendingBar() !== null &&
        (pendingBar()?.textContent ?? '').includes('1 项改动待重启') &&
        (pendingBar()?.textContent ?? '').includes('立即重启') &&
        (pendingBar()?.textContent ?? '').includes('稍后'),
      pendingBar()?.textContent?.trim() ?? '(无)',
    );
    const pendingCountBefore = pendingBar()?.getAttribute('data-pending-restart-count') ?? '';
    if (pendingBar() !== null) clickByText(pendingBar() as HTMLElement, '稍后');
    await flush(6);
    check(
      '「稍后」收起后仍保留计数，状态不会消失',
      pendingBar() !== null &&
        pendingBar()?.getAttribute('data-pending-restart-count') === pendingCountBefore &&
        (pendingBar()?.textContent ?? '').includes('1 项改动待重启'),
      pendingBar()?.textContent?.trim() ?? '(无)',
    );
    if (pendingBar() !== null) clickByText(pendingBar() as HTMLElement, '展开');
    await flush(4);

    // ③ 索引来自快照：预设仓库已取消 presets/index.json，索引就是快照的 index 字段，
    //    所以「拿到一份通过校验的快照」就该能直接取出学校/系统目录，且路径指向 school.json。
    const downloaded = fakePresetSnapshot(nextVersion);
    let indexSchools = -1;
    let indexPathShapeOk = false;
    let indexProblem = '';
    try {
      const index = presetIndexFromSnapshot(downloaded);
      indexSchools = index.schools.length;
      indexPathShapeOk =
        index.schools.every((school) => school.timetablePath.endsWith('/school.json')) &&
        index.systems.every((system) => system.id.length > 0);
    } catch (cause) {
      indexProblem = cause instanceof Error ? cause.message : String(cause);
    }
    check(
      '预设索引取自快照内嵌的 index（不再单独请求 presets/index.json）',
      indexSchools > 0 && indexPathShapeOk,
      indexProblem === '' ? `学校 ${indexSchools} 个` : indexProblem,
    );
  } finally {
    Object.defineProperty(globalThis, 'fetch', { value: realFetch, configurable: true, writable: true });
  }

  /*
    ④ 下载后的快照带正文：下载这一步就该把正文一并校验并缓存（`presets_content_v1`），
    否则「下次启动生效」永远没有正文可用。这里直接读缓存确认它确实落了盘。
  */
  const seedStorage = validatedStorage(await openIndexedDbStorage());
  const cachedBody = await seedStorage.readMeta(PRESET_CONTENT_META_KEY);
  check(
    '下载时把预设正文一并写入缓存',
    cachedBody !== undefined && cachedBody.includes(CACHE_TIMETABLE_NAME) && cachedBody.includes(`${nextVersion}`),
    (cachedBody ?? '(空)').slice(0, 60),
  );

  // ⑤ 启动套用：把缓存正文直接塞进 app_meta 再挂载，验证「启动时套用缓存」这条链路真的通了
  //    先清掉覆盖层（前一步的下载按约定不在运行时生效），保证下面看到的差异来自启动套用
  setPresetOverride(null);
  await seedStorage.writeMeta(PRESET_CONTENT_META_KEY, JSON.stringify(fakePresetContent(nextVersion)));
  const reborn = mount(<App />);
  await flush(20);
  check(
    '启动时若有更高版本缓存则使用缓存预设',
    effectivePresetVersion() === nextVersion &&
      findTimetable(CACHE_TIMETABLE_ID)?.name === CACHE_TIMETABLE_NAME,
    `版本=${effectivePresetVersion()} / 作息=${findTimetable(CACHE_TIMETABLE_ID)?.name ?? '(无)'}`,
  );
  check(
    '启动套用后界面读数仍与缓存一致（周视图照常渲染）',
    (reborn.container.textContent ?? '').includes('高数'),
    (reborn.container.textContent ?? '').slice(0, 60),
  );
  // 收尾：还原成内置
  setPresetOverride(null);
  await seedStorage.writeMeta(PRESET_CONTENT_META_KEY, '');
  await seedStorage.writeMeta(PRESET_SNAPSHOT_META_KEY, '');
  reborn.root.unmount();
}
