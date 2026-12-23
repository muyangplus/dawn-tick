import { createPortal } from 'react-dom';
import { Toaster as SonnerToaster } from 'sonner';

/** 指针落在提示上：弹窗据此不把它当成「点了外面」。 */
export function onToaster(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-sonner-toaster]') !== null;
}

export { toast } from '../../lib/toast.ts';

export function Toaster({ mode }: { mode: 'light' | 'dark' }) {
  // 挂到 body：应用外壳自成层叠上下文，留在里面会被弹窗蒙版盖住
  return createPortal(
    <SonnerToaster
      theme={mode}
      position="top-center"
      closeButton
      // 模态弹窗会给 body 加 pointer-events: none：不改回来，鼠标停留不能暂停计时，关闭按钮也点不到
      style={{ pointerEvents: 'auto' }}
      toastOptions={{
        classNames: {
          toast: 'dt-toast rounded-md border border-line bg-surface text-ink shadow-md',
          description: 'text-muted',
          actionButton: 'bg-primary text-on-primary',
          cancelButton: 'bg-surface-muted text-ink',
        },
      }}
    />,
    document.body,
  );
}
