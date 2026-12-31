import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appSystemCopy } from '../src/copy/app-system.ts';
import { openExternalUrl, openExternalUrlDetailed } from '../src/system-actions.ts';

const URL_WITH_QUERY = 'https://example.com/a%20b?x=1&y=课表#top';

interface FakePage {
  opener: unknown;
}

interface FakeBrowser {
  /** 每次 window.open 收到的网址 */
  urls: string[];
  /** 实际打开的页面；带 noopener 时页面照样打开，只是调用方拿不到 */
  pages: FakePage[];
}

/** 按浏览器规范模拟 window.open：被拦截，或 features 含 noopener / noreferrer 时返回 null。 */
function installBrowser(t: TestContext, options: { blocked?: boolean } = {}): FakeBrowser {
  const browser: FakeBrowser = { urls: [], pages: [] };
  const fakeWindow = {
    open: (url: string, _target?: string, features = ''): FakePage | null => {
      browser.urls.push(url);
      if (options.blocked === true) return null;
      const detached = /\b(noopener|noreferrer)\b/i.test(features);
      const page: FakePage = { opener: detached ? null : fakeWindow };
      browser.pages.push(page);
      return detached ? null : page;
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });
  t.after(() => {
    if (previous === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Object.defineProperty(globalThis, 'window', previous);
  });
  return browser;
}

test('网页版打开链接：页面已打开时返回成功，不带失败原因', async (t) => {
  const browser = installBrowser(t);
  assert.deepEqual(await openExternalUrlDetailed(URL_WITH_QUERY), { ok: true, error: null });
  assert.equal(await openExternalUrl(URL_WITH_QUERY), true);
  assert.equal(browser.pages.length, 2);
});

test('网页版打开链接：新页面的 opener 为 null', async (t) => {
  const browser = installBrowser(t);
  await openExternalUrlDetailed(URL_WITH_QUERY);
  assert.deepEqual(browser.pages, [{ opener: null }]);
});

test('网页版打开链接：弹窗被拦截时返回失败和拦截提示', async (t) => {
  const browser = installBrowser(t, { blocked: true });
  assert.deepEqual(await openExternalUrlDetailed(URL_WITH_QUERY), {
    ok: false,
    error: appSystemCopy.link.popupBlocked,
  });
  assert.equal(await openExternalUrl(URL_WITH_QUERY), false);
  assert.equal(browser.pages.length, 0);
});

test('网页版打开链接：网址原样传入，每次调用只开一次', async (t) => {
  for (const open of [openExternalUrlDetailed, openExternalUrl]) {
    await t.test(open.name, async (sub) => {
      const browser = installBrowser(sub);
      await open(URL_WITH_QUERY);
      assert.deepEqual(browser.urls, [URL_WITH_QUERY]);
    });
  }
});
