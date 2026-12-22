import { useEffect, useState, type ComponentType, type ReactElement } from 'react';
import { appShellCopy } from '../copy/app-shell.ts';
import { describeError, logError } from '../log.ts';
import { Button } from './ui/button.tsx';
import { InlineError } from './ui/inline-error.tsx';

export type LazyScreen<P> = ((props: P) => ReactElement) & {
  /** 提前取回代码；失败时下次显示会重试 */
  preload: () => Promise<unknown>;
};

/**
 * 用到时才加载的界面。不用 `React.lazy`：它在代码已取回时仍会先闪一次占位，
 * 加载失败（网页版更新后旧文件已不在）又会让整棵界面卸载。
 */
export function lazyScreen<P extends object>(
  load: () => Promise<ComponentType<P>>,
  options: {
    /** 加载时的占位；默认留空，本地加载通常只有几十毫秒 */
    fallback?: ReactElement;
  } = {},
): LazyScreen<P> {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const preload = (): Promise<ComponentType<P>> => {
    pending ??= load().then(
      (component) => {
        loaded = component;
        return component;
      },
      (cause: unknown) => {
        pending = null;
        throw cause;
      },
    );
    return pending;
  };

  function Screen(props: P): ReactElement {
    const [Component, setComponent] = useState<ComponentType<P> | null>(() => loaded);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Component !== null || failed) return undefined;
      let live = true;
      preload().then(
        (component) => {
          if (live) setComponent(() => component);
        },
        (cause: unknown) => {
          logError('app', '界面代码加载失败', { message: describeError(cause) });
          if (live) setFailed(true);
        },
      );
      return () => {
        live = false;
      };
    }, [Component, failed]);

    if (Component !== null) return <Component {...props} />;
    if (failed) {
      return (
        <div className="flex flex-col items-start gap-2" data-role="lazy-screen-error">
          <InlineError>{appShellCopy.lazyScreen.failed}</InlineError>
          <Button variant="secondary" size="sm" onClick={() => setFailed(false)}>
            {appShellCopy.lazyScreen.retryButton}
          </Button>
        </div>
      );
    }
    return options.fallback ?? <div data-role="lazy-screen-loading" aria-busy="true" />;
  }
  return Object.assign(Screen, { preload });
}
