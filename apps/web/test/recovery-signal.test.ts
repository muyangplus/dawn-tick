import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { onRecoverySignal } from '../src/lib/recovery-signal.ts';

/** 临时替换全局的 window / document，测试结束后还原。 */
function stubGlobals(t: TestContext, values: { window: unknown; document: unknown }): void {
  for (const name of ['window', 'document'] as const) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
    t.after(() => {
      if (original === undefined) Reflect.deleteProperty(globalThis, name);
      else Object.defineProperty(globalThis, name, original);
    });
  }
}

function setup(t: TestContext) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  stubGlobals(t, { window, document });
  let count = 0;
  const unsubscribe = onRecoverySignal(() => {
    count += 1;
  });
  return {
    count: () => count,
    unsubscribe,
    online: () => window.dispatchEvent(new Event('online')),
    visibility(state: 'visible' | 'hidden'): void {
      document.visibilityState = state;
      document.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

test('订阅本身不触发，联网时触发', (t) => {
  const { count, online } = setup(t);
  assert.equal(count(), 0);
  online();
  assert.equal(count(), 1);
});

test('回到前台时触发，转到后台时不触发', (t) => {
  const { count, visibility } = setup(t);
  visibility('hidden');
  assert.equal(count(), 0);
  visibility('visible');
  assert.equal(count(), 1);
});

test('退订后联网与回到前台都不再触发', (t) => {
  const { count, unsubscribe, online, visibility } = setup(t);
  unsubscribe();
  online();
  visibility('visible');
  assert.equal(count(), 0);
});

test('没有 window 与 document 的环境：订阅与退订都不抛错', (t) => {
  stubGlobals(t, { window: undefined, document: undefined });
  assert.doesNotThrow(() => onRecoverySignal(() => assert.fail('不应触发'))());
});
