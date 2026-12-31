// 课表页：占位块选节次、加课预填与拖动调课。
import { adjustCopy } from '../src/copy/timetable-adjust.ts';
import { courseFormCopy } from '../src/copy/timetable-course-form.ts';
import { weekCopy } from '../src/copy/timetable-week.ts';
import {
  clickByLabel,
  clickByText,
  clickGridCell,
  dragEmptySlot,
  dragLesson,
  findLessonCard,
  flush,
  pointerEvent,
  quickDragLesson,
  setInputValue,
  slotRange,
  stubRect,
  triggerText,
} from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runTimetableSelectCases(check: Check): Promise<void> {
  const { view, windowStartOf } = await openSession();
  // C2：点空白格 → 虚线占位块 → 滚轮改节次 → 进课程表单预填（周二第 1 节是空的）
  const clickInfo = clickGridCell(view.container, 2);
  await flush(6);
  const slot = view.container.querySelector('[data-role="empty-slot"]');
  const wheel = view.container.querySelector('[data-role="period-wheel"]');
  check(
    '点空白格出现单节占位块',
    slot !== null && (wheel?.textContent ?? '').trim() === '第 1 节',
    `${(wheel?.textContent ?? '').trim()} | ${clickInfo}`,
  );
  wheel?.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true, deltaY: -100 }));
  await flush(6);
  check(
    '滚轮可扩展节次范围',
    (view.container.querySelector('[data-role="period-wheel"]')?.textContent ?? '').trim() === '第 1–2 节',
    `${(view.container.querySelector('[data-role="period-wheel"]')?.textContent ?? '').trim()}`,
  );
  check('滚轮改范围不弹出加课弹窗', document.querySelector('[aria-label="起始节"]') === null, '');
  // 真实鼠标点「＋」之前会先发 pointerdown：范围不能被列上的 pointerdown 重置成单节
  const plusButton = slot?.querySelector('button[aria-label="在此新建课程"]');
  if (plusButton instanceof window.HTMLElement) {
    plusButton.dispatchEvent(pointerEvent('pointerdown', { pointerId: 11, button: 0, clientX: 150, clientY: 104 }));
    plusButton.dispatchEvent(pointerEvent('pointerup', { pointerId: 11, clientX: 150, clientY: 104 }));
    await flush(4);
  }
  clickByLabel(view.container, '在此新建课程');
  await flush(12);
  const createdText = document.body.textContent ?? '';
  // 预填的周次应当是「当前查看的那一周」，所以只检查恰好压中一周，不写死周序号
  const pressedWeeks = [...document.querySelectorAll('[aria-label^="第 "][aria-label$=" 周"]')].filter(
    (item) => item.getAttribute('aria-pressed') === 'true',
  );
  check(
    '空白格新建预填星期与节次',
    createdText.includes('添加课程') &&
      createdText.includes('周二') &&
      createdText.includes('第 1 节') &&
      createdText.includes('第 2 节') &&
      createdText.includes('已选 1/20 周') &&
      pressedWeeks.length === 1,
    `weeks=${pressedWeeks.map((item) => item.getAttribute('aria-label')).join(',')} tail=${createdText.slice(-40)}`,
  );
  check(
    '点 + 保留占位块节次范围',
    triggerText('起始节') === '第 1 节' && triggerText('结束节') === '第 2 节',
    `${triggerText('起始节')} → ${triggerText('结束节')}`,
  );
  // C2a：课程名为空时保存禁用，并在字段下方给出错误文案（core 侧同样拒绝空名）
  const emptyNameSave = [...document.body.querySelectorAll('button')].find(
    (item) => (item.textContent ?? '').trim() === '保存',
  );
  const emptyNameErrorShown = (document.body.textContent ?? '').includes(courseFormCopy.nameRequired);
  check(
    '课程名为空时保存禁用并提示',
    emptyNameSave !== undefined && emptyNameSave.disabled && emptyNameErrorShown,
    `保存=${emptyNameSave === undefined ? '无' : emptyNameSave.disabled ? '禁用' : '可点'} / 提示=${
      emptyNameErrorShown ? '有' : '无'
    }`,
  );
  // 内容超过屏高的弹层必须留在视口内，并由正文区滚动（桌面居中 Dialog / 移动底部 Sheet 两种容器）
  const tallDialog = document.querySelector<HTMLElement>('[role="dialog"]');
  const tallBody = tallDialog?.querySelector<HTMLElement>('[data-role="dialog-body"], [data-role="sheet-body"]');
  const tallCapped = tallDialog?.className.includes('max-h-') === true;
  check(
    '弹层有高度上限且正文区可滚动',
    tallDialog !== null &&
      tallBody != null &&
      tallCapped &&
      tallBody.className.includes('overflow-y-auto'),
    `弹层=${tallCapped ? '有上限' : '无上限'} / 正文=${tallBody?.className.includes('overflow-y-auto') === true ? '可滚动' : '不可滚动'}`,
  );
  // P2-05：弹窗打开时全局快捷键不再动背景 —— ←/→ 不翻窗口、/ 不叠第二层搜索
  const windowStartInDialog = windowStartOf();
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await flush(20);
  check('弹窗打开时 → 不改背景窗口', windowStartOf() === windowStartInDialog, `${windowStartInDialog} → ${windowStartOf()}`);
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  await flush(20);
  check('弹窗打开时 ← 不改背景窗口', windowStartOf() === windowStartInDialog, windowStartOf());
  const dialogsBefore = document.querySelectorAll('[role="dialog"]').length;
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', bubbles: true }));
  await flush(12);
  check(
    '弹窗打开时 / 不叠第二层搜索',
    document.querySelectorAll('[role="dialog"]').length === dialogsBefore &&
      !(document.body.textContent ?? '').includes('课程、教师、地点、周次与日程'),
    `弹窗 ${dialogsBefore} → ${document.querySelectorAll('[role="dialog"]').length}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);
  check('取消后占位块消失', view.container.querySelector('[data-role="empty-slot"]') === null, '');

  // C2b：按住占位块本体拖动改范围 → 跨过已占用的格只提示不阻止 → 松手直接进课程表单
  clickGridCell(view.container, 1, 3);
  await flush(6);
  const bodySlot = view.container.querySelector('[data-role="empty-slot"]');
  check(
    '周一空白格出现单节占位块',
    bodySlot instanceof window.HTMLElement && slotRange(view.container) === '第 3 节',
    slotRange(view.container),
  );
  if (bodySlot instanceof window.HTMLElement) {
    const drag = dragEmptySlot(bodySlot);
    drag.down();
    await flush(4);
    check(
      '按住占位块本体出现拖动反馈',
      bodySlot.getAttribute('data-dragging') === 'true' &&
        view.container.querySelector('[data-role="empty-drag-label"]') !== null,
      `${bodySlot.getAttribute('data-dragging')}`,
    );
    drag.move(-2 * 56);
    await flush(4);
    check('拖动占位块可扩展节次范围', slotRange(view.container) === '第 1–3 节', slotRange(view.container));
    drag.move(0);
    await flush(4);
    check('拖动占位块可收缩回单节', slotRange(view.container) === '第 3 节', slotRange(view.container));
    drag.move(-2 * 56);
    await flush(4);
    const clashText = view.container.querySelector('[data-role="empty-clash"]')?.textContent ?? '';
    const clashToast = document.body.textContent ?? '';
    check(
      '跨越已占用格只提示不阻止',
      slotRange(view.container) === '第 1–3 节' &&
        clashText.includes('高等数学') &&
        clashToast.includes('与「高等数学」第 1–2 节重叠，仍可新建'),
      `${slotRange(view.container)} | ${clashText} | ${clashToast.includes('仍可新建')}`,
    );
    drag.up(-2 * 56);
    await flush(12);
    check(
      '拖动松手自动打开加课弹窗并预填范围',
      (document.body.textContent ?? '').includes('添加课程') &&
        triggerText('星期') === '周一' &&
        triggerText('起始节') === '第 1 节' &&
        triggerText('结束节') === '第 3 节' &&
        (document.body.textContent ?? '').includes('已选 1/20 周'),
      `${triggerText('星期')} ${triggerText('起始节')} → ${triggerText('结束节')}`,
    );
  }
  const nameBox = document.querySelector('[role="dialog"] input');
  if (nameBox instanceof window.HTMLInputElement) setInputValue(nameBox, '重叠测试课');
  await flush(4);
  const courseSave = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => (item.textContent ?? '').trim() === '保存',
  );
  courseSave?.click();
  // React 19 在首个微任务里刷新离散事件的状态：等一拍再断言，此时保存还没落库
  await Promise.resolve();
  const busyOverlay = document.querySelector('[data-role="busy-overlay"]');
  check(
    '保存时按钮带 aria-busy 并盖慢操作蒙版',
    courseSave !== undefined &&
      courseSave.getAttribute('aria-busy') === 'true' &&
      busyOverlay !== null,
    `按钮 aria-busy=${courseSave?.getAttribute('aria-busy') ?? '无'} / 蒙版=${busyOverlay === null ? '无' : '有'}`,
  );
  await flush(16);
  check(
    '重叠课程保存成功并提示',
    (view.container.textContent ?? '').includes('重叠测试课') &&
      (document.body.textContent ?? '').includes(courseFormCopy.overlap('高等数学', '第 1–2 节')),
    (document.body.textContent ?? '').slice(-70),
  );
  // I-10 回归：刚新建出来的课程卡也要能直接拖（不需要先按住等长按）
  check('新建的课程出现在课表', findLessonCard(view.container, '重叠测试课') !== null, '');
  const quickNewDrag = await quickDragLesson(view.container, '重叠测试课', { day: 3 });
  await flush(6);
  const newDragDialog = document.querySelector<HTMLElement>('[data-role="adjust-dialog"]');
  check(
    'I-10 新建的课程卡可直接拖动打开调课弹窗',
    quickNewDrag && newDragDialog !== null && (document.body.textContent ?? '').includes('重叠测试课'),
    `弹窗=${newDragDialog === null ? '无' : '有'}`,
  );
  if (clickByText(document.body, '取消')) await flush(6);

  // C2b-2：多节占位块按住下半（下缘跟随）：向下继续扩展、向上收缩
  clickGridCell(view.container, 5, 1);
  await flush(6);
  clickByLabel(view.container, '下一节');
  await flush(4);
  clickByLabel(view.container, '下一节');
  await flush(4);
  const bottomSlot = view.container.querySelector('[data-role="empty-slot"]');
  check(
    '箭头按钮可把占位块扩到多节',
    bottomSlot instanceof window.HTMLElement && slotRange(view.container) === '第 1–3 节',
    slotRange(view.container),
  );
  if (bottomSlot instanceof window.HTMLElement) {
    // jsdom 没有布局：给占位块造一份几何，按下点才会落在下半（下缘跟随）
    stubRect(bottomSlot, 500, 102, 100, 152);
    const drag = dragEmptySlot(bottomSlot);
    drag.down();
    drag.move(56);
    await flush(4);
    check('多节占位块按住下半向下扩展', slotRange(view.container) === '第 1–4 节', slotRange(view.container));
    drag.move(-56);
    await flush(4);
    check('多节占位块按住下半向上收缩', slotRange(view.container) === '第 1–2 节', slotRange(view.container));
    drag.up(-56);
    await flush(12);
    check(
      '多节占位块松手也自动弹窗并预填',
      triggerText('起始节') === '第 1 节' && triggerText('结束节') === '第 2 节',
      `${triggerText('起始节')} → ${triggerText('结束节')}`,
    );
  }
  if (clickByText(document.body, '取消')) await flush(6);

  // C2b-3：多节占位块按住上半（上缘跟随）：起点随指针走
  clickGridCell(view.container, 6, 1);
  await flush(6);
  clickByLabel(view.container, '下一节');
  await flush(4);
  clickByLabel(view.container, '下一节');
  await flush(4);
  const topSlot = view.container.querySelector('[data-role="empty-slot"]');
  if (topSlot instanceof window.HTMLElement) {
    stubRect(topSlot, 600, 102, 100, 152);
    const drag = dragEmptySlot(topSlot, 110);
    drag.down();
    drag.move(56);
    await flush(4);
    check('按住占位块上半拖动时上缘跟随', slotRange(view.container) === '第 2–3 节', slotRange(view.container));
    drag.up(56);
    await flush(12);
    check(
      '按住上半松手也自动弹窗并预填',
      triggerText('起始节') === '第 2 节' && triggerText('结束节') === '第 3 节',
      `${triggerText('起始节')} → ${triggerText('结束节')}`,
    );
  }
  if (clickByText(document.body, '取消')) await flush(6);

  // C2b-4：空白格按下不松手直接拖出范围（第一次按下就要能拖），松手直接进加课弹窗
  const column = view.container.querySelector(`[data-day="7"]`);
  if (column instanceof window.HTMLElement) {
    stubRect(column, 700, 100);
    const downY = 104;
    const upY = 100 + 2 * 56 + 4;
    const cell = [...column.querySelectorAll('div')][0];
    const target = cell instanceof window.HTMLElement ? cell : column;
    target.dispatchEvent(pointerEvent('pointerdown', { pointerId: 51, button: 0, clientX: 750, clientY: downY }));
    await flush(6);
    check(
      '空白格按下即出现单节占位块',
      slotRange(view.container) === '第 1 节' && view.container.querySelector('[data-role="empty-slot"]') !== null,
      slotRange(view.container),
    );
    target.dispatchEvent(pointerEvent('pointermove', { pointerId: 51, clientX: 750, clientY: upY }));
    await flush(6);
    check(
      '不松手继续拖动即可扩成范围',
      slotRange(view.container) === '第 1–3 节' &&
        view.container.querySelector('[data-role="empty-drag-label"]') !== null,
      `${slotRange(view.container)} / 反馈=${view.container.querySelector('[data-role="empty-drag-label"]') === null ? '无' : '有'}`,
    );
    target.dispatchEvent(pointerEvent('pointerup', { pointerId: 51, clientX: 750, clientY: upY }));
    // 真实浏览器里 click 紧跟在 pointerup 之后：这里同样紧邻派发，验证收尾那次点击被抑制
    target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientY: upY }));
    await flush(12);
    check(
      '第一次按下拖出的范围直接进加课弹窗',
      (document.body.textContent ?? '').includes('添加课程') &&
        triggerText('星期') === '周日' &&
        triggerText('起始节') === '第 1 节' &&
        triggerText('结束节') === '第 3 节',
      `${triggerText('星期')} ${triggerText('起始节')} → ${triggerText('结束节')}`,
    );
    check(
      '拖动松手后的那次点击不另起占位块',
      view.container.querySelector('[data-role="empty-slot"]') === null &&
        (document.body.textContent ?? '').includes('添加课程'),
      `占位块=${view.container.querySelector('[data-role="empty-slot"]') === null ? '无' : slotRange(view.container)} / 弹窗=${(document.body.textContent ?? '').includes('添加课程') ? '在' : '不在'}`,
    );
  }
  if (clickByText(document.body, '取消')) await flush(6);

  // 只按一下不动（轻微抖动也算单击）：保留单节占位块，不弹加课弹窗
  // 选一个第 5 节一定空着、又不是今天的列：今天有概率论、周二与周四有线代（第 5–8 节）
  const todayDayOfWeek = new Date().getDay() === 0 ? 7 : new Date().getDay();
  const emptyDay = [1, 2, 3, 4, 5, 6, 7].find(
    (day) => day !== todayDayOfWeek && day !== 2 && day !== 4,
  ) ?? 1;
  clickGridCell(view.container, emptyDay, 5);
  await flush(8);
  check(
    '空白格单击（未拖动）只留单节占位块',
    slotRange(view.container) === '第 5 节' && document.querySelector('[aria-label="起始节"]') === null,
    `${slotRange(view.container)} @ 周${emptyDay}`,
  );
  // P2-05：节次范围是 spinbutton，补 ↑/↓/Enter/Esc 并更新 aria-valuenow
  const wheelOf = (): HTMLElement | null =>
    view.container.querySelector<HTMLElement>('[data-role="period-wheel"]');
  const wheelKey = (key: string): void => {
    wheelOf()?.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  };
  check(
    '节次范围是 spinbutton 且可键盘聚焦',
    wheelOf()?.getAttribute('role') === 'spinbutton' && wheelOf()?.tabIndex === 0,
    `role=${wheelOf()?.getAttribute('role') ?? '(无)'} tabindex=${wheelOf()?.tabIndex ?? '(无)'}`,
  );
  const wheelHint = document.getElementById(wheelOf()?.getAttribute('aria-describedby') ?? '');
  check(
    '节次范围用 aria-describedby 指向操作说明',
    (wheelHint?.textContent ?? '').trim() === weekCopy.periodWheelTitle,
    wheelHint?.textContent ?? '(无)',
  );
  wheelKey('ArrowDown');
  await flush(6);
  check(
    '↓ 扩展一节并更新 aria-valuenow',
    slotRange(view.container) === '第 5–6 节' && wheelOf()?.getAttribute('aria-valuenow') === '6',
    `${slotRange(view.container)} / now=${wheelOf()?.getAttribute('aria-valuenow') ?? '(无)'}`,
  );
  wheelKey('ArrowUp');
  await flush(6);
  check(
    '↑ 收回一节并更新 aria-valuenow',
    slotRange(view.container) === '第 5 节' && wheelOf()?.getAttribute('aria-valuenow') === '5',
    `${slotRange(view.container)} / now=${wheelOf()?.getAttribute('aria-valuenow') ?? '(无)'}`,
  );
  // 16–20px 的小控件用透明外扩到 44px：视觉尺寸不变，只在 className 上留可断言的标记
  const tapTargets = [...view.container.querySelectorAll<HTMLElement>('[data-tap-area="44"]')];
  check(
    '节次控件带 44px 透明命中区',
    tapTargets.length >= 3 && tapTargets.every((item) => (item.getAttribute('class') ?? '').includes('after:')),
    `${tapTargets.length} 个`,
  );
  wheelKey('Escape');
  await flush(6);
  check(
    'spinbutton 上按 Esc 取消占位块',
    view.container.querySelector('[data-role="empty-slot"]') === null,
    '',
  );
  // 重新开一个占位块，验证 Enter 直接进加课弹窗
  clickGridCell(view.container, emptyDay, 5);
  await flush(8);
  wheelKey('Enter');
  await flush(12);
  check(
    'spinbutton 回车直接打开加课弹窗',
    (document.body.textContent ?? '').includes('添加课程') &&
      triggerText('起始节') === '第 5 节' &&
      triggerText('结束节') === '第 5 节',
    `${triggerText('起始节')} → ${triggerText('结束节')}`,
  );
  if (clickByText(document.body, '取消')) await flush(8);
  // 清掉占位块，避免影响后面的拖动调课断言
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);

  // C2c：拖动调课落到已占用的节次：仍然能调，只多一条重叠提醒
  await dragLesson(view.container, '高数', { day: 1, clientY: 216 });
  await flush(6);
  const overlapMoveText = document.body.textContent ?? '';
  check(
    '拖到已占用节次仍可打开调课弹窗',
    document.querySelector('[data-role="adjust-dialog"]') !== null && overlapMoveText.includes('第 3–4 节'),
    overlapMoveText.slice(-60),
  );
  const overlapMoveSubmit = [
    ...(document.querySelector('[data-role="adjust-dialog"]')?.querySelectorAll<HTMLButtonElement>('button') ?? []),
  ].at(-1);
  if ((overlapMoveSubmit?.textContent ?? '').trim() === adjustCopy.submit.move) {
    overlapMoveSubmit?.click();
    await flush(16);
  }
  check(
    '重叠调课保存成功并提示',
    (document.body.textContent ?? '').includes(adjustCopy.overlapToast('重叠测试课', '第 1–3 节')),
    (document.body.textContent ?? '').slice(-70),
  );
  // 「这一次」的调课要在课表里落到两个位置：原位置灰显标「已调课」，目标位置标「调课」
  const movedOutCard = view.container.querySelector('[data-tone="movedOut"]');
  const movedInCard = view.container.querySelector('[data-role="moved-in-label"]')?.closest('[data-tone]') ?? null;
  check(
    '这一次调课后课表标出原位置与落点',
    movedOutCard !== null &&
      (movedOutCard.querySelector('[data-role="moved-out-label"]')?.textContent ?? '').trim() === '已调课' &&
      (movedOutCard.textContent ?? '').includes('高数') &&
      movedInCard !== null &&
      (movedInCard.textContent ?? '').includes('高数') &&
      movedOutCard.className.includes('opacity-45'),
    `${movedOutCard?.textContent?.trim() ?? '(无原位置)'} / ${movedInCard?.textContent?.trim() ?? '(无落点)'}`,
  );
}
