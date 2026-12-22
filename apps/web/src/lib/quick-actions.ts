import { logInfo, logWarn } from '../log.ts';
import { errorMessage } from './errors.ts';
import { PLUGIN_NAMES, loadPlugin, type QuickActionsPlugin } from './plugins.ts';

/**
 * 应用外的快捷入口：安卓图标快捷方式与快捷设置磁贴。
 *
 * 原生侧只传动作名，怎么执行由界面决定。动作名是跨语言契约，
 * 与 Android `quick/QuickActions.kt`、`res/xml/shortcuts.xml` 逐字一致。
 */
export const QUICK_ACTIONS = ['today', 'todo', 'scan'] as const;

export type QuickAction = (typeof QUICK_ACTIONS)[number];

/** 原生传来的字符串归一成已知动作；未知返回 null。 */
export function normalizeQuickAction(value: unknown): QuickAction | null {
  return QUICK_ACTIONS.find((item) => item === value) ?? null;
}

/**
 * 开始接收快捷入口动作，返回停止函数。
 *
 * 界面能执行动作之后再调用：原生侧会把冷启动时的动作留到第一次取走。
 */
export function connectQuickActions(
  onAction: (action: QuickAction) => void,
  load: () => Promise<QuickActionsPlugin | null> = () => loadPlugin<QuickActionsPlugin>(PLUGIN_NAMES.quickActions),
): () => void {
  let stopped = false;
  let listener: { remove: () => Promise<void> } | null = null;

  const fail = (cause: unknown): void => {
    logWarn('app', '快捷入口读取失败', { message: errorMessage(cause) });
  };

  void (async () => {
    const plugin = await load();
    if (plugin === null || stopped) return;
    const drain = async (): Promise<void> => {
      // 停止后不再取：留给下一个监听者
      if (stopped) return;
      const action = normalizeQuickAction((await plugin.take()).action);
      if (action === null || stopped) return;
      logInfo('app', '执行快捷入口', { action });
      onAction(action);
    };
    const handle = await plugin.addListener('quickAction', () => void drain().catch(fail));
    if (stopped) {
      await handle.remove();
      return;
    }
    listener = handle;
    await drain();
  })().catch(fail);

  return () => {
    stopped = true;
    void listener?.remove().catch(fail);
    listener = null;
  };
}
