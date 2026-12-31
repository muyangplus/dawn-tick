// 设置页：「?」说明与通知权限状态。
import { clickByText, flush, openSettingsGroup, setNotifyPermission } from './kit.tsx';
import { openSession } from './session.tsx';

type Check = (name: string, ok: boolean, detail?: string) => void;

export async function runSettingsHelpCases(check: Check): Promise<void> {
  const { view, gotoSettings } = await openSession();
  setNotifyPermission('granted');
  await gotoSettings();
  // 「?」说明入口：设置项正文只留短句，补充说明点开可见（说明在「课表显示」分组里）
  await openSettingsGroup(view.container, '课表显示');
  const helpButton = view.container.querySelector<HTMLElement>('[aria-label="说明：周视图天数"]');
  helpButton?.click();
  await flush(10);
  const helpBody = document.querySelector('[data-role="help-body"]');
  check(
    '设置项说明收进「?」，点开可见',
    helpButton !== null && helpBody !== null && (helpBody.textContent ?? '').includes('列宽按屏宽等分'),
    helpBody?.textContent?.trim() ?? '(未打开)',
  );
  check(
    '「?」浮层限宽且长词可断行，不溢出视口',
    helpBody !== null &&
      helpBody.className.includes('max-w-[min(20rem,calc(100vw-2rem))]') &&
      helpBody.className.includes('break-words'),
    helpBody?.className ?? '(未打开)',
  );
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush(6);

  // —— P1-11 通知权限：删除 PERMISSION_LABEL 后全平台共用六态，非 Android 按能取到的三态显示 ——
  // 权限状态行在「提醒设置」分组里：分组内容按需挂载，每次重进设置页都要先点进该组
  await openSettingsGroup(view.container, '提醒设置');
  const notifyLine = (): HTMLElement | null =>
    view.container.querySelector<HTMLElement>('[data-role="notify-permission"]');
  check(
    '通知权限用统一 live region 状态行（已允许）',
    notifyLine()?.getAttribute('role') === 'status' &&
      notifyLine()?.getAttribute('aria-live') === 'polite' &&
      (notifyLine()?.textContent ?? '').includes('通知权限：已允许'),
    notifyLine()?.textContent?.trim() ?? '(无)',
  );
  check('已允许时不显示权限横幅', view.container.querySelector('[data-role="notify-banner"]') === null, '');
  setNotifyPermission('denied');
  clickByText(view.container, '课表');
  await flush(10);
  clickByText(view.container, '设置');
  await flush(12);
  await openSettingsGroup(view.container, '提醒设置');
  check(
    '已拒绝：同一行改词并出现提醒横幅',
    (notifyLine()?.textContent ?? '').includes('通知权限：已拒绝') &&
      view.container.querySelector('[data-role="notify-banner"]') !== null,
    notifyLine()?.textContent?.trim() ?? '(无)',
  );
  setNotifyPermission('default');
  clickByText(view.container, '课表');
  await flush(10);
  clickByText(view.container, '设置');
  await flush(12);
  await openSettingsGroup(view.container, '提醒设置');
  check(
    '未申请：文案对齐六态且不误报横幅',
    (notifyLine()?.textContent ?? '').includes('通知权限：未申请') &&
      view.container.querySelector('[data-role="notify-banner"]') === null,
    notifyLine()?.textContent?.trim() ?? '(无)',
  );
}
