// 悬浮窗：外壳、考试倒计时与明日预告。
import { validatedStorage, writeSettings } from '@dawn-tick/core';
import { formatLogTimestamp } from '../src/log.ts';
import { MiniShell } from '../src/mini/shell.tsx';
import { ExamWidgetBody } from '../src/mini/exam.tsx';
import { shouldShowTomorrow, tomorrowPreviewLessons } from '../src/mini/tomorrow.ts';
import { openIndexedDbStorage } from '../src/db/idb-storage.ts';
import { flush, mount, seed } from './kit.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runMiniWindowCases(check: Check): Promise<void> {
  await seed();
  // —— 悬浮窗外壳：整窗作为拖动区（deep），关闭按钮自身仍是可点元素 ——
  let hidden = 0;
  let opened = 0;
  const mini = mount(
    <MiniShell
      variant="bar"
      onHide={() => {
        hidden += 1;
      }}
      onOpen={() => {
        opened += 1;
      }}
    >
      <div className="mini-title">高等数学</div>
      <div className="mini-row">
        <span className="mini-count">09:55</span>
      </div>
    </MiniShell>,
  );
  await flush(4);
  const miniRoot = mini.container.querySelector('main.mini');
  check(
    '悬浮窗整窗为拖动区',
    miniRoot?.getAttribute('data-tauri-drag-region') === 'deep' &&
      mini.container.querySelector('.mini-title')?.getAttribute('data-tauri-drag-region') === null,
    `拖动区=${miniRoot?.getAttribute('data-tauri-drag-region') ?? '(无)'}`,
  );
  check(
    '悬浮窗默认背景挂浅色类名',
    miniRoot?.classList.contains('mini-bg-light') === true &&
      miniRoot.getAttribute('data-background') === 'light',
    `${miniRoot?.className ?? '(无)'}`,
  );
  const miniDark = mount(
    <MiniShell variant="today" background="dark" onHide={() => {}}>
      <div className="mini-empty">暂无课程</div>
    </MiniShell>,
  );
  await flush(2);
  const miniDarkRoot = miniDark.container.querySelector('main.mini');
  check(
    '悬浮窗背景设置映射为 mini-bg-* 类名',
    miniDarkRoot?.classList.contains('mini-bg-dark') === true &&
      miniDarkRoot.getAttribute('data-background') === 'dark' &&
      miniDarkRoot.classList.contains('mini-today'),
    `${miniDarkRoot?.className ?? '(无)'}`,
  );
  miniDark.root.unmount();
  const miniOpen = mini.container.querySelector<HTMLElement>('button.mini-open');
  check(
    '悬浮窗标题栏有「打开」且不占用拖动区',
    miniOpen !== null && miniOpen.tagName === 'BUTTON' && miniOpen.getAttribute('data-tauri-drag-region') === null,
    miniOpen?.textContent?.trim() ?? '(无按钮)',
  );
  miniOpen?.click();
  await flush(4);
  check('悬浮窗「打开」打开主窗口', opened === 1, `打开 ${opened} 次`);
  miniRoot?.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  await flush(4);
  check('悬浮窗双击整窗打开主窗口', opened === 2, `打开 ${opened} 次`);
  const miniClose = mini.container.querySelector<HTMLElement>('button.mini-close');
  check(
    '悬浮窗关闭按钮仍是可点击元素',
    miniClose !== null && miniClose.tagName === 'BUTTON' && miniClose.getAttribute('data-tauri-drag-region') === null,
    miniClose?.tagName ?? '(无按钮)',
  );
  miniClose?.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  await flush(4);
  check('双击关闭按钮不会打开主窗口', opened === 2, `打开 ${opened} 次`);
  miniClose?.click();
  await flush(4);
  check('悬浮窗关闭按钮触发隐藏', hidden === 1, `隐藏 ${hidden} 次`);
  mini.root.unmount();

  // —— 考试倒计时样式：用桩数据断言悬浮窗正文（最近一场 + 共 N 场 / 无考试空态） ——
  const examNow = Date.parse('2026-10-18T18:30:00+08:00');
  const examStub = [
    { title: '大学英语四级', on_date: '2026-10-25', start_at: Date.parse('2026-10-25T09:00:00+08:00') },
    { title: '高等数学期末', on_date: '2026-10-21', start_at: Date.parse('2026-10-21T09:00:00+08:00') },
    { title: '已过期考试', on_date: '2026-10-01', start_at: Date.parse('2026-10-01T09:00:00+08:00') },
  ];
  const examMini = mount(
    <MiniShell variant="exam" background="light" label="考试倒计时" onHide={() => {}}>
      <ExamWidgetBody exams={examStub} now={examNow} timeZone="Asia/Shanghai" />
    </MiniShell>,
  );
  await flush(4);
  const examRoot = examMini.container.querySelector('main.mini');
  const examTitle =
    examMini.container.querySelector('[data-role="mini-exam-title"]')?.textContent?.trim() ?? '';
  const examCountdown =
    examMini.container.querySelector('[data-role="mini-exam-countdown"]')?.textContent?.trim() ?? '';
  const examMeta =
    examMini.container.querySelector('[data-role="mini-exam-meta"]')?.textContent?.trim() ?? '';
  check(
    '考试倒计时悬浮窗显示最近一场与总场数',
    examRoot?.className.includes('mini-exam') === true &&
      examTitle === '高等数学期末' &&
      examCountdown === '还有 3 天' &&
      examMeta.includes('10/21') &&
      examMeta.includes('共 2 场'),
    `标题=${examTitle || '(无)'} / ${examCountdown || '(无)'} / ${examMeta || '(无)'}`,
  );
  examMini.root.unmount();

  const examEmpty = mount(
    <MiniShell variant="exam" background="light" onHide={() => {}}>
      <ExamWidgetBody exams={[]} now={examNow} timeZone="Asia/Shanghai" />
    </MiniShell>,
  );
  await flush(4);
  const examEmptyText =
    examEmpty.container.querySelector('[data-role="mini-exam-empty"]')?.textContent?.trim() ?? '';
  check('考试倒计时悬浮窗无考试时空态', examEmptyText === '暂无考试', examEmptyText || '(无)');
  examEmpty.root.unmount();

  const examStore = validatedStorage(await openIndexedDbStorage());
  const examSaved = await writeSettings(examStore, { widgetVariant: 'exam' });
  check(
    '考试倒计时样式可切换并落库',
    examSaved.widgetVariant === 'exam',
    examSaved.widgetVariant,
  );
  // 还原，避免影响同一份库上后续的断言
  await writeSettings(examStore, { widgetVariant: 'bar' });

  // —— 日志时间戳：与原生 startup.log 同一口径（本地时间 + 偏移，毫秒） ——
  const sampleTime = formatLogTimestamp(Date.UTC(2026, 9, 13, 10, 1, 34, 123));
  check(
    '日志时间戳带本地时间与偏移',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} [+-]\d{2}:\d{2}$/.test(sampleTime),
    sampleTime,
  );

  // —— 悬浮窗：明日课程预告（复用「空日程提示明日预告」设置） ——
  const nowMs = Date.now();
  check(
    '悬浮窗当天没课时切到明日课程预告',
    shouldShowTomorrow({ enabled: true, todayEnds: [], tomorrowCount: 2, now: nowMs }) === true &&
      shouldShowTomorrow({ enabled: true, todayEnds: [nowMs - 60_000], tomorrowCount: 2, now: nowMs }) === true &&
      shouldShowTomorrow({ enabled: false, todayEnds: [], tomorrowCount: 2, now: nowMs }) === false &&
      shouldShowTomorrow({ enabled: true, todayEnds: [nowMs + 60_000], tomorrowCount: 2, now: nowMs }) === false &&
      shouldShowTomorrow({ enabled: true, todayEnds: [], tomorrowCount: 0, now: nowMs }) === false,
    '没课/课上完且开启→预告；关闭或还有课或明天没课→不预告',
  );
  check(
    '明日预告最多列四节',
    tomorrowPreviewLessons([1, 2, 3, 4, 5, 6]).length === 4,
    `共 ${tomorrowPreviewLessons([1, 2, 3, 4, 5, 6]).length} 节`,
  );
}
