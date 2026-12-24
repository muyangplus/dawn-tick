import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LAN_HTTP_TIMEOUT_MS,
  lanFetch,
  setLanCapacitorHttpForTests,
  setLanHttpInvokerForTests,
  toLanNativeArgs,
} from '../src/lan-sync-http.ts';
import { lanSyncCopy } from '../src/copy/sync-lan.ts';

const URL = 'http://192.168.1.5:8765/pair';

function installTauriPlatform(): () => void {
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown };
  const previous = scope.__TAURI_INTERNALS__;
  scope.__TAURI_INTERNALS__ = {};
  return () => {
    if (previous === undefined) delete scope.__TAURI_INTERNALS__;
    else scope.__TAURI_INTERNALS__ = previous;
  };
}

function installCapacitorPlatform(): () => void {
  const scope = globalThis as { Capacitor?: { isNativePlatform?: () => boolean } };
  const previous = scope.Capacitor;
  scope.Capacitor = { isNativePlatform: () => true };
  return () => {
    if (previous === undefined) delete scope.Capacitor;
    else scope.Capacitor = previous;
  };
}

function stubFetch(implementation: typeof fetch): () => void {
  const previous = globalThis.fetch;
  globalThis.fetch = implementation;
  return () => {
    globalThis.fetch = previous;
  };
}

test('toLanNativeArgs：方法大写、头归一、正文只收字符串', () => {
  const args = toLanNativeArgs(URL, {
    method: 'post',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer abc' },
    body: '{"code":"123456"}',
  });
  assert.equal(args.method, 'POST');
  assert.equal(args.url, URL);
  assert.deepEqual(args.headers, {
    'content-type': 'application/json',
    authorization: 'Bearer abc',
  });
  assert.equal(args.body, '{"code":"123456"}');
  assert.equal(args.timeoutMs, LAN_HTTP_TIMEOUT_MS);

  const get = toLanNativeArgs(URL);
  assert.equal(get.method, 'GET');
  assert.deepEqual(get.headers, {});
  assert.equal('body' in get, false);
});

test('桌面 lanFetch 走 Rust lan_http_request（不加载 plugin-http）', async () => {
  const restorePlatform = installTauriPlatform();
  const calls: { command: string; args?: Record<string, unknown> | undefined }[] = [];
  setLanHttpInvokerForTests(async (command, args) => {
    calls.push({ command, args });
    return { status: 200, body: '{"token":"abc"}' };
  });
  try {
    const response = await lanFetch(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer abc' },
      body: '{"code":"123456"}',
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '{"token":"abc"}');
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.command, 'lan_http_request');
    assert.deepEqual(calls[0]?.args, {
      method: 'POST',
      url: URL,
      headers: { 'content-type': 'application/json', authorization: 'Bearer abc' },
      body: '{"code":"123456"}',
      timeoutMs: LAN_HTTP_TIMEOUT_MS,
    });
  } finally {
    setLanHttpInvokerForTests(null);
    restorePlatform();
  }
});

test('桌面原生直连失败时抛出原错误，GET 也不改走 fetch', async () => {
  const restorePlatform = installTauriPlatform();
  const failure = new Error('原生直连失败');
  setLanHttpInvokerForTests(async () => {
    throw failure;
  });
  let fetched = 0;
  const restoreFetch = stubFetch(async () => {
    fetched += 1;
    return new Response('fallback');
  });
  try {
    for (const init of [{}, { method: 'GET' }, { method: 'POST', body: '{}' }]) {
      await assert.rejects(lanFetch(URL, init), (cause: unknown) => cause === failure, JSON.stringify(init));
    }
    assert.equal(fetched, 0);
  } finally {
    restoreFetch();
    setLanHttpInvokerForTests(null);
    restorePlatform();
  }
});

