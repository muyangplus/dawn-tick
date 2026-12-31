// 搜索：命中后翻到日期或周次并打开详情。
import { activeSemester, addDays, validatedStorage } from '@dawn-tick/core';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { clickByText, flush, setInputValue, USER_ID } from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runSearchCases(check: Check): Promise<void> {
  const { view, seededMonday, windowStartOf } = await openSession();
  const switchedToTimeline = clickByText(view.container, '课表');
  await flush(10);
  const searchButton = view.container.querySelector('button[aria-label="搜索"]');
  if (searchButton instanceof HTMLElement) searchButton.click();
  await flush(8);
  check('搜索弹窗渲染', (document.body.textContent ?? '').includes('输入关键词开始搜索'), '');
  check('回到课表', switchedToTimeline, '');

  // P1-03：搜索命中直达——非今日考试翻到该日期并高亮那一行，跨窗口课程翻到命中周并开详情
  const searchInput = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('input[aria-label="搜索关键词"]');
  const pickSearchResult = async (keyword: string, match: (text: string) => boolean): Promise<boolean> => {
    const box = searchInput();
    if (box === null) return false;
    setInputValue(box, keyword);
    await flush(20);
    const hit = [...document.querySelectorAll<HTMLElement>('[data-role="dialog-body"] button')].find((item) =>
      match(item.textContent ?? ''),
    );
    if (hit === undefined) return false;
    hit.click();
    await flush(24);
    return true;
  };
  const scheduleDateBox = (): HTMLInputElement | null =>
    view.container.querySelector<HTMLInputElement>('input[aria-label="查看日期"]');
  const focusedRowText = (): string =>
    (view.container.querySelector('[data-role="timeline-row"][data-focused="true"]')?.textContent ?? '').trim();
  const examHitDate = addDays(seededMonday, 7);
  const pickedExam = await pickSearchResult('期末模拟考', (text) => text.includes('期末模拟考'));
  check(
    'P1-03 非今日考试命中后显示该日期并高亮该行',
    pickedExam &&
      scheduleDateBox()?.value === examHitDate &&
      focusedRowText().includes('期末模拟考'),
    `命中=${String(pickedExam)} 日期=${scheduleDateBox()?.value ?? '(无)'} 高亮行=${focusedRowText().slice(0, 40) || '(无)'}`,
  );

  // 搜索入口只在课表页顶部：先切回课表再打开（切页会重建工具栏，旧节点已脱离文档）
  if (clickByText(view.container, '课表')) await flush(12);
  view.container.querySelector<HTMLElement>('button[aria-label="搜索"]')?.click();
  await flush(8);
  const scheduleStore = validatedStorage(await openIndexedDbStorage());
  const activeSemesterRow = await activeSemester(scheduleStore, USER_ID);
  const weekOneStart = String(activeSemesterRow?.['start_date'] ?? '');
  // 概率论这一周不上：命中时必须翻到它的第一个上课周（第 1 周），再打开课程详情
  const pickedCourse = await pickSearchResult(
    '概率',
    (text) => text.includes('概率') && text.includes('排课'),
  );
  check(
    'P1-03 跨窗口课程命中后翻到该周并打开详情',
    pickedCourse &&
      windowStartOf() === weekOneStart &&
      (document.body.textContent ?? '').includes('概率论') &&
      document.querySelector('[aria-label="调课"]') !== null,
    `命中=${String(pickedCourse)} 窗口=${windowStartOf()} 期望=${weekOneStart} 详情=${
      document.querySelector('[aria-label="调课"]') === null ? '未开' : '已开'
    }`,
  );
}
