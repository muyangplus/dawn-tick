// 首屏用不到的界面：各自单独打包，首屏显示后空闲时提前取回。
import type { AssistantPanelProps } from '../components/assistant-panel.tsx';
import { LoadingScreen } from '../components/app-screens.tsx';
import { lazyScreen } from '../components/lazy-screen.tsx';
import type { ImportDialogProps } from '../components/import-dialog.tsx';
import type { HelpViewProps } from '../screens/help-view.tsx';
import type { OnboardingProps } from '../screens/onboarding.tsx';
import type { SettingsViewProps } from '../screens/settings-view.tsx';
import { describeError, logDebug } from '../log.ts';

export const SettingsView = lazyScreen<SettingsViewProps>(
  async () => (await import('../screens/settings-view.tsx')).SettingsView,
);
/** 导入课表弹窗：与设置页共用导入流程的代码 */
export const ImportDialog = lazyScreen<ImportDialogProps>(
  async () => (await import('../components/import-dialog.tsx')).ImportDialog,
);
export const HelpView = lazyScreen<HelpViewProps>(async () => (await import('../screens/help-view.tsx')).HelpView);
export const AssistantPanel = lazyScreen<AssistantPanelProps>(
  async () => (await import('../components/assistant-panel.tsx')).AssistantPanel,
);
/** 只有首次使用才会显示，不参与提前加载 */
export const Onboarding = lazyScreen<OnboardingProps>(
  async () => (await import('../screens/onboarding.tsx')).Onboarding,
  { fallback: <LoadingScreen /> },
);

/** 首屏显示后多久开始提前加载：让开启动时的读库与提醒扫描 */
const PRELOAD_DELAY_MS = 1500;

/** 提前加载其余界面，之后切页不必等待；返回取消函数。 */
export function preloadViews(options: { assistant: boolean }): () => void {
  const timer = setTimeout(() => {
    void (async () => {
      const views = [SettingsView, ImportDialog, HelpView, ...(options.assistant ? [AssistantPanel] : [])];
      try {
        // 逐个加载，避免一次占用主线程太久
        for (const view of views) await view.preload();
      } catch (cause: unknown) {
        logDebug('app', '界面代码提前加载失败，打开时再试', { message: describeError(cause) });
      }
    })();
  }, PRELOAD_DELAY_MS);
  return () => clearTimeout(timer);
}