test('Android 走 CapacitorHttp，不落到 WebView fetch', async () => {
  const restorePlatform = installCapacitorPlatform();
  let captured: Record<string, unknown> | null = null;
  setLanCapacitorHttpForTests({
    request: async (options) => {
      captured = options as unknown as Record<string, unknown>;
      return { status: 200, data: { token: 'abc' } };
    },
  });
  const restoreFetch = stubFetch(async () => {
    throw new Error('不应回退到 WebView fetch');
  });
  try {
    const response = await lanFetch(URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer abc' },
      body: '{"code":"123456"}',
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '{"token":"abc"}');
    assert.equal(captured?.['url'], URL);
    assert.equal(captured?.['method'], 'POST');
    assert.equal(captured?.['data'], '{"code":"123456"}');
    assert.deepEqual(captured?.['headers'], { authorization: 'Bearer abc' });
  } finally {
    restoreFetch();
    setLanCapacitorHttpForTests(null);
    restorePlatform();
  }
});

test('Android 原生 HTTP 失败时抛出原错误，GET 也不改走 fetch', async () => {
  const restorePlatform = installCapacitorPlatform();
  const failure = new Error('CapacitorHttp 不可用');
  setLanCapacitorHttpForTests({
    request: async () => {
      throw failure;
    },
  });
  let fetched = 0;
  const restoreFetch = stubFetch(async () => {
    fetched += 1;
    return new Response('android-fallback');
  });
  try {
    for (const init of [{}, { method: 'GET' }, { method: 'POST', body: '{}' }]) {
      await assert.rejects(lanFetch(URL, init), (cause: unknown) => cause === failure, JSON.stringify(init));
    }
    assert.equal(fetched, 0);
  } finally {
    restoreFetch();
    setLanCapacitorHttpForTests(null);
    restorePlatform();
  }
});

test('纯浏览器直接走 fetch', async () => {
  const restoreFetch = stubFetch(async () => new Response('web', { status: 200 }));
  try {
    const response = await lanFetch(URL);
    assert.equal(await response.text(), 'web');
  } finally {
    restoreFetch();
  }
});

test('纯浏览器：状态码、响应头与空正文照原样给出', async () => {
  let reply = new Response('{"message":"配对码不对"}', { status: 403, headers: { 'X-Test': '1' } });
  const restoreFetch = stubFetch(async () => reply);
  try {
    const denied = await lanFetch(URL);
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('x-test'), '1');
    assert.deepEqual(await denied.json(), { message: '配对码不对' });
    reply = new Response(null, { status: 204 });
    const empty = await lanFetch(URL);
    assert.equal(empty.status, 204);
    assert.equal(await empty.text(), '');
  } finally {
    restoreFetch();
  }
});

test('纯浏览器：响应头到了、正文一直不结束，到点按超时拒绝并取消请求', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal: AbortSignal | null | undefined;
  const restoreFetch = stubFetch(async (_input, init) => {
    signal = init?.signal;
    return new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode('{"to')) }));
  });
  t.after(restoreFetch);
  let settled = false;
  const task = lanFetch(URL).finally(() => {
    settled = true;
  });
  const refused = assert.rejects(task, { message: lanSyncCopy.peerTimeout(LAN_HTTP_TIMEOUT_MS / 1000) });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(LAN_HTTP_TIMEOUT_MS - 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  t.mock.timers.tick(1);
  await refused;
  assert.equal(signal?.aborted, true);
});

test('B7 原生请求失败时非幂等的 POST 不经 WebView 重发', async () => {
  const restorePlatform = installTauriPlatform();
  setLanHttpInvokerForTests(async () => {
    throw new Error('原生请求超时');
  });
  let resent = 0;
  const restoreFetch = stubFetch(async () => {
    resent += 1;
    return new Response('{}', { status: 200 });
  });
  try {
    await assert.rejects(lanFetch(URL, { method: 'POST', body: '{"code":"123456"}' }), /原生请求超时/);
    assert.equal(resent, 0);
  } finally {
    restoreFetch();
    setLanHttpInvokerForTests(null);
    restorePlatform();
  }
});
